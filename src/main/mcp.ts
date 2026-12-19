// Connected apps (MCP servers). The agent SDK opens them itself for each turn;
// here we only probe each one once to show its status and tool list.
import { createHash } from 'node:crypto';
import { configFor } from './oauth';
import { maskSecrets } from './gateway';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport, getDefaultEnvironment } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { McpServerConfig } from '@anthropic-ai/claude-agent-sdk';
import { APP_SERVER, mcpSlug as slug, type McpServer, type McpStatus } from '../shared/types';

export type Secrets = Record<string, string>;
export type Tokens = Record<string, string>;

// Replaces ${NAME} with stored secrets (설정 › 시크릿 only, never process.env)
// so tokens never live in the config.
function substitute<T>(value: T, secrets: Secrets): T;
function substitute(value: unknown, secrets: Secrets): unknown {
  if (typeof value === 'string') return value.replace(/\$\{([A-Za-z0-9_]+)\}/g, (_, k) => secrets[k] ?? '');
  if (Array.isArray(value)) return value.map((v) => substitute(v, secrets));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, substitute(v, secrets)]));
  return value;
}

// Headers for a remote server, with the OAuth access token when it signs in that way.
const headersOf = (cfg: McpServer, token?: string): Record<string, string> => ({ ...cfg.headers, ...(token ? { Authorization: `Bearer ${token}` } : {}) });

type Named = { name?: string };

function invalidNames(servers: Named[]) {
  const seen = new Set<string>(), invalid = new Set<string>();
  for (const server of servers) {
    const key = slug(server.name || '');
    if (typeof server.name !== 'string' || !key || key === APP_SERVER || key.includes('__') || key.endsWith('_') || seen.has(key)) invalid.add(key);
    seen.add(key);
  }
  return invalid;
}

const nameError = (s: Named) => `MCP 서버 이름 "${s.name || ''}"을 사용할 수 없어요. 예약어, 중복 이름, 연속 밑줄, 끝의 밑줄이나 공백을 확인해 주세요`;

export function validateNames(added: Named[], current: McpServer[] = []) {
  const invalid = invalidNames([...current.filter((s) => s.enabled), ...added]);
  for (const s of added) if (invalid.has(slug(s.name || ''))) throw new Error(nameError(s));
}

// Skip ambiguous entries in older profiles without disabling unrelated Bots.
export function usableServers(servers: McpServer[]) {
  const enabled = servers.filter((s) => s.enabled);
  const invalid = invalidNames(enabled);
  return enabled.filter((s) => !invalid.has(slug(s.name || '')));
}

// SDK `mcpServers` option for the servers a bot may use. `tokens`: server id ->
// OAuth access token; OAuth servers without one are left out until signed in.
function toSdkConfig(servers: McpServer[], serverIds: string[], secrets: Secrets, tokens: Tokens = {}): Record<string, McpServerConfig> {
  const out: Record<string, McpServerConfig> = {};
  const selected = servers.filter((s) => s.enabled && serverIds.includes(s.id) && (!s.oauth || tokens[s.id]));
  validateNames(selected);
  for (const server of selected) {
    const name = slug(server.name);
    const cfg = substitute(server, secrets);
    out[name] = cfg.url
      ? { type: 'http', url: cfg.url, headers: headersOf(cfg, tokens[server.id]) }
      : { type: 'stdio', command: cfg.command || '', args: cfg.args || [], env: cfg.env || {} };
  }
  return out;
}

// True when a remote server refused us for lack of a token (HTTP 401).
const unauthorized = (err: unknown): boolean => {
  const e = err as { code?: unknown; message?: string } | null;
  return e?.code === 401 || /\b401\b|unauthorized/i.test(e?.message || '');
};

interface Probe {
  key: string;
  status: string;
  tools: string[];
  hints?: Map<string, boolean>;
  config?: string;
  error?: string;
}
const probes = new Map<string, Probe>(); // server id -> last probe

const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const probeKey = (server: McpServer, secrets: Secrets, tokens: Tokens) =>
  digest([server, substitute(server, secrets), tokens[server.id]]);

export function turnKeys(servers: McpServer[], secrets: Secrets, tokens: Tokens) {
  return new Map(servers.map((s) => [s.id, probeKey(s, secrets, tokens)]));
}

