/* Sends the "rest is over" notification at the right moment, even when the phone is locked.
   One Durable Object per phone holds at most one waiting message. */
const MAX_MS = 60 * 60 * 1000, CLEANUP_MS = 60 * 60 * 1000;
const PUSH_HOSTS = [/(^|\.)push\.apple\.com$/, /^fcm\.googleapis\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)notify\.windows\.com$/];
const enc = new TextEncoder();

const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};

async function hkdf(salt, secret, info, length) {
  const key = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8));
}

/* RFC 8291 (aes128gcm) */
async function encrypt(sub, text) {
  const theirs = unb64u(sub.keys.p256dh), auth = unb64u(sub.keys.auth), curve = { name: 'ECDH', namedCurve: 'P-256' };
  const pair = await crypto.subtle.generateKey(curve, true, ['deriveBits']);
  const ours = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const pub = await crypto.subtle.importKey('raw', theirs, curve, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: pub }, pair.privateKey, 256));
  const ikm = await hkdf(auth, shared, concat(enc.encode('WebPush: info\0'), theirs, ours), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, concat(enc.encode(text), new Uint8Array([2]))));
  return concat(salt, new Uint8Array([0, 0, 16, 0, ours.length]), ours, data);
}

const vapidPublic = jwk => b64u(concat(new Uint8Array([4]), unb64u(jwk.x), unb64u(jwk.y)));

/* RFC 8292 */
async function vapidHeader(endpoint, env) {
  const jwk = JSON.parse(env.VAPID_JWK), part = o => b64u(enc.encode(JSON.stringify(o)));
  const unsigned = part({ typ: 'JWT', alg: 'ES256' }) + '.' + part({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: env.CONTACT_URL });
  const key = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y, d: jwk.d }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(unsigned));
  return `vapid t=${unsigned}.${b64u(sig)}, k=${vapidPublic(jwk)}`;
}

async function sendPush(job, env) {
  return fetch(job.sub.endpoint, {
    method: 'POST',
    headers: { Authorization: await vapidHeader(job.sub.endpoint, env), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '120', Urgency: 'high' },
    body: await encrypt(job.sub, JSON.stringify({ title: job.title, body: job.body }))
  });
}

function readJob(b, cancel) {
  const text = (v, n) => typeof v === 'string' && v.length > 0 && v.length <= n;
  let url;
  try { url = new URL(b.sub.endpoint); } catch { return null; }
  if (url.protocol !== 'https:' || url.port || b.sub.endpoint.length > 1000 || !PUSH_HOSTS.some(h => h.test(url.hostname))) return null;
  if (!Number.isSafeInteger(b.seq) || b.seq <= 0) return null;
  const base = { seq: b.seq, sub: { endpoint: b.sub.endpoint } };
  if (cancel) return base;
  try { if (unb64u(b.sub.keys.p256dh).length !== 65 || unb64u(b.sub.keys.auth).length !== 16) return null; } catch { return null; }
  if (!Number.isFinite(b.ms) || b.ms < 0 || b.ms > MAX_MS || !text(b.title, 120) || !text(b.body, 300)) return null;
  base.sub.keys = { p256dh: b.sub.keys.p256dh, auth: b.sub.keys.auth };
  return { ...base, ms: b.ms, title: b.title, body: b.body };
}

export class RestTimer {
  constructor(ctx, env) { this.ctx = ctx; this.env = env; }

  async fetch(req) {
    const job = await req.json(), store = this.ctx.storage;
    /* requests can arrive out of order on a bad connection; only the newest one counts */
    if (job.seq <= (await store.get('seq') || 0)) return new Response('stale');
    await store.put('seq', job.seq);
    if (job.title) {
      await store.put('job', job);
      await store.setAlarm(Date.now() + job.ms);
    } else {
      await store.delete('job');
      await store.setAlarm(Date.now() + CLEANUP_MS);
    }
    return new Response('ok');
  }

  async alarm() {
    const store = this.ctx.storage, job = await store.get('job');
    if (!job) return store.deleteAll();
    await store.delete('job');
    for (let i = 0; i < 3; i++) {
      if (i) await new Promise(r => setTimeout(r, 1000 * i));
      try {
        const res = await sendPush(job, this.env);
        if (res.status < 500 && res.status !== 429) { if (!res.ok) console.log('push refused', res.status); break; }
      } catch (e) { console.log('push failed', e.message); }
      if ((await store.get('seq')) !== job.seq) return;
    }
    if ((await store.get('seq')) === job.seq) await store.setAlarm(Date.now() + CLEANUP_MS);
  }
}

export default {
  async fetch(req, env) {
    const cors = { 'Access-Control-Allow-Origin': env.APP_ORIGIN, Vary: 'Origin', 'Cache-Control': 'no-store' };
    const reply = (text, status = 200) => new Response(text, { status, headers: cors });
    if (req.headers.get('Origin') !== env.APP_ORIGIN) return reply('forbidden', 403);
    const { pathname } = new URL(req.url);
    if (req.method === 'GET' && pathname === '/key') return reply(vapidPublic(JSON.parse(env.VAPID_JWK)));
    if (req.method !== 'POST' || !['/schedule', '/cancel'].includes(pathname)) return reply('not found', 404);
    const raw = await req.text();
    if (raw.length > 4000) return reply('too large', 413);
    let job = null;
    try { job = readJob(JSON.parse(raw), pathname === '/cancel'); } catch { /* handled below */ }
    if (!job) return reply('bad request', 400);
    const id = env.TIMERS.idFromName(b64u(await crypto.subtle.digest('SHA-256', enc.encode(job.sub.endpoint))));
    const res = await env.TIMERS.get(id).fetch('https://timer/', { method: 'POST', body: JSON.stringify(job) });
    return reply(await res.text(), res.status);
  }
};
