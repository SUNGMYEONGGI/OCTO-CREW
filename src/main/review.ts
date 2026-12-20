import { createHash } from 'node:crypto';
import { APP_TOOLS, MAIL_DRAFT, type Effect, type ReviewRule, type State } from '../shared/types';
import type { GateResult } from './agent';
import * as gateway from './gateway';
import type { Call, Decision, Where } from './gateway';
import { slug, toolHint } from './mcp';
import { id } from './store';

interface Context {
  state: State;
  where?: Where;
  servers?: State['mcpServers'];
  turnKeys?: ReadonlyMap<string, string>;
  judge: (rules: ReviewRule[]) => Promise<number[]>;
  skipDraft?: () => boolean;
  signal?: AbortSignal;
}

type Answer = { decision: 'allow' | 'deny' | 'always'; args?: Record<string, unknown>; reason?: string };
const CONFIG_TOOLS = new Set([APP_TOOLS + 'update_bot', APP_TOOLS + 'schedule_routine']);
const external = (call: Call) => call.name.startsWith('mcp__') && !call.name.startsWith(APP_TOOLS);
const CACHE_LIMIT = 500;
let cache = new Map<string, Effect | null>();

const grants = new Map<string, { convId: string; eventId: string; serverId: string; response: string; until: number }>();
const calendar = (s: State['mcpServers'][number]) => s.enabled && s.source === 'user' && s.url === 'https://calendarmcp.googleapis.com/mcp/v1';

export function setMeetingReply(state: State, botId: string, convId: string, eventId: unknown, choice: 'accept' | 'decline' | 'later') {
  grants.delete(botId);
  if (state.settings.blockAccountWrites !== false || (choice !== 'accept' && choice !== 'decline') || typeof eventId !== 'string' || !eventId.trim()) return;
  const calendars = state.mcpServers.filter(calendar);
  if (calendars.length !== 1) return;
  const response = choice === 'accept' ? 'accepted' : 'declined';
  grants.set(botId, { convId, eventId, serverId: calendars[0].id, response, until: Date.now() + 5 * 60_000 });
}

export function useMeetingReply(botId: string, convId: string, call: Call, servers: State['mcpServers']) {
  const grant = grants.get(botId);
  if (!grant || grant.convId !== convId || Date.now() >= grant.until) return false;
  const matches = servers.filter((s) => `mcp__${slug(s.name)}__respond_to_event` === call.name);
  if (matches.length !== 1 || matches[0].id !== grant.serverId || !calendar(matches[0])) return false;
  // Comments, alternate calendars and notification options need their own approval.
  const { eventId, responseStatus, calendarId = 'primary', ...extra } = call.args;
  if (eventId !== grant.eventId || responseStatus !== grant.response || calendarId !== 'primary' || Object.keys(extra).length) return false;
  return grants.delete(botId);
}

export function clearReviewCache() {
  // Replacing the map also invalidates model calls still in flight.
  cache = new Map();
}

// Mail is a local app tool but can save a draft to the user's account.
export function mailPolicy(call: Call, state: State): Decision {
  if (state.settings.blockAccountWrites !== false) return { effect: 'deny', reason: '계정 앱 쓰기 차단이 켜져 있어요. 초안을 채팅에 표시해 주세요' };
  const rule = gateway.decide(call, state.rules);
  return rule.effect === 'deny' ? rule : gateway.finalize('ask', null, call);
}

function blocked(call: Call, { state, servers = state.mcpServers, turnKeys }: Context): Decision | undefined {
  const { settings } = state;
  if (gateway.untrustedShell(call)) return gateway.finalize('ask', null, call);
  if (call.name === 'Bash' && settings.computerAccess === 'deny') return { effect: 'deny', reason: '이 컴퓨터에서 명령 실행을 허용하지 않았어요' };
  if (settings.blockAccountWrites === false) return;
  if (!external(call) && call.name !== 'Bash') return;
  const accounts = servers.filter((s) => s.url || Object.keys(s.env || {}).length || Object.keys(s.headers || {}).length
    || (s.args || []).some(gateway.tokenArg)).map((s) => slug(s.name));
  if (gateway.accountWrite(call.name, accounts, toolHint(call.name, servers, turnKeys)) || (call.name === 'Bash' && gateway.accountWriteCommand(String(call.args.command ?? '')))) {
    return { effect: 'deny', reason: '사용자 계정과 연동된 앱(Slack, Gmail, 캘린더 등)에 쓰는 작업은 막혀 있습니다. 보내려던 내용은 채팅에 초안으로 보여주세요.' };
  }
}

