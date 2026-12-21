import { constants, type Stats } from 'node:fs';
import { open } from 'node:fs/promises';

// Darwin's O_NOFOLLOW_ANY applies to every path component at open(2). Node exposes only O_NOFOLLOW.
const O_NOFOLLOW_ANY = 0x20000000;

// Check and read the same regular file, with a hard bound even if it grows.
export async function readBounded(file: string, max: number, expected?: Pick<Stats, 'dev' | 'ino'>) {
  const noFollow = expected && process.platform === 'darwin' ? O_NOFOLLOW_ANY : constants.O_NOFOLLOW;
  const fd = await open(file, constants.O_RDONLY | noFollow | constants.O_NONBLOCK);
  try {
    const stat = await fd.stat();
    if (expected && (stat.ino !== expected.ino || stat.dev !== expected.dev || stat.nlink !== 1)) throw new Error('파일이 변경되었어요');
    if (!stat.isFile() || stat.size > max) throw new Error('파일 크기 또는 종류를 확인해 주세요');
    const data = Buffer.alloc(stat.size + 1);
    const { bytesRead } = await fd.read(data);
    if (bytesRead !== stat.size) throw new Error('파일 읽기를 다시 시도해 주세요');
    return data.subarray(0, bytesRead);
  } finally {
    await fd.close();
  }
}
