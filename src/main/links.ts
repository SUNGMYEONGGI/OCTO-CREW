import dns from 'node:dns/promises';
import type { IncomingMessage } from 'node:http';
import https from 'node:https';
import { BlockList, isIPv4 } from 'node:net';
import { aborted } from 'node:util';
import { previewUrl } from '../shared/links';
import type { LinkPreview } from '../shared/types';

// Restrict previews to public IPv4. Exclude special-use networks, multicast and reserved space.
const blocked = new BlockList();
for (const cidr of [
  '0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16', '172.16.0.0/12',
  '192.0.0.0/24', '192.0.2.0/24', '192.31.196.0/24', '192.52.193.0/24', '192.88.99.0/24',
  '192.168.0.0/16', '192.175.48.0/24', '198.18.0.0/15', '198.51.100.0/24', '203.0.113.0/24', '224.0.0.0/3',
]) {
  const [address, bits] = cidr.split('/');
  blocked.addSubnet(address, Number(bits));
}

const imageTypes = new Map([
  ['image/png', '89504e470d0a1a0a'], ['image/jpeg', 'ffd8ff'], ['image/gif', '47494638'], ['image/webp', '52494646'],
]);

// Never follow a redirect, inherit a proxy agent or resolve the hostname a second time.
async function download(url: URL, address: string, signal: AbortSignal, image = false): Promise<string> {
  const cap = image ? 256 * 1024 : 96 * 1024;
  const res = await new Promise<IncomingMessage>((resolve, reject) => {
    https.get(url, {
      signal, agent: false, family: 4, lookup: (_host, _options, cb) => cb(null, address, 4),
      headers: { Accept: image ? 'image/png,image/jpeg,image/gif,image/webp' : 'text/html', 'Accept-Encoding': 'identity' },
    }, resolve).once('error', reject);
  });
  try {
    const type = res.headers['content-type']?.split(';')[0].trim().toLowerCase() ?? '';
    if (res.statusCode !== 200 || (image ? !imageTypes.has(type) : type !== 'text/html')) return '';
    const chunks: Buffer[] = [];
    let length = 0, tail = '';
    for await (const chunk of res) {
      const data = Buffer.from(chunk);
      if (image && length + data.length > cap) return '';
      const part = data.subarray(0, cap - length);
      chunks.push(part);
      length += part.length;
      if (!image) {
        const text = tail + part.toString('latin1');
        if (/<\/head\s*>|<body\b/i.test(text)) break;
        if (length >= cap) return '';
        tail = text.slice(-16);
      }
    }
    const bytes = Buffer.concat(chunks, length);
    if (!image) return bytes.toString('utf8').split(/<\/head\s*>|<body\b/i, 1)[0];
    if (!bytes.subarray(0, 8).toString('hex').startsWith(imageTypes.get(type)!)) return '';
    if (type === 'image/webp' && bytes.toString('ascii', 8, 12) !== 'WEBP') return '';
    return 'data:' + type + ';base64,' + bytes.toString('base64');
  } finally {
    res.destroy();
  }
}

const entities: Record<string, string> = { amp: '&', gt: '>', lt: '<', quot: '"', apos: "'", nbsp: ' ' };
function plain(text: string, max: number) {
  return text.replace(/&(amp|gt|lt|quot|apos|nbsp|#\d{1,7}|#x[a-f0-9]{1,6});/gi, (_, key: string) => {
    if (key[0] !== '#') return entities[key.toLowerCase()];
    const n = Number(key.slice(1).replace(/^x/i, '0x'));
    return n <= 0x10ffff ? String.fromCodePoint(n) : '';
  }).replace(/[\s\x00-\x1f\u202a-\u202e\u2066-\u2069]+/g, ' ').trim().slice(0, max);
}

async function load(url: URL, signal: AbortSignal): Promise<LinkPreview | null> {
  const lookup = dns.lookup(url.hostname, { family: 4, all: true });
  const ips = await Promise.race([lookup, aborted(signal, lookup)]);
  if (!ips?.length || ips.some(ip => !isIPv4(ip.address) || blocked.check(ip.address))) return null;
  signal.throwIfAborted();
  const ip = ips[0].address;
  const head = (await download(url, ip, signal))
    .replace(/<!--[\s\S]*?(?:-->|$)|<(script|style|template|noscript)\b[^>]{0,4096}>[\s\S]*?(?:<\/\1\s*>|$)/gi, ' ');
  const tags = new Map<string, string>();
  for (const [tag] of head.matchAll(/<meta\s[^<>]{1,4096}>/gi)) {
    const attrs = new Map<string, string>();
    for (const m of tag.matchAll(/\s([a-z-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+))/gi)) {
      attrs.set(m[1].toLowerCase(), m[2] ?? m[3] ?? m[4]);
    }
    const name = (attrs.get('property') || attrs.get('name'))?.toLowerCase();
    if (name && !tags.has(name)) tags.set(name, attrs.get('content') || '');
  }
  const title = plain(tags.get('og:title') || /<title\b[^<>]{0,256}>([^<]{1,2048})<\/title>/i.exec(head)?.[1] || '', 160);
  if (!title) return null;
  const card: LinkPreview = { title, site: plain(tags.get('og:site_name') || '', 80),
    description: plain(tags.get('og:description') || tags.get('description') || '', 280) };
  const src = plain(tags.get('og:image') || '', 2049);
  if (src && src.length <= 2048 && !signal.aborted) {
    try {
      const image = previewUrl(new URL(src, url).href);
      if (image?.origin === url.origin) card.image = await download(image, ip, signal, true) || undefined;
    } catch { /* A bad thumbnail does not invalidate the title. */ }
  }
  return card;
}

export class LinkPreviews {
  private cache = new Map<string, Promise<LinkPreview | null>>();
  private controller = new AbortController();
  private active = 0;

  async get(raw: string): Promise<LinkPreview | null> {
    const url = previewUrl(raw);
    if (!url) return null;
    const cached = this.cache.get(url.href);
    if (cached) return cached;
    if (this.active >= 4) return null;
    if (this.cache.size >= 32) this.cache.delete(this.cache.keys().next().value!);
    const signal = AbortSignal.any([this.controller.signal, AbortSignal.timeout(5000)]);
    this.active++;
    const pending = load(url, signal).catch(() => null).then(card => signal.aborted ? null : card);
    this.cache.set(url.href, pending);
    const result = await pending;
    this.active--;
    if (!result && this.cache.get(url.href) === pending) this.cache.delete(url.href);
    return result;
  }

  clear() {
    this.controller.abort();
    this.controller = new AbortController();
    this.cache.clear();
  }
}
