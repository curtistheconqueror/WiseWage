/* Pull down to refresh, and the shift log as it reads on a phone. */
import { chromium } from 'playwright';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..') + '/';
const CHROME = process.env.PW_CHROME || undefined;
const KEY = 'payclock.v1';
const srv = http.createServer((q, r) => {
  if (q.url.startsWith('/sw.js') || q.url.indexOf('.png') > -1) { r.writeHead(404); return r.end(); }
  r.writeHead(200, {'Content-Type':'text/html'}); r.end(readFileSync(ROOT + 'index.html'));
}).listen(8612);
let fails = 0; const ok = (n, c, x = '') => { console.log(`  ${c ? 'ok  ' : 'FAIL'} ${n}${x ? '  → ' + x : ''}`); if (!c) fails++; };
const b = await chromium.launch({ executablePath: CHROME });
const at = (d, h, m = 0) => +new Date(`2026-08-${d}T${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}:00-04:00`);
const seed = { configured: true, cfg: { rate: 20, otMultiplier: 1.5, otMode: 'eight40', weeklyThreshold: 40, lunchMins: 30,
  periodAnchor: '2026-08-02', periodLengthDays: 14, payDateOffsetDays: 13, holidays: [],
  workDays: [true,true,true,true,true,false,false], schedStart: '14:00', schedEnd: '22:30' },
  sessions: [{ id: 'long', start: at('09', 14), end: at('10', 0, 30) }, { id: 'plain', start: at('10', 14), end: at('10', 22, 30) }],
  activeStart: null, unit: 'sec', sound: false };
const ctx = await b.newContext({ viewport: {width:390,height:844}, isMobile: true, hasTouch: true, timezoneId: 'America/New_York', locale: 'en-US' });
const p = await ctx.newPage();
p.on('pageerror', e => { console.log('  PAGE ERROR:', e.message); fails++; });
await p.addInitScript(([k, v]) => { if (!localStorage.getItem(k)) localStorage.setItem(k, JSON.stringify(v)); }, [KEY, seed]);
await p.clock.install({ time: new Date('2026-08-11T17:00:00Z') });
await p.goto('http://localhost:8612/'); await p.waitForTimeout(500);
await p.evaluate(() => document.getElementById('log').classList.add('open'));
await p.waitForSelector('#logBody tbody tr');

console.log('\n━━ A shift reads date and pay, then times, then what was unusual ━━');
const row = id => p.evaluate(id => {
  const tr = document.querySelector(`#logBody tr[data-row="${id}"]`);
  const seen = {};
  for (const td of tr.children) if (getComputedStyle(td).display !== 'none') {
    const r = td.getBoundingClientRect(), k = td.className.replace('num ', '');
    seen[k] = { x: Math.round(r.left), y: Math.round(r.top), text: td.textContent };
  }
  return seen;
}, id);
let r = await row('long');
ok('the date is top left', r['c-day'].y <= Math.min(...Object.values(r).map(c => c.y)) + 4
   && r['c-day'].x <= Math.min(...Object.values(r).map(c => c.x)), JSON.stringify(r));
ok('the pay is beside it', r['c-gross'].x > r['c-day'].x && Math.abs(r['c-gross'].y - r['c-day'].y) < 8);
ok('times and hours come next', r['c-in'].y > r['c-day'].y + 10 && Math.abs(r['c-hours'].y - r['c-in'].y) < 8);
ok('then overtime and after-shift time', r['g otcol'] && r['bacol a'] && r['bacol a'].y > r['c-in'].y + 10);
ok('each says what it is', (await p.evaluate(() => {
  const td = document.querySelector('#logBody tr[data-row="long"] td.bacol.a');
  return getComputedStyle(td, '::after').content;
})).includes('after shift'));
ok('an empty before column is not drawn', !r['bacol b none']);
r = await row('plain');
ok('a plain shift is just the two lines', Object.keys(r).sort().join() === 'c-day,c-gross,c-hours,c-in,c-out', Object.keys(r).join());
ok('nothing overflows sideways', (await p.evaluate(() => document.documentElement.scrollWidth)) <= 390);

console.log('\n━━ Pull down to refresh ━━');
const drag = (dy, { dx = 0, end = true, sel = 'h1' } = {}) => p.evaluate(([dy, dx, end, sel]) => {
  const el = document.querySelector(sel);
  const t = (x, y) => new Touch({ identifier: 1, target: el, clientX: x, clientY: y });
  const ev = (n, x, y, up) => el.dispatchEvent(new TouchEvent(n, { touches: up ? [] : [t(x, y)], changedTouches: [t(x, y)], bubbles: true }));
  ev('touchstart', 100, 100); ev('touchmove', 100 + dx, 100 + dy);
  const tip = document.getElementById('pullTip'), seen = { shown: tip.classList.contains('show'), text: tip.textContent };
  if (end) ev('touchend', 100 + dx, 100 + dy, true);
  return seen;
}, [dy, dx, end, sel]);
const mark = () => p.evaluate(() => { window.__mark = 1; window.scrollTo(0, 0); });
const reloaded = async () => { await p.clock.runFor(4000); await p.waitForTimeout(500); return !(await p.evaluate(() => window.__mark).catch(() => false)); };
await mark();
let s = await drag(60);
ok('a small pull only says so', s.shown && s.text.includes('Pull to refresh'), s.text);
ok('and does not reload', !(await reloaded()));
ok('the hint goes away', !(await p.locator('#pullTip').evaluate(e => e.classList.contains('show'))));
s = await drag(20, { dx: 90 });
ok('a sideways swipe is not a pull', !s.shown);
await p.evaluate(() => window.scrollTo(0, 400));
s = await drag(200);
ok('nor is scrolling back up the page', !s.shown && !(await reloaded()));
await mark();
await p.evaluate(() => show('editor', true));
s = await drag(200);
ok('not while a shift is being edited', !s.shown && !(await reloaded()));
await p.evaluate(() => show('editor', false));
await mark();
s = await drag(200);
ok('a full pull says to let go', s.text.includes('Release'), s.text);
ok('and letting go reloads', await reloaded());
await p.waitForTimeout(400);
ok('with every shift still there', (await p.evaluate(k => JSON.parse(localStorage.getItem(k)).sessions.length, KEY)) === 2);

console.log(`\n${fails === 0 ? '✅' : '❌'}  ${fails === 0 ? 'all passed' : fails + ' failed'}`);
await b.close(); srv.close();
process.exit(fails === 0 ? 0 : 1);
