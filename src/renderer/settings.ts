// Settings modal: a left nav and grouped cards.
import type { Actions } from '../main/main';
import { APP_TOOLS, UNATTENDED } from '../shared/types';
import type { Broadcast, Effect, Provider, Settings, Skill, Usage } from '../shared/types';
import { t, type MessageKey } from './i18n';
import { h, fill, $, act, icon, editing, openModal, closeModal, userAvatar, toggle, avatar, popover, toast, modelName, modelOptions, outcomeLabel, dialog, skillDetail, type Child } from './ui';
import { monthlyBudget } from '../shared/budget';
import { isEvent } from '../shared/schedule';
import { openRoutine, resumeButton, routineWhen } from './routines';
import { LOGOS } from './logos';

type Tab = 'general' | 'computer' | 'usage' | 'update' | 'skills' | 'routines' | 'activity';
type PlanUsage = Awaited<ReturnType<Actions['getUsage']>> | { error: true; available?: undefined; plan?: undefined; fiveHour?: undefined; sevenDay?: undefined; chatgpt?: undefined };
// A provider row; ChatGPT shows here too although it is not a chat provider.
type ProviderView = { id?: string; kind: Provider['kind'] | 'chatgpt'; name?: string; baseUrl?: string };
type ModelItem = { value: string; label: string };
type ModelGroup = { name: string; logo: Child; items: ModelItem[] };

export const SETTINGS_TABS: [Tab, MessageKey, string, boolean?][] = [
  ['general', 'settings.tab.general', 'gear'],
  ['computer', 'settings.tab.computer', 'monitor'],
  ['usage', 'settings.tab.usage', 'chart'],
  ['update', 'settings.tab.update', 'update'],
  ['skills', 'settings.tab.skills', 'sparkle'],
  ['routines', 'settings.tab.routines', 'clock'],
  ['activity', 'settings.tab.activity', 'list', true],
];

let S: Broadcast;
let tab: Tab | null = null; // null while closed
let editingSkill: Partial<Skill> | null = null;
let providerForm: 'anthropic' | 'custom' | null = null; // kind of API provider being added
let usage: PlanUsage | null = null; // last fetched plan usage
let host: ReturnType<Actions['hostInfo']> | null = null;
let latestSdk: string | null = null;

export function openSettings(which: Tab = 'general'): void {
  // Open first: replacing an open settings modal runs its close callback (tab = null).
  openModal(h('div', { class: 'modal settings' },
    h('button', { class: 'close', onclick: closeModal }, icon('close', 20)),
    h('nav'),
    h('div', { class: 'content' })), () => { tab = null; });
  tab = which;
  editingSkill = null;
  providerForm = null;
  if (!host) act('hostInfo').then((info) => { host = info ?? null; draw(false); });
  draw(true);
}

export function renderSettings(state: Broadcast): void {
  S = state;
  if (tab && $('#overlay .settings')) draw(false);
}

export const planUsage = () => usage;
export function refreshUsage(onDone?: () => void): void {
  act('getUsage').then((u) => { usage = u || { error: true }; onDone?.(); if (tab) draw(false); });
}

function draw(force: boolean): void {
  const content = $('#overlay .settings .content');
  if (!content) return;
  fill($('#overlay .settings nav'), ...SETTINGS_TABS.filter(([k, , , hidden]) => !hidden || k === tab).map(([k, key, ic]) =>
    h('button', { class: tab === k ? 'active' : '', onclick: () => { tab = k; editingSkill = null; providerForm = null; draw(true); } }, icon(ic, 17), t(key))));
  if (!force && editing(content)) return;
  const scroll = content.scrollTop;
  if (!tab) return;
  const tabKey = SETTINGS_TABS.find(([k]) => k === tab)?.[1];
  fill(content, h('h2', {}, tabKey ? t(tabKey) : ''), ...VIEWS[tab]());
  if (!force) content.scrollTop = scroll;
}

function skillSource(s: Skill): string {
  if (s.source === 'user') return t('settings.skillSourceUser');
  if (s.source === 'template') return t('settings.skillSourceTemplate');
  return t('settings.skillSourcePlugin', { name: S.plugins.find((p) => p.id === s.source)?.name || t('settings.unknown') });
}

