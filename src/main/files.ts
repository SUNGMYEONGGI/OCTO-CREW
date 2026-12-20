import { constants } from 'node:fs';
import { open } from 'node:fs/promises';

// Check and read the same regular file, with a hard bound even if it grows.
export async function readBounded(file: string, max: number) {
  const fd = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await fd.stat();
    if (!stat.isFile() || stat.size > max) throw new Error('파일 크기 또는 종류를 확인해 주세요');
    const data = Buffer.alloc(stat.size + 1);
    const { bytesRead } = await fd.read(data);
    if (bytesRead !== stat.size) throw new Error('파일 읽기를 다시 시도해 주세요');
    return data.subarray(0, bytesRead);
  } finally {
    await fd.close();
  }
}
