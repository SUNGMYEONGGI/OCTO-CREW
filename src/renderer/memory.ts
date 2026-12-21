import { MEMORY_LIMITS, type Bot, type Memory } from '../shared/types';
import { previewMemories } from '../shared/memory';
import { getLocale, intlLocale, t } from './i18n';
import { act, closeModal, dialog, fill, h, icon, openModal, toast } from './ui';

const { count, chars, batch } = MEMORY_LIMITS;

export function knowledgeSection(bot: Bot) {
  const docs = bot.knowledge ?? [];
  return [
    h('div', { class: 'section-title' }, t('knowledge.title'), h('button', { class: 'btn ghost', onclick: () => act('addKnowledge', bot.id) }, t('knowledge.add'))),
    docs.length ? h('div', { class: 'list knowledge-list' }, docs.map(doc =>
      h('div', { class: 'row small' }, h('span', { class: 'grow ellipsis', title: doc.name }, doc.name),
        h('span', { class: 'muted' }, `${(doc.bytes / 1024).toFixed(1)} KB`),
        h('button', { class: 'x', title: t('knowledge.removeTitle'), 'aria-label': t('knowledge.removeLabel', { name: doc.name }), onclick: () => act('removeKnowledge', bot.id, doc.id) }, '×')))) : null,
    h('div', { class: 'hint' }, t('knowledge.hint')),
  ];
}

function memoryRow(bot: Bot, m: Memory) {
  // The panel can skip a redraw while a neighbouring field is focused.
  let original = m.text;
  // A single-line input would silently strip line breaks in existing facts.
  const multiline = /[\r\n]/.test(m.text) || m.text.length > chars;
  const field = h(multiline ? 'textarea' : 'input', {
    class: 'field grow memory-text', value: m.text, title: new Date(m.ts).toLocaleString(intlLocale()), 'aria-label': t('memory.editLabel'),
    ...(multiline ? { rows: 3, style: 'min-height:0' } : {}),
    onkeydown: (e) => {
      if (e.isComposing) return;
      if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); }
      if (e.key === 'Escape') { e.target.value = original; e.target.blur(); }
    },
    onblur: async (e) => {
      const value = e.target.value;
      if (value === original.replace(/\r\n?/g, '\n')) return;
      const text = value.trim();
      if (text && await act('updateMemory', bot.id, m.id, text, original)) original = text;
      if (e.target.value === value) e.target.value = original;
    },
  });
  return h('div', { class: 'row small' }, field,
    h('button', { class: 'x', title: t('memory.deleteTitle'), onclick: () => act('deleteMemory', bot.id, m.id, original) }, '×'));
}

export function memorySection(bot: Bot, bots: Bot[]) {
  return [
    h('div', { class: 'section-title' }, t('memory.title'), h('span', {}, `${bot.memories.length} / ${count}`)),
    h('div', { class: 'list' },
      bot.memories.map((m) => memoryRow(bot, m)),
      h('button', { class: 'btn ghost', style: 'margin:4px 8px', onclick: () => openMemoryImport(bots, bot) }, icon('download', 14), t('memory.importFromOther')),
      h('input', { class: 'field', style: 'border:0;padding:10px 14px', placeholder: t('memory.addPlaceholder'), onkeydown: async (e) => {
        if (e.key !== 'Enter' || e.isComposing || e.repeat) return;
        const value = e.target.value;
        if (await act('addMemory', bot.id, value) && e.target.value === value) {
          e.target.value = '';
          e.target.blur();
        }
      } })),
  ];
}

// Memory import: copy a prompt into the other assistant, paste its answer back.
export function openMemoryImport(bots: Bot[], bot?: Bot) {
  const prompt = t('memory.exportPrompt');
  const pick = h('select', { class: 'select', 'aria-label': t('memory.recipient') }, bots.map((b) => h('option', { value: b.id, selected: b.id === bot?.id }, b.name)));
  const pasted = h('textarea', { class: 'field', style: 'min-height:86px', 'aria-label': t('memory.pasteLabel'), placeholder: t('memory.pastePlaceholder') });
  const preview = h('div', { class: 'memory-preview' });
  const go = h('button', { class: 'btn primary', disabled: true }, t('memory.import'));
  const draw = () => {
    const target = window.app.getState()?.bots.find(b => b.id === pick.value);
    fill(preview);
    go.disabled = true;
    go.textContent = t('memory.import');
    if (!target) return;
    const { entries, limit } = previewMemories(pasted.value, target, getLocale());
    if (!entries.length) return;
    const choices: { box: HTMLInputElement; text: string }[] = [];
    const bulk = h('button', { class: 'btn ghost' });
    const status = h('span', { class: 'grow small muted', role: 'status' });
    const rows = entries.map(({ text, reason }) => {
      const box = h('input', { type: 'checkbox', disabled: !!reason });
      if (!reason) choices.push({ box, text });
      return h('label', { class: 'row small' }, box, h('span', { class: 'grow' }, text),
        reason ? h('span', { class: 'muted' }, reason) : null);
    });
    const selected = () => choices.filter(c => c.box.checked);
    const update = () => {
      const n = selected().length;
      for (const { box } of choices) box.disabled = !box.checked && n >= limit;
      status.textContent = limit ? t('memory.selectedMax', { n, max: Math.min(choices.length, limit) }) : t('memory.spaceFull');
      bulk.disabled = !limit || !choices.length;
      bulk.textContent = n ? t('memory.clearSelection') : choices.length > limit ? t('memory.selectFirst', { limit }) : t('memory.selectAll');
      go.textContent = t('memory.importCount', { n });
      go.disabled = !n;
    };
    bulk.onclick = () => {
      const clear = selected().length > 0;
      choices.forEach(({ box }, i) => { box.checked = !clear && i < limit; });
      update();
    };
    fill(preview, h('div', { class: 'row' }, status, bulk), h('div', { class: 'list', onchange: update }, rows));
    update();
    go.onclick = async () => {
      const items = selected().map(c => c.text);
      if (!items.length || go.disabled) return;
      preview.inert = go.disabled = pick.disabled = pasted.disabled = true;
      const n = await act('addMemories', target.id, items);
      preview.inert = pick.disabled = pasted.disabled = false;
      if (n === undefined) return update();
      if (n && go.isConnected) closeModal();
      toast(n ? t('memory.importedToast', { bot: target.name, total: items.length, saved: n })
        : t('memory.noneImportedToast'));
      if (!n) draw();
    };
  };
  pasted.oninput = pick.onchange = draw;
  openModal(dialog(t('memory.importTitle'), [
    h('div', { class: 'muted small' }, t('memory.step1')),
    h('div', { class: 'row' }, h('div', { class: 'field grow small', style: 'white-space:normal' }, prompt),
      h('button', { class: 'btn ghost', onclick: async () => {
        try { await navigator.clipboard.writeText(prompt); toast(t('memory.promptCopied')); }
        catch { toast(t('memory.promptCopyFailed')); }
      } }, icon('copy', 14), ' ' + t('ui.copy'))),
    h('div', { class: 'muted small' }, t('memory.step2', { batch })), pasted,
    h('div', { class: 'row' }, h('span', { class: 'grow' }, t('memory.recipient')), pick),
    preview,
  ], [h('button', { class: 'btn', onclick: closeModal }, t('ui.cancel')), go], 'memory-import'));
}
