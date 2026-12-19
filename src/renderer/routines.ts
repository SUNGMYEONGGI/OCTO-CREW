import type { Broadcast, Routine } from '../shared/types';
import { DAYS, isEvent, isWeekdays, nextRun, timeSchedule, type TimeInput } from '../shared/schedule';
import { act, closeModal, dialog, fill, h, openModal } from './ui';

const format = new Intl.DateTimeFormat('ko-KR', { year: 'numeric', month: 'short', day: 'numeric', weekday: 'short', hourCycle: 'h23', hour: '2-digit', minute: '2-digit' });
const nextLabel = (ms: number) => ms <= Date.now() ? '실행 대기 중' : '다음 실행 ' + format.format(ms);

export function routineWhen(S: Broadcast, r: Routine) {
  const info = S.routineInfo[r.id];
  const next = !r.enabled ? '꺼짐' : S.routinePause ? '일시정지' : info?.nextRun ? nextLabel(info.nextRun) : '';
  return [info?.when, next].filter(Boolean).join(' · ');
}

export function resumeButton(id: string) {
  return h('button', { class: 'btn primary', onclick: () => act('resumeRoutines', id) }, '다시 시작');
}

export function openRoutine(S: Broadcast, convId?: string, routine?: Routine, back: (() => void) | null = null) {
  const s = routine?.schedule;
  if (s && isEvent(s)) return;
  const choices = S.convs.filter(c => !convId || c.id === convId).flatMap(c =>
    c.botIds.filter(id => !routine || routine.botId === id).map(id => ({
      convId: c.id, botId: id, name: (c.kind === 'group' ? c.name + ' · ' : '') + S.bots.find(b => b.id === id)?.name,
    })));
  const target = h('select', { class: 'select grow', disabled: choices.length < 2 }, choices.map(t => h('option', {}, t.name)));
  const prompt = h('textarea', { class: 'field', value: routine?.prompt || '', placeholder: '예) 새로 온 메일을 요약해 줘' });
  const repeat = h('select', { class: 'select', name: 'repeat' }, Object.entries({
    interval: '일정 간격', daily: '매일', weekdays: '평일', weekly: '매주', monthly: '매월', cron: '사용자 지정',
  }).map(([value, label]) => h('option', { value }, label)));
  repeat.value = s && isWeekdays(s) ? 'weekdays' : s?.type || 'daily';
  const time = h('input', { class: 'field', type: 'time', name: 'time', value: s && 'time' in s ? s.time : '09:00' });
  const minutes = h('input', { class: 'field', type: 'number', name: 'minutes', min: 15, value: s?.type === 'interval' ? s.minutes : 60 });
  const day = h('input', { class: 'field', type: 'number', min: 1, max: 31, value: s?.type === 'monthly' ? s.day : 1 });
  const days = DAYS.map((_, i) => h('input', { type: 'checkbox', name: 'day', value: i, checked: s?.type === 'weekly' && s.days.includes(i) }));
  const cron = h('input', { class: 'field', name: 'cron', maxlength: 256, value: s?.type === 'cron' ? s.expression : '0 9 * * 1-5' });
  const fields = h('div', { class: 'schedule-fields' });
  const preview = h('div', { class: 'preview small muted', 'aria-live': 'polite' });
  const save = h('button', { class: 'btn primary' }, '저장');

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
      preview.textContent = routine?.enabled === false ? '꺼진 상태로 저장해요' : S.routinePause ? '일시정지 중이에요. 다시 시작한 뒤 다음 일정부터 실행해요.' : nextLabel(next) + ' · 현지 시각';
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
      k === 'interval' && h('label', {}, '반복 간격 (분)', minutes),
      k === 'weekly' && h('div', { class: 'row' }, days.map((check, i) => h('label', {}, check, DAYS[i]))),
      k === 'monthly' && h('label', {}, '날짜 (해당 날짜가 없는 달은 건너뜁니다)', day),
      k === 'cron' && h('label', {}, '분 시 일 월 요일 (일요일 0~토요일 6)', cron,
        h('div', { class: 'muted small' }, '평일 오전 9시는 0 9 * * 1-5로 입력해요. 일과 요일 중 하나는 *로 두세요. 최소 간격은 15분이에요.')),
      k !== 'interval' && k !== 'cron' && h('label', {}, '실행 시각', time));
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
  openModal(dialog(routine ? '루틴 편집' : '일정 추가', [
    h('label', { class: 'row' }, '담당 Bot', target), h('label', {}, '작업', prompt),
    h('label', { class: 'row' }, '반복', repeat), fields, preview,
  ], [h('button', { class: 'btn ghost', onclick: closeModal }, '취소'), save], 'routine-editor'), back);
}
