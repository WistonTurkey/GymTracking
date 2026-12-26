import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const raw = /const RAW=`([\s\S]*?)`;/.exec(html)[1], code = html.replace(raw, '');

test('security policy matches the scripts', () => {
  execFileSync(process.execPath, [fileURLToPath(new URL('../tools/csp.mjs', import.meta.url)), '--check']);
});
test('every translation row has four languages', () => {
  for (const row of raw.trim().split('\n')) assert.equal(row.split('|').length, 4, row.slice(0, 80));
});
test('new messages are translated', () => {
  const keys = new Set(raw.trim().split('\n').map(r => r.split('|')[0])), block = code.slice(code.indexOf('/* ---------- notifications'), code.indexOf('/* two taps'));
  const used = [...block.matchAll(/(?:nSay|timerNote|\bL)\('([^']+)'\)/g), ...block.matchAll(/<(?:p|h3|button)[^>$]*>([A-Z][^<$]+)</g), ...block.matchAll(/'((?:This device|Open the app)[^']+)'/g)].map(m => m[1]);
  assert.ok(used.length > 15);
  for (const k of used) assert.ok(keys.has(k), k);
});
test('no step counting and no sound', () => {
  const none = (text, re) => assert.equal(re.exec(text)?.[0], undefined);
  none(raw, /\b[Ss]teps?\b|ก้าว(?!หน้า)|步[数數]/);
  none(code, /AudioContext|createOscillator|stepsCard|data-steps|data-daily="steps"/);
});
test('text is readable in both themes', () => {
  const lum = h => { const [r, g, b] = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(v => v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4); return .2126 * r + .7152 * g + .0722 * b; };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + .05) / (y + .05); };
  const vars = s => Object.fromEntries([...s.matchAll(/--([\w-]+):(#[0-9A-Fa-f]{6})/g)].map(m => [m[1], m[2]]));
  const light = vars(/:root\{(--bg[^}]+)\}/.exec(html)[1]), dark = { ...light, ...vars(/:root\[data-theme="dark"\]\{([^}]+)\}/.exec(html)[1]) };
  assert.equal(light.accent, '#1557C0'); assert.equal(dark.accent, '#7DB0FF');
  for (const [name, v] of [['light', light], ['dark', dark]])
    for (const [f, b] of [['fg', 'bg'], ['fg', 's1'], ['fg', 's2'], ['mut', 'bg'], ['mut', 's1'], ['mut', 's2'], ['accent', 's1'], ['accent', 's2'], ['bad', 's2'], ['on-accent', 'accent'], ['on-go', 'go'], ['on-warn', 'warn'], ['on-bad', 'bad'], ['accent', 'bg'], ['bad', 's1'], ['bad', 'bg']])
      assert.ok(ratio(v[f], v[b]) >= 4.5, `${name} ${f} on ${b}: ${ratio(v[f], v[b]).toFixed(2)}`);
  for (const v of [light, dark]) assert.ok(ratio('#FFFFFF', v.hot) >= 4.5, 'white on hot');
  for (const [, c, t] of html.matchAll(/\.p\d\{--pc:(#\w{6});--pd:#\w{6};--pt:(#\w{6})\}/g)) assert.ok(ratio(c, t) >= 4.5, `plate ${c}`);
});

test('nothing glows', () => {
  const css = /<style>\n([\s\S]*?)<\/style>/.exec(html)[1];
  assert.equal(/text-shadow|drop-shadow|backdrop-filter|--glow|--halo|gradient\(|0 0 \d+px/.exec(css)?.[0], undefined);
});
test('plates for one side of the bar', () => {
  const src = /\/\* -+ plates -+ \*\/([\s\S]*?)\/\* -+ end of plates/.exec(html)[1];
  const ctx = vm.createContext({}); vm.runInContext(src + ';globalThis.f=platesFor', ctx);
  const f = (w, b = 20) => { const r = ctx.f(w, b); return r && [...r]; };
  assert.deepEqual(f(62.5), [20, 1.25]); assert.deepEqual(f(60), [20]); assert.deepEqual(f(20), []);
  assert.deepEqual(f(142.5), [25, 25, 10, 1.25]); assert.deepEqual(f(22.5), [1.25]); assert.deepEqual(f(60, 15), [20, 2.5]);
  for (const bad of ['', 0, 15, 61, 2000]) assert.equal(f(bad), null, String(bad));
});
test('new screens are translated', () => {
  const keys = new Set(raw.trim().split('\n').map(r => r.split('|')[0]));
  for (const k of ['Exercise {0} of {1}', '{0} kg per side', 'Bar only', 'Barbell weight (kg)', 'All exercises', '{0} of {1} sets', 'Every set is done. Tap Finish workout.']) assert.ok(keys.has(k), k);
});

/* runs the real request code with a fake network and no waiting */
function ai(answers, { model = 'gemini-3.5-flash', online = true } = {}) {
  const calls = [], tries = [];
  const ctx = vm.createContext({
    PROXY: '', gem: () => ({ key: 'k', model }), navigator: { onLine: online }, setTimeout: f => f(), AbortSignal, Math, JSON,
    fetch: async url => { calls.push(/models\/([^:]+)/.exec(url)[1]); const a = answers.shift(); if (a instanceof Error) throw a; return { status: a, ok: a === 200 }; }
  });
  const src = /\/\* -+ AI requests -+ \*\/([\s\S]*?)\/\* -+ end of AI requests/.exec(html)[1];
  vm.runInContext(src + ';globalThis.callAI=callAI', ctx);
  return { calls, tries, run: () => ctx.callAI({}, (n, of) => tries.push(`${n}/${of}`)) };
}
const M = 'gemini-3.5-flash', S = 'gemini-3.5-flash-lite', timeout = () => Object.assign(new Error('t'), { name: 'TimeoutError' });
test('503 is tried again on the same model', async () => {
  const a = ai([503, 503, 200]); assert.equal((await a.run()).status, 200);
  assert.deepEqual(a.calls, [M, M, M]); assert.deepEqual(a.tries, ['2/5', '3/5']);
});
test('a model that stays busy is replaced', async () => { const a = ai([503, 500, 504, 200]); assert.equal((await a.run()).status, 200); assert.deepEqual(a.calls, [M, M, M, S]); });
test('it gives up after five tries', async () => { const a = ai([503, 503, 503, 503, 503]); assert.equal((await a.run()).status, 503); assert.equal(a.calls.length, 5); });
test('a used-up limit goes straight to the other model', async () => { const a = ai([429, 200]); assert.equal((await a.run()).status, 200); assert.deepEqual(a.calls, [M, S]); });
test('both limits used up ends at once', async () => { const a = ai([429, 429]); assert.equal((await a.run()).status, 429); assert.equal(a.calls.length, 2); });
test('a wrong key is reported at once', async () => { const a = ai([400]); assert.equal((await a.run()).status, 400); assert.equal(a.calls.length, 1); });
test('a hanging model is replaced', async () => { const a = ai([timeout(), 200]); assert.equal((await a.run()).status, 200); assert.deepEqual(a.calls, [M, S]); });
test('a dropped connection is tried again', async () => { const a = ai([new TypeError('x'), 200]); assert.equal((await a.run()).status, 200); });
test('offline fails at once', async () => { const a = ai([new TypeError('x')], { online: false }); await assert.rejects(a.run(), { name: 'TypeError' }); assert.equal(a.calls.length, 1); });
test('the spare is never the chosen model', async () => { const a = ai([429, 200], { model: S }); await a.run(); assert.notEqual(a.calls[1], S); });

test('service worker shows the alert and a tap opens the app', async () => {
  const on = {}, shown = []; let opened, focused, windows = [], done;
  vm.runInNewContext(readFileSync(new URL('../sw.js', import.meta.url), 'utf8'), {
    self: { addEventListener: (k, f) => { on[k] = f; }, registration: { showNotification: async (t, o) => { shown.push([t, o.body]); } } },
    clients: { matchAll: async () => windows, openWindow: async u => { opened = u; } }, URL, caches: {}, location: {}
  });
  const waitUntil = p => { done = p; };
  on.push({ data: { json: () => ({ title: 'Rest is over', body: 'Squat' }) }, waitUntil }); await done;
  on.push({ data: null, waitUntil }); await done;
  assert.deepEqual(shown, [['Rest is over', 'Squat'], ['Lift Log', '']]);
  const tap = async () => { on.notificationclick({ notification: { close() {} }, waitUntil }); await done; };
  await tap(); assert.equal(opened, './');
  opened = null; windows = [{ focus: async () => { focused = true; } }]; await tap(); assert.ok(focused); assert.equal(opened, null);
});
