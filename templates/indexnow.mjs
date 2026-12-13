// Pings IndexNow (Bing, Yandex, Naver, Seznam) with every URL in the deployed sitemap. No account needed.
// Usage: node scripts/indexnow.mjs [distDir]   Env: INDEXNOW_STRICT=1 to fail the job on errors.
// The key file <key>.txt must sit in distDir (the key is public by design) and be live before we submit.
import fs from 'node:fs';
import path from 'node:path';

const dist = path.resolve(process.argv[2] || 'dist');
const keyFile = fs.readdirSync(dist).find((f) => /^[0-9a-f]{32}\.txt$/.test(f));
const strict = process.env.INDEXNOW_STRICT === '1';
const fail = (m) => { console.warn(`indexnow: ${m}`); process.exit(strict ? 1 : 0); };
if (!keyFile) fail('no <key>.txt in ' + dist);

const key = keyFile.replace('.txt', '');
const sitemap = fs.readFileSync(path.join(dist, 'sitemap.xml'), 'utf8');
const urls = [...new Set([...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].trim()))];
if (!urls.length) fail('sitemap has no URLs');
const base = urls.find((u) => u.endsWith('/')) || urls[0];
const origin = new URL(base);
const prefix = origin.pathname.replace(/[^/]*$/, '');
const keyLocation = `${origin.origin}${prefix.replace(/^(\/[^/]+\/).*/, '$1').replace(/^\/$/, '/')}${keyFile}`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let live = false;
for (let i = 0; i < 12 && !live; i++) {
  try { const r = await fetch(keyLocation); live = r.ok && (await r.text()).trim() === key; } catch {}
  if (!live) await sleep(10000);
}
if (!live) fail(`key file not reachable at ${keyLocation}`);

const res = await fetch('https://api.indexnow.org/indexnow', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json; charset=utf-8' },
  body: JSON.stringify({ host: origin.host, key, keyLocation, urlList: urls }),
});
console.log(`indexnow: submitted ${urls.length} URLs -> HTTP ${res.status}`);
if (res.status >= 300) fail(`unexpected status ${res.status}: ${(await res.text()).slice(0, 200)}`);
