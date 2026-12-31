import { openDisclosure } from '../ui-disclosure.mjs';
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
  splitOn: true, daySplit: { 2: { from: '12:00', to: '16:00' } }, splitBy: 'pct', splitPct: 50 };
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
  ok('a split is unpaid until said otherwise', (await p.inputValue('#cSplitBy')) === 'none' && !(await p.isVisible('#cSplitPct')) && !(await p.isVisible('#cSplitRate')));
  await p.selectOption('#cSplitBy', 'pct'); await p.waitForTimeout(300);
  ok('the percentage is asked for when chosen', await p.isVisible('#cSplitPct'));
  await set(p, row(p, 2, 'start'), '08:00'); await set(p, row(p, 2, 'end'), '20:00');
  await row(p, 2, 'split').check(); await p.waitForTimeout(250);
  ok('a ticked day starts blank, with no times guessed', (await row(p, 2, 'from').inputValue()) === '' && (await row(p, 2, 'to').inputValue()) === ''
     && await p.isVisible('#dayRows .dayrow[data-dow="2"] .splitneed') && !(await p.isVisible('#dayRows .dayrow[data-dow="2"] .eerr')));
  ok('and takes no hours off until both are set', await p.evaluate(() => schedHoursOn(state.cfg, +new Date(2026, 10, 17))) > 11);
  await set(p, row(p, 2, 'to'), '16:00');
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
  ok('the day’s split is picked up', /Split today 12:00 – 16:00 · paid at 50%/.test(await text(p, 'splitBar')), await text(p, 'splitBar'));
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
  await openDisclosure(p, 'logMore'); await p.click('#pickEdit'); await p.locator('#logBody tr[data-row] td.c-day').first().click(); await p.waitForTimeout(300);
  await p.uncheck('#eSplit'); await p.click('#eSave'); await p.waitForTimeout(400);
  ok('and the split can be taken off', (await p.evaluate(() => state.sessions[0].split)) === undefined);
  await ctx.close();
}

console.log('\n━━ 6. A split rate in dollars, no arithmetic needed ━━');
{
  const { ctx, p } = await open_(seed(SPLIT), new Date(2026, 10, 17, 8, 0));
  await openSettings(p);
  await p.selectOption('#cSplitBy', 'rate'); await p.waitForTimeout(300);
  ok('the dollar field replaces the percentage', (await p.isVisible('#cSplitRate')) && !(await p.isVisible('#cSplitPct')));
  ok('and warns while it is empty', await p.isVisible('#splitRateWarn'));
  await set(p, p.locator('#cSplitRate'), '18.50');
  ok('the warning clears', !(await p.isVisible('#splitRateWarn')));
  await p.click('#punch'); await p.waitForTimeout(300);
  ok('the clock names the rate', /paid at \$18\.50\/hr/.test(await text(p, 'splitBar')), await text(p, 'splitBar'));
  await p.clock.setFixedTime(new Date(2026, 10, 17, 14, 0)); await p.waitForTimeout(700);
  ok('4 h at $40 plus 2 h at $18.50', Math.abs((await money(p, 'money')) - 197) < 0.05, await text(p, 'money'));
  // Stayed clocked in past the split, so the rostered split applies.
  await p.clock.setFixedTime(new Date(2026, 10, 17, 17, 0)); await p.waitForTimeout(400);
  await p.click('#punch'); await p.waitForTimeout(400);
  ok('the shift keeps the dollar rate', (await p.evaluate(() => state.sessions[0].split.rate)) === 18.5);
  await openSettings(p);
  await p.selectOption('#cSplitBy', 'pct'); await p.waitForTimeout(400);
  ok('changing the setting later does not reprice it', /@ \$18\.50/.test(await text(p, 'dDet')), await text(p, 'dDet'));
  await ctx.close();
}

