// Regression (Test Forge, Nov 1): an /api 401 must try the device-key renew at most once, then show the .md-lock
// overlay. 61550bc looped: the overlay ran the lock page's own renew, which reloaded the page forever.
const { chromium } = require('playwright-core'); const fs = require('fs'); const path = require('path');
const env = Object.fromEntries(fs.readFileSync(path.join(__dirname, '..', '.env'), 'utf8').split('\n').filter((l) => l.includes('=') && !l.startsWith('#')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const BASE = process.env.MD_BASE; if (!BASE || +new URL(BASE).port === +(env.MD_PORT || 8787)) { console.error('run via: node test/isolated.js test/renew-no-loop.js'); process.exit(2); }
let fails = 0; const check = (n, ok, d = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${n}${d ? ' — ' + d : ''}`); if (!ok) fails++; };
(async () => {
  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  try {
    for (const [name, hang] of [['renew answers 200', false], ['renew hangs', true]]) {
      const ctx = await b.newContext({ viewport: { width: 412, height: 915 } }); const page = await ctx.newPage();
      await page.goto(`${BASE}/`, { waitUntil: 'load' }); // lock page (no cookie)
      await page.fill('#mdSignin textarea', env.MD_TOKEN); await Promise.all([page.waitForNavigation(), page.click('#mdSignin button')]);
      await page.waitForSelector('.card[data-id]', { timeout: 8000 }).catch(() => {});
      await page.waitForFunction(() => new Promise((r) => { const o = indexedDB.open('md-auth', 1); o.onupgradeneeded = () => o.result.createObjectStore('kv'); o.onsuccess = () => { const g = o.result.transaction('kv').objectStore('kv').get('devkey'); g.onsuccess = () => r(!!g.result); g.onerror = () => r(false); }; }), null, { timeout: 5000 }).catch(() => {});
      // cookie stays valid, but every /api/deck says 401 (server-side revoke); renew either succeeds or never answers
      await ctx.route(/\/api\/deck(\?|$)/, (r) => r.fulfill({ status: 401, contentType: 'application/json', body: '{"error":"unauthorized"}' }));
      if (hang) await ctx.route(/\/signin\/renew/, () => {}); // never fulfilled
      const n = { nav: 0, renew: 0 }; page.on('framenavigated', (f) => { if (f === page.mainFrame()) n.nav++; }); page.on('request', (r) => { if (r.url().includes('/signin/renew')) n.renew++; });
      await page.reload({ waitUntil: 'load' }); n.nav = 0;
      const t0 = Date.now(); const shown = await page.waitForSelector('.md-lock.over h1', { timeout: 9000 }).then(() => true).catch(() => false);
      const ms = Date.now() - t0; await page.waitForTimeout(3000);
      check(`${name}: lock overlay shows (${ms} ms)`, shown && (!hang || ms < 7000));
      check(`${name}: renew tried at most once`, n.renew <= 1, `renew requests ${n.renew}`);
      check(`${name}: no reload loop`, n.nav === 0, `navigations after load ${n.nav}`);
      check(`${name}: no "Loading…" left`, !/Loading…/.test(await page.evaluate(() => document.body.innerText)) || shown);
      await ctx.close();
    }
  } finally { await b.close(); }
  console.log(fails ? `${fails} FAILED` : 'renew-no-loop: ok'); process.exit(fails ? 1 : 0);
})();
