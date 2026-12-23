/* Different hours on different days, and split shifts.

   Modelled on a transit operator's week: 06:45 starts at the weekend, afternoons on a
   Monday, and some days worked in two pieces with a long break between, paid at a fraction
   of the rate. */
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
}).listen(8445);

let fails = 0;
const ok = (n, c, x='') => { console.log(`  ${c ? 'ok  ' : 'FAIL'} ${n}${x ? '  → ' + x : ''}`); if (!c) fails++; };
const b = await chromium.launch({ executablePath: process.env.PW_CHROME || undefined });

const at = (d, h, mi = 0) => +new Date(2026, 10, d, h, mi);       // Nov 2026: the 17th is a Tuesday
const CFG = { rate: 40, otMode: 'eight40', otMultiplier: 1.5, weeklyThreshold: 40,
  schedStart: '13:00', schedEnd: '22:00', lunchMins: 30, clock24: true,
  workDays: [true,true,true,false,false,false,true], periodAnchor: '2026-07-26',
  periodLengthDays: 14, payDateOffsetDays: 11, holidays: [], banks: [], daysOff: [], vacations: [] };
const SPLIT = { perDay: true, dayTimes: { 2: { start: '08:00', end: '20:00' } },
  splitOn: true, daySplit: { 2: { from: '12:00', to: '16:00' } }, splitPct: 50 };
const seed = (cfg = {}, extra = {}) => Object.assign({ configured: true, mode: 'full',
  cfg: { ...CFG, ...cfg }, sessions: [], activeStart: null, unit: 'sec', planOn: false, sound: false }, extra);

async function open_(state, now, size = { width: 390, height: 1800 }) {
  const ctx = await b.newContext({ viewport: size, isMobile: true, hasTouch: true,
    timezoneId: 'America/Chicago', locale: 'en-US' });
  const p = await ctx.newPage();
  p.on('pageerror', e => { console.log('  PAGE ERROR:', e.message); fails++; });
  await p.addInitScript(([k, v]) => {
    if (sessionStorage.getItem('__seeded')) return;
    sessionStorage.setItem('__seeded', '1'); localStorage.setItem(k, JSON.stringify(v));
  }, [KEY, state]);
  await p.clock.install({ time: now });
  await p.goto('http://localhost:8445/');
  await p.waitForTimeout(600);
  await p.evaluate(() => document.querySelectorAll('.col').forEach(c => c.classList.add('open')));
  await p.waitForTimeout(300);
  return { ctx, p };
}
const openSettings = async p => {
  await p.evaluate(() => { document.querySelector('#cfg>details').open = true; document.getElementById('gSched').open = true; });
  await p.waitForTimeout(250);
};
const row = (p, dow, k) => p.locator(`#dayRows .dayrow[data-dow="${dow}"] [data-k="${k}"]`);
const set = async (p, loc, v) => { await loc.fill(v); await loc.dispatchEvent('change'); await p.waitForTimeout(200); };
const text = (p, id) => p.evaluate(i => document.getElementById(i).textContent.replace(/\s+/g, ' ').trim(), id);
const money = async (p, id) => +(await text(p, id)).replace(/[^0-9.]/g, '');

