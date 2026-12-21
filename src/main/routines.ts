import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { nextRun, timeSchedule, type TimeInput } from '../shared/schedule';
import type { Routine, Schedule } from '../shared/types';

export { describe, isEvent, nextRun, timeSchedule, type TimeInput } from '../shared/schedule';
export const MAX_ENABLED = 20;
export const MAX_FAILURES = 10;

export interface ScheduleInput extends TimeInput {
  webhook?: boolean;
  watch_path?: string;
  github_repo?: string;
}

export function validateSchedule(input: ScheduleInput): Schedule {
  const { webhook, watch_path, github_repo, every_minutes, daily_time, weekdays, weekly, monthly, cron } = input;
  const events = [webhook || undefined, watch_path, github_repo].filter(v => v !== undefined);
  if (!events.length) return timeSchedule(input);
  if (events.length > 1 || [every_minutes, daily_time, weekdays, weekly, monthly, cron].some(v => v !== undefined)) {
    throw new Error('일정이나 이벤트 중 하나만 지정해 주세요');
  }
  if (webhook === true) return { type: 'webhook', key: crypto.randomBytes(12).toString('hex') };
  if (watch_path?.trim()) {
    const full = path.resolve(watch_path.replace(/^~(?=\/|$)/, os.homedir()));
    if (!fs.existsSync(full)) throw new Error(`폴더가 없습니다: ${full}`);
    return { type: 'file', path: full };
  }
  if (github_repo && /^[\w.-]+\/[\w.-]+$/.test(github_repo)) return { type: 'github', repo: github_repo };
  throw new Error('감시 폴더 경로나 owner/name 형식의 저장소를 입력해 주세요');
}

export const isDue = (routine: Routine, now: number): boolean => routine.enabled && now >= nextRun(routine);
