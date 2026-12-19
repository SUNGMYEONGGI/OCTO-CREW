import { MEMORY_LIMITS, type Bot, type Memory } from '../shared/types';
import { id } from './store';

const { count, chars, batch } = MEMORY_LIMITS;

function codePointCount(text: string): number {
  let n = 0;
  for (const _ of text) n++;
  return n;
}

function writeMemory(bot: Bot, raw: string, current?: Memory): Memory | { error: string } {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text) return { error: '기억할 내용을 입력해 주세요' };
  if (!current && bot.memories.length >= count) return { error: `Bot마다 메모리를 ${count}개까지 저장할 수 있어요. 기존 메모리를 지운 뒤 추가해 주세요` };
  // Older saves can exceed the limit. Let users shorten them in stages.
  const limit = current ? Math.max(chars, codePointCount(current.text) - 1) : chars;
  if (text.length > limit * 2 || codePointCount(text) > limit) return { error: `메모리 한 개는 ${chars.toLocaleString('ko-KR')}자까지 저장할 수 있어요. 기존 긴 메모리는 더 짧게 수정해 주세요` };
  if (bot.memories.some((m) => m !== current && m.text.trim() === text)) return { error: '이미 저장한 메모리예요' };
  if (current) return Object.assign(current, { text, ts: Date.now() });
  const memory = { id: id('mem'), text, ts: Date.now() };
  bot.memories.push(memory);
  return memory;
}

export function remember(bot: Bot, text: string, current?: Memory): string {
  const result = writeMemory(bot, text, current);
  if ('error' in result) throw new Error(result.error);
  return result.id;
}

// Older remember calls made in the same millisecond shared an id.
function memoryIndex(bot: Bot, memId: string, original?: string): number {
  const index = bot.memories.findIndex((m) => m.id === memId && (original === undefined || m.text === original));
  if (index < 0) throw new Error('메모리를 찾을 수 없어요');
  if (original === undefined && bot.memories.findLastIndex((m) => m.id === memId) !== index) {
    throw new Error('같은 ID의 메모리가 여러 개예요. 세부 정보에서 직접 수정하거나 지워 주세요');
  }
  return index;
}

export function forget(bot: Bot, memId: string, original?: string) {
  bot.memories.splice(memoryIndex(bot, memId, original), 1);
}

export function memoryActions(getBot: (id: string) => Bot) {
  return {
    addMemory(botId: string, text: string) {
      return remember(getBot(botId), text);
    },
    addMemories(botId: string, texts: string[]): number {
      if (!Array.isArray(texts)) throw new Error('메모리 목록을 확인해 주세요');
      const bot = getBot(botId);
      const before = bot.memories.length;
      for (const text of texts.slice(0, batch)) writeMemory(bot, text);
      return bot.memories.length - before;
    },
    updateMemory(botId: string, memId: string, text: string, original?: string) {
      const bot = getBot(botId);
      remember(bot, text, bot.memories[memoryIndex(bot, memId, original)]);
      return true;
    },
    deleteMemory(botId: string, memId: string, original?: string) {
      forget(getBot(botId), memId, original);
    },
  };
}

export function memoryPrompt(memories: readonly Memory[]): string {
  const heading = '\n\n기억하고 있는 사실:';
  let remaining = 12_000 - codePointCount(heading);
  let lines = '';
  // Imports can share a timestamp. Prefer later arrivals without reordering the saved list.
  for (const m of [...memories].reverse().sort((a, b) => b.ts - a.ts)) {
    // Bound the temporary array even for very large legacy entries.
    const preview = [...m.text.slice(0, 2 * chars + 1)];
    const text = preview.length > chars ? preview.slice(0, chars - 1).join('') + '…' : m.text;
    const line = `\n- [${m.id}] ${text}`;
    remaining -= codePointCount(line);
    if (remaining < 0) break;
    lines += line;
  }
  return lines ? heading + lines : '';
}