const row = (label: string, control: Child, desc: string | null = null) => h('div', { class: 'srow' }, h('div', { class: 'grow' }, h('div', { class: 'label' }, label), desc ? h('div', { class: 'desc' }, desc) : null), control);
// Microphones, filled in after the settings page draws (device labels need
// microphone permission; without it they show as numbers).
function micSelect(): HTMLElement {
  const el = select(S.settings.micId, [['', t('settings.micDefault')]], (v) => set({ micId: v }));
  navigator.mediaDevices?.enumerateDevices().then((all) => {
    const mics = all.filter((d) => d.kind === 'audioinput' && d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications');
    const known = mics.some((d) => d.deviceId === S.settings.micId);
    fill(el, ...[['', t('settings.micDefault')], ...mics.map((d, i) => [d.deviceId, d.label || t('settings.micN', { n: i + 1 })]),
      ...(S.settings.micId && !known ? [[S.settings.micId, t('settings.micMissing')]] : [])]
      .map(([v, label]) => h('option', { value: v, selected: v === S.settings.micId ? true : null }, label)));
  }).catch(() => {});
  return el;
}

const select = <T extends string>(value: T, options: [T, string][], onchange: (v: T) => void) => h('select', { class: 'select', onchange: (e) => onchange(e.target.value as T) },
  options.map(([v, l]) => h('option', { value: v, selected: value === v ? true : null }, l)));
const set = (patch: Partial<Settings>) => act('updateSettings', patch);
const link = (href: string, label: string) => h('a', { class: 'btn soft', href, target: '_blank' }, label, icon('external', 14));
// Which bot spent what, one row per bot and model, busiest first.
function perBot(u: Usage, tokens: (n: number) => string): Child {
  const rows = Object.entries(u.bots || {}).flatMap(([botId, byModel]) => Object.entries(byModel).map(([model, usageRow]) => ({ bot: S.bots.find((b) => b.id === botId), model, t: usageRow })))
    .filter((r) => r.bot).sort((a, b) => b.t.inputTokens + b.t.outputTokens - (a.t.inputTokens + a.t.outputTokens));
  if (!rows.length) return null;
  return h('div', { class: 'group ucard' }, h('div', { class: 'uhead' }, t('settings.perBotUsage')),
    rows.map(({ bot, model, t: usageRow }) => h('div', { class: 'row', style: 'padding:6px 2px' }, avatar(bot, 22),
      h('span', { class: 'grow' }, bot?.name, h('span', { class: 'muted' }, ` · ${model === 'default' ? t('share.defaultModel') : modelName(S.models, model)}`)),
      h('span', { class: 'muted small' }, t('settings.turnsTokens', { turns: usageRow.turns.toLocaleString(), input: tokens(usageRow.inputTokens), output: tokens(usageRow.outputTokens) })))));
}

const cap = (s: string | null | undefined) => (s ? s[0].toUpperCase() + s.slice(1) : '');

const TIMEZONES = ['auto', 'Asia/Seoul', 'Asia/Tokyo', 'America/Los_Angeles', 'America/New_York', 'Europe/London', 'UTC'];

// ---------- providers (Aside-style "Models" list) ----------

const providerLogo = (p: ProviderView) => {
  if (p.kind === 'chatgpt') return h('span', { class: 'prov-logo' }, icon('openai', 22));
  const src = LOGOS[p.kind === 'claude' ? 'claude' : p.kind === 'anthropic' ? 'anthropic' : ''];
  return h('span', { class: 'prov-logo' }, src ? h('img', { src, width: 24, height: 24, alt: '' }) : icon('cpu', 22));
};

function providerSub(p: ProviderView): string {
  if (p.kind === 'chatgpt') {
    const c = S.chatgpt || { checking: true };
    if (c.checking) return t('settings.subChecking');
    return c.loggedIn ? `Subscription · ${c.email}${c.plan ? ` · ${cap(c.plan)}` : ''}` : t('settings.subLoginNeeded');
  }
  if (p.kind === 'claude') {
    const c = S.claude || { checking: true };
    if (c.checking) return t('settings.subChecking');
    return c.loggedIn ? `Subscription · ${c.email}${c.plan ? ` · ${cap(c.plan)}` : ''}` : t('settings.subLoginNeeded');
  }
  const where = p.baseUrl ? ` · ${new URL(p.baseUrl).host}` : '';
  return `API${where}${p.id && S.providerKeys.includes(p.id) ? '' : t('settings.apiNoKey')}`;
}

async function useProvider(p: ProviderView): Promise<void> {
  if (p.kind === 'claude' && !S.claude?.loggedIn) {
    toast(t('settings.claudeLoginToast'));
    if ((await act('connectClaude')) !== undefined) toast(t('settings.claudeConnectedToast'));
    return;
  }
  if (p.id) act('setProvider', p.id);
}

function providerRow(p: Provider): HTMLElement {
  const active = S.settings.provider === p.id;
  const checking = p.kind === 'claude' && S.claude?.checking;
  const more: HTMLElement = h('button', { class: 'x', title: t('settings.more'), onclick: (e) => { e.stopPropagation(); popover(more, [
    { icon: 'check', label: t('settings.useAsDefault'), onclick: () => useProvider(p) },
    ...(p.kind === 'claude' ? [
      { icon: 'update', label: t('settings.recheckConnection'), onclick: () => act('refreshClaude') },
      S.claude?.loggedIn ? { icon: 'logout', label: t('settings.logoutFromClaude'), onclick: confirmLogout } : { icon: 'user', label: t('settings.login'), onclick: () => useProvider(p) },
    ] : [{ icon: 'close', label: t('settings.disconnect'), class: 'danger', onclick: () => act('removeProvider', p.id) }]),
  ]); } }, icon('more', 18));
  return h('div', { class: 'srow prov', onclick: () => useProvider(p) },
    providerLogo(p),
    h('div', { class: 'grow' }, h('div', { class: 'label' }, p.name), h('div', { class: 'desc' }, providerSub(p))),
    h('span', { class: `ring${checking ? ' spin' : active ? ' on' : ''}`, title: active ? t('settings.active') : t('settings.useProvider') }),
    more);
}

const CHATGPT: ProviderView = { id: 'chatgpt', kind: 'chatgpt', name: 'ChatGPT' };

async function connectChatgpt() {
  if (!S.chatgpt?.loggedIn) toast(t('settings.chatgptLoginToast'));
  if ((await act('connectChatgpt')) !== undefined || S.chatgpt?.loggedIn) toast(t('settings.chatgptConnectedToast'));
}

// ChatGPT only generates images, so its ring shows the login rather than the chat provider.
function chatgptRow() {
  const c = S.chatgpt || {};
  const more: HTMLElement = h('button', { class: 'x', title: t('settings.more'), onclick: (e) => { e.stopPropagation(); popover(more, [
    { icon: 'update', label: t('settings.recheckConnection'), onclick: () => act('refreshChatgpt') },
    c.loggedIn ? { icon: 'logout', label: t('settings.logoutFromChatgpt'), onclick: () => act('logoutChatgpt') } : { icon: 'user', label: t('settings.login'), onclick: connectChatgpt },
    { icon: 'close', label: t('settings.disconnect'), class: 'danger', onclick: () => act('removeChatgpt') },
  ]); } }, icon('more', 18));
  return h('div', { class: 'srow prov', onclick: () => { if (!c.loggedIn) connectChatgpt(); } },
    providerLogo(CHATGPT),
    h('div', { class: 'grow' }, h('div', { class: 'label' }, 'ChatGPT'), h('div', { class: 'desc' }, providerSub(CHATGPT))),
    h('span', { class: `ring${c.checking ? ' spin' : c.loggedIn ? ' on' : ''}`, title: c.loggedIn ? t('settings.connectedImageGen') : t('settings.login') }),
    more);
}

// Aside-style model menu: search, providers that open a submenu of their models, then extras.
// groups: [{ name, logo, items: [{ value, label }] }]; extras: [{ value, label }].
function modelMenu(anchor: Element, groups: ModelGroup[], extras: ModelItem[], value: string, onPick: (v: string) => void): void {
  document.querySelectorAll('.popover').forEach((x) => x.remove());
  const menu = h('div', { class: 'popover menu picker-menu' });
  const field = h('input', { placeholder: t('settings.modelSearch'), oninput: () => draw() });
  const list = h('div', {});
  let sub: HTMLElement | null = null;
  const close = () => { menu.remove(); sub?.remove(); document.removeEventListener('mousedown', outside, true); };
  const outside = (e: MouseEvent) => { const n = e.target as Node; if (!menu.contains(n) && !sub?.contains(n)) close(); };
  const pick = (v: string) => { close(); onPick(v); };
  const item = (it: ModelItem) => h('button', { onclick: () => pick(it.value) }, h('span', { class: 'grow ellipsis' }, it.label), it.value === value ? icon('check', 16) : null);
  const openSub = (elRow: HTMLElement, g: ModelGroup) => {
    sub?.remove();
    const el = h('div', { class: 'popover menu picker-sub' }, g.items.map(item));
    sub = el;
    document.body.append(el);
    const r = elRow.getBoundingClientRect();
    const left = r.right + 8 + el.offsetWidth > window.innerWidth ? r.left - el.offsetWidth - 8 : r.right + 8;
    el.style.left = `${left}px`;
    el.style.top = `${Math.min(r.top - 6, window.innerHeight - el.offsetHeight - 8)}px`;
    for (const x of list.querySelectorAll('.open')) x.classList.remove('open');
    elRow.classList.add('open');
  };
  const draw = (): void => {
    const q = field.value.trim().toLowerCase();
    sub?.remove();
    if (q) {
      const hits = groups.flatMap((g) => g.items.filter((it) => `${g.name} ${it.label}`.toLowerCase().includes(q)).map(item));
      return void fill(list, ...(hits.length ? hits : [h('div', { class: 'menu-head' }, t('settings.noResults'))]));
    }
    fill(list, ...groups.map((g) => {
      const elRow: HTMLElement = h('button', { onmouseenter: () => openSub(elRow, g), onclick: () => openSub(elRow, g) }, g.logo, h('span', { class: 'grow' }, g.name), icon('chevron', 14));
      return elRow;
    }), ...(extras.length ? [h('div', { class: 'sep' }), ...extras.map(item)] : []));
  };
  fill(menu, h('label', { class: 'picker-search' }, icon('search', 16), field), list);
  draw();
  document.body.append(menu);
  const rect = anchor.getBoundingClientRect();
  menu.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - menu.offsetWidth - 8))}px`;
  const below = rect.bottom + 6 + menu.offsetHeight < window.innerHeight;
  menu.style.top = `${below ? rect.bottom + 6 : rect.top - menu.offsetHeight - 6}px`;
  setTimeout(() => document.addEventListener('mousedown', outside, true));
  field.focus();
}

// Picker button: logo + current model + chevron, with an optional "···" segment.
function picker(logo: Child, label: string, open: (anchor: HTMLElement) => void, more?: (anchor: HTMLElement) => void) {
  const btn: HTMLElement = h('button', { class: 'picker-btn', onclick: () => open(btn) }, logo, h('span', { class: 'ellipsis grow' }, label), icon('down', 14));
  const dots: HTMLElement | null = more ? h('button', { class: 'picker-more', title: t('settings.more'), onclick: () => dots && more(dots) }, icon('more', 16)) : null;
  return h('div', { class: 'picker' }, btn, dots);
}

function taskModels() {
  const prov: ProviderView = S.settings.providers.find((p) => p.id === S.settings.provider) || S.settings.providers[0] || { kind: 'claude', name: 'Claude' };
  const small = (p: ProviderView) => h('span', { class: 'picker-logo' }, p.kind === 'chatgpt' ? icon('openai', 16) : LOGOS[p.kind === 'claude' ? 'claude' : p.kind === 'anthropic' ? 'anthropic' : ''] ? h('img', { src: LOGOS[p.kind === 'claude' ? 'claude' : 'anthropic'], width: 16, height: 16, alt: '' }) : icon('cpu', 16));
  // ChatGPT models (value "openai:<slug>") run on the ChatGPT subscription through Codex.
  const options = modelOptions(S.models, t('settings.defaultWith', { name: modelName(S.models, '') })).map(([value, label]) => ({ value, label: value.startsWith('openai:') ? modelName(S.models, value) : label }));
  const chatGroups: ModelGroup[] = [
    { name: prov.name || 'Claude', logo: small(prov), items: options.filter((o) => !o.value.startsWith('openai:')) },
    ...(options.some((o) => o.value.startsWith('openai:')) ? [{ name: 'ChatGPT', logo: small(CHATGPT), items: options.filter((o) => o.value.startsWith('openai:')) }] : []),
  ];
  const chatLabel = S.settings.model ? modelName(S.models, S.settings.model) : t('settings.defaultWith', { name: modelName(S.models, '') });
  const chatLogo = S.settings.model.startsWith('openai:') ? small(CHATGPT) : small(prov);
  const imageGroups: ModelGroup[] = S.settings.chatgpt ? [{ name: 'ChatGPT', logo: small(CHATGPT), items: [{ value: 'chatgpt', label: t('settings.chatgptImageGen') }] }] : [];
  const imageLabel = S.settings.imageModel === 'chatgpt' ? t('settings.chatgptImageGen') : t('settings.auto');
  return [
    h('h3', {}, t('settings.taskModels')),
    h('div', { class: 'group' },
      row(t('settings.defaultModel'), picker(chatLogo, chatLabel,
        (a) => modelMenu(a, chatGroups, [], S.settings.model, (v) => set({ model: v })),
        (a) => popover(a, [{ icon: 'update', label: t('settings.resetToDefault'), onclick: () => set({ model: '' }) }])),
      S.settings.chatgpt ? t('settings.defaultModelDescGpt') : t('settings.defaultModelDesc'))),
    h('div', { class: 'group' },
      row(t('settings.imageModel'), picker(S.settings.imageModel === 'chatgpt' || S.chatgpt?.loggedIn ? small(CHATGPT) : null, imageLabel,
        (a) => modelMenu(a, imageGroups, [{ value: 'auto', label: t('settings.auto') }], S.settings.imageModel, (v) => set({ imageModel: v }))),
      S.settings.chatgpt ? t('settings.imageModelDescGpt') : t('settings.imageModelDesc'))),
  ];
}

function connectMenu(anchor: Element): void {
  const has = (kind: Provider['kind']) => S.settings.providers.some((p) => p.kind === kind);
  popover(anchor, [
    { header: 'Subscription' },
    { icon: 'sparkle', label: 'Claude', hint: has('claude') ? t('settings.connected') : '', onclick: () => useProvider(S.settings.providers.find((p) => p.kind === 'claude') || { kind: 'claude' }) },
    { icon: 'openai', label: 'ChatGPT', hint: S.settings.chatgpt && S.chatgpt?.loggedIn ? t('settings.connected') : '', onclick: connectChatgpt },
    { header: 'API' },
    { icon: 'key', label: 'Anthropic', onclick: () => { providerForm = 'anthropic'; draw(true); } },
    '-',
    { icon: 'plus', label: t('settings.addCustomProvider'), onclick: () => { providerForm = 'custom'; draw(true); } },
  ]);
}

function providerFormView() {
  const custom = providerForm === 'custom';
  const name = h('input', { class: 'field', placeholder: custom ? t('settings.providerNameCustom') : t('settings.providerName') });
  const base = custom ? h('input', { class: 'field', placeholder: t('settings.providerBaseUrl') }) : null;
  const key = h('input', { class: 'field', type: 'password', placeholder: custom ? t('settings.providerKeyCustom') : 'sk-ant-…' });
  setTimeout(() => (base || key).focus());
  return [
    h('p', { class: 'muted small' }, custom ? t('settings.providerDescCustom') : t('settings.providerDescAnthropic')),
    h('div', { class: 'stack' }, name, base, key),
    h('div', { class: 'btns' },
      h('button', { class: 'btn primary', onclick: async () => {
        if (!await act('addProvider', { kind: providerForm || 'custom', name: name.value.trim(), baseUrl: base?.value.trim(), key: key.value.trim() })) return;
        providerForm = null;
        draw(true);
      } }, t('settings.connect')),
      h('button', { class: 'btn', onclick: () => { providerForm = null; draw(true); } }, t('ui.cancel'))),
  ];
}

export function confirmLogout(): void {
  if (!tab) openSettings('general');
  const content = $('#overlay .settings .content');
  fill(content, h('h2', {}, t('settings.logoutConfirmTitle')),
    h('p', { class: 'muted' }, t('settings.logoutConfirmDesc')),
    h('div', { class: 'btns' },
      h('button', { class: 'btn red', onclick: () => act('logoutClaude').then(() => draw(true)) }, t('settings.logout')),
      h('button', { class: 'btn', onclick: () => draw(true) }, t('ui.cancel'))));
}

const VIEWS: Record<Tab, () => Child[]> = {
  general() {
    const langSel = select(S.settings.language || 'auto', [
      ['auto', t('settings.langAuto')],
      ['ko', '한국어'],
      ['en', 'English'],
    ], (v) => set({ language: v }));
    langSel.name = 'language';
    langSel.setAttribute('aria-label', t('settings.language'));
    const previews = toggle(S.settings.linkPreviews, v => set({ linkPreviews: v }));
    previews.name = 'linkPreviews';
    previews.setAttribute('aria-label', t('settings.linkPreviews'));
    const when = h('input', { class: 'field', placeholder: t('settings.ruleWhenPlaceholder') });
    let effect: Effect = 'allow';
    const label: Record<Effect, string> = { allow: t('settings.effect.allow'), ask: t('settings.effect.ask'), deny: t('settings.effect.deny') };
    const claude = S.claude || {};
    return [
      h('h3', {}, t('settings.account')),
      h('div', { class: 'group' }, h('div', { class: 'srow account' },
        userAvatar(S.settings.userName, 46),
        h('div', { class: 'grow' },
          h('input', { class: 'field bare', title: t('settings.editName'), maxlength: 40, value: S.settings.userName, onchange: (e) => set({ userName: e.target.value.trim() || t('ui.me') }) }),
          claude.email ? h('div', { class: 'muted small row', style: 'gap:6px' }, claude.email,
            h('button', { class: 'x', title: t('ui.copy'), onclick: () => { navigator.clipboard.writeText(claude.email || ''); toast(t('ui.copied')); } }, icon('copy', 14)))
            : h('div', { class: 'muted small' }, claude.checking ? t('settings.checking') : t('settings.claudeNotConnected'))),
        h('button', { class: 'btn soft', onclick: (e) => connectMenu(e.currentTarget as Element) }, t('settings.addAccount')),
        claude.loggedIn ? h('button', { class: 'btn soft', onclick: confirmLogout }, t('settings.logout'))
          : h('button', { class: 'btn soft', onclick: () => useProvider({ kind: 'claude' }) }, t('settings.login')))),

      ...modelsSection(),

      h('h3', {}, t('settings.appearance')),
      h('div', { class: 'group' },
        row(t('settings.language'), langSel),
        row(t('settings.theme'), select(S.settings.theme, [['system', t('settings.themeSystem')], ['light', t('settings.themeLight')], ['dark', t('settings.themeDark')]], (v) => set({ theme: v }))),
        row(t('settings.accent'), select(S.settings.accent, [['bot', t('settings.accentBot')], ['default', t('settings.accentDefault')]], (v) => set({ accent: v }))),
        row(t('settings.spellcheck'), toggle(S.settings.spellcheck, (v) => set({ spellcheck: v })))),

      h('h3', {}, t('settings.system')),
      h('div', { class: 'group' },
        row(t('settings.hwAccel'), toggle(S.settings.hardwareAcceleration, (v) => { set({ hardwareAcceleration: v }); toast(t('settings.restartToast')); })),
        row(t('settings.linkPreviews'), previews, t('settings.linkPreviewsDesc')),
        row(t('settings.notifications'), toggle(S.settings.notifications, (v) => set({ notifications: v })), t('settings.notificationsDesc')),
        row(t('settings.mic'), micSelect(), t('settings.micDesc')),
        row(t('settings.updateCheck'), toggle(S.settings.updateCheck, (v) => set({ updateCheck: v })), t('settings.updateCheckDesc')),
        S.appUpdate ? row(t('settings.newVersion', { version: S.appUpdate.version }), link(S.appUpdate.url, t('settings.installGuide')), t('settings.currentVersion', { version: host?.version || '' })) : null),

      h('h3', {}, t('settings.botSection')),
      h('div', { class: 'group' },
        row(t('settings.timezone'), select(S.settings.timezone, TIMEZONES.map((z) => [z, z === 'auto' ? t('settings.tzAuto', { tz: host?.timezone || t('settings.tzSystem') }) : z]), (v) => set({ timezone: v }))),
        row(t('settings.autoReview'), toggle(S.settings.autoReview, (v) => set({ autoReview: v })), t('settings.autoReviewDesc')),
        S.settings.autoReview ? h('div', { class: 'srow', style: 'display:block' },
          h('div', { class: 'label' }, t('settings.customRules')),
          h('div', { class: 'desc' }, t('settings.customRulesDesc')),
          h('div', { class: 'label', style: 'margin:14px 0 6px' }, t('settings.ruleWhen')), when,
          h('div', { class: 'label', style: 'margin:12px 0 6px' }, t('settings.ruleThen')),
          h('div', { class: 'row' },
            select(effect, Object.entries(label) as [Effect, string][], (v) => { effect = v; }),
            h('span', { class: 'grow' }),
            h('button', { class: 'btn', onclick: () => act('addReviewRule', when.value, effect).then(() => { when.value = ''; }) }, t('settings.addRule'))),
          h('div', { class: 'desc', style: 'margin-top:12px' }, t('settings.ruleScopeNote'))) : null,
        ...S.settings.reviewRules.map((r) => h('div', { class: 'rule-row' }, h('span', { class: `badge ${r.effect}` }, label[r.effect]), h('span', { class: 'grow' }, r.when), h('button', { class: 'x', onclick: () => act('deleteReviewRule', r.id) }, '×'))),
        ...S.rules.map((r) => h('div', { class: 'rule-row' }, h('span', { class: `badge ${r.effect}` }, label[r.effect]), h('code', { class: 'grow' }, r.tool || r.match || '', r.botId ? ` · ${S.bots.find((b) => b.id === r.botId)?.name || ''}` : ''), h('button', { class: 'x', onclick: () => act('deleteRule', r.id) }, '×')))),
    ];
  },

  computer() {
    return [
      h('h3', {}, t('settings.myComputer')),
      h('div', { class: 'group' },
        row(t('settings.computerAccess'), select(S.settings.computerAccess, [['allow', t('settings.accessAllow')], ['ask', t('settings.accessAsk')], ['deny', t('settings.accessDeny')]], (v) => set({ computerAccess: v })),
          t('settings.computerAccessDesc')),
        row(t('settings.blockAccountWrites'), toggle(S.settings.blockAccountWrites !== false, (v) => set({ blockAccountWrites: v })),
          t('settings.blockAccountWritesDesc'))),
      ...secretsSection(),
      h('h3', {}, t('settings.devices')),
      h('div', { class: 'group' }, h('div', { class: 'srow' }, icon('monitor', 18),
        h('div', { class: 'grow' }, h('div', { class: 'label' }, host?.host || t('settings.thisComputer')), h('div', { class: 'desc' }, h('span', { class: 'status connected' }), t('settings.deviceOnline'))))),
      h('h3', {}, t('settings.botComputer')),
      h('div', { class: 'group' },
        row(t('settings.resetBotComputer'), h('button', { class: 'btn red-soft', onclick: () => confirmReset() }, t('settings.reset')),
          t('settings.resetBotComputerDesc'))),
    ];
  },

  // One card per subscription: plan, then a compact bar per limit window.
  usage() {
    if (!usage) refreshUsage();
    const u = S.usage;
    const { spent, limit, percent } = monthlyBudget(S);
    const input = h('input', { class: 'field', id: 'api-limit', name: 'monthlyLimitUsd', type: 'number', min: 0, step: 0.01, 'aria-label': t('settings.apiLimitLabel'), value: limit || '', placeholder: t('settings.noLimit') });
    const save = () => {
      if (input.reportValidity()) void set({ monthlyLimitUsd: input.value ? input.valueAsNumber : 0 });
    };
    const meter = (title: string, pct: number | null | undefined, resetsAt: string | number | null | undefined) => {
      const left = resetsAt ? Math.max(0, new Date(resetsAt).getTime() - Date.now()) : 0;
      const when = !resetsAt ? '' : left > 86400000 ? t('settings.resetDays', { n: Math.ceil(left / 86400000) }) : t('settings.resetHours', { n: Math.max(1, Math.round(left / 3600000)) });
      const p = Math.round(pct ?? 0);
      return h('div', { class: 'urow' }, h('span', { class: 'ulabel' }, title), h('div', { class: 'meter' }, h('div', { style: `width:${Math.min(100, p)}%` })),
        h('span', { class: 'upct' }, `${p}%`), h('span', { class: 'muted small uwhen' }, when));
    };
    const card = (logo: Child, name: string, plan: string | null | undefined, manage: string, rows: Child[] | null | undefined, empty: string) => h('div', { class: 'group ucard' },
      h('div', { class: 'uhead' }, logo, h('span', { class: 'grow' }, name, plan ? h('span', { class: 'muted' }, ` · ${cap(plan)}`) : null), manage ? link(manage, t('settings.manage')) : null),
      rows?.length ? rows : h('div', { class: 'muted small' }, empty));
    const claude = usage?.available
      ? [usage.fiveHour && meter(t('settings.window5h'), usage.fiveHour.utilization, usage.fiveHour.resets_at), usage.sevenDay && meter(t('settings.windowWeekly'), usage.sevenDay.utilization, usage.sevenDay.resets_at)].filter(Boolean)
      : null;
    const gpt = usage?.chatgpt?.windows.map((w) => meter(w.title, w.usedPercent, w.resetsAt));
    const tokens = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}K` : String(n));
    return [
      h('div', { style: 'margin-top:18px' }),
      card(h('img', { src: LOGOS.claude, width: 18, height: 18, alt: '' }), 'Claude Code', usage?.plan || S.claude?.plan, 'https://claude.ai/settings/usage', claude,
        usage ? t('settings.claudeNotLoggedIn') : t('ui.loading')),
      S.settings.chatgpt ? card(icon('openai', 18), 'Codex', usage?.chatgpt?.plan || S.chatgpt?.plan, 'https://chatgpt.com/codex/settings/usage', gpt,
        usage ? t('settings.chatgptUsageFailed') : t('ui.loading')) : null,
      h('div', { class: 'group ucard api-budget' },
        h('div', { class: 'uhead' }, h('span', { class: 'grow' }, t('settings.apiEstimateTitle')), `$${spent.toFixed(2)}${limit ? ' / $' + limit.toFixed(2) + ' (' + percent + '%)' : ''}`),
        h('div', { class: 'row' }, h('label', { class: 'grow', for: 'api-limit' }, t('settings.monthlyLimitField')), input, h('button', { class: 'btn soft', onclick: save }, t('ui.save'))),
        h('div', { class: 'muted small' }, t('settings.apiBudgetNote1')),
        h('div', { class: 'muted small' }, t('settings.apiBudgetNote2'))),
      perBot(u, tokens),
      h('div', { class: 'group-note row' }, h('span', { class: 'grow' }, t('settings.appTotals', { turns: u.turns.toLocaleString(), input: tokens(u.inputTokens), output: tokens(u.outputTokens) })),
        h('button', { class: 'btn ghost', onclick: () => { usage = null; draw(true); } }, icon('update', 14), t('settings.refresh'))),
    ];
  },

  update() {
    const status = latestSdk === null ? null : latestSdk === host?.sdk ? t('settings.sdkLatest') : t('settings.sdkUpdateAvail', { version: latestSdk });
    return [
      h('div', { class: 'group', style: 'margin-top:18px' },
        row('OCTO CREW', h('span', { class: 'muted' }, host?.version || '')),
        row('Claude Agent SDK', h('button', { class: 'btn soft', onclick: async () => { latestSdk = (await act('checkUpdates')) ?? null; draw(true); } }, t('settings.checkUpdate')), `${host?.sdk || ''}${status ? ` · ${status}` : ''}`),
        row('Electron', h('span', { class: 'muted' }, host?.electron || ''))),
    ];
  },

  skills() {
    if (editingSkill) {
      const s: Partial<Skill> = editingSkill;
      const name = h('input', { class: 'field', value: s.name || '', placeholder: t('settings.skillNamePlaceholder') });
      const desc = h('input', { class: 'field', value: s.description || '', placeholder: t('settings.skillDescPlaceholder') });
      const body = h('textarea', { class: 'field', style: 'min-height:300px', value: s.body || '', placeholder: t('settings.skillBodyPlaceholder') });
      return [h('div', { style: 'display:flex;flex-direction:column;gap:10px;margin-top:16px' }, name, desc, body,
        h('div', { class: 'btns' },
          h('button', { class: 'btn primary', onclick: async () => { if (await act('saveSkill', { id: s.id, name: name.value, description: desc.value, body: body.value })) { editingSkill = null; draw(true); } } }, t('settings.saveSkill')),
          h('button', { class: 'btn', onclick: () => { editingSkill = null; draw(true); } }, t('ui.cancel'))))];
    }
    return [
      h('p', { class: 'muted small' }, t('settings.skillsIntro')),
      h('div', { class: 'btns', style: 'margin:0 0 14px' }, h('button', { class: 'btn primary', onclick: () => { editingSkill = {}; draw(true); } }, t('settings.newSkill'))),
      h('div', { class: 'group' }, S.skills.length ? S.skills.map((s) => h('div', { class: 'srow' },
        icon('sparkle', 17),
        h('div', { class: 'grow' }, h('div', { class: 'label' }, s.name, h('span', { class: 'badge', style: 'margin-left:6px' }, skillSource(s), s.disabled ? t('settings.skillDisabled') : '')), h('div', { class: 'desc' }, s.description)),
        h('button', { class: 'btn', onclick: () => openModal(dialog(t('settings.skillFullTitle'),
          skillDetail(s, skillSource(s) + (s.disabled ? t('settings.skillDisabled') : '')),
          h('button', { class: 'btn', onclick: () => openSettings('skills') }, t('settings.skillList')), 'wide')) }, t('settings.viewFull')),
        s.source === 'user' ? h('button', { class: 'btn', onclick: () => { editingSkill = s; draw(true); } }, t('ui.edit')) : null,
        s.source === 'user' ? h('button', { class: 'x', onclick: () => act('deleteSkill', s.id) }, '×') : null))
        : h('div', { class: 'srow muted' }, t('settings.noSkills'))),
    ];
  },

  routines() {
    const bot = (id: string) => S.bots.find((b) => b.id === id);
    const conv = (id: string) => S.convs.find((c) => c.id === id);
    const edit = (r?: Broadcast['routines'][number]) => openRoutine(S, r?.convId, r, () => openSettings('routines'));
    const optIn = toggle(S.settings.pauseRoutinesWhenIdle, v => {
      optIn.blur();
      set({ pauseRoutinesWhenIdle: v });
    });
    optIn.setAttribute('aria-label', t('settings.idlePause'));
    const hours = h('input', { class: 'field', type: 'number', name: 'routineIdleHours', 'aria-label': t('settings.idleHoursLabel'),
      min: 1, step: 1, value: S.settings.routineIdleHours, style: 'width:86px' });
    hours.onchange = () => {
      if (Number.isSafeInteger(hours.valueAsNumber) && hours.valueAsNumber >= 1) set({ routineIdleHours: hours.valueAsNumber });
      else {
        hours.value = String(S.settings.routineIdleHours);
        toast(t('settings.idleHoursInvalid'));
      }
    };
    return [
      h('div', { class: 'group routine-idle' },
        row(t('settings.idlePause'), optIn, t('settings.idlePauseDesc')),
        S.settings.pauseRoutinesWhenIdle && row(t('settings.idleThreshold'), h('label', { class: 'row' }, hours, t('settings.hours'))),
        S.routinePause && row(t('settings.routinesPaused'), resumeButton(S.routinePause.id), t('settings.routinesPausedDesc'))),
      h('div', { class: 'row' }, h('p', { class: 'muted small grow' }, t('settings.routineLimits')),
        h('button', { class: 'btn', onclick: () => edit() }, t('routine.addTitle'))),
      h('div', { class: 'group routine-list' }, S.routines.length ? S.routines.map((r) => h('div', { class: 'srow' },
        avatar(bot(r.botId), 26),
        h('div', { class: 'grow' }, h('div', { class: 'label' }, r.prompt),
          h('div', { class: 'desc' }, `${routineWhen(S, r)} · ${conv(r.convId)?.name || bot(r.botId)?.name || ''} · ${t('settings.lastRun', { when: r.lastRun ? new Date(r.lastRun).toLocaleString() : t('settings.none') })}${r.failures ? t('settings.consecutiveFailures', { n: r.failures }) : ''}`)),
        !isEvent(r.schedule) && h('button', { class: 'btn ghost', onclick: () => edit(r) }, t('ui.edit')),
        toggle(r.enabled, (v) => act('setRoutineEnabled', r.id, v)),
        h('button', { class: 'x', onclick: () => act('deleteRoutine', r.id) }, '×')))
        : h('div', { class: 'srow muted' }, t('settings.noRoutines'))),
    ];
  },

  activity() {
    const bot = (id: string) => S.bots.find((b) => b.id === id)?.name || t('settings.deletedBot');
    return [
      h('div', { class: 'row', style: 'margin:6px 0 12px' }, h('div', { class: 'muted small grow' }, t('settings.auditNote')), h('button', { class: 'btn', onclick: () => act('clearAudit') }, t('settings.clear'))),
      h('table', { class: 'audit' },
        h('tr', {}, h('th', {}, t('settings.auditTime')), h('th', {}, t('settings.auditBot')), h('th', {}, t('settings.auditAction')), h('th', {}, t('settings.auditOutcome')), h('th', {}, t('settings.auditInput'))),
        [...S.audit].reverse().slice(0, 200).map((a) => h('tr', {},
          h('td', {}, new Date(a.ts).toLocaleString()), h('td', {}, bot(a.botId), UNATTENDED.includes(a.initiator) ? ' ⏰' : ''), h('td', {}, a.tool.replace(APP_TOOLS, '')),
          h('td', {}, h('span', { class: `badge ${a.outcome}` }, outcomeLabel(a.outcome))), h('td', { class: 'args' }, JSON.stringify(a.args).slice(0, 300))))),
    ];
  },
};

