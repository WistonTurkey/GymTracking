import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createDecipheriv, createECDH, hkdfSync, randomBytes, webcrypto } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Miniflare, Response } from 'miniflare';

const ORIGIN = 'https://app.example', u = b => Buffer.from(b).toString('base64url');
const phone = createECDH('prime256v1'); phone.generateKeys();
const auth = randomBytes(16);
const sub = (id = randomBytes(6).toString('hex')) => ({ endpoint: 'https://web.push.apple.com/' + id, keys: { p256dh: u(phone.getPublicKey()), auth: u(auth) } });
const wait = ms => new Promise(r => setTimeout(r, ms));
let mf, got = [], answers = [], publicKey, seq = 1;

function decrypt(buf) {
  const salt = buf.subarray(0, 16), n = buf[20], server = buf.subarray(21, 21 + n), data = buf.subarray(21 + n);
  const ikm = Buffer.from(hkdfSync('sha256', phone.computeSecret(server), auth, Buffer.concat([Buffer.from('WebPush: info\0'), phone.getPublicKey(), server]), 32));
  const cek = Buffer.from(hkdfSync('sha256', ikm, salt, 'Content-Encoding: aes128gcm\0', 16)), nonce = Buffer.from(hkdfSync('sha256', ikm, salt, 'Content-Encoding: nonce\0', 12));
  const d = createDecipheriv('aes-128-gcm', cek, nonce); d.setAuthTag(data.subarray(-16));
  const out = Buffer.concat([d.update(data.subarray(0, -16)), d.final()]);
  assert.equal(out.at(-1), 2);
  return JSON.parse(out.subarray(0, -1));
}
const post = (path, body, origin = ORIGIN) => mf.dispatchFetch('https://push.example' + path, { method: 'POST', headers: { Origin: origin }, body: typeof body === 'string' ? body : JSON.stringify(body) });
const job = (s, ms, body = 'Squat', q = ++seq) => ({ sub: s, seq: q, ms, title: 'พักครบแล้ว', body });

before(async () => {
  const pair = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  publicKey = pair.publicKey;
  mf = new Miniflare({
    modules: true, scriptPath: fileURLToPath(new URL('worker.js', import.meta.url)), compatibilityDate: '2026-08-01',
    durableObjects: { TIMERS: { className: 'RestTimer', useSQLite: true } },
    bindings: { APP_ORIGIN: ORIGIN, CONTACT_URL: 'https://app.example/', VAPID_JWK: JSON.stringify(await webcrypto.subtle.exportKey('jwk', pair.privateKey)) },
    outboundService: async req => { got.push({ url: req.url, headers: req.headers, body: Buffer.from(await req.arrayBuffer()) }); return new Response('', { status: answers.shift() ?? 201 }); }
  });
  await mf.ready;
});
beforeEach(() => { got = []; answers = []; });
after(() => mf.dispose());

test('sends the message at the right time, encrypted and signed', async () => {
  const s = sub(), t = Date.now();
  assert.equal((await post('/schedule', job(s, 600))).status, 200);
  await wait(300); assert.equal(got.length, 0);
  while (!got.length && Date.now() - t < 5000) await wait(20);
  assert.ok(Date.now() - t >= 590);
  assert.equal(got.length, 1); assert.equal(got[0].url, s.endpoint);
  assert.deepEqual(decrypt(got[0].body), { title: 'พักครบแล้ว', body: 'Squat' });
  const [, jwt, k] = /^vapid t=(.+), k=(.+)$/.exec(got[0].headers.get('Authorization')), [h, p, sig] = jwt.split('.');
  assert.ok(await webcrypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, publicKey, Buffer.from(sig, 'base64url'), Buffer.from(h + '.' + p)));
  assert.equal(JSON.parse(Buffer.from(p, 'base64url')).aud, 'https://web.push.apple.com');
  assert.equal(k, await (await mf.dispatchFetch('https://push.example/key', { headers: { Origin: ORIGIN } })).text());
});
test('cancel stops it', async () => {
  const s = sub(); await post('/schedule', job(s, 400));
  assert.equal((await post('/cancel', { sub: { endpoint: s.endpoint }, seq: ++seq })).status, 200);
  await wait(800); assert.equal(got.length, 0);
});
test('a new timer replaces the old one', async () => {
  const s = sub(); await post('/schedule', job(s, 300, 'old')); await post('/schedule', job(s, 600, 'new'));
  await wait(1200); assert.deepEqual(got.map(g => decrypt(g.body).body), ['new']);
});
test('a late schedule cannot undo a newer cancel', async () => {
  const s = sub(), a = ++seq, b = ++seq;
  await post('/cancel', { sub: { endpoint: s.endpoint }, seq: b });
  assert.equal(await (await post('/schedule', job(s, 100, 'x', a))).text(), 'stale');
  await wait(500); assert.equal(got.length, 0);
});
test('phones do not affect each other', async () => {
  const a = sub(), b = sub(); await post('/schedule', job(a, 200, 'a')); await post('/schedule', job(b, 200, 'b'));
  await post('/cancel', { sub: { endpoint: a.endpoint }, seq: ++seq });
  await wait(700); assert.deepEqual(got.map(g => g.url), [b.endpoint]);
});
test('tries again when the push service is busy, but not when it refuses', async () => {
  answers = [503, 201]; await post('/schedule', job(sub(), 50)); await wait(1800); assert.equal(got.length, 2);
  got = []; answers = [410]; await post('/schedule', job(sub(), 50)); await wait(1600); assert.equal(got.length, 1);
});
test('refuses other sites, other hosts and bad input', async () => {
  assert.equal((await post('/schedule', job(sub(), 50), 'https://evil.example')).status, 403);
  for (const endpoint of ['https://evil.example/x', 'http://web.push.apple.com/x', 'https://web.push.apple.com.evil.example/x', 'https://127.0.0.1/x'])
    assert.equal((await post('/schedule', job({ ...sub(), endpoint }, 50))).status, 400, endpoint);
  for (const bad of ['nope', 'null', job(sub(), -1), job(sub(), 3600001), job(sub(), 50, ''), job(sub(), 50, 'x'.repeat(301)), { ...job(sub(), 50), seq: 'a' }, job({ ...sub(), keys: { p256dh: 'AA', auth: 'AA' } }, 50)])
    assert.equal((await post('/schedule', bad)).status, 400);
  assert.equal((await post('/schedule', 'x'.repeat(4001))).status, 413);
  await wait(300); assert.equal(got.length, 0);
});
