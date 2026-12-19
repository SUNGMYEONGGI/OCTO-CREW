import fs from 'node:fs';
import { z } from 'zod';
import type { SharedTemplate } from '../shared/types';

export const HEX_COLOR = /^#[0-9a-f]{6}$/i;
export const MODEL_ID = /^[\w.:/[\]-]{0,100}$/;
const MAX_BYTES = 2 * 1024 * 1024;
const invalid = 'Bot 템플릿의 형식과 스킬 이름을 확인해 주세요';
const tooLarge = 'Bot 템플릿은 2 MiB까지 열 수 있어요';

// The same allowlist applies to files, pasted codes, saved copies and creation.
const format = z.object({
  octocrewTemplate: z.literal(1).optional(), characterbotTemplate: z.literal(1).optional(),
  name: z.string().trim().min(1).regex(/^[^\r\n\u2028\u2029]+$/), label: z.string().default(''),
  color: z.string().regex(HEX_COLOR).optional(), shape: z.number().int().min(0).max(3).optional(),
  systemPrompt: z.string().default(''), model: z.string().regex(MODEL_ID).default(''),
  skills: z.array(z.object({
    name: z.string().trim().min(1), description: z.string().default(''), body: z.string().default(''),
  })).max(256).default([]),
});

export function template(input: unknown): SharedTemplate {
  const parsed = format.safeParse(input);
  if (!parsed.success) throw new Error(invalid);
  const { characterbotTemplate, octocrewTemplate, ...fields } = parsed.data;
  if (!characterbotTemplate && !octocrewTemplate) throw new Error(invalid);
  const names = fields.skills.map(s => s.name);
  if (new Set(names).size !== names.length) throw new Error('템플릿에 이름이 같은 스킬이 여러 개 있어요');
  const result = { octocrewTemplate: 1 as const, ...fields };
  if (Buffer.byteLength(JSON.stringify(result)) > MAX_BYTES) throw new Error(tooLarge);
  return result;
}

export function parseTemplate(text: string): SharedTemplate {
  if (typeof text !== 'string') throw new Error(invalid);
  if (Buffer.byteLength(text) > MAX_BYTES) throw new Error(tooLarge);
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { throw new Error(invalid); }
  return template(raw);
}

export function readTemplate(file: string) {
  const stat = fs.statSync(file);
  if (!stat.isFile() || stat.size > MAX_BYTES) throw new Error(tooLarge);
  return parseTemplate(fs.readFileSync(file, 'utf8'));
}
