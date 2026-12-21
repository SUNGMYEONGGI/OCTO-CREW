import type { Routine, Schedule, TimeSchedule } from './types';

export interface TimeInput {
  every_minutes?: number;
  daily_time?: string;
  weekdays?: string;
  weekly?: { days: number[]; time: string };
  monthly?: { day: number; time: string };
  cron?: string;
}

export const DAYS = [...'일월화수목금토'];
export const DAYS_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const daysOf = (locale: 'ko' | 'en' = 'ko') => (locale === 'en' ? DAYS_EN : DAYS);
const MIN_INTERVAL = 15;
export const isEvent = (s: Schedule): s is Exclude<Schedule, TimeSchedule> =>
  s.type === 'webhook' || s.type === 'file' || s.type === 'github';

function time(value: string) {
  if (typeof value !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) throw new Error('시각은 HH:MM 형식으로 입력해 주세요');
  return value;
}

export function timeSchedule(input: TimeInput): TimeSchedule {
  const { every_minutes, daily_time, weekdays, weekly, monthly, cron } = input;
  if ([every_minutes, daily_time, weekdays, weekly, monthly, cron].filter(v => v !== undefined).length !== 1) {
    throw new Error('시간 일정을 하나만 지정해 주세요');
  }
  if (daily_time !== undefined) return { type: 'daily', time: time(daily_time) };
  if (weekdays !== undefined) return { type: 'weekly', days: [1, 2, 3, 4, 5], time: time(weekdays) };
  if (weekly) {
    if (!Array.isArray(weekly.days) || !weekly.days.length || weekly.days.some(d => !Number.isInteger(d) || d < 0 || d > 6)) {
      throw new Error('실행할 요일을 골라 주세요 (일요일 0부터 토요일 6까지)');
    }
    return { type: 'weekly', days: [...new Set(weekly.days)].sort(), time: time(weekly.time) };
  }
  if (monthly) {
    if (!Number.isInteger(monthly.day) || monthly.day < 1 || monthly.day > 31) throw new Error('날짜는 1일부터 31일까지예요');
    return { type: 'monthly', day: monthly.day, time: time(monthly.time) };
  }
  if (cron !== undefined) {
    if (typeof cron !== 'string' || cron.length > 256) throw new Error('사용자 지정 일정은 256자 이내로 입력해 주세요');
    const expression = cron.trim().replace(/\s+/g, ' ');
    parseCron(expression);
    return { type: 'cron', expression };
  }
  if (typeof every_minutes !== 'number' || every_minutes < MIN_INTERVAL || !Number.isFinite(new Date(Date.now() + every_minutes * 60_000).getTime())) {
    throw new Error(`반복 간격은 최소 ${MIN_INTERVAL}분입니다`);
  }
  return { type: 'interval', minutes: Math.round(every_minutes) };
}

function field(text: string, min: number, max: number): number[] {
  const values = new Set<number>();
  for (const part of text.split(',')) {
    const match = /^(\*|\d{1,2})(?:-(\d{1,2}))?(?:\/(\d{1,2}))?$/.exec(part);
    if (!match) throw new Error(`일정 형식을 확인해 주세요 (${text})`);
    const [, start, end, step] = match;
    const all = start === '*';
    const low = all ? min : Number(start);
    const high = all ? max : Number(end ?? start);
    const by = Number(step ?? 1);
    if ((all && end) || (!all && !end && step) || low < min || high > max || low > high || !by || by > max - min + 1) {
      throw new Error(`일정 범위를 확인해 주세요 (${min}~${max})`);
    }
    for (let i = low; i <= high; i += by) values.add(i);
  }
  return [...values].sort((a, b) => a - b);
}

