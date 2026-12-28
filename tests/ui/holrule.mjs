/* A holiday on a day off pays only if it is worked.

   Christmas 2026 is a Friday, outside a Sunday-to-Thursday roster. Signing up and working it
   earns the holiday pay on top, given the scheduled day either side; staying home earns
   nothing. Holiday hours do not count toward overtime. */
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
}).listen(8447);

let fails = 0;
const ok = (n, c, x='') => { console.log(`  ${c ? 'ok  ' : 'FAIL'} ${n}${x ? '  → ' + x : ''}`); if (!c) fails++; };
const b = await chromium.launch({ executablePath: process.env.PW_CHROME || undefined });

const at = (d, h, mi = 0) => +new Date(2026, 11, d, h, mi);
const sh = (id, d) => ({ id, start: at(d, 14), end: at(d, 22), note: '' });
/* Saved the old way: pays either way, counts toward overtime, and no rule marker. */
const CFG = { rate: 40, otMode: 'eight40', otMultiplier: 1.5, weeklyThreshold: 40, lunchMins: 0,
  schedStart: '14:00', schedEnd: '22:00', workDays: [true,true,true,true,true,false,false],
  periodAnchor: '2026-07-26', periodLengthDays: 14, payDateOffsetDays: 11,
  holidayHours: 8, holidayNeedsAdjacent: true, holidayOffDayPays: true,
  holidays: [{ id: 'xmas', name: 'Christmas Day', rule: { kind: 'md', month: 11, day: 25 }, on: true, ot: true }],
  banks: [], daysOff: [], vacations: [] };
const seed = (sessions, extra = {}) => Object.assign({ configured: true, mode: 'full', cfg: CFG,
  sessions, activeStart: null, unit: 'sec', planOn: false, sound: false }, extra);

async function open_(state, now) {
  const ctx = await b.newContext({ viewport: { width: 390, height: 1800 }, isMobile: true, hasTouch: true,
    timezoneId: 'America/Chicago', locale: 'en-US' });
  const p = await ctx.newPage();
  p.on('pageerror', e => { console.log('  PAGE ERROR:', e.message); fails++; });
  await p.addInitScript(([k, v]) => {
    if (sessionStorage.getItem('__seeded')) return;
    sessionStorage.setItem('__seeded', '1'); localStorage.setItem(k, JSON.stringify(v));
  }, [KEY, state]);
  await p.clock.install({ time: now });
  await p.goto('http://localhost:8447/');
  await p.waitForTimeout(600);
  await p.evaluate(() => document.querySelectorAll('.col').forEach(c => c.classList.add('open')));
  await p.waitForTimeout(300);
  return { ctx, p };
}
const text = (p, id) => p.evaluate(i => document.getElementById(i).textContent.replace(/\s+/g, ' ').trim(), id);

console.log('\n━━ 1. Settings saved before are moved to the rule once ━━');
{
  const { ctx, p } = await open_(seed([sh('a', 24)]), new Date(2026, 11, 23, 9));
  ok('a day-off holiday now pays only if worked', (await p.evaluate(() => state.cfg.holidayOffDayPays)) === 'worked');
  ok('and does not count toward overtime', (await p.evaluate(() => state.cfg.holidays[0].ot)) === false);
  ok('the setting reads that way', (await p.inputValue('#cHolOffDay')) === 'worked');
  await p.evaluate(() => { document.querySelector('#cfg>details').open = true; document.getElementById('gOff').open = true; document.getElementById('offHolidays').open = true; });
  await p.selectOption('#cHolOffDay', '1'); await p.waitForTimeout(300);
  await p.reload(); await p.waitForTimeout(700);
  ok('and can be set back, for good', (await p.evaluate(() => state.cfg.holidayOffDayPays)) === true);
  await ctx.close();
}

console.log('\n━━ 2. Christmas morning, not signed up ━━');
{
  const { ctx, p } = await open_(seed([sh('a', 24)]), new Date(2026, 11, 25, 9));
  ok('it says it pays only if worked', /pays only if you work it/.test(await text(p, 'holBar')), await text(p, 'holBar'));
  ok('and adds nothing', !/holiday @/.test(await text(p, 'dDet')) && (await text(p, 'dGross')) === '$0.00', await text(p, 'dGross'));
  await ctx.close();
}

console.log('\n━━ 3. Working it ━━');
{
  const { ctx, p } = await open_(seed([sh('a', 24), sh('f', 25)]), new Date(2026, 11, 26, 9));
  await p.clock.setFixedTime(new Date(2026, 11, 25, 23)); await p.waitForTimeout(1500);
  ok('held until the scheduled day after is worked', /waiting on .*Dec 27/.test(await text(p, 'holBar')), await text(p, 'holBar'));
  await ctx.close();
  const done = await open_(seed([sh('a', 24), sh('f', 25), sh('s', 27)]), new Date(2026, 11, 28, 9));
  const credit = await done.p.evaluate(() => holidayCredits(state.sessions, state.cfg).length);
  ok('earned once it is', credit === 1);
  await done.ctx.close();
}

console.log('\n━━ 4. Today’s line names holiday hours ━━');
{
  const { ctx, p } = await open_(seed([sh('a', 24), sh('f', 25), sh('s', 27)],
    { cfg: { ...CFG, workDays: [true,true,true,true,true,true,false] } }), new Date(2026, 11, 25, 23));
  const d = await text(p, 'dDet');
  ok('holiday apart from worked', /8\.00 h reg/.test(d) && /8\.00 h holiday/.test(d), d);
  await ctx.close();
}

console.log('\n━━ 5. The pay calendar ━━');
{
  const { ctx, p } = await open_(seed([]), new Date(2026, 11, 23, 9));
  await p.evaluate(() => document.getElementById('calc').classList.add('open')); await p.waitForTimeout(500);
  const type = async (day, v) => { await p.click(`.calcell[data-d="2026-12-${day}"]`); await p.fill('#calHrs', v);
    await p.click('#calDone'); await p.waitForTimeout(250); };
  const cell = day => p.evaluate(d => document.querySelector(`#qCalScroll .calval[data-v="2026-12-${d}"]`)?.textContent || '', day);
  await type(24, '8');
  ok('nothing on a day off left blank', (await cell(25)) === '', await cell(25));
  await type(25, '8');
  ok('typing Christmas adds the holiday: 8 worked + 8 holiday', (await cell(25)) === '$640', await cell(25));
  await p.click('.calcell[data-d="2026-12-25"]');
  ok('the day panel says so', /incl\. 8 h holiday/.test(await text(p, 'calWorth')), await text(p, 'calWorth'));
  await p.click('#calDone');
  ok('and so does the period total', /incl\. 8 h holiday/.test(await text(p, 'qCalSums')), await text(p, 'qCalSums'));
  await type(25, '');
  ok('taking the hours out takes it away', (await cell(25)) === '');
  await ctx.close();
}

console.log(`\n${fails === 0 ? '✅' : '❌'}  ${fails === 0 ? 'all passed' : fails + ' failed'}\n`);
await b.close(); srv.close();
process.exit(fails ? 1 : 0);
