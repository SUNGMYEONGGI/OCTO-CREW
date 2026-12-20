import { execFile } from 'node:child_process';
import { lstatSync, realpathSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { MAIL_UNCONFIRMED } from '../shared/types';
import { readBounded } from './files';

const header = z.string().min(1).max(512).regex(/^[^\p{Cc}\p{Cf}\u2028\u2029]+$/u);
export const fields = z.strictObject({
  to: z.email().max(254),
  subject: header,
  body: z.string().max(100_000).regex(/^[^\0]*$/),
});
export const schema = fields.extend({
  attachments: z.array(header).max(5).optional().describe('Bot 작업 폴더의 상대 경로 최대 5개, 합계 20 MiB 이하'),
});
export type Draft = z.infer<typeof schema>;
export type Approved = Awaited<ReturnType<typeof prepare>> & { edited: z.infer<typeof fields>; signal: AbortSignal };

// Keep the bytes the user is about to approve. Never reopen a model-supplied path afterwards.
export async function prepare(ws: string, input: unknown) {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new Error('수신자 한 명의 이메일 주소, 제목, 본문과 첨부 목록을 확인해 주세요');
  const files = new Map<string, Buffer>();
  let remaining = 20 * 1024 * 1024;
  for (const rel of parsed.data.attachments ?? []) {
    const name = path.basename(rel);
    if (path.isAbsolute(rel) || rel.split('/').some(part => !part || part.startsWith('.')) || files.has(name)) {
      throw new Error('작업 폴더 안에서 이름이 서로 다른 일반 파일을 선택해 주세요');
    }
    try {
      // Resolve only the trusted parent. Keep the Bot directory in the no-follow open.
      const file = path.join(realpathSync.native(path.dirname(ws)), path.basename(ws), rel);
      const stat = lstatSync(file);
      if (!stat.isFile() || realpathSync.native(file).normalize() !== file.normalize()) throw new Error();
      const bytes = await readBounded(file, remaining, stat);
      files.set(name, bytes);
      remaining -= bytes.length;
    } catch {
      throw new Error('첨부 파일의 경로와 전체 크기(20 MiB 이하)를 확인해 주세요. 링크는 첨부할 수 없어요');
    }
  }
  return { source: parsed.data, files };
}

// Only this fixed program runs. The message and paths travel as JSON over stdin.
export const script = `ObjC.import('Foundation');
const input = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile;
const draft = JSON.parse(ObjC.unwrap($.NSString.alloc.initWithDataEncoding(input, $.NSUTF8StringEncoding)));
const mail = Application('com.apple.mail');
const message = mail.OutgoingMessage({ subject: draft.subject, content: draft.body, visible: false }).make();
message.toRecipients.push(mail.ToRecipient({ address: draft.to }));
for (const file of draft.attachments) message.content.attachments.push(mail.Attachment({ fileName: Path(file) }));
if (draft.attachments.length && message.content.attachments.length < draft.attachments.length) throw new Error('attachment');
message.visible = true;
mail.activate();`;

function compose(input: string, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = execFile('/usr/bin/osascript', ['-l', 'JavaScript', '-e', script], { timeout: 60_000, signal }, err => err ? reject(err) : resolve());
    child.stdin!.on('error', reject).end(input);
  });
}

export async function open({ files, edited, signal }: Approved, check: () => void, run = compose) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'octo-mail-'));
  try {
    const attachments: string[] = [];
    for (const [name, bytes] of files) {
      // Preserve the original names even on case-insensitive temporary volumes.
      const file = path.join(await mkdtemp(path.join(dir, 'file-')), name);
      await writeFile(file, bytes, { flag: 'wx', mode: 0o600 });
      attachments.push(file);
    }
    check();
    signal.throwIfAborted();
    // Mail may create the draft before adding attachments or returning control.
    try {
      await run(JSON.stringify({ ...edited, attachments }), signal);
    } catch {
      throw new Error(MAIL_UNCONFIRMED + ' 창이 열리지 않으면 시스템 설정에서 Mail 자동화 권한을 확인해 주세요.');
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
