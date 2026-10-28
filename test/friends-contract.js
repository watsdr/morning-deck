#!/usr/bin/env node
// Friends <-> shared app.js contract (no browser, no server). Run: node test/friends-contract.js
// friends/ reuses public/app.js; owner-app work has broken it silently before (lost MD_API_FETCH hook, new required
// DOM ids, owner tour over the landing, absolute /assets/ URLs). This rebuilds docs/ (generated) and checks the seams.
const assert = require('assert');
const fs = require('fs'), os = require('os'), path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8');
const checks = [];
const t = (name, fn) => { try { fn(); checks.push(['PASS', name]); } catch (e) { checks.push(['FAIL', name + ': ' + e.message]); } };
t('app.js honours window.MD_API_FETCH', () => assert.match(app, /typeof window\.MD_API_FETCH === 'function'/));
t('app.js honours window.MD_TZ', () => assert.match(app, /window\.MD_TZ \|\|/));
t('owner tour, push and diag are off with a local API', () => { assert.match(app, /!LOCAL_API && !tourDone\(\)/); assert.match(app, /pushSupported = \(\) => [^;]*!LOCAL_API/); assert.match(app, /STATIC_DEMO \|\| LOCAL_API\) return; \/\/ no backend/); });
t('app.js asset URLs are relative to the script (work under /morning-deck/friends/)', () => assert.ok(!/['"`]\/assets\//.test(app), 'root-absolute /assets/ URL in app.js'));
t('config clearedNote/snoozeNote are used', () => { assert.match(app, /clearedNote: c\.clearedNote/); assert.match(app, /config\.clearedNote \|\|/); assert.match(app, /config\.snoozeNote/); });
const exp = (app.match(/window\.MorningDeck = \{([^}]*)\}/) || [])[1] || '';
const used = new Set();
for (const f of fs.readdirSync(path.join(ROOT, 'friends')).filter((f) => f.endsWith('.js'))) for (const m of fs.readFileSync(path.join(ROOT, 'friends', f), 'utf8').matchAll(/\bMD\.([a-zA-Z]+)/g)) used.add(m[1]);
t('window.MorningDeck exports what friends/ uses', () => { const have = new Set(exp.split(',').map((x) => x.trim())); const miss = [...used].filter((k) => !have.has(k)); assert.deepStrictEqual(miss, []); });

const b = spawnSync(process.execPath, ['scripts/build-pages.js'], { cwd: ROOT, env: { ...process.env, MD_PAGES_OUT: '' }, encoding: 'utf8' });
t('build succeeds', () => assert.strictEqual(b.status, 0, b.stderr));
const F = path.join(ROOT, 'docs', 'friends');
t('built friends page has every id app.js looks up', () => {
  const html = fs.readFileSync(path.join(F, 'index.html'), 'utf8');
  const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
  const looked = new Set([...app.matchAll(/\$\('#([A-Za-z0-9_-]+)'\)/g)].map((m) => m[1]));
  const created = new Set([...app.matchAll(/\bid: '([A-Za-z0-9_-]+)'/g)].map((m) => m[1]));
  const miss = [...looked].filter((id) => !ids.has(id) && !created.has(id));
  assert.deepStrictEqual(miss, []);
});
t('friends styles.css has no root-absolute asset URLs, and the assets exist', () => {
  const css = fs.readFileSync(path.join(F, 'styles.css'), 'utf8');
  assert.deepStrictEqual(css.match(/url\(["']?\/[^)]*\)/g) || [], []);
  for (const m of css.matchAll(/url\(["']?(assets\/[^)"']+)/g)) assert.ok(fs.existsSync(path.join(F, m[1])), 'missing ' + m[1]);
});

for (const [s, n] of checks) console.log(s, n);
const bad = checks.filter((c) => c[0] === 'FAIL').length;
console.log(`friends-contract: ${checks.length - bad}/${checks.length} passed`); process.exit(bad ? 1 : 0);
