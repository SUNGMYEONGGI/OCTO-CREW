import type { Broadcast, Routine } from '../shared/types';
import { daysOf, describe, isEvent, isWeekdays, nextRun, timeSchedule, type TimeInput } from '../shared/schedule';
import { getLocale, intlLocale, t } from './i18n';
import { act, closeModal, dialog, fill, h, openModal } from './ui';

const formatters = new Map<string, Intl.DateTimeFormat>();
const formatDate = (ms: number) => {
  const loc = intlLocale();
  let fmt = formatters.get(loc);
  if (!fmt) formatters.set(loc, (fmt = new Intl.DateTimeFormat(loc, { year: 'numeric', month: 'short', day: 'numeric', weekday: 'short', hourCycle: 'h23', hour: '2-digit', minute: '2-digit' })));
  return fmt.format(ms);
};
const nextLabel = (ms: number) => (ms <= Date.now() ? t('routine.pending') : t('routine.nextRun', { when: formatDate(ms) }));

export function routineWhen(S: Broadcast, r: Routine) {
  const info = S.routineInfo[r.id];
  const next = !r.enabled ? t('routine.off') : S.routinePause ? t('routine.paused') : info?.nextRun ? nextLabel(info.nextRun) : '';
  return [describe(r.schedule, getLocale()), next].filter(Boolean).join(' · ');
}

export function resumeButton(id: string) {
  return h('button', { class: 'btn primary', onclick: () => act('resumeRoutines', id) }, t('routine.resume'));
}

export function openRoutine(S: Broadcast, convId?: string, routine?: Routine, back: (() => void) | null = null) {
  const s = routine?.schedule;
  if (s && isEvent(s)) return;
  const choices = S.convs.filter(c => !convId || c.id === convId).flatMap(c =>
    c.botIds.filter(id => !routine || routine.botId === id).map(id => ({
      convId: c.id, botId: id, name: (c.kind === 'group' ? c.name + ' · ' : '') + S.bots.find(b => b.id === id)?.name,
    })));
  const target = h('select', { class: 'select grow', disabled: choices.length < 2 }, choices.map(t => h('option', {}, t.name)));
  const prompt = h('textarea', { class: 'field', value: routine?.prompt || '', placeholder: t('routine.promptPlaceholder') });
  const repeat = h('select', { class: 'select', name: 'repeat' }, (['interval', 'daily', 'weekdays', 'weekly', 'monthly', 'cron'] as const)
    .map(value => h('option', { value }, t(`routine.repeat.${value}`))));
  repeat.value = s && isWeekdays(s) ? 'weekdays' : s?.type || 'daily';
  const time = h('input', { class: 'field', type: 'time', name: 'time', value: s && 'time' in s ? s.time : '09:00' });
  const minutes = h('input', { class: 'field', type: 'number', name: 'minutes', min: 15, value: s?.type === 'interval' ? s.minutes : 60 });
  const day = h('input', { class: 'field', type: 'number', min: 1, max: 31, value: s?.type === 'monthly' ? s.day : 1 });
  const dayNames = daysOf(getLocale());
  const days = dayNames.map((_, i) => h('input', { type: 'checkbox', name: 'day', value: i, checked: s?.type === 'weekly' && s.days.includes(i) }));
  const cron = h('input', { class: 'field', name: 'cron', maxlength: 256, value: s?.type === 'cron' ? s.expression : '0 9 * * 1-5' });
  const fields = h('div', { class: 'schedule-fields' });
  const preview = h('div', { class: 'preview small muted', 'aria-live': 'polite' });
  const save = h('button', { class: 'btn primary' }, t('ui.save'));

  function input(): TimeInput {
    switch (repeat.value) {
      case 'interval': return { every_minutes: minutes.valueAsNumber };
      case 'weekdays': return { weekdays: time.value };
      case 'weekly': return { weekly: { days: days.filter(d => d.checked).map(d => Number(d.value)), time: time.value } };
      case 'monthly': return { monthly: { day: day.valueAsNumber, time: time.value } };
      case 'cron': return { cron: cron.value };
      default: return { daily_time: time.value };
    }
  }
  function update() {
    try {
      const schedule = timeSchedule(input());
      const now = Date.now();
      const next = routine && JSON.stringify(schedule) === JSON.stringify(s) ? nextRun(routine)
        : nextRun({ schedule, createdAt: now, lastRun: routine?.lastRun ?? 0, scheduleChangedAt: now });
      preview.classList.remove('danger');
      preview.textContent = routine?.enabled === false ? t('routine.saveDisabled') : S.routinePause ? t('routine.savePaused') : nextLabel(next) + t('routine.localTime');
      save.disabled = !prompt.value.trim() || target.selectedIndex < 0;
    } catch (error) {
      preview.classList.add('danger');
      preview.textContent = (error as Error).message;
      save.disabled = true;
    }
  }
  function draw() {
    const k = repeat.value;
    fill(fields,
      k === 'interval' && h('label', {}, t('routine.intervalMinutes'), minutes),
      k === 'weekly' && h('div', { class: 'row' }, days.map((check, i) => h('label', {}, check, dayNames[i]))),
      k === 'monthly' && h('label', {}, t('routine.monthlyDay'), day),
      k === 'cron' && h('label', {}, t('routine.cronLabel'), cron,
        h('div', { class: 'muted small' }, t('routine.cronHint'))),
      k !== 'interval' && k !== 'cron' && h('label', {}, t('routine.timeLabel'), time));
    update();
  }
  repeat.onchange = draw;
  fields.oninput = prompt.oninput = update;
  save.onclick = async () => {
    const choice = choices[target.selectedIndex];
    save.disabled = true;
    const id = await act('saveTimeRoutine', choice.convId, choice.botId, { prompt: prompt.value, ...input() }, routine?.id);
    if (id && save.isConnected) closeModal();
    else update();
  };
  draw();
  openModal(dialog(routine ? t('routine.editTitle') : t('routine.addTitle'), [
    h('label', { class: 'row' }, t('routine.botLabel'), target), h('label', {}, t('routine.taskLabel'), prompt),
    h('label', { class: 'row' }, t('routine.repeatLabel'), repeat), fields, preview,
  ], [h('button', { class: 'btn ghost', onclick: closeModal }, t('ui.cancel')), save], 'routine-editor'), back);
}
