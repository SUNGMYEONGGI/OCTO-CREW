import assert from 'node:assert/strict';
import { test } from 'node:test';
import { en } from '../src/renderer/i18n/en';
import { ko } from '../src/renderer/i18n/ko';
import { getLocale, intlLocale, resolveLocale, setLocale, t } from '../src/renderer/i18n';
import { previewMemories } from '../src/shared/memory';
import { describe } from '../src/shared/schedule';
import { defaultState } from '../src/main/store';

const placeholders = (text: string) => [...text.matchAll(/(?<!\$)\{(\w+)\}/g)].map(m => m[1]).sort();

test('ko and en catalogs share identical keys and placeholders with no empty entries', () => {
  const koKeys = Object.keys(ko).sort();
  const enKeys = Object.keys(en).sort();
  assert.deepEqual(enKeys, koKeys);
  for (const key of koKeys as (keyof typeof ko)[]) {
    assert.ok(ko[key].length > 0, `empty ko string: ${key}`);
    assert.ok(en[key].length > 0, `empty en string: ${key}`);
    assert.deepEqual(placeholders(en[key]), placeholders(ko[key]), `placeholder mismatch for ${key}`);
  }
});

test('resolveLocale, setLocale and t support auto detection and overrides', () => {
  assert.equal(resolveLocale('ko', 'en-US'), 'ko');
  assert.equal(resolveLocale('en', 'ko-KR'), 'en');
  assert.equal(resolveLocale('auto', 'ko-KR'), 'ko');
  assert.equal(resolveLocale('auto', 'en-US'), 'en');
  assert.equal(resolveLocale('auto', 'ja-JP'), 'en');

  assert.equal(setLocale('en', 'ko-KR'), 'en');
  assert.equal(getLocale(), 'en');
  assert.equal(intlLocale(), 'en-US');
  assert.equal(t('settings.tab.general'), 'General');
  assert.equal(t('memory.selectedMax', { n: 2, max: 10 }), '2 selected · up to 10');

  assert.equal(setLocale('ko', 'en-US'), 'ko');
  assert.equal(getLocale(), 'ko');
  assert.equal(intlLocale(), 'ko-KR');
  assert.equal(t('settings.tab.general'), '일반');
  assert.equal(t('memory.selectedMax', { n: 2, max: 10 }), '2개 선택 · 최대 10개');
});

test('schedule describe and memory preview localize to English while defaulting to Korean', () => {
  assert.equal(describe({ type: 'daily', time: '09:00' }), '매일 09:00');
  assert.equal(describe({ type: 'daily', time: '09:00' }, 'en'), 'Daily 09:00');
  assert.equal(describe({ type: 'interval', minutes: 15 }, 'en'), 'Every 15 min');
  assert.equal(describe({ type: 'weekly', days: [1, 2, 3, 4, 5], time: '09:00' }, 'en'), 'Weekdays 09:00');
  assert.equal(describe({ type: 'weekly', days: [1, 5], time: '17:00' }, 'en'), 'Weekly Mon·Fri 17:00');
  assert.equal(describe({ type: 'monthly', day: 31, time: '08:30' }, 'en'), 'Monthly day 31 08:30');
  assert.equal(describe({ type: 'cron', expression: '0 9 * * 1-5' }, 'en'), 'Custom 0 9 * * 1-5');
  assert.equal(describe({ type: 'webhook', key: 'k' }, 'en'), 'On webhook');
  assert.equal(describe({ type: 'file', path: '/tmp/a' }, 'en'), 'When /tmp/a changes');
  assert.equal(describe({ type: 'github', repo: 'o/r' }, 'en'), 'When PRs open or update in o/r');

  const bot = defaultState().bots[0];
  bot.memories.push({ id: 'm1', text: 'saved', ts: 1 });
  const text = ['- saved', '- dup', '- dup', '- ' + 'a'.repeat(2001)].join('\n');
  assert.deepEqual(previewMemories(text, bot).entries.map(e => e.reason), ['이미 저장됨', '', '목록 중복', '2,000자 초과']);
  assert.deepEqual(previewMemories(text, bot, 'en').entries.map(e => e.reason), ['Already saved', '', 'Duplicate in list', 'Over 2,000 chars']);
});
