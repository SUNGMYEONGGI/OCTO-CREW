import assert from 'node:assert/strict';
import dns from 'node:dns/promises';
import { EventEmitter } from 'node:events';
import https from 'node:https';
import { Readable } from 'node:stream';
import { test, type TestContext } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { LinkPreviews } from '../src/main/links';
import { previewUrl } from '../src/shared/links';

const site = 'https://example.org/page';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
const page = (image = '') => '<head><title>Fallback</title><meta content="Tests &amp; data" property="og:title">' +
  '<meta name="description" content="A &#x26; B"><meta property="og:site_name" content="Papers">' +
  '<meta property="og:image" content="' + image + '"></head><body><meta property="og:title" content="ignore"></body>';

function network(t: TestContext) {
  const source = { status: 200, type: 'text/html; charset=utf-8', image: png, html: page('/icon.png'), ips: ['93.184.216.34'], stall: false };
  const requests: { url: URL; options: https.RequestOptions }[] = [];
  const resolve = t.mock.method(dns, 'lookup', async () => source.ips.map(address => ({ address, family: 4 })));
  t.mock.method(https, 'get', (url: URL, options: https.RequestOptions, cb: (response: Readable) => void) => {
    requests.push({ url, options });
    const image = url.pathname === '/icon.png';
    const body = image ? source.image : Buffer.from(source.html);
    const stream = Readable.from([body.subarray(0, 43), body.subarray(43)]);
    const req = new EventEmitter();
    if (source.stall) options.signal!.addEventListener('abort', () => req.emit('error', new Error('aborted')));
    else queueMicrotask(() => cb(Object.assign(stream, { statusCode: source.status, headers: {
      'content-type': image ? 'image/png' : source.type, location: 'https://127.0.0.1/',
    } })));
    return req;
  });
  return { source, requests, resolve, previews: new LinkPreviews() };
}

test('only explicit public HTTPS DNS names can be previewed, private and mixed DNS answers never connect', async t => {
  const { previews, source, requests, resolve } = network(t);
  for (const url of ['file:///tmp/test', 'http://example.org', 'https://server', 'https://localhost.', 'https://test.local',
    'https://host.internal', 'https://demo.lan', 'https://example.org:80', 'https://u:p@example.org', 'https://127.1', 'https://0x7f000001',
    'https://[::ffff:127.0.0.1]/', site + 'x'.repeat(2100), 'bad']) {
    assert.equal(previewUrl(url), null, url);
    assert.equal(await previews.get(url), null);
  }
  assert.equal(resolve.mock.callCount(), 0);
  for (const ip of ['0.0.0.0', '10.0.0.2', '100.64.0.1', '127.0.0.1', '169.254.169.254', '172.31.50.1', '192.168.0.1',
    '192.0.0.1', '192.0.2.1', '192.88.99.1', '198.18.0.1', '198.51.100.2', '203.0.113.5', '239.1.1.1', '255.255.255.255', '::1']) {
    source.ips = ['93.184.216.34', ip];
    assert.equal(await previews.get(site + '/' + ip), null, ip);
  }
  assert.equal(requests.length, 0);
});

test('previews pin DNS, omit credentials and fragments and coalesce cached head and same-origin image', async t => {
  const { previews, requests, resolve } = network(t);
  const [card, second] = await Promise.all([previews.get(site), previews.get(site + '#section')]);
  assert.deepEqual(card, { title: 'Tests & data', description: 'A & B', site: 'Papers', image: 'data:image/png;base64,' + png.toString('base64') });
  assert.deepEqual(card, second);
  assert.deepEqual(await previews.get(site), card);
  assert.equal(resolve.mock.callCount(), 1);
  assert.deepEqual(requests.map(r => r.url.href), [site, 'https://example.org/icon.png']);
  for (const { options } of requests) {
    assert.equal(options.family, 4);
    assert.equal(options.agent, false);
    assert.equal(options.signal?.aborted, false);
    assert.notEqual(options.rejectUnauthorized, false);
    assert.ok(!options.auth);
    assert.doesNotMatch(JSON.stringify(options.headers), /cookie|referer|authorization/i);
    options.lookup!('example.org', { family: 4 }, (err, address, family) => {
      assert.deepEqual([err, address, family], [null, '93.184.216.34', 4]);
    });
  }
  previews.clear();
  assert.equal(requests[0].options.signal?.aborted, true);
  await previews.get(site);
  assert.equal(requests.length, 4);
});

test('no redirects, active images, oversized downloads, off-site images or metadata after the head', async t => {
  const { previews, requests, source } = network(t);
  source.status = 302;
  assert.equal(await previews.get(site), null);
  assert.equal(requests.length, 1);
  source.status = 200;
  source.type = 'application/octet-stream';
  assert.equal(await previews.get(site + '/file'), null);
  source.type = 'text/html';
  source.html = 'x'.repeat(100_000) + '<title>Too late</title>';
  assert.equal(await previews.get(site + '/big'), null);
  source.html = '<head></head><body><title>Late</title>';
  assert.equal(await previews.get(site + '/late'), null);
  for (const url of ['https://other.org/track', '//other.org/track', 'https://user@example.org/icon.png', 'data:text/html,test', 'http://example.org/icon.png']) {
    source.html = page(url);
    const before: number = requests.length;
    const card = await previews.get(site + '?test=' + before);
    assert.equal(card?.title, 'Tests & data');
    assert.ok(!card.image);
    assert.equal(requests.length, before + 1);
  }
  source.html = page('/icon.png');
  for (const image of [Buffer.from('<svg/>'), Buffer.concat([png, Buffer.alloc(300_000)])]) {
    source.image = image;
    const card = await previews.get(site + '?image=' + image.length);
    assert.equal(card?.title, 'Tests & data');
    assert.ok(!card.image);
  }
  source.html = '<head><title>제목 &#39;1&#39;</title></head>' + 'x'.repeat(200_000);
  assert.equal((await previews.get(site + '/article'))?.title, "제목 '1'");
});

test('previews abandon late results, abort when disabled and time out during DNS or HTTP', async t => {
  const { previews, requests, resolve, source } = network(t);
  let timeout = new AbortController();
  t.mock.method(AbortSignal, 'timeout', () => timeout.signal);
  resolve.mock.mockImplementationOnce(() => new Promise<never>(() => {}));
  const pending = previews.get(site);
  timeout.abort();
  assert.equal(await pending, null);
  assert.equal(requests.length, 0);
  timeout = new AbortController();
  source.stall = true;
  const loading = previews.get(site);
  await setImmediate();
  assert.equal(requests.length, 1);
  timeout.abort();
  assert.equal(await loading, null);
  timeout = new AbortController();
  source.stall = false;
  const stale = previews.get(site + '/again');
  previews.clear();
  assert.equal(await stale, null);
  source.html = '<title>Fresh</title>';
  assert.equal((await previews.get(site + '/again'))?.title, 'Fresh');
});

test('hidden metadata never triggers a thumbnail and a bounded cache drops the oldest URL', async t => {
  const { source, previews, requests } = network(t);
  source.html = '<head><!-- <meta property="og:title" content="not the title"> -->' +
    '<script>const x = \'<meta property="og:image" content="/icon.png">\'</script><title>Paper</title></head>';
  assert.equal((await previews.get(site))?.title, 'Paper');
  assert.equal(requests.length, 1);
  for (let i = 0; i < 32; i++) await previews.get(site + '?page=' + i);
  await previews.get(site);
  assert.equal(requests.length, 34);
});