console.log('\n━━ 7. An unpaid split ━━');
{
  const { ctx, p } = await open_(seed({ ...SPLIT, splitBy: 'none' }), new Date(2026, 10, 17, 8, 0));
  await p.click('#punch'); await p.waitForTimeout(300);
  ok('the clock says it is unpaid', /· unpaid/.test(await text(p, 'splitBar')), await text(p, 'splitBar'));
  await p.clock.setFixedTime(new Date(2026, 10, 17, 14, 0)); await p.waitForTimeout(700);
  ok('the money stops at 4 h', Math.abs((await money(p, 'money')) - 160) < 0.05, await text(p, 'money'));
  ok('and the status says why', /On split · unpaid/.test(await text(p, 'statusTxt')), await text(p, 'statusTxt'));
  await p.clock.setFixedTime(new Date(2026, 10, 17, 20, 0)); await p.waitForTimeout(700);
  await p.click('#punch'); await p.waitForTimeout(400);
  const d = await text(p, 'dDet');
  ok('8 hours paid, the 4 split hours are not counted', /^8\.00 h/.test(d) && !/split/.test(d), d);
  ok('with $320 for the day', Math.abs((await money(p, 'dGross')) - 320) < 0.05, await text(p, 'dGross'));
  await ctx.close();
}

console.log('\n━━ 8. Punching out for the split and back in ━━');
{
  const { ctx, p } = await open_(seed({ ...SPLIT, splitBy: 'none' }), new Date(2026, 10, 17, 7, 0));
  const go = async t => { await p.clock.setFixedTime(t); await p.waitForTimeout(400); };
  await p.click('#punch'); await p.waitForTimeout(300);
  await go(new Date(2026, 10, 17, 13, 0));
  await p.click('#punch'); await p.waitForTimeout(400);
  let s = await p.evaluate(() => state.sessions);
  ok('punching out inside the rostered split banks just what was worked', s.length === 1 && s[0].end === at(17, 13) && !s[0].split);
  ok('and offers the way back', /Coming back after a split/.test(await text(p, 'splitBar')), await text(p, 'splitBar'));
  await go(new Date(2026, 10, 17, 17, 0));
  await p.click('#punch'); await p.waitForTimeout(400);
  ok('clocking in again continues the same shift', Math.abs((await p.evaluate(() => state.activeStart)) - at(17, 7)) < 60000
     && (await p.evaluate(() => state.sessions.length)) === 0);
  await go(new Date(2026, 10, 17, 23, 0));
  await p.click('#punch'); await p.waitForTimeout(500);
  s = await p.evaluate(() => state.sessions);
  ok('one shift, with the gap as the split', s.length === 1 && s[0].split.from === at(17, 13) && s[0].split.to === at(17, 17));
  /* 6 h + 6 h: one eight-hour allowance, so 4 h of overtime. As two shifts it would be none. */
  const money_ = await money(p, 'dGross');
  ok('overtime across both halves', Math.abs(money_ - (8 * 40 + 4 * 60)) < 0.05, await text(p, 'dGross'));
  ok('no offer once it is done', !(await p.isVisible('#splitBar')));
  await ctx.close();
}
{
  const { ctx, p } = await open_(seed({ ...SPLIT, splitBy: 'rate', splitRate: 20 }), new Date(2026, 10, 16, 8, 0));   // no split rostered
  await p.click('#punch'); await p.waitForTimeout(300);
  await p.clock.setFixedTime(new Date(2026, 10, 16, 11, 0)); await p.waitForTimeout(400);
  await p.click('#punch'); await p.waitForTimeout(400);
  await p.clock.setFixedTime(new Date(2026, 10, 16, 14, 0)); await p.waitForTimeout(400);
  await p.click('#splitGo'); await p.waitForTimeout(400);
  const sp = await p.evaluate(() => state.activeSplit);
  ok('on any other day the button does it, at the set rate', sp && sp.rate === 20 && sp.from === at(16, 11) && sp.to === at(16, 14), JSON.stringify(sp));
  await ctx.close();
}
{
  const { ctx, p } = await open_(seed(), new Date(2026, 10, 17, 8, 0));
  await p.click('#punch'); await p.clock.setFixedTime(new Date(2026, 10, 17, 11, 0)); await p.waitForTimeout(400);
  await p.click('#punch'); await p.clock.setFixedTime(new Date(2026, 10, 17, 14, 0)); await p.waitForTimeout(400);
  await p.click('#punch'); await p.waitForTimeout(400);
  ok('without split shifts switched on, a second punch is a second shift',
     (await p.evaluate(() => state.activeStart)) === at(17, 14) && (await p.evaluate(() => state.sessions.length)) === 1);
  await ctx.close();
}

console.log(`\n${fails === 0 ? '✅' : '❌'}  ${fails === 0 ? 'all passed' : fails + ' failed'}\n`);
await b.close(); srv.close();
process.exit(fails ? 1 : 0);
