// Event triggers for routines: a local webhook, a watched folder, or a GitHub
// repo's pull requests (polled read-only through the gh CLI).
// fire(routine, eventText) runs the routine with what happened.
import fs from 'node:fs';
import http from 'node:http';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import type { Routine } from '../shared/types';
import { isEvent } from '../shared/schedule';

type Fire = (routine: Routine, event: string) => void;
interface Watch {
  path: string;
  files: Set<string>;
  timer: NodeJS.Timeout | undefined;
  watcher?: fs.FSWatcher;
  error?: string;
}
interface GithubPoll {
  repo: string;
  seen: Map<number, string> | null;
  last: number;
  error?: string;
  polling?: boolean;
}
interface Pr {
  number: number;
  title: string;
  updatedAt: string;
  url: string;
  author?: { login?: string };
}

const PORT = 47819; // webhooks: POST http://127.0.0.1:47819/hook/<key> with Authorization: Bearer <token>
const MAX_BODY = 64 * 1024;
const DEBOUNCE_MS = 5000;
const GITHUB_POLL_MS = 5 * 60_000;

let server: http.Server | null = null;
let port = PORT; // the port actually bound (tests pass 0 for a free one)
let listening: Promise<boolean> = Promise.resolve(false);
const byKey = new Map<string, { routine: Routine }>(); // one registration per live webhook
let tokens: Record<string, string> = {}; // routine id -> bearer token (kept in secrets.bin, never in the URL)
const watchers = new Map<string, Watch>(); // routine id -> watched folder
const github = new Map<string, GithubPoll>(); // routine id -> PR snapshot

const webhookUrl = (key: string): string => `http://127.0.0.1:${port}/hook/${key}`;

function startServer(fire: Fire, want: number, onChange?: () => void) {
  const srv = http.createServer((req, res) => {
    const key = req.url?.match(/^\/hook\/([\w-]+)$/)?.[1] || '';
    const entry = req.method === 'POST' && byKey.get(key);
    if (!entry) return void res.writeHead(404).end();
    const { routine } = entry;
    // The URL is shown in chat and given to the model; the token isn't. A header
    // also keeps web pages out: setting it forces a CORS preflight we never answer.
    if (!authorized(req.headers.authorization, tokens[routine.id])) return void res.writeHead(401, { 'WWW-Authenticate': 'Bearer' }).end();
    const chunks: Buffer[] = [];
    let total = 0;
    let rejected = false;
    let aborted = false;
    req.on('aborted', () => { aborted = true; });
    req.on('error', () => { aborted = true; });
    req.on('data', (chunk: Buffer | string) => {
      if (rejected || aborted) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.length;
      if (total > MAX_BODY) {
        rejected = true;
        chunks.length = 0;
        res.writeHead(413).end('Payload Too Large');
        return;
      }
      chunks.push(buf);
    });
    req.on('end', () => {
      if (rejected || aborted || !req.complete) return;
      if (byKey.get(key) !== entry || !authorized(req.headers.authorization, tokens[routine.id])) return void res.writeHead(409).end();
      const body = Buffer.concat(chunks, total).toString('utf8');
      res.writeHead(202).end('ok');
      fire(routine, `웹훅 요청 (${req.headers['content-type'] || 'text'}):\n${body.slice(0, 8000) || '(본문 없음)'}`);
    });
  });
  srv.headersTimeout = 10_000;
  srv.requestTimeout = 30_000;
  server = srv;
  // Resolves false when the port is taken: webhooks just stay off.
  listening = new Promise((resolve) => {
    srv.on('error', () => { if (server === srv) server = null; onChange?.(); resolve(false); });
    srv.listen(want, '127.0.0.1', () => {
      port = (srv.address() as { port: number }).port;
      onChange?.();
      resolve(true);
    });
  });
}

function authorized(header: string | undefined, token: string | undefined): boolean {
  const given = Buffer.from(header?.match(/^Bearer\s+(\S+)$/i)?.[1] || '');
  const want = Buffer.from(token || '');
  return want.length > 0 && given.length === want.length && crypto.timingSafeEqual(given, want);
}

