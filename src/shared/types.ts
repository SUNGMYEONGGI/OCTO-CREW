// Shapes shared by the main process and the renderer: what state.json holds,
// what the main process broadcasts, and the preload bridge.
import type { Actions } from '../main/main';
import type { StatePatch } from './state-patch';

// The app's own MCP server; its tools are `${APP_TOOLS}<name>`. Before v0.4.1 it was
// called "characterbot" (store.ts rewrites the old prefix in saved state).
export const APP_SERVER = 'octocrew';
export const APP_TOOLS = `mcp__${APP_SERVER}__`;
export const MAIL_DRAFT = APP_TOOLS + 'mail_draft';
export const MAIL_UNCONFIRMED = 'Mail에 초안이 남아 있을 수 있어요. 다시 시도하기 전에 작성 창과 임시 보관함을 확인해 주세요.';
export const LEGACY_APP_TOOLS = 'mcp__characterbot__';

// Replacing each Korean syllable with "_" would produce the MCP "__" delimiter.
export const mcpSlug = (name: string): string => String(name).normalize().replace(/[^a-zA-Z0-9_-]/gu,
  (ch) => ch.charCodeAt(0) > 127 ? 'u' + ch.codePointAt(0)!.toString(16) : '_');

export type Effect = 'allow' | 'ask' | 'deny';
// routine-bot: a Bot doing work a routine handed it (nobody is watching either).
// event: a routine fired by a webhook, folder change or PR, carrying text from
// outside; event-bot: a Bot that run asked for help.
export type Initiator = 'user' | 'bot' | 'routine' | 'routine-bot' | 'event' | 'event-bot';
// Runs nobody is watching: "ask" fails closed.
export const UNATTENDED: readonly Initiator[] = ['routine', 'routine-bot', 'event', 'event-bot'];
// Runs that started from untrusted outside text.
export const UNTRUSTED: readonly Initiator[] = ['event', 'event-bot'];

export const MEMORY_LIMITS = { count: 500, chars: 2000, batch: 200 } as const;

export interface Memory {
  id: string;
  text: string;
  ts: number;
}

export interface Knowledge {
  id: string;
  name: string;
  bytes: number; // extracted UTF-8 text
  text?: string; // never sent in a renderer snapshot
}

export interface Bot {
  id: string;
  name: string;
  label: string;
  color: string;
  shape: number;
  image?: string | null; // data URL of an AI profile icon (null clears it)
  pixels?: string | null; // a hand-drawn 16×16 body: 256 '0'/'1' (null: the shape's own)
  systemPrompt: string;
  model: string; // '' = default; 'openai:<slug>' runs on Codex
  skillIds: string[];
  serverIds: string[];
  memories: Memory[];
  knowledge?: Knowledge[];
  fromTemplate?: boolean; // keep imported instructions out of the main Bot's team list
  drafts?: boolean; // false: outside-app writes skip the approval card
  fallbackModel?: string; // tried once when the model is out of quota, rate limited or gone
}

export interface LinkPreview {
  title: string;
  description?: string;
  site?: string;
  image?: string;
}

export interface Attachment {
  name: string;
  dataUrl?: string;
  text?: string;
  path?: string; // a file another Bot handed over: relative to the receiver's workspace
  botId?: string; // the receiver whose workspace holds it (opens from the chip)
}

export interface QuestionCard {
  type: 'question';
  question: string;
  options: string[];
  answer?: string;
}
export interface MeetingCard {
  type: 'meeting';
  title: string;
  start?: string;
  end?: string;
  organizer?: string;
  [key: string]: unknown;
  answer?: string;
}
export interface SkillCard {
  type: 'skill';
  name: string;
  description: string;
  body: string;
  saved?: boolean;
}
export interface Chart {
  title: string;
  points: { label: string; value: number }[];
}

export type Card = QuestionCard | MeetingCard | SkillCard | { type: 'chart'; chart: Chart };

export interface ToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

