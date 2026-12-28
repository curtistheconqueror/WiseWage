/* The month's earnings line in Pay period progress. */
import { chromium } from 'playwright';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..') + '/';
const CHROME = process.env.PW_CHROME || undefined;
const TMP = join(process.env.TMPDIR || '/tmp', 'wisewage-tests');
try { (await import('node:fs')).mkdirSync(TMP, { recursive: true }); } catch {}
const KEY = 'payclock.v1';
const srv = http.createServer((q, r) => {
  if (q.url.startsWith('/sw.js') || q.url.indexOf('.png') > -1) { r.writeHead(404); return r.end(); }
  r.writeHead(200, {'Content-Type':'text/html'}); r.end(readFileSync(ROOT + 'index.html'));
}).listen(8613);
let fails = 0; const ok = (n, c, x = '') => { console.log(`  ${c ? 'ok  ' : 'FAIL'} ${n}${x ? '  → ' + x : ''}`); if (!c) fails++; };
const b = await chromium.launch({ executablePath: CHROME });
/* Dec 13–26 is logged and paid Jan 6; Dec 27 – Jan 9 is running and paid Jan 20. */
const sh = d => ({ id: 's' + d, start: +new Date(`2026-12-${d}T14:00:00-06:00`), end: +new Date(`2026-12-${d}T22:30:00-06:00`) });
const seed = { configured: true, cfg: { rate: 25, otMultiplier: 1.5, otMode: 'eight40', weeklyThreshold: 40, lunchMins: 30,
  periodAnchor: '2026-12-27', periodLengthDays: 14, payDateOffsetDays: 11, holidays: [],
  workDays: [true,true,true,true,true,false,false], schedStart: '14:00', schedEnd: '22:30' },
  sessions: [13,14,15,16,17,20,21,22,23,24,27].map(sh), activeStart: null, unit: 'sec', sound: false };
for (const width of [320, 390]) {
  const ctx = await b.newContext({ viewport: {width,height:844}, isMobile: true, hasTouch: true, timezoneId: 'America/Chicago', locale: 'en-US' });
  const p = await ctx.newPage();
  p.on('pageerror', e => { console.log('  PAGE ERROR:', e.message); fails++; });
  await p.addInitScript(([k, v]) => localStorage.setItem(k, JSON.stringify(v)), [KEY, seed]);
  await p.clock.install({ time: new Date('2026-12-28T15:00:00Z') });
  await p.goto('http://localhost:8613/'); await p.waitForTimeout(500);
  await p.evaluate(() => document.querySelectorAll('.col').forEach(c => c.classList.add('open')));
  await p.clock.runFor(1500); await p.waitForTimeout(300);
  console.log(`\n━━ ${width}px ━━`);
  ok('it is called by the month the cheque lands in', (await p.textContent('#monthLbl')) === 'January earnings', await p.textContent('#monthLbl'));
  ok('and lists the cheques it adds up', (await p.textContent('#monthSub')) === 'Jan 6 $2,000 + Jan 20 $2,000', await p.textContent('#monthSub'));
  /* 80 h logged, then one logged day and nine scheduled: 160 h at $25. */
  ok('logged pay plus the schedule still to come', (await p.textContent('#monthVal')) === '$4,000.00', await p.textContent('#monthVal'));
  ok('it sits under the weeks', await p.evaluate(() => document.getElementById('monthLine').getBoundingClientRect().top
     >= document.getElementById('weeks').getBoundingClientRect().bottom));
  ok('and fits', await p.evaluate(() => { const l = document.getElementById('monthLine'); return l.scrollWidth <= l.clientWidth + 1; }));
  if (width === 390) await p.locator('#progress').screenshot({ path: join(TMP, 'monthpay.png') });
  await ctx.close();
}
console.log(`\n${fails === 0 ? '✅' : '❌'}  ${fails === 0 ? 'all passed' : fails + ' failed'}`);
await b.close(); srv.close();
process.exit(fails === 0 ? 0 : 1);
