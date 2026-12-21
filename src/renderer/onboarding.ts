// First-run setup, in the same order as Grok Bot: welcome, sign in to the AI
// accounts the bots run on (subscription or API key), the user's name, how much
// the bots may do on this Mac, a starter team, then a first task for the main bot. Finishing sets settings.onboarded.
import type { Broadcast, Conv } from '../shared/types';
import { getLocale, t } from './i18n';
import { h, fill, act, icon, avatar, toast, type Child } from './ui';

export type Template = { name: string; description: string; descriptionEn?: string };
type Deps = { templates: Template[]; createTeam: (picked: Template[]) => Promise<void>; select: (convId: string) => void };
type Step = 'welcome' | 'accounts' | 'name' | 'access' | 'team' | 'task' | 'preparing';

const STEPS: Step[] = ['welcome', 'accounts', 'name', 'access', 'team', 'task'];

let deps: Deps;
let S: Broadcast;
let root: HTMLElement | null = null;
let currentStep: Step = 'welcome';
let shownLocale = getLocale();
let refresh: (() => void) | null = null; // updates the live parts of the current step
const picked = new Set<number>();
let task = '';

export function initOnboarding(d: Deps): void {
  deps = d;
}

// Called on every state broadcast. Returns true while setup covers the app.
export function renderOnboarding(state: Broadcast): boolean {
  S = state;
  if (state.settings.onboarded) {
    root?.remove();
    root = null;
    return false;
  }
  if (!root) {
    root = h('div', { class: 'onboarding' });
    document.body.append(root);
    show('welcome');
  } else if (shownLocale !== getLocale()) {
    show(currentStep);
  } else refresh?.();
  return true;
}

const claudeReady = () => Boolean(S.claude?.loggedIn) || S.settings.providers.some((p) => p.kind !== 'claude' && S.providerKeys.includes(p.id));
const chatgptReady = () => Boolean(S.settings.chatgpt && S.chatgpt?.loggedIn);
const mainBot = () => S.bots.find((b) => b.id === S.settings.mainBotId) || S.bots[0];
const mainConv = (): Conv | undefined => S.convs.find((c) => c.kind === 'dm' && c.botIds[0] === mainBot()?.id);

function show(step: Step): void {
  if (!root) return;
  currentStep = step;
  shownLocale = getLocale();
  refresh = null;
  const i = STEPS.indexOf(step);
  const dots = i > 0 ? h('div', { class: 'ob-dots' }, ...STEPS.slice(1).map((_, k) => h('i', { class: k < i ? 'on' : '' }))) : null;
  fill(root, h('div', { class: 'ob-drag' }), h('div', { class: `ob-card ob-${step}` }, dots, ...VIEWS[step]()));
  root.querySelector<HTMLElement>('.ob-card > input, .ob-card > textarea, .ob-actions .btn.primary:not(:disabled)')?.focus();
}

const back = (to: Step) => h('button', { class: 'btn ghost', onclick: () => show(to) }, t('ob.back'));