console.log('\n━━ 1. Setting a week up ━━');
{
  const { ctx, p } = await open_(seed(), new Date(2026, 10, 16, 9));
  await openSettings(p);
  ok('nothing extra until asked for', !(await p.isVisible('#dayRows')) && !(await p.isVisible('#cSplitPct')));
  await p.selectOption('#cPerDay', '1'); await p.waitForTimeout(250);
  ok('a row for each rostered day', (await p.locator('#dayRows .dayrow').count()) === 4);
  await set(p, row(p, 6, 'start'), '06:45'); await set(p, row(p, 6, 'end'), '15:15');
  await set(p, row(p, 1, 'start'), '13:00');
  const t = await p.evaluate(() => state.cfg.dayTimes);
  ok('Saturday has its own hours', t[6].start === '06:45' && t[6].end === '15:15', JSON.stringify(t[6]));
  await p.selectOption('#cSplitOn', '1'); await p.waitForTimeout(250);
  ok('the percentage is asked for', await p.isVisible('#cSplitPct'));
  await set(p, row(p, 2, 'start'), '08:00'); await set(p, row(p, 2, 'end'), '20:00');
  await row(p, 2, 'split').check(); await p.waitForTimeout(250);
  ok('a split starts four hours in', (await row(p, 2, 'from').inputValue()) === '12:00' && (await row(p, 2, 'to').inputValue()) === '16:00');
  await set(p, row(p, 2, 'from'), '21:00');
  ok('a split outside the day’s hours is flagged', await p.isVisible('#dayRows .dayrow[data-dow="2"] .eerr'));
  await set(p, row(p, 2, 'from'), '12:00');
  ok('and the flag clears', !(await p.isVisible('#dayRows .dayrow[data-dow="2"] .eerr')));
  await set(p, p.locator('#cSplitPct'), '33.33');
  ok('any percentage is kept', (await p.evaluate(() => state.cfg.splitPct)) === 33.33);
  const small = await p.evaluate(() => [...document.querySelectorAll('#dayRows input[type=time]')]
    .filter(i => i.getBoundingClientRect().height < 44).length);
  ok('every time field is finger-sized', small === 0, String(small));
  ok('no sideways scrolling', await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await p.reload(); await p.waitForTimeout(700);
  ok('it is all still there after reopening', (await p.evaluate(() => state.cfg.daySplit[2].from + state.cfg.dayTimes[6].start)) === '12:0006:45');
  await ctx.close();
}

console.log('\n━━ 2. Auto clock-in follows the day ━━');
{
  const times = { perDay: true, dayTimes: { 6: { start: '06:45', end: '15:15' }, 1: { start: '13:00', end: '22:00' } } };
  const auto = { autoOn: true, autoAt: '09:00', autoDays: CFG.workDays, autoAsk: true };
  let { ctx, p } = await open_(seed(times, auto), new Date(2026, 10, 21, 7, 30));   // Saturday
  ok('Saturday starts at 06:45', (await p.evaluate(() => state.activeStart)) === at(21, 6, 45));
  ok('the single time field is put away', !(await p.isVisible('#autoAt')));
  ok('the variable schedule is named in its place', await p.isVisible('#autoSchedule') && /By schedule/.test(await text(p,'autoSchedule')));
  ok('the day picker still follows both controls', await p.evaluate(()=>document.getElementById('autoDays').getBoundingClientRect().top>=document.getElementById('planOn').closest('.planrow').getBoundingClientRect().bottom));
  await ctx.close();
  ({ ctx, p } = await open_(seed(times, auto), new Date(2026, 10, 16, 7, 30)));     // Monday
  ok('Monday has not started at 07:30', !(await p.evaluate(() => state.activeStart)));
  await p.clock.setFixedTime(new Date(2026, 10, 16, 13, 10)); await p.waitForTimeout(500);
  ok('and starts at 13:00', (await p.evaluate(() => state.activeStart)) === at(16, 13));
  await ctx.close();
}

console.log('\n━━ 3. Working a split day on the clock ━━');
{
  const { ctx, p } = await open_(seed(SPLIT), new Date(2026, 10, 17, 8, 0));
  await p.click('#punch'); await p.waitForTimeout(300);
  ok('the day’s split is picked up', /Split today 12:00 – 16:00 at 50%/.test(await text(p, 'splitBar')), await text(p, 'splitBar'));
  await p.clock.setFixedTime(new Date(2026, 10, 17, 14, 0)); await p.waitForTimeout(700);
  ok('the status says so during it', /On split · paid at 50%/.test(await text(p, 'statusTxt')), await text(p, 'statusTxt'));
  ok('4 h at $40 plus 2 h at $20', Math.abs((await money(p, 'money')) - 200) < 0.05, await text(p, 'money'));
  await p.click('#splitGo'); await p.waitForTimeout(300);
  ok('back early ends it there', (await p.evaluate(() => state.activeSplit.to)) === at(17, 14));
  await p.clock.setFixedTime(new Date(2026, 10, 17, 18, 0)); await p.waitForTimeout(700);
  await p.click('#punch'); await p.waitForTimeout(400);
  const done = await p.evaluate(() => state.sessions[0]);
  ok('the shift keeps its split', done.split.from === at(17, 12) && done.split.to === at(17, 14) && done.split.pct === 50);
  ok('the log shows it', /split 12:00–14:00/.test(await text(p, 'logBody')), (await text(p, 'logBody')).slice(0, 90));
  ok('today’s earnings list it apart', /2\.00 h split @ \$20\.00/.test(await text(p, 'dDet')), await text(p, 'dDet'));
  await ctx.close();
}

console.log('\n━━ 4. A day without a split is as before ━━');
{
  const { ctx, p } = await open_(seed(SPLIT), new Date(2026, 10, 16, 13, 0));
  await p.click('#punch'); await p.waitForTimeout(300);
  ok('no split planned', (await p.evaluate(() => state.activeSplit)) === null);
  ok('but one can be started', (await text(p, 'splitGo')) === 'Start a split');
  await p.clock.setFixedTime(new Date(2026, 10, 16, 15, 0)); await p.waitForTimeout(400);
  await p.click('#splitGo'); await p.waitForTimeout(300);
  ok('and it starts now', (await p.evaluate(() => state.activeSplit.from)) === at(16, 15));
  await ctx.close();
  const plain = await open_(seed(), new Date(2026, 10, 17, 8, 0));
  await plain.p.click('#punch'); await plain.p.waitForTimeout(300);
  ok('with splits off there is no bar at all', !(await plain.p.isVisible('#splitBar')));
  await plain.ctx.close();
}

console.log('\n━━ 5. Entering and correcting a split shift ━━');
{
  const { ctx, p } = await open_(seed(SPLIT), new Date(2026, 10, 18, 9, 0));
  await p.click('#addShift'); await p.fill('#eDate', '2026-11-17'); await p.locator('#eDate').dispatchEvent('change');
  await p.waitForTimeout(300);
  ok('a split day fills itself in', await p.isChecked('#eSplit') && (await p.inputValue('#eIn')) === '08:00'
     && (await p.inputValue('#eOut')) === '20:00' && (await p.inputValue('#eSplitFrom')) === '12:00');
  ok('and is priced before saving', /12\.00 h/.test(await text(p, 'ePreview')) && /\$400\.00/.test(await text(p, 'ePreview')), await text(p, 'ePreview'));
  await p.fill('#eSplitTo', '21:00'); await p.click('#eSave'); await p.waitForTimeout(200);
  ok('a split past the end is refused', (await p.evaluate(() => state.sessions.length)) === 0);
  await p.fill('#eSplitTo', '15:00'); await p.click('#eSave'); await p.waitForTimeout(400);
  const s = await p.evaluate(() => state.sessions[0]);
  ok('saved as entered', s.split.from === at(17, 12) && s.split.to === at(17, 15));
  await p.click('#pickEdit'); await p.locator('#logBody tr[data-row] td.c-day').first().click(); await p.waitForTimeout(300);
  await p.uncheck('#eSplit'); await p.click('#eSave'); await p.waitForTimeout(400);
  ok('and the split can be taken off', (await p.evaluate(() => state.sessions[0].split)) === undefined);
  await ctx.close();
}

console.log(`\n${fails === 0 ? '✅' : '❌'}  ${fails === 0 ? 'all passed' : fails + ' failed'}\n`);
await b.close(); srv.close();
process.exit(fails ? 1 : 0);
