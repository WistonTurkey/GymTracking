/* index.html only runs scripts whose hash is in its security policy. Run this after every edit:
   node tools/csp.mjs          updates the hashes and the allowed push service address
   node tools/csp.mjs --check  only reports whether they are right */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
const file = new URL('../index.html', import.meta.url), html = readFileSync(file, 'utf8');
const hashes = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => `'sha256-${createHash('sha256').update(m[1].replace(/\r\n/g, '\n')).digest('base64')}'`);
const push = /const PUSH_URL='([^']*)'/.exec(html)[1];
if (push && !/^https:\/\/[a-z0-9.-]+$/.test(push)) throw new Error('PUSH_URL must look like https://name.example.workers.dev');
const google = 'https://generativelanguage.googleapis.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://firestore.googleapis.com';
const fixed = html.replace(/script-src [^;]*;/, () => `script-src ${hashes.join(' ')};`).replace(/connect-src [^;]*;/, () => `connect-src 'self' ${google}${push ? ' ' + push : ''};`);
if (process.argv.includes('--check')) { if (fixed !== html) { console.error('Out of date: run node tools/csp.mjs'); process.exit(1); } console.log('CSP OK'); }
else { writeFileSync(file, fixed); console.log(`CSP updated, ${hashes.length} scripts`); }
