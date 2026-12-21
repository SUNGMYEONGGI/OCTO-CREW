import type { SharedTemplate } from '../shared/types';
import { t } from './i18n';
import { h, act, icon, openModal, closeModal, dialog, skillDetail, toast } from './ui';

export function templateDetails(tData: SharedTemplate) {
  const skills = tData.skills.map(s => skillDetail(s, t('share.templateSkill')));
  return [
    h('div', { class: 'row' }, h('strong', { class: 'grow' }, tData.name),
      skills.length ? h('button', { class: 'btn', onclick: () => skills[0].scrollIntoView({ block: 'start' }) }, t('share.viewSkills', { count: skills.length })) : h('span', { class: 'muted small' }, t('share.noSkills'))),
    h('div', { class: 'muted small' }, [tData.label, tData.model || t('share.defaultModel')].filter(Boolean).join(' · ')),
    h('div', { class: 'label' }, t('share.instructions')),
    h('div', { class: 'skill-body template-prompt' }, tData.systemPrompt || t('share.noInstructions')),
    ...skills,
  ];
}

export function createTemplateButton(tpl: SharedTemplate) {
  const create = h('button', { class: 'btn primary', onclick: async () => {
    create.disabled = true;
    const id = await act('createTemplateBot', tpl);
    if (id) { closeModal(); window.app.select(id); }
    else create.disabled = false;
  } }, t('share.createFrom'));
  return create;
}

export function shareButtons(tpl: SharedTemplate) {
  return [
    h('button', { class: 'btn', onclick: async () => {
      if (await act('shareTemplate', tpl, 'copy')) toast(t('share.copied'));
    } }, icon('copy', 14), t('share.copyCode')),
    h('button', { class: 'btn', onclick: () => act('shareTemplate', tpl, 'file') }, t('share.saveFile')),
  ];
}

function preview(tpl: SharedTemplate, sharing: boolean) {
  openModal(dialog(sharing ? t('share.shareTitle') : t('share.previewTitle'), [
    h('div', { class: 'muted small' }, sharing ? t('share.shareWarn') : t('share.importWarn')),
    ...templateDetails(tpl),
  ], [
    h('button', { class: 'btn ghost', onclick: closeModal }, t('ui.cancel')),
    h('button', { class: 'btn', onclick: async () => {
      if (await act('saveTemplate', tpl)) { closeModal(); toast(t('share.savedToast')); }
    } }, t('share.saveMyTemplate')),
    sharing ? shareButtons(tpl) : createTemplateButton(tpl),
  ], 'wide template-preview'));
}

export async function shareBot(id: string) {
  const tpl = await act('botTemplate', id);
  if (tpl) preview(tpl, true);
}

export async function importTemplate(text?: string) {
  const tpl = await act('previewTemplate', text);
  if (tpl) preview(tpl, false);
}

export function pasteTemplate() {
  const input = h('textarea', { class: 'field', rows: 10, 'aria-label': t('share.pasteLabel'), placeholder: t('share.pastePlaceholder'), spellcheck: 'false' });
  openModal(dialog(t('share.pasteTitle'), input, [
    h('button', { class: 'btn', onclick: closeModal }, t('ui.cancel')),
    h('button', { class: 'btn primary', onclick: () => importTemplate(input.value) }, t('share.preview')),
  ], 'wide'));
  input.focus();
}
