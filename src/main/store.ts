import fs from 'node:fs';
import path from 'node:path';
import { APP_TOOLS, LEGACY_APP_TOOLS, type Bot, type Conv, type State } from '../shared/types';

// The OCTO CREW colors first: Octo, Drop, Fold, Gem.
const COLORS = ['#8766e7', '#59b1ed', '#f6ac80', '#b4d85f', '#ef3b4b', '#20b15a', '#2f7cf6'];
const id = (prefix: string): string => `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

function newBot(name: string, index: number): Bot {
  return {
    id: id('bot'),
    name,
    label: '',
    color: COLORS[index % COLORS.length],
    shape: index % 4,
    systemPrompt: `You are ${name}, a helpful agent. Answer in the user's language.`,
    model: '',
    skillIds: [],
    serverIds: [],
    memories: [],
  };
}

function newConv(kind: Conv['kind'], botIds: string[], name = ''): Conv {
  return { id: id('conv'), kind, name, botIds, messages: [], sessions: {}, updatedAt: Date.now() };
}

function defaultState(): State {
  const bot = newBot('Octo', 0);
  return {
    settings: {
      userName: '나',
      providers: [{ id: 'claude', kind: 'claude', name: 'Claude' }],
      provider: 'claude',
      model: '',
      chatgpt: false, // ChatGPT subscription added (image generation)
      imageModel: 'auto',
      hardwareAcceleration: true,
      language: 'auto',
      theme: 'system',
      accent: 'bot',
      spellcheck: true,
      linkPreviews: false,
      notifications: true,
      monthlyLimitUsd: 0,
      pauseRoutinesWhenIdle: false,
      routineIdleHours: 24,
      timezone: 'auto',
      autoReview: true,
      reviewRules: [],
      computerAccess: 'ask',
      fullAccess: true,
      blockAccountWrites: true,
      micId: '',
      updateCheck: true,
      onboarded: false,
    },
    bots: [bot],
    sections: [],
    convs: [newConv('dm', [bot.id])],
    skills: [],
    templates: [],
    mcpServers: [],
    plugins: [],
    routines: [],
    routinePause: null,
    rules: [],
    audit: [],
    usage: { turns: 0, costUsd: 0, inputTokens: 0, outputTokens: 0 },
    apiSpend: {},
  };
}

// Fills in fields added after a state file was written, and converts the
// first version's `{ agents: [...] }` layout.
// The file is untyped JSON from any past version.
function migrate(raw: any): State {
  const defaults = defaultState();
  const state = { ...defaults, ...raw, settings: { ...defaults.settings, ...raw.settings }, usage: { ...defaults.usage, ...raw.usage } };
  delete state.settings.baseUrl;
  delete state.settings.auth;
  // Installs from before first-run setup existed are already set up.
  if (raw.settings && raw.settings.onboarded === undefined) state.settings.onboarded = true;
  if (raw.agents && !raw.bots) {
    state.bots = raw.agents.map(({ messages: _, ...a }: any) => ({ ...newBot(a.name, 0), ...a }));
    state.convs = raw.agents.map((a: any) => ({ ...newConv('dm', [a.id]), messages: a.messages.map((m: any) => ({ id: id('msg'), ts: Date.now(), ...m, botId: m.role === 'assistant' ? a.id : undefined })) }));
    delete state.agents;
  }
  return state;
}

function load(file: string): State {
  return readStateFile(file)?.state ?? defaultState();
}

export function readProfile(dir: string) {
  for (const name of ['state.json', 'agents.json']) {
    const saved = readStateFile(path.join(dir, name));
    if (saved) return { name, ...saved };
  }
}

function readStateFile(file: string) {
  // A crash on the first save can leave the only history in the temporary file.
  const source = fs.lstatSync(file, { throwIfNoEntry: false }) ? file : file + '.tmp';
  if (source !== file) {
    const tmp = fs.lstatSync(source, { throwIfNoEntry: false });
    if (!tmp) return;
    if (!tmp.isFile() || tmp.nlink !== 1) throw Object.assign(new Error('Invalid temporary file'), { path: source });
  }
  const text = fs.readFileSync(source, 'utf8');
  let state: State;
  try {
    state = parseState(text, source !== file);
  } catch {
    throw Object.assign(new Error('Invalid history'), { path: source });
  }
  if (source !== file) {
    fs.chmodSync(source, 0o600);
    fs.renameSync(source, file);
  }
  return { text, state };
}

function parseState(text: string, recovering: boolean): State {
  const raw = JSON.parse(text);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Invalid state file');
  if (recovering && !Array.isArray(raw.agents) && !(Array.isArray(raw.bots) && Array.isArray(raw.convs))) throw new Error('Incomplete history');
  const state = migrate(raw);
  if (!Array.isArray(state.bots) || !Array.isArray(state.audit) || !Array.isArray(state.convs)
    || state.convs.some((c) => !Array.isArray(c?.messages))) throw new Error('Invalid chat history');
  // v0.4.1 renamed the tools. Messages and tool arguments can quote the old names.
  if (text.includes(LEGACY_APP_TOOLS)) {
    const rename = (name: string) => name.startsWith(LEGACY_APP_TOOLS) ? APP_TOOLS + name.slice(LEGACY_APP_TOOLS.length) : name;
    for (const rule of state.rules) if (rule.tool) rule.tool = rename(rule.tool);
    for (const entry of state.audit) entry.tool = rename(entry.tool);
    for (const conv of state.convs) for (const msg of conv.messages) {
      if (msg.role === 'tool' && msg.name) msg.name = rename(msg.name);
      for (const call of msg.toolCalls || []) call.name = rename(call.name);
    }
  }
  return state;
}

function save(file: string, state: State): void {
  writeStateFile(file, JSON.stringify(state));
}

export function writeStateFile(file: string, text: string): void {
  // Write to a temp file first so a crash mid-write can't corrupt history.
  // Owner-only: it holds every conversation and what the Bots read.
  const tmp = file + '.tmp';
  if (fs.lstatSync(tmp, { throwIfNoEntry: false })) fs.unlinkSync(tmp);
  fs.writeFileSync(tmp, text, { mode: 0o600, flag: 'wx' });
  fs.renameSync(tmp, file);
}

export { id, newBot, newConv, defaultState, load, save, COLORS };
