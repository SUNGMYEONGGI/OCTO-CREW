import { MEMORY_LIMITS, type Bot } from './types';

export function codePointCount(text: string): number {
  let n = 0;
  for (const _ of text) n++;
  return n;
}

export function previewMemories(pasted: string, bot: Bot) {
  const { chars, count, batch } = MEMORY_LIMITS;
  const saved = new Set(bot.memories.map(m => m.text.trim()));
  const seen = new Set<string>();
  const entries = pasted.split(/\r\n?|\n/).flatMap(line => {
    const text = line.replace(/^\s*([-*•]|\d+[.)])\s*/, '').trim();
    if (!text) return [];
    const reason = saved.has(text) ? '이미 저장됨' : seen.has(text) ? '목록 중복'
      : codePointCount(text) > chars ? chars.toLocaleString('ko-KR') + '자 초과' : '';
    seen.add(text);
    return [{ text, reason }];
  });
  return { entries, limit: Math.max(0, Math.min(batch, count - bot.memories.length)) };
}