// 일반 › 모델: providers, then which model does what. The API-key form replaces it while open.
function modelsSection() {
  if (providerForm) return [h('h3', {}, providerForm === 'custom' ? t('settings.customProviderTitle') : 'Anthropic API'), ...providerFormView()];
  const add: HTMLElement = h('button', { class: 'srow prov add', onclick: () => connectMenu(add) }, icon('plus', 18), h('span', { class: 'grow' }, t('settings.connect')));
  return [
    h('h3', {}, t('settings.modelProviders')),
    h('div', { class: 'group' }, ...S.settings.providers.map(providerRow), S.settings.chatgpt ? chatgptRow() : null, add),
    ...taskModels(),
  ];
}

// 컴퓨터 › 환경 변수 (encrypted secrets the bots' shells and app configs can use).
function secretsSection() {
  const name = h('input', { class: 'field', placeholder: t('settings.secretNamePlaceholder') });
  const value = h('input', { class: 'field', type: 'password', placeholder: t('settings.secretValuePlaceholder') });
  return [
    h('h3', {}, t('settings.envVars')),
    S.legacySecrets ? h('div', { class: 'group' }, h('div', { class: 'srow' }, icon('key', 16),
      h('span', { class: 'grow' }, S.legacySecrets === 'importing' ? t('settings.legacyImporting') : t('settings.legacyFailed')),
      S.legacySecrets === 'failed' ? h('button', { class: 'btn soft', onclick: () => act('retryLegacySecrets').then((ok) => toast(ok ? t('settings.legacyImported') : t('settings.legacyImportFailed'))) }, t('ui.retry')) : null)) : null,
    h('div', { class: 'group' },
      ...S.secretNames.map((n) => h('div', { class: 'srow' }, icon('key', 16), h('code', { class: 'grow' }, n), h('span', { class: 'muted' }, '••••••'), h('button', { class: 'x', onclick: () => act('deleteSecret', n) }, '×'))),
      h('div', { class: 'srow' }, name, value, h('button', { class: 'btn soft', onclick: () => name.value && act('setSecret', name.value.trim(), value.value).then((ok) => { if (ok) { name.value = ''; value.value = ''; } }) }, t('ui.add')))),
    h('div', { class: 'group-note' }, t('settings.secretsNote')),
  ];
}

function confirmReset() {
  const content = $('#overlay .settings .content');
  fill(content, h('h2', {}, t('settings.resetConfirmTitle')),
    h('p', { class: 'muted' }, t('settings.resetConfirmDesc')),
    h('div', { class: 'btns' },
      h('button', { class: 'btn red', onclick: () => act('resetComputers').then(() => draw(true)) }, t('settings.reset')),
      h('button', { class: 'btn', onclick: () => draw(true) }, t('ui.cancel'))));
}