const VIEWS: Record<Step, () => Child[]> = {
  welcome: () => [
    h('div', { class: 'ob-cast' }, ...[[0, '#a0673b'], [4, '#ef3b4b'], [1, '#2f7cf6'], [13, '#f26a1b'], [3, '#8b5cf6']].map(([shape, color]) =>
      avatar({ shape: shape as number, color: color as string }, 64, 'idle'))),
    h('h1', null, t('ob.welcomeTitle')),
    h('p', { class: 'ob-lede' }, t('ob.welcomeLede')),
    h('div', { class: 'ob-actions' }, h('button', { class: 'btn primary big', onclick: () => show('accounts') }, t('ob.start'))),
  ],

  accounts: () => {
    const next = h('button', { class: 'btn primary', onclick: () => show('name') }, t('ob.continue'));
    const note = h('p', { class: 'ob-note' });
    const claude = accountCard({
      logo: h('img', { src: 'logos/claude.png', alt: '' }),
      title: 'Claude',
      ready: claudeReady,
      status: () => {
        const c = S.claude;
        if (c?.checking) return t('settings.checking');
        if (c?.loggedIn) return `${c.email}${c.plan ? ` · ${c.plan}` : ''}`;
        if (claudeReady()) return t('ob.anthropicKey');
        return t('ob.claudePrompt');
      },
      login: async () => {
        toast(t('settings.claudeLoginToast'));
        await act('connectClaude');
      },
      keyPlaceholder: 'sk-ant-…',
      saveKey: (key) => act('addProvider', { kind: 'anthropic', name: 'Anthropic', key }),
    });
    const chatgpt = accountCard({
      logo: h('span', { class: 'ob-openai' }, icon('openai', 20)),
      title: 'ChatGPT',
      optional: true,
      ready: chatgptReady,
      status: () => {
        const c = S.chatgpt;
        if (c?.checking) return t('settings.checking');
        if (chatgptReady()) return c?.plan === 'API' ? t('ob.openaiKey') : `${c?.email || ''}${c?.plan ? ` · ${c.plan}` : ''}`;
        return t('ob.chatgptPrompt');
      },
      login: async () => {
        toast(t('settings.chatgptLoginToast'));
        await act('connectChatgpt');
      },
      keyPlaceholder: 'sk-…',
      saveKey: (key) => act('connectChatgptKey', key),
    });
    refresh = () => {
      claude.update();
      chatgpt.update();
      const ok = claudeReady() || chatgptReady();
      next.disabled = !ok;
      note.textContent = ok ? t('ob.accountsOk') : t('ob.accountsNeed');
      note.classList.toggle('ok', ok);
    };
    refresh();
    return [
      h('h2', null, t('ob.accountsTitle')),
      h('p', { class: 'ob-lede' }, t('ob.accountsLede')),
      h('div', { class: 'ob-accounts' }, claude.el, chatgpt.el),
      note,
      h('div', { class: 'ob-actions' }, back('welcome'), next),
    ];
  },

  name: () => {
    const field: HTMLInputElement = h('input', { class: 'field', placeholder: t('ob.namePlaceholder'), value: S.settings.userName === '나' ? '' : S.settings.userName, maxlength: 40 });
    const go = async () => {
      const name = field.value.trim();
      if (name) await act('updateSettings', { userName: name });
      show('access');
    };
    field.onkeydown = (e) => { if (e.key === 'Enter' && !e.isComposing) go(); };
    return [
      h('h2', null, t('ob.nameTitle')),
      h('p', { class: 'ob-lede' }, t('ob.nameLede')),
      field,
      h('div', { class: 'ob-actions' }, back('accounts'), h('button', { class: 'btn primary', onclick: go }, t('ob.continue'))),
    ];
  },

  // Bots read web pages, mail and messages, and any of them can carry instructions
  // meant for the Bot. Full access stays an explicit choice.
  access: () => {
    const choose = async (v: 'ask' | 'allow') => {
      await act('updateSettings', { computerAccess: v });
      show('team');
    };
    return [
      h('h2', null, t('ob.accessTitle')),
      h('p', { class: 'ob-lede' }, t('ob.accessLede')),
      h('div', { class: 'ob-team' },
        h('button', { class: 'ob-pick on', onclick: () => choose('ask') }, h('span', { class: 'ob-plus' }, icon('check', 16)),
          h('div', { class: 'grow' }, h('b', null, t('ob.accessAskTitle')), h('span', null, t('ob.accessAskDesc')))),
        h('button', { class: 'ob-pick', onclick: () => choose('allow') }, h('span', { class: 'ob-plus' }, icon('plus', 16)),
          h('div', { class: 'grow' }, h('b', null, t('ob.accessAllowTitle')), h('span', null, t('ob.accessAllowDesc'))))),
      h('p', { class: 'ob-note' }, t('ob.accessNote')),
      h('div', { class: 'ob-actions' }, back('name')),
    ];
  },

  team: () => {
    const bot = mainBot();
    const list = h('div', { class: 'ob-team' });
    const draw = () => fill(list,
      h('div', { class: 'ob-pick on fixed' }, bot ? avatar(bot, 36) : null,
        h('div', { class: 'grow' }, h('b', null, bot?.name || 'Octo'), h('span', null, t('ob.mainBotDesc'))), icon('check', 18)),
      ...deps.templates.map((tpl, i) => h('button', { class: `ob-pick${picked.has(i) ? ' on' : ''}`, onclick: () => { if (picked.has(i)) picked.delete(i); else picked.add(i); draw(); } },
        h('span', { class: 'ob-plus' }, icon(picked.has(i) ? 'check' : 'plus', 16)),
        h('div', { class: 'grow' }, h('b', null, tpl.name), h('span', null, getLocale() === 'en' && tpl.descriptionEn ? tpl.descriptionEn : tpl.description)))));
    draw();
    return [
      h('h2', null, t('ob.teamTitle')),
      h('p', { class: 'ob-lede' }, t('ob.teamLede')),
      list,
      h('div', { class: 'ob-actions' }, back('access'), h('button', { class: 'btn primary', onclick: () => show('task') }, t('ob.continue'))),
    ];
  },

  task: () => {
    const ta: HTMLTextAreaElement = h('textarea', { class: 'field', rows: 3, placeholder: t('ob.taskPlaceholder', { name: mainBot()?.name || 'Octo' }), oninput: () => { task = ta.value; } });
    ta.value = task;
    const send = () => finish(ta.value.trim());
    ta.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); } };
    const tasks = [t('ob.task1'), t('ob.task2'), t('ob.task3')];
    return [
      h('h2', null, t('ob.taskTitle')),
      ta,
      h('div', { class: 'ob-chips' }, ...tasks.map((txt) => h('button', { class: 'chip', onclick: () => { ta.value = task = txt; ta.focus(); } }, txt))),
      h('div', { class: 'ob-actions' }, back('team'), h('button', { class: 'btn ghost', onclick: () => finish('') }, t('ob.skip')), h('button', { class: 'btn primary', onclick: send }, t('ob.send'))),
    ];
  },

  preparing: () => [
    h('div', { class: 'ob-cast' }, ...S.bots.slice(0, 5).map((b) => avatar(b, 48, 'working'))),
    h('h2', null, t('ob.preparing')),
  ],
};

