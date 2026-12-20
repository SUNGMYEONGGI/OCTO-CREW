import { MEMORY_LIMITS, type Bot, type Memory } from '../shared/types';
import { previewMemories } from '../shared/memory';
import { act, closeModal, dialog, fill, h, icon, openModal, toast } from './ui';

const { count, chars, batch } = MEMORY_LIMITS;

export function knowledgeSection(bot: Bot) {
  const docs = bot.knowledge ?? [];
  return [
    h('div', { class: 'section-title' }, '지식 문서', h('button', { class: 'btn ghost', onclick: () => act('addKnowledge', bot.id) }, '문서 추가')),
    docs.length ? h('div', { class: 'list knowledge-list' }, docs.map(doc =>
      h('div', { class: 'row small' }, h('span', { class: 'grow ellipsis', title: doc.name }, doc.name),
        h('span', { class: 'muted' }, `${(doc.bytes / 1024).toFixed(1)} KB`),
        h('button', { class: 'x', title: '이 Bot에서 문서 제거', 'aria-label': doc.name + ' 제거', onclick: () => act('removeKnowledge', bot.id, doc.id) }, '×')))) : null,
    h('div', { class: 'hint' }, 'PDF, DOCX, XLSX, MD, TXT · 파일당 8 MiB까지. 이 Bot이 필요할 때 본문 일부를 모델에 보냅니다.'),
  ];
}

function memoryRow(bot: Bot, m: Memory) {
  // The panel can skip a redraw while a neighbouring field is focused.
  let original = m.text;
  // A single-line input would silently strip line breaks in existing facts.
  const multiline = /[\r\n]/.test(m.text) || m.text.length > chars;
  const field = h(multiline ? 'textarea' : 'input', {
    class: 'field grow memory-text', value: m.text, title: new Date(m.ts).toLocaleString('ko-KR'), 'aria-label': '메모리 수정',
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
    h('button', { class: 'x', title: '메모리 삭제', onclick: () => act('deleteMemory', bot.id, m.id, original) }, '×'));
}

export function memorySection(bot: Bot, bots: Bot[]) {
  return [
    h('div', { class: 'section-title' }, '기억', h('span', {}, `${bot.memories.length} / ${count}`)),
    h('div', { class: 'list' },
      bot.memories.map((m) => memoryRow(bot, m)),
      h('button', { class: 'btn ghost', style: 'margin:4px 8px', onclick: () => openMemoryImport(bots, bot) }, icon('download', 14), ' 다른 AI에서 가져오기'),
      h('input', { class: 'field', style: 'border:0;padding:10px 14px', placeholder: '메모리 추가 (Enter)', onkeydown: async (e) => {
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
const MEMORY_EXPORT_PROMPT = '지금까지 나에 대해 기억하거나 알고 있는 사실(이름, 직업, 프로젝트, 선호, 자주 쓰는 도구, 진행 중인 일 등)을 빠짐없이 한 줄에 하나씩 "- "로 시작하는 목록으로만 출력해 줘. 설명이나 머리말은 쓰지 마.';
export function openMemoryImport(bots: Bot[], bot?: Bot) {
  const pick = h('select', { class: 'select', 'aria-label': '받을 Bot' }, bots.map((b) => h('option', { value: b.id, selected: b.id === bot?.id }, b.name)));
  const pasted = h('textarea', { class: 'field', style: 'min-height:86px', 'aria-label': '가져올 기억', placeholder: '다른 AI가 출력한 목록을 여기에 붙여 넣으세요' });
  const preview = h('div', { class: 'memory-preview' });
  const go = h('button', { class: 'btn primary', disabled: true }, '가져오기');
  const draw = () => {
    const target = window.app.getState()?.bots.find(b => b.id === pick.value);
    fill(preview);
    go.disabled = true;
    go.textContent = '가져오기';
    if (!target) return;
    const { entries, limit } = previewMemories(pasted.value, target);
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
      status.textContent = limit ? `${n}개 선택 · 최대 ${Math.min(choices.length, limit)}개` : '저장 공간이 가득 찼어요';
      bulk.disabled = !limit || !choices.length;
      bulk.textContent = n ? '선택 해제' : choices.length > limit ? `앞 ${limit}개 선택` : '전체 선택';
      go.textContent = `${n}개 가져오기`;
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
      toast(n ? `${target.name}의 메모리에 선택한 ${items.length}개 중 ${n}개를 저장했어요`
        : '저장한 메모리가 없어요. 중복 여부와 남은 공간을 확인해 주세요');
      if (!n) draw();
    };
  };
  pasted.oninput = pick.onchange = draw;
  openModal(dialog('메모리 가져오기', [
    h('div', { class: 'muted small' }, '1. 아래 프롬프트를 복사해 ChatGPT·Claude 같은 다른 AI에 보내세요.'),
    h('div', { class: 'row' }, h('div', { class: 'field grow small', style: 'white-space:normal' }, MEMORY_EXPORT_PROMPT),
      h('button', { class: 'btn ghost', onclick: async () => {
        try { await navigator.clipboard.writeText(MEMORY_EXPORT_PROMPT); toast('프롬프트를 복사했어요'); }
        catch { toast('복사하지 못했어요. 프롬프트를 직접 선택해 복사해 주세요'); }
      } }, icon('copy', 14), ' 복사')),
    h('div', { class: 'muted small' }, `2. 답변을 붙여 넣고 저장할 기억을 고르세요. 한 번에 최대 ${batch}개까지 가져올 수 있어요.`), pasted,
    h('div', { class: 'row' }, h('span', { class: 'grow' }, '받을 Bot'), pick),
    preview,
  ], [h('button', { class: 'btn', onclick: closeModal }, '취소'), go], 'memory-import'));
}