function parseCron(expression: string) {
  const parts = expression.split(' ');
  if (parts.length !== 5) throw new Error('분 시 일 월 요일 순서로 다섯 칸을 입력해 주세요');
  const [min, hour, day, month, weekday] = parts;
  if (day !== '*' && weekday !== '*') throw new Error('일과 요일 중 하나는 *로 입력해 주세요');
  const minutes = field(min, 0, 59);
  const slots = field(hour, 0, 23).flatMap(h => minutes.map(m => h * 60 + m));
  if (slots.some((v, i) => v - (i ? slots[i - 1] : slots[slots.length - 1] - 1440) < MIN_INTERVAL)) {
    throw new Error(`실행 시각은 최소 ${MIN_INTERVAL}분 간격으로 지정해 주세요`);
  }
  const days = field(day, 1, 31), months = field(month, 1, 12), weekdays = field(weekday, 0, 6);
  if (months.every(m => days[0] > new Date(2000, m, 0).getDate())) throw new Error('지정한 달에 해당 날짜가 없어요');
  return { slots, days, months, weekdays };
}

function nextCalendar(s: Exclude<TimeSchedule, { type: 'interval' }>, from: number): number {
  const cron = s.type === 'cron' ? parseCron(s.expression) : null;
  const slots = 'time' in s ? [Number(s.time.slice(0, 2)) * 60 + Number(s.time.slice(3))] : cron!.slots;
  const date = new Date(from);
  date.setHours(12, 0, 0, 0);
  // The longest wait for Feb 29 spans a non-leap century, e.g. 2096 to 2104.
  for (let i = 0; i <= 366 * 8; i++, date.setDate(date.getDate() + 1)) {
    const day = date.getDate(), month = date.getMonth(), weekday = date.getDay();
    if (s.type === 'weekly' && !s.days.includes(weekday)) continue;
    if (s.type === 'monthly' && s.day !== day) continue;
    if (cron && !cron.months.includes(month + 1)) {
      date.setMonth(month + 1, 0);
      continue;
    }
    if (cron && !(cron.days.includes(day) && cron.weekdays.includes(weekday))) continue;
    for (const slot of slots) {
      const h = Math.floor(slot / 60), m = slot % 60;
      const next = new Date(date.getFullYear(), month, day, h, m);
      // Date chooses the first repeated time. Reject normalization across a DST gap.
      if (+next > from && next.getHours() === h && next.getMinutes() === m) return +next;
    }
  }
  return Infinity;
}

export function nextRun(r: Pick<Routine, 'schedule' | 'lastRun' | 'createdAt' | 'scheduleChangedAt'>): number {
  const s = r.schedule;
  if (isEvent(s)) return Infinity;
  const from = Math.max(r.lastRun || r.createdAt, r.scheduleChangedAt || 0);
  if (s.type === 'interval') return from + s.minutes * 60_000;
  // Spring-forward can put two valid wall-clock slots less than 15 minutes apart.
  const earliest = s.type === 'cron' && r.lastRun ? (Math.floor(r.lastRun / 60_000) + MIN_INTERVAL) * 60_000 - 1 : 0;
  return nextCalendar(s, Math.max(from, earliest));
}

export const isWeekdays = (s: TimeSchedule) => s.type === 'weekly' && s.days.join() === '1,2,3,4,5';

export function describe(s: Schedule, locale: 'ko' | 'en' = 'ko'): string {
  if (locale === 'en') {
    switch (s.type) {
      case 'daily': return `Daily ${s.time}`;
      case 'interval': return `Every ${s.minutes} min`;
      case 'weekly': return isWeekdays(s) ? `Weekdays ${s.time}` : `Weekly ${s.days.map(d => DAYS_EN[d]).join('·')} ${s.time}`;
      case 'monthly': return `Monthly day ${s.day} ${s.time}`;
      case 'cron': return `Custom ${s.expression}`;
      case 'webhook': return 'On webhook';
      case 'file': return `When ${s.path} changes`;
      case 'github': return `When PRs open or update in ${s.repo}`;
    }
  }
  switch (s.type) {
    case 'daily': return `매일 ${s.time}`;
    case 'interval': return `${s.minutes}분마다`;
    case 'weekly': return isWeekdays(s) ? `평일 ${s.time}` : `매주 ${s.days.map(d => DAYS[d]).join('·')} ${s.time}`;
    case 'monthly': return `매월 ${s.day}일 ${s.time}`;
    case 'cron': return `사용자 지정 ${s.expression}`;
    case 'webhook': return '웹훅이 올 때';
    case 'file': return `${s.path} 폴더가 바뀔 때`;
    case 'github': return `${s.repo} PR이 열리거나 업데이트될 때`;
  }
}