async function finish(text: string): Promise<void> {
  show('preparing');
  await deps.createTeam([...picked].map((i) => deps.templates[i]));
  await act('finishOnboarding');
  const conv = mainConv();
  if (conv && text) await act('send', conv.id, text);
  if (conv) deps.select(conv.id);
}

// One account row: status, then subscription login or an API key form.
function accountCard(o: {
  logo: Child; title: string; optional?: boolean; ready: () => boolean; status: () => string;
  login: () => Promise<void>; keyPlaceholder: string; saveKey: (key: string) => Promise<unknown>;
}): { el: HTMLElement; update: () => void } {
  const desc = h('div', { class: 'desc' });
  const badge = h('span', { class: 'ob-badge' }, icon('check', 14), t('settings.connected'));
  const key: HTMLInputElement = h('input', { class: 'field', type: 'password', placeholder: o.keyPlaceholder, autocomplete: 'off', spellcheck: false });
  const save = h('button', { class: 'btn primary', onclick: async () => {
    if (!key.value.trim()) return key.focus();
    save.disabled = true;
    const ok = (await o.saveKey(key.value.trim())) !== undefined;
    save.disabled = false;
    if (ok) { key.value = ''; form.hidden = true; }
  } }, t('ui.save'));
  const form = h('div', { class: 'ob-key', hidden: true }, key, save);
  key.onkeydown = (e) => { if (e.key === 'Enter') save.click(); };
  const buttons = h('div', { class: 'ob-btns' },
    h('button', { class: 'btn primary', onclick: () => o.login() }, t('ob.loginSub')),
    h('button', { class: 'btn', onclick: () => { form.hidden = !form.hidden; if (!form.hidden) key.focus(); } }, t('ob.apiKey')));
  const el = h('div', { class: 'ob-account' },
    h('div', { class: 'ob-row' }, h('span', { class: 'ob-logo' }, o.logo),
      h('div', { class: 'grow' }, h('div', { class: 'label' }, o.title, o.optional ? h('small', null, t('ob.optional')) : null), desc), badge, buttons),
    form);
  const update = () => {
    const ready = o.ready();
    desc.textContent = o.status();
    badge.hidden = !ready;
    buttons.hidden = ready;
    if (ready) form.hidden = true;
  };
  update();
  return { el, update };
}