export interface Message {
  id: string;
  role: 'user' | 'assistant' | 'tool';
  ts: number;
  content: string;
  botId?: string;
  // user messages
  attachments?: Attachment[];
  skillId?: string | null;
  voice?: { dataUrl: string; duration: number };
  voiceChat?: boolean;
  routineId?: string;
  routineNotice?: boolean;
  event?: string;
  fromBotId?: string;
  brief?: boolean; // a maker Bot's hidden note that made this Bot say hello
  // assistant messages
  toolCalls?: ToolCall[];
  error?: string;
  modelDown?: boolean; // the error says the model can't be used now (quota, rate limit, retired)
  // tool entries
  toolCallId?: string;
  parent?: string; // a sub-agent's call (never in the chat): the Task call's id
  name?: string;
  args?: Record<string, unknown>;
  effect?: Effect;
  sent?: boolean;
  outcome?: AuditEntry['outcome'];
  card?: Card;
  // every role
  threadOf?: string;
  viaBotId?: string;
  reactions?: string[];
}

export interface Session {
  id: string | null;
  cursor: number;
  skillIds?: string[];
  knowledgeIds?: string[];
  claudeCostUsd?: number; // last cumulative estimate for this session
  engine?: 'claude' | 'codex';
  codexUsage?: Pick<Usage, 'inputTokens' | 'outputTokens'>; // last totals for this thread
}

export interface Task {
  text: string;
  status: 'todo' | 'doing' | 'done';
}

export interface Conv {
  id: string;
  kind: 'dm' | 'group';
  name: string;
  botIds: string[];
  messages: Message[];
  sessions: Record<string, Session>;
  updatedAt: number;
  summary?: { upto: number; text: string; ts: number; excludesSkills?: boolean } | null;
  sectionId?: string;
  pinned?: boolean;
  unread?: boolean;
  hidden?: boolean;
  tasks?: { goal: string; items: Task[]; botId?: string } | null; // track_tasks: the chat's goal and its checklist
}

export interface Section {
  id: string;
  name: string;
  collapsed: boolean;
}

export interface Skill {
  id: string;
  name: string;
  description: string;
  body: string;
  source: string; // 'user', 'template' or a plugin id
  ownerId?: string; // template instructions belong only to the Bot that imported them
  disabled?: boolean;
}

export interface SharedTemplate {
  octocrewTemplate: 1;
  name: string;
  label: string;
  color?: string;
  shape?: number;
  systemPrompt: string;
  model: string;
  skills: Pick<Skill, 'name' | 'description' | 'body'>[];
}

export interface OauthConfig {
  provider?: string;
  clientId?: string;
  clientSecret?: string;
  scope?: string;
  [key: string]: unknown;
}

export interface McpServer {
  id: string;
  name: string;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
  oauth?: OauthConfig;
  enabled: boolean;
  source: string;
}

export interface Plugin {
  id: string;
  name: string;
  description: string;
  version: string;
  path: string;
  enabled: boolean;
}

export type TimeSchedule =
  | { type: 'interval'; minutes: number }
  | { type: 'daily'; time: string }
  | { type: 'weekly'; days: number[]; time: string }
  | { type: 'monthly'; day: number; time: string }
  | { type: 'cron'; expression: string };

export type Schedule = TimeSchedule
  | { type: 'webhook'; key: string }
  | { type: 'file'; path: string }
  | { type: 'github'; repo: string };

export interface Routine {
  id: string;
  convId: string;
  botId: string;
  prompt: string;
  schedule: Schedule;
  enabled: boolean;
  createdAt: number;
  lastRun: number;
  scheduleChangedAt?: number;
  failures: number;
  pending?: string[];
}

export interface Rule {
  id: string;
  effect: Effect;
  tool?: string;
  match?: string;
  botId?: string;
}

export interface ReviewRule {
  id: string;
  when: string;
  effect: Effect;
}

export interface AuditEntry {
  id: string;
  ts: number;
  botId: string;
  convId: string;
  tool: string;
  initiator: Initiator;
  args: unknown;
  effect?: Effect; // an interrupted call may not have reached its permission check
  outcome: 'ok' | 'refused' | 'error' | 'interrupted' | 'unknown';
  output: string;
  callId?: string; // the tool_use id
  parent?: string; // a sub-agent's call: the callId of the Task call that started it
}

export interface Provider {
  id: string;
  kind: 'claude' | 'anthropic' | 'custom';
  name: string;
  baseUrl?: string;
}

export type Language = 'auto' | 'ko' | 'en';

