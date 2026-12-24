/* Ask before starting today's shift after a forgotten one.

   A clock left running blocks auto clock-in. Closing it used to start today's shift at
   once, backdated, which looked as though the clock-out had not worked — so it got stopped
   again, leaving an entry that double-counted or a stub of an hour. */
import { chromium } from 'playwright';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..') + '/';
const KEY = 'payclock.v1';
const srv = http.createServer((q, r) => {
  const u = q.url || '/';
  if (u.startsWith('/sw.js')) { r.writeHead(200, {'Content-Type':'text/javascript'}); return r.end(readFileSync(ROOT+'sw.js')); }
  if (u.startsWith('/manifest')) { r.writeHead(200, {'Content-Type':'application/manifest+json'}); return r.end(readFileSync(ROOT+'manifest.webmanifest')); }
  if (u.indexOf('.png') > -1) { r.writeHead(404); return r.end(); }
  r.writeHead(200, {'Content-Type':'text/html'}); r.end(readFileSync(ROOT+'index.html'));
}).listen(8443);

let fails = 0;
const ok = (n, c, x='') => { console.log(`  ${c ? 'ok  ' : 'FAIL'} ${n}${x ? '  → ' + x : ''}`); if (!c) fails++; };
const b = await chromium.launch({ executablePath: process.env.PW_CHROME || undefined });

const at = (d, h, mi = 0) => +new Date(2026, 10, d, h, mi);
const CFG = { rate: 34.40, otMode: 'eight40', otMultiplier: 1.5, weeklyThreshold: 40,
  schedStart: '14:00', schedEnd: '22:30', lunchMins: 30, workDays: [true,true,true,true,true,false,false],
  periodAnchor: '2026-07-26', periodLengthDays: 14, payDateOffsetDays: 11,
  holidays: [], banks: [], daysOff: [], vacations: [] };
const history = [2,3,4,5,8].map(d => ({ id: 'h'+d, start: at(d, 14), end: at(d, 22, 30), note: '' }));
const seed = extra => Object.assign({ configured: true, mode: 'full', cfg: CFG, sessions: history,
  activeStart: at(9, 14), autoOn: true, autoAt: '14:00', autoDays: CFG.workDays, autoLast: '2026-11-09',
  unit: 'sec', planOn: false, sound: false }, extra);

async function open_(extra, now = new Date(2026, 10, 11, 14, 30)) {
  const ctx = await b.newContext({ viewport: { width: 390, height: 1800 }, isMobile: true, hasTouch: true,
    timezoneId: 'America/Chicago', locale: 'en-US' });
  const p = await ctx.newPage();
  p.on('pageerror', e => { console.log('  PAGE ERROR:', e.message); fails++; });
  await p.addInitScript(([k, v]) => {
    if (sessionStorage.getItem('__seeded')) return;
    sessionStorage.setItem('__seeded', '1'); localStorage.setItem(k, JSON.stringify(v));
  }, [KEY, seed(extra)]);
  await p.clock.install({ time: now });
  await p.goto('http://localhost:8443/');
  await p.waitForTimeout(600);
  await p.evaluate(() => document.querySelectorAll('.col').forEach(c => c.classList.add('open')));
  await p.waitForTimeout(300);
  return { ctx, p };
}
const running = p => p.evaluate(() => state.activeStart);
const count = p => p.evaluate(() => state.sessions.length);
const closeForgotten = async p => { await p.click('#forgotFix'); await p.waitForTimeout(500); };

console.log('\n━━ 1. It asks ━━');
{
  const { ctx, p } = await open_();
  await closeForgotten(p);
  ok('the forgotten shift is banked', (await count(p)) === 6);
  ok('today is not started on its own', (await running(p)) === null, String(await running(p)));
  ok('it asks, naming the time', await p.isVisible('#autoHeld') && /2:00 PM/.test(await p.textContent('#autoHeldTxt')), await p.textContent('#autoHeldTxt'));
  const h = await p.evaluate(() => Math.min(...['autoHeldYes','autoHeldNo'].map(i => document.getElementById(i).getBoundingClientRect().height)));
  ok('with finger-sized answers', h >= 44, h + 'px');
  await p.reload(); await p.waitForTimeout(700);
  await p.evaluate(() => document.querySelectorAll('.col').forEach(c => c.classList.add('open')));
  ok('closing the app does not answer it', (await running(p)) === null && await p.isVisible('#autoHeld'));
  await p.click('#autoHeldYes'); await p.waitForTimeout(400);
  ok('yes starts it from the usual time', (await running(p)) === at(11, 14), new Date(await running(p)).toString());
  ok('and the question goes', !(await p.isVisible('#autoHeld')));
  await ctx.close();
}

console.log('\n━━ 2. No means no ━━');
{
  const { ctx, p } = await open_();
  await closeForgotten(p);
  await p.click('#autoHeldNo'); await p.clock.runFor(5000);
  ok('nothing starts, then or later', (await running(p)) === null && (await count(p)) === 6);
  ok('and it does not ask again', !(await p.isVisible('#autoHeld')));
  await ctx.close();
}

console.log('\n━━ 3. Switched off ━━');
{
  const { ctx, p } = await open_({ autoAsk: false });
  ok('the box shows it is off', !(await p.isChecked('#autoAsk')));
  await closeForgotten(p);
  ok('it starts today straight away, as before', (await running(p)) === at(11, 14), String(await running(p)));
  ok('with no question', !(await p.isVisible('#autoHeld')));
  await ctx.close();
}

console.log('\n━━ 4. The switch itself ━━');
{
  const { ctx, p } = await open_();
  ok('on unless turned off', await p.isChecked('#autoAsk'));
  await p.click('#autoAsk'); await p.waitForTimeout(300);
  await p.reload(); await p.waitForTimeout(600);
  ok('turning it off is remembered', (await p.evaluate(() => state.autoAsk)) === false);
  await p.evaluate(() => document.querySelectorAll('.col').forEach(c => c.classList.add('open')));
  await p.click('#autoOn'); await p.waitForTimeout(300);
  ok('and it hides when auto clock-in is off', !(await p.isVisible('#autoAsk')));
  await ctx.close();
}

console.log('\n━━ 5. An ordinary morning is not questioned ━━');
{
  const { ctx, p } = await open_({ activeStart: null, autoLast: '2026-11-10' });
  ok('auto clock-in starts as it always did', (await running(p)) === at(11, 14) && !(await p.isVisible('#autoHeld')));
  await ctx.close();
}

console.log('\n━━ 6. Closed before today’s start ━━');
{
  const { ctx, p } = await open_({}, new Date(2026, 10, 11, 9, 0));
  await closeForgotten(p);
  ok('nothing to ask yet', !(await p.isVisible('#autoHeld')) && (await running(p)) === null);
  await ctx.close();
}

console.log(`\n${fails === 0 ? '✅' : '❌'}  ${fails === 0 ? 'all passed' : fails + ' failed'}\n`);
await b.close(); srv.close();
process.exit(fails ? 1 : 0);