export async function review(call: Call, ctx: Context): Promise<Decision> {
  const { state, where, judge, skipDraft } = ctx;
  if (call.name === MAIL_DRAFT) return mailPolicy(call, state);
  const stop = blocked(call, ctx);
  if (stop) return stop;

  const sensitive = gateway.sensitive(call, where);
  if (sensitive || CONFIG_TOOLS.has(call.name)) {
    // A blanket allow is insufficient for credentials. A matching deny still wins.
    const rules = sensitive ? state.rules.filter((r) => r.effect !== 'allow' || r.match) : state.rules;
    const ruled = gateway.decide(call, rules);
    if (ruled.rule) return ruled;
    const asked = gateway.finalize('ask', null, call);
    return { ...asked, reason: asked.reason || (sensitive ? '비밀번호, 키, 브라우저 데이터처럼 민감한 위치에 접근하려고 해요' : 'Bot 설정을 바꾸거나 루틴을 만드는 작업은 확인이 필요해요') };
  }

  const s = state.settings;
  if (!s.autoReview) return { effect: 'allow' };
  const overrides: Record<string, Effect> = { Bash: s.computerAccess };
  if (gateway.writesOutside(call, where)) overrides[call.name] = 'ask';
  if (external(call)) overrides[call.name] = gateway.isRead(call.name, toolHint(call.name, ctx.servers ?? state.mcpServers, ctx.turnKeys)) ? 'allow' : 'ask';
  const base = gateway.decide(call, state.rules, overrides);
  if (base.rule || call.name.startsWith(APP_TOOLS)) return base;

  const rules = s.reviewRules;
  if (rules.length) {
    // Both kinds of rules can change in place while the judge is running.
    const policy = () => JSON.stringify([state.rules, s.reviewRules, s.autoReview, s.computerAccess, s.blockAccountWrites]);
    const before = policy();
    const key = createHash('sha256').update(before).update(JSON.stringify([call.name, call.args])).digest('hex');
    let effect = cache.get(key);
    if (effect === undefined) {
      const pending = cache;
      try {
        const matches = await judge(rules);
        if (ctx.signal?.aborted || pending !== cache || policy() !== before) return gateway.finalize('ask', null, call);
        effect = gateway.combine(matches.map((i) => rules[i].effect));
      } catch {
        return gateway.finalize('ask', null, call);
      }
      if (cache.size >= CACHE_LIMIT && !cache.has(key)) cache.delete(cache.keys().next().value!);
      cache.set(key, effect);
    }
    if (effect) return gateway.finalize(effect, null, call);
  }
  // A meeting grant or disabled drafts can only skip the default draft card.
  if (base.effect === 'ask' && external(call) && skipDraft?.()) return { effect: 'allow' };
  return base;
}

export async function authorize(call: Call, ctx: Context, ask: () => Promise<Answer>): Promise<GateResult> {
  const decision = await review(call, ctx);
  if (decision.effect === 'deny' || ctx.signal?.aborted) return { effect: 'deny', reason: decision.reason };
  const answer = decision.effect === 'ask' ? await ask() : undefined;
  if (call.name === MAIL_DRAFT) {
    if (ctx.signal?.aborted || answer?.decision !== 'allow') return { effect: 'deny', reason: answer?.reason };
    const policy = mailPolicy(call, ctx.state);
    return policy.effect === 'deny' ? policy : { effect: 'allow' };
  }
  if (ctx.signal?.aborted || (answer && answer.decision !== 'allow' && answer.decision !== 'always')) return { effect: 'deny' };

  // A setting or explicit deny may have changed while the model or user was deciding.
  const updatedInput = answer && external(call) ? answer.args || call.args : undefined;
  const final = updatedInput ? { ...call, args: updatedInput } : call;
  const stop = blocked(final, ctx);
  if (stop) return stop;
  const ruled = gateway.decide(final, ctx.state.rules);
  if (ruled.rule?.effect === 'deny') return ruled;
  if (answer?.decision === 'always' && !gateway.sensitive(final, ctx.where)) {
    ctx.state.rules.push({ id: id('rule'), effect: 'allow', tool: call.name, botId: call.botId });
  }
  return { effect: 'allow', updatedInput };
}