export interface Settings {
  userName: string;
  providers: Provider[];
  provider: string;
  model: string;
  chatgpt: boolean;
  imageModel: string;
  hardwareAcceleration: boolean;
  language: Language;
  theme: 'system' | 'light' | 'dark';
  accent: string;
  spellcheck: boolean;
  linkPreviews: boolean;
  notifications: boolean;
  monthlyLimitUsd: number;
  pauseRoutinesWhenIdle: boolean;
  routineIdleHours: number;
  timezone: string;
  autoReview: boolean;
  reviewRules: ReviewRule[];
  computerAccess: Effect;
  fullAccess: boolean;
  blockAccountWrites: boolean;
  micId: string; // '' = the system default microphone
  updateCheck: boolean; // look for a newer OCTO CREW release on launch and daily
  onboarded: boolean; // first-run setup (accounts, name, team) finished
  mainBotId?: string;
}

export interface Usage {
  turns: number;
  costUsd: number;
  inputTokens: number;
  outputTokens: number;
  bots?: Record<string, Record<string, Omit<Usage, 'bots'>>>; // botId -> model -> totals
}

export interface State {
  settings: Settings;
  bots: Bot[];
  convs: Conv[];
  sections: Section[];
  skills: Skill[];
  templates: (SharedTemplate & { id: string })[];
  mcpServers: McpServer[];
  plugins: Plugin[];
  routines: Routine[];
  routinePause: { id: string; notified: boolean } | null;
  rules: Rule[];
  audit: AuditEntry[];
  usage: Usage;
  apiSpend: Record<string, number>; // local YYYY-MM, API estimates only
}

// ----- what the main process broadcasts -----

export interface Approval {
  id: string;
  once?: boolean;
  convId: string;
  botId: string;
  tool: string;
  args: Record<string, unknown>;
}

export interface Handoff {
  botId: string;
  convId: string;
  state: 'waiting' | 'running' | 'done' | 'error' | 'stopped';
}

export interface BotStatus {
  phase: 'thinking' | 'working';
  subject?: string;
  verb?: string;
  subagents?: number; // sub-agents (Task calls) still working
}

export interface ActiveRun {
  botId: string;
  queue: string[];
  delegates?: string[];
  plans?: Record<string, { done: number; total: number }>; // live Codex counts by Bot, separate from Conv.tasks
  threadOf?: string;
  viaBotId?: string;
  statuses: Record<string, BotStatus>;
  handoffs?: Handoff[];
}

export interface RunRecord {
  convId: string;
  botIds: string[];
  initiator: Initiator;
  start: number;
  end: number;
  ok: boolean;
  stopped: boolean;
  handoffs?: Handoff[];
}

export interface LoginStatus {
  loggedIn?: boolean;
  email?: string;
  plan?: string;
  checking?: boolean;
  error?: string;
}

export interface ModelInfo {
  value: string; // '' = default; 'openai:<slug>' for ChatGPT models
  name: string;
  description?: string;
  id?: string;
}

export interface McpStatus {
  status: string;
  error?: string;
  tools: string[];
}

export interface Broadcast extends State {
  routineInfo: Record<string, { when: string; nextRun: number | null; url: string | null; error: string | null }>;
  runtime: {
    pending: Approval[];
    running: string[];
    active: Record<string, ActiveRun>;
    started: Record<string, number>;
    history: RunRecord[];
  };
  mcpStatus: Record<string, McpStatus>;
  secretNames: string[];
  legacySecrets: 'importing' | 'failed' | null; // secrets from an older app name (PixelBot, CharacterBot) not yet imported
  oauthConnected: string[];
  hasGoogleClient: boolean;
  appUpdate: { version: string; url: string } | null; // a newer release, if one was found
  providerKeys: string[];
  claude: LoginStatus | null;
  chatgpt: LoginStatus | null;
  oauthRedirect: string;
  oauthRelay: string;
  models: ModelInfo[];
}

export interface StreamChunk {
  convId: string;
  msgId: string;
  text: string;
}

// window.desktop, exposed by the preload script.
export interface DesktopApi {
  init(): Promise<boolean>;
  act<K extends keyof Actions>(name: K, ...args: Parameters<Actions[K]>): Promise<Awaited<ReturnType<Actions[K]>>>;
  onState(fn: (state: Broadcast) => void): void;
  onPatch(fn: (patch: StatePatch) => void): void;
  onStream(fn: (chunk: StreamChunk) => void): void;
}

declare global {
  interface Window {
    desktop: DesktopApi;
    // Set by the renderer's app.ts for the other views (and for debugging).
    app: { select: (convId: string) => void; getState: () => Broadcast | null };
  }
}
