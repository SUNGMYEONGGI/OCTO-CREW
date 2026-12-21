import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { Bot, Knowledge } from '../shared/types';
import { readBounded } from './files';
import { id } from './store';
import { readXlsx } from './xlsx';

export const extensions = ['txt', 'md', 'pdf', 'docx', 'xlsx'];
const maxBytes = 2 * 1024 * 1024;
const pdf = `ObjC.import('PDFKit');
function run(args) {
  const doc = $.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(args[0]));
  if (!doc.isNil() && !doc.isLocked) return ObjC.unwrap(doc.string) || '';
  return '';
}`;

async function extract(ext: string, data: Buffer): Promise<string> {
  if (ext === 'txt' || ext === 'md') return new TextDecoder('utf-8', { fatal: true }).decode(data);
  // Give native readers only the checked bytes, never the original path.
  const dir = await mkdtemp(path.join(os.tmpdir(), 'octo-read-'));
  const file = path.join(dir, 'document.' + ext);
  try {
    await writeFile(file, data, { mode: 0o600 });
    if (ext === 'xlsx') {
      const sheets = await readXlsx(file, 20, true);
      return sheets.filter(s => s.rows.some(r => r.some(Boolean)))
        .map(s => [s.name, ...s.rows.map(row => row.join('\t'))].join('\n')).join('\n\n');
    }
    const run = promisify(execFile);
    const options = { timeout: 15_000, maxBuffer: maxBytes + 16 };
    if (ext === 'docx') return (await run('/usr/bin/textutil', ['-format', 'docx', '-convert', 'txt', '-noload', '-nostore', '-stdout', file], options)).stdout;
    return (await run('/usr/bin/osascript', ['-l', 'JavaScript', '-e', pdf, file], options)).stdout;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

type Document = Omit<Required<Knowledge>, 'id'>;
const tooLarge = 'Bot 한 명에 저장할 수 있는 지식 본문은 총 2 MiB까지예요';

export async function readDocument(file: string): Promise<Document> {
  const name = path.basename(file).normalize();
  const ext = path.extname(name).slice(1).toLowerCase();
  if (!extensions.includes(ext) || /[\x00-\x1f]/.test(name)) throw new Error('지원하지 않는 지식 파일이에요');
  const data = await readBounded(file, maxBytes * 4).catch(() => { throw new Error('8 MiB 이하의 일반 파일을 선택해 주세요'); });
  const text = (await extract(ext, data).catch(() => { throw new Error('본문을 읽을 수 없어요. 문서 형식과 본문 크기(2 MiB)를 확인해 주세요'); })).trim();
  if (!text || text.includes('\0')) throw new Error('읽을 수 있는 텍스트가 없어요. 스캔본은 먼저 글자로 변환해 주세요');
  const bytes = Buffer.byteLength(text);
  if (bytes > maxBytes) throw new Error(tooLarge);
  return { name, bytes, text };
}

export function addDocument(bot: Bot, doc: Document) {
  const docs = bot.knowledge ??= [];
  if (docs.length >= 20) throw new Error('Bot마다 문서를 20개까지 추가할 수 있어요');
  if (docs.some(d => d.name.toLowerCase() === doc.name.toLowerCase())) throw new Error('같은 이름의 문서가 있어요. 기존 문서를 먼저 제거해 주세요');
  if (docs.reduce((total, d) => total + d.bytes, doc.bytes) > maxBytes) throw new Error(tooLarge);
  docs.push({ ...doc, id: id('doc') });
}

export function excerpt(text: string, query = '') {
  const at = text.toLowerCase().indexOf(query.trim().toLowerCase());
  if (at < 0) throw new Error('검색어를 찾지 못했어요');
  const start = Math.max(0, Math.min(at - 1800, text.length - 4000));
  return text.slice(start, start + 4000).replace(/^[\udc00-\udfff]|[\ud800-\udbff]$/g, '');
}