function watchFolder(routine: Routine, path: string, fire: Fire, onChange?: () => void): Watch {
  const entry: Watch = { path, files: new Set(), timer: undefined };
  try {
    entry.watcher = fs.watch(entry.path, { recursive: true }, (_type, file) => {
      if (watchers.get(routine.id) !== entry || !file || file.split('/').some((p) => p.startsWith('.'))) return;
      entry.files.add(file);
      clearTimeout(entry.timer);
      entry.timer = setTimeout(() => {
        if (watchers.get(routine.id) !== entry) return;
        const files = [...entry.files];
        entry.files.clear();
        fire(routine, `폴더 ${entry.path}에서 바뀐 파일 ${files.length}개:\n${files.slice(0, 50).map((f) => `- ${f}`).join('\n')}`);
      }, DEBOUNCE_MS);
    });
    entry.watcher.on?.('error', (err: Error) => {
      if (watchers.get(routine.id) !== entry) return;
      entry.error = err.message;
      onChange?.();
    });
  } catch (err) {
    entry.error = (err as Error).message;
  }
  return entry;
}

const ghPrs = (repo: string) => new Promise<Pr[]>((resolve, reject) => {
  execFile('gh', ['pr', 'list', '-R', repo, '--state', 'open', '--limit', '50', '--json', 'number,title,updatedAt,url,author'], { timeout: 30_000 }, (err, out, stderr) => {
    if (err) {
      reject(new Error((stderr || err.message).trim().split('\n').pop() || err.message));
      return;
    }
    try {
      resolve(JSON.parse(out));
    } catch {
      reject(new Error('GitHub PR 응답을 해석하지 못했어요'));
    }
  });
});

async function pollGithub(routine: Routine, entry: GithubPoll, fire: Fire, onChange?: () => void) {
  if (entry.polling) return;
  entry.polling = true;
  entry.last = Date.now();
  try {
    const prs = await ghPrs(entry.repo);
    if (github.get(routine.id) !== entry) return;
    if (entry.error) {
      entry.error = undefined;
      onChange?.();
    }
    const seen = entry.seen;
    const changed = seen ? prs.filter((p) => seen.get(p.number) !== p.updatedAt) : [];
    entry.seen = new Map(prs.map((p) => [p.number, p.updatedAt])); // first poll only records a baseline
    if (changed.length) fire(routine, `${entry.repo}의 새로 열리거나 업데이트된 PR ${changed.length}개:\n${changed.map((p) => `- #${p.number} ${p.title} (${p.author?.login || ''}) ${p.url}`).join('\n')}`);
  } catch (err) {
    if (github.get(routine.id) !== entry) return;
    entry.error = String((err as Error)?.message || 'GitHub PR 조회 실패').trim().split('\n')[0].slice(0, 160);
    onChange?.();
  } finally {
    entry.polling = false;
  }
}

// Brings servers and watchers in line with the enabled event routines.
function sync(routines: Routine[], fire: Fire, webhookTokens: Record<string, string> = {}, want = PORT, onChange?: () => void): void {
  tokens = webhookTokens;
  const live = routines.filter((r) => r.enabled && isEvent(r.schedule));
  for (const [key, entry] of byKey) if (!live.includes(entry.routine)) byKey.delete(key);
  for (const r of live) if (r.schedule.type === 'webhook' && !byKey.has(r.schedule.key)) byKey.set(r.schedule.key, { routine: r });
  if (byKey.size && !server) startServer(fire, want, onChange);
  for (const [id, w] of watchers) {
    if (!live.some((r) => r.id === id && r.schedule.type === 'file' && r.schedule.path === w.path)) { w.watcher?.close(); clearTimeout(w.timer); watchers.delete(id); }
  }
  for (const r of live) if (r.schedule.type === 'file' && !watchers.has(r.id)) watchers.set(r.id, watchFolder(r, r.schedule.path, fire, onChange));
  for (const id of github.keys()) if (!live.some((r) => r.id === id)) github.delete(id);
  for (const r of live) {
    if (r.schedule.type !== 'github') continue;
    let entry = github.get(r.id);
    if (!entry || entry.repo !== r.schedule.repo) github.set(r.id, (entry = { repo: r.schedule.repo, seen: null, last: 0 }));
    if (Date.now() - entry.last >= GITHUB_POLL_MS) void pollGithub(r, entry, fire, onChange);
  }
}

const status = (routine: Routine): string | null => (
  routine.schedule.type === 'file' ? watchers.get(routine.id)?.error ?? null
  : routine.schedule.type === 'github' ? github.get(routine.id)?.error ?? null
  : routine.schedule.type === 'webhook' && !server ? '웹훅 서버를 열 수 없어요'
  : null
);

// Closes the webhook server and watchers (tests, quitting).
function stop(): void {
  server?.close();
  server = null;
  for (const w of watchers.values()) { w.watcher?.close(); clearTimeout(w.timer); }
  watchers.clear();
  byKey.clear();
  github.clear();
  tokens = {};
}

const ready = (): Promise<boolean> => listening;

export { sync, stop, ready, webhookUrl, status, authorized, PORT, MAX_BODY };
