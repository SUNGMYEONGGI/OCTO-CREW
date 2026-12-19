import type { SharedTemplate } from '../shared/types';
import { h, act, icon, openModal, closeModal, dialog, skillDetail, toast } from './ui';

export function templateDetails(t: SharedTemplate) {
  const skills = t.skills.map(s => skillDetail(s, '템플릿 스킬'));
  return [
    h('div', { class: 'row' }, h('strong', { class: 'grow' }, t.name),
      skills.length ? h('button', { class: 'btn', onclick: () => skills[0].scrollIntoView({ block: 'start' }) }, `스킬 ${skills.length}개 보기`) : h('span', { class: 'muted small' }, '스킬 없음')),
    h('div', { class: 'muted small' }, [t.label, t.model || '기본 모델'].filter(Boolean).join(' · ')),
    h('div', { class: 'label' }, '지시문'),
    h('div', { class: 'skill-body template-prompt' }, t.systemPrompt || '지시문 없음'),
    ...skills,
  ];
}

export function createTemplateButton(t: SharedTemplate) {
  const create = h('button', { class: 'btn primary', onclick: async () => {
    create.disabled = true;
    const id = await act('createTemplateBot', t);
    if (id) { closeModal(); window.app.select(id); }
    else create.disabled = false;
  } }, '이 템플릿으로 만들기');
  return create;
}

export function shareButtons(t: SharedTemplate) {
  return [
    h('button', { class: 'btn', onclick: async () => {
      if (await act('shareTemplate', t, 'copy')) toast('템플릿 코드를 복사했어요');
    } }, icon('copy', 14), ' 코드 복사'),
    h('button', { class: 'btn', onclick: () => act('shareTemplate', t, 'file') }, '파일로 저장'),
  ];
}

function preview(t: SharedTemplate, sharing: boolean) {
  openModal(dialog(sharing ? '템플릿 공유' : '템플릿 미리보기', [
    h('div', { class: 'muted small' }, sharing
      ? '지시문과 사용 중인 스킬 전문을 공유합니다. 민감한 내용이 없는지 확인하세요. 대화, 기억, 앱 연결과 루틴은 제외됩니다.'
      : '아래 지시문과 스킬을 새 Bot에만 추가합니다. 출처를 신뢰할 수 있을 때만 만드세요. 앱은 별도로 연결하세요.'),
    ...templateDetails(t),
  ], [
    h('button', { class: 'btn ghost', onclick: closeModal }, '취소'),
    h('button', { class: 'btn', onclick: async () => {
      if (await act('saveTemplate', t)) { closeModal(); toast('갤러리의 내 템플릿에 저장했어요'); }
    } }, '내 템플릿에 저장'),
    sharing ? shareButtons(t) : createTemplateButton(t),
  ], 'wide template-preview'));
}

export async function shareBot(id: string) {
  const t = await act('botTemplate', id);
  if (t) preview(t, true);
}

export async function importTemplate(text?: string) {
  const t = await act('previewTemplate', text);
  if (t) preview(t, false);
}

export function pasteTemplate() {
  const input = h('textarea', { class: 'field', rows: 10, 'aria-label': '템플릿 코드', placeholder: '복사한 템플릿 코드를 여기에 붙여넣으세요', spellcheck: 'false' });
  openModal(dialog('템플릿 코드 붙여넣기', input, [
    h('button', { class: 'btn', onclick: closeModal }, '취소'),
    h('button', { class: 'btn primary', onclick: () => importTemplate(input.value) }, '미리보기'),
  ], 'wide'));
  input.focus();
}