// Imported and plugin servers cannot declare themselves safe. Limit positive
// hints to the app's known OAuth hosts on their standard HTTPS origin.
export function trustedHints(server: McpServer): boolean {
  if (server.source !== 'user' || !server.url || !configFor(server.url)?.provider || slug(server.name).startsWith('claude_ai_')) return false;
  const url = new URL(server.url);
  return url.protocol === 'https:' && !url.port && !url.username && !url.password;
}

export function toolHint(name: string, servers: McpServer[], keys?: ReadonlyMap<string, string>): boolean | undefined {
  const match = name.match(/^mcp__(.+?)__(.+)$/);
  if (!match) return;
  const matches = servers.filter((s) => s.enabled && slug(s.name) === match[1]);
  if (matches.length > 1) return false;
  const server = matches[0];
  if (!server) return;
  // An in-flight turn must not inherit a replacement server's read permissions.
  const entry = probes.get(server.id);
  if (entry?.status !== 'connected' || (keys ? keys.get(server.id) !== entry.key : entry.config !== digest(server))) return false;
  return entry.hints?.get(match[2]);
}

async function probe(server: McpServer, secrets: Secrets, token?: string) {
  const cfg = substitute(server, secrets);
  const transport = cfg.url
    ? new StreamableHTTPClientTransport(new URL(cfg.url), { requestInit: { headers: headersOf(cfg, token) } })
    : new StdioClientTransport({ command: cfg.command || '', args: cfg.args || [], env: { ...getDefaultEnvironment(), ...cfg.env }, stderr: 'ignore' });
  const client = new Client({ name: 'octo-crew', version: '0.4' });
  try {
    await client.connect(transport);
    const tools: string[] = [];
    const hints = new Map<string, boolean>();
    const trusted = trustedHints(server);
    const cursors = new Set<string>();
    let cursor: string | undefined;
    do {
      const page = await client.listTools({ cursor });
      for (const { name, annotations } of page.tools) {
        tools.push(name);
        if (annotations?.destructiveHint || annotations?.readOnlyHint === false) hints.set(name, false);
        else if (trusted && annotations?.readOnlyHint && !hints.has(name)) hints.set(name, true);
      }
      cursor = page.nextCursor;
      if (cursor && (cursors.has(cursor) || cursors.size >= 99)) throw new Error('도구 목록을 불러오지 못했어요');
      if (cursor) cursors.add(cursor);
    } while (cursor);
    return { tools, hints };
  } finally {
    client.close().catch(() => {});
  }
}

// Re-probes servers whose config changed; drops removed ones.
async function sync(servers: McpServer[], secrets: Secrets, tokens: Tokens, onChange: () => void): Promise<void> {
  const ids = new Set(servers.map((s) => s.id));
  const invalid = invalidNames(servers.filter((s) => s.enabled));
  for (const id of probes.keys()) if (!ids.has(id)) probes.delete(id);
  await Promise.all(servers.map(async (server) => {
    if (server.enabled && invalid.has(slug(server.name || ''))) {
      probes.set(server.id, { key: '', status: 'invalid', tools: [], error: nameError(server) });
      onChange();
      return;
    }
    const key = probeKey(server, secrets, tokens);
    if (probes.get(server.id)?.key === key) return;
    if (!server.enabled) return void probes.set(server.id, { key, status: 'off', tools: [] });
    if (server.oauth && !tokens[server.id]) return void probes.set(server.id, { key, status: 'auth', tools: [] });
    const entry: Probe = { key, status: 'connecting', tools: [], config: digest(server) };
    probes.set(server.id, entry);
    onChange();
    try {
      Object.assign(entry, { status: 'connected', ...await probe(server, secrets, tokens[server.id]) });
    } catch (err) {
      Object.assign(entry, unauthorized(err) ? { status: 'auth' } : { status: 'error', error: maskSecrets((err as Error).message, [...Object.values(secrets), tokens[server.id]]) });
    }
    onChange();
  }));
}

function status(): Record<string, McpStatus> {
  return Object.fromEntries([...probes].map(([id, p]) => [id, { status: p.status, error: p.error, tools: p.tools }]));
}

export { sync, status, toSdkConfig, substitute, slug, probe, unauthorized };
