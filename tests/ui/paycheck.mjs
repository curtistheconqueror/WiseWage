/* NET shows the cheque the period is on course for; a day you will miss comes off it. The
   deductions section folds like the others, reads first and edits only when asked.
   Every figure here is invented. */
import { chromium } from 'playwright';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..') + '/';
const KEY = 'payclock.v1';
const srv = http.createServer((q, r) => {
  if (/sw\.js|\.png/.test(q.url || '')) { r.writeHead(404); return r.end(); }
  if ((q.url || '').startsWith('/manifest')) { r.writeHead(200, {'Content-Type':'application/manifest+json'}); return r.end(readFileSync(ROOT+'manifest.webmanifest')); }
  r.writeHead(200, {'Content-Type':'text/html'}); r.end(readFileSync(ROOT+'index.html'));
}).listen(8449);

let fails = 0;
const ok = (n, c, x='') => { console.log(`  ${c ? 'ok  ' : 'FAIL'} ${n}${x ? '  → ' + x : ''}`); if (!c) fails++; };
const b = await chromium.launch({ executablePath: process.env.PW_CHROME || undefined });

// Period from Sunday 15 Nov; Sunday and Monday worked; looking at it on Tuesday morning.
const day = (d, h, m = 0) => +new Date(2026, 10, d, h, m);
const shift = d => ({ id: 's' + d, start: day(d, 14), end: day(d, 22, 30) });
const seed = (extra = {}) => Object.assign({ configured: true, mode: 'full', holRule: 1,
  cfg: { rate: 25, otMode: 'eight40', weeklyThreshold: 40, lunchMins: 30, periodAnchor: '2026-11-15',
         periodLengthDays: 14, payDateOffsetDays: 11, schedStart: '14:00', schedEnd: '22:30',
         workDays: [true, true, true, true, true, false, false], holidays: [],
         banks: [{ id: 'v', name: 'Floating holiday', hours: 8, count: 2, ot: true, slots: ['MLK Day', 'Birthday'] },
                 { id: 'sick', name: 'Sick day', hours: 8, count: 5, ot: false }], daysOff: [] },
  net: { configured: true, enabled: true, view: 'net', filing: 'single', dependents: 0, fedExempt: true,
         state: 'IL', statePct: 4.95, stateExempt: false, ficaOn: true, ssOn: true, pension: null, pcts: [],
         items: [{ id: 'a', name: 'Dues', amount: 300, basis: 'none' }] },
  sessions: [shift(15), shift(16)], unit: 'min', sound: false }, extra);

async function open_(state, width = 390) {
  const ctx = await b.newContext({ viewport: { width, height: 850 }, isMobile: true, hasTouch: true,
    timezoneId: 'America/Chicago', locale: 'en-US' });
  const p = await ctx.newPage();
  p.on('pageerror', e => { console.log('  PAGE ERROR:', e.message); fails++; });
  await p.addInitScript(([k, v]) => {
    if (sessionStorage.getItem('__seeded')) return;
    sessionStorage.setItem('__seeded', '1'); localStorage.setItem(k, JSON.stringify(v));
  }, [KEY, state]);
  await p.clock.install({ time: new Date(2026, 10, 17, 8, 0) });
  await p.goto('http://localhost:8449/');
  await p.waitForTimeout(600);
  await p.evaluate(() => { const c = document.getElementById('totals'); if (!c.classList.contains('open')) toggleCol('totals');
                           const per = document.getElementById('period'); if (per && !per.classList.contains('open')) toggleCol('period'); });
  await p.waitForTimeout(400);
  return { ctx, p };
}
const text = (p, id) => p.evaluate(i => document.getElementById(i).textContent.replace(/\s+/g, ' ').trim(), id);
const num = async (p, id) => parseFloat((await text(p, id)).replace(/[^0-9.-]/g, ''));
const press = async (p, sel) => { await p.click(sel); await p.waitForTimeout(400); };
const near = (a, b) => Math.abs(a - b) < 0.02;
// 6.2% + 1.45% + 4.95% of gross, then the fixed 300.
const takeHome = g => Math.round((g - g * 0.062 - g * 0.0145 - g * 0.0495 - 300) * 100) / 100;

console.log('\n━━ 1. NET is the cheque this period is on course for ━━');
{
  const { ctx, p } = await open_(seed());
  ok('it says paycheck', await text(p, 'permoneyLbl') === 'paycheck · net', await text(p, 'permoneyLbl'));
  ok('two days in, it is the whole eighty hours', near(await num(p, 'pergross'), 2000), await text(p, 'pergross'));
  ok('less every deduction, never negative early on', near(await num(p, 'permoney'), takeHome(2000)), await text(p, 'permoney'));
  await press(p, '#payMode button[data-p="gross"]');
  ok('no missed-day button in GROSS, where it would change nothing', !(await p.isVisible('#missBtn')));
  ok('GROSS is what has been earned so far', await num(p, 'permoney') === 400 && await text(p, 'permoneyLbl') === 'pay period total',
     await text(p, 'permoney'));
  await press(p, '#payMode button[data-p="net"]');

  console.log('\n━━ 2. A day you will miss ━━');
  await press(p, '#missBtn');
  ok('asks date, kind and how many days', await p.isVisible('#mDate') && await p.isVisible('#mKind') && await p.inputValue('#mDays') === '1');
  ok('the button says what it does', await text(p, 'missBtn') === 'Call off or schedule off?');
  await p.fill('#mDate', '2026-11-16');
  await press(p, '#mSave');
  ok('a past day is refused', /today or a later/.test(await text(p, 'mErr')) && (await p.evaluate(() => (state.absences || []).length)) === 0);
  const kinds = () => p.$$eval('#mKind option', o => o.map(x => x.textContent));
  ok('sick elective, floater, then the absences', JSON.stringify(await kinds()) === JSON.stringify(
     ['Sick elective · 5 of 5 left', 'Floater · 2 of 2 left', 'Unexcused absence', 'Excused absence']), JSON.stringify(await kinds()));
  await p.fill('#mDate', '2026-11-20');
  await press(p, '#mSave');
  ok('a day off the roster is refused', /not scheduled/.test(await text(p, 'mErr')) && near(await num(p, 'pergross'), 2000));
  await p.fill('#mDate', '2026-11-19');
  await p.dispatchEvent('#mDate', 'change');
  await p.selectOption('#mKind', 'calloff');
  ok('the hours are that day’s rostered hours', await p.inputValue('#mHours') === '8', await p.inputValue('#mHours'));
  await press(p, '#mSave');
  ok('the cheque drops by that day', near(await num(p, 'pergross'), 1800) && near(await num(p, 'permoney'), takeHome(1800)),
     await text(p, 'pergross'));
  ok('and it is listed', /8\.0 h · Unexcused absence/.test(await text(p, 'mList')), await text(p, 'mList'));
  await p.selectOption('#mKind', 'bank:sick');
  await press(p, '#mSave');
  ok('one day is marked once', /already marked/.test(await text(p, 'mErr')));
  await press(p, '#mList [data-miss]');
  ok('removing it puts the day back', near(await num(p, 'pergross'), 2000) && await text(p, 'mList') === '');
  await p.fill('#mDate', '2026-11-19');
  await p.selectOption('#mKind', 'bank:sick');
  await press(p, '#mSave');
  ok('a sick elective is booked from here', near(await num(p, 'pergross'), 2000) && /8\.0 h · Sick elective/.test(await text(p, 'mList')),
     await text(p, 'mList'));
  ok('and comes off the balance', (await kinds())[0] === 'Sick elective · 4 of 5 left', (await kinds())[0]);
  await press(p, '#mList [data-miss]');
  ok('removing it gives the day back', (await kinds())[0] === 'Sick elective · 5 of 5 left' && await p.evaluate(() => state.cfg.daysOff.length) === 0);
  await p.selectOption('#mKind', 'bank:v');
  ok('a floater with named days asks which', await p.isVisible('#mSlot'));
  await p.fill('#mDate', '2026-11-19');
  await press(p, '#mSave');
  ok('and is listed by both names', /Floater \(MLK Day\)/.test(await text(p, 'mList')), await text(p, 'mList'));
  await press(p, '#mList [data-miss]');
  // Two for one: a sick elective for one day, excused and unpaid for the next.
  await p.selectOption('#mKind', 'bank:sick');
  await p.fill('#mDate', '2026-11-19');
  await press(p, '#mSave');
  await p.selectOption('#mKind', 'unpaid');
  await p.fill('#mDate', '2026-11-22');
  await p.dispatchEvent('#mDate', 'change');
  await press(p, '#mSave');
  ok('one paid and one unpaid take one day off the cheque', near(await num(p, 'pergross'), 1800), await text(p, 'mList'));
  for (let i = 0; i < 2; i++) await press(p, '#mList [data-miss]');
  await p.selectOption('#mKind', 'unpaid');
  await p.fill('#mDate', '2026-11-19');
  await p.fill('#mDays', '2');
  await press(p, '#mSave');
  ok('two days are the next two scheduled ones, over the days off', /Nov 19/.test(await text(p, 'mList')) && /Sun Nov 22/.test(await text(p, 'mList'))
     && near(await num(p, 'pergross'), 1600) && await p.inputValue('#mDays') === '1', await text(p, 'mList'));
  for (let i = 0; i < 2; i++) await press(p, '#mList [data-miss]');
  await p.selectOption('#mKind', 'bank:sick');
  await p.fill('#mDays', '6');
  await press(p, '#mSave');
  ok('more days than are left books none', /All 5 sick electives/.test(await text(p, 'mErr')) && await p.evaluate(() => state.cfg.daysOff.length) === 0,
     await text(p, 'mErr'));
  await p.fill('#mDays', '1');
  await p.evaluate(() => { state.cfg.banks.find(b => b.id === 'sick').usedBefore = 5; state.cfg.banks.find(b => b.id === 'sick').usedYear = 2026; save(); });
  await press(p, '#mClose'); await press(p, '#missBtn');
  await p.fill('#mDate', '2026-11-19');
  await p.selectOption('#mKind', 'bank:sick');
  await press(p, '#mSave');
  ok('the maximum holds, days spent before the app included', /All 5 sick electives/.test(await text(p, 'mErr')), await text(p, 'mErr'));
  await ctx.close();
}

console.log('\n━━ 3. Deductions: read first, edit when asked ━━');
{
  const { ctx, p } = await open_(seed());
  const open = () => p.evaluate(() => document.getElementById('netsetup').classList.contains('open'));
  ok('the section is there and folded', await p.isVisible('#netsetup > h2') && !(await open()));
  ok('the folded line says what is fixed', /\$300\.00 fixed/.test(await text(p, 'sum_netsetup')), await text(p, 'sum_netsetup'));
  await press(p, '#netsetup > h2');
  ok('opening it shows the list, not the form', await p.isVisible('#dedList') && !(await p.isVisible('#nSave')) && !(await p.isVisible('#stubScan')));
  ok('with each deduction on it', /Dues\$300\.00same every check/.test(await text(p, 'dedList')), await text(p, 'dedList'));
  await press(p, '#netsetup > h2');
  ok('and it folds again', !(await open()) && !(await p.isVisible('#dedList')));
  await press(p, '#clockDisplay > summary');
  await press(p, '#dedOpen');
  ok('My deductions opens the list', await p.isVisible('#dedEditBtn') && !(await p.isVisible('#nSave')));
  await press(p, '#dedEditBtn');
  ok('Edit opens the form', await p.isVisible('#nSave') && await p.isVisible('#stubScan') && !(await p.isVisible('#dedList')));
  await p.fill('#nStatePct', '10');
  await p.waitForTimeout(300);
  await press(p, '#nCancel');
  ok('Cancel puts back what was there and returns to the list',
     await p.isVisible('#dedList') && (await p.evaluate(() => netCfg().statePct)) === 4.95);
  await press(p, '#dedEditBtn');
  await p.fill('#nStatePct', '5');
  await press(p, '#nSave');
  ok('saving returns to the list', await p.isVisible('#dedList') && !(await p.isVisible('#nSave')) && (await p.evaluate(() => netCfg().statePct)) === 5);
  await press(p, '#dedEditBtn');
  await press(p, '#netsetup > h2');
  await press(p, '#netsetup > h2');
  ok('folding mid-edit is a cancel: it opens reading again', await p.isVisible('#dedList') && !(await p.isVisible('#nSave')));
  for (const key of ['Enter', ' ']){
    await press(p, '#dedEditBtn');
    await p.fill('#nStatePct', '9');
    await p.waitForTimeout(300);
    await p.focus('#netsetup > h2');
    await p.keyboard.press(key === ' ' ? 'Space' : key); await p.waitForTimeout(400);
    const saved = await p.evaluate(k => JSON.parse(localStorage.getItem(k)).net.statePct, KEY);
    await p.keyboard.press(key === ' ' ? 'Space' : key); await p.waitForTimeout(400);
    ok(`and by keyboard (${key === ' ' ? 'Space' : key}), saving nothing`, saved === 5 && await p.isVisible('#dedList') && !(await p.isVisible('#nSave')), String(saved));
  }
  await ctx.close();
}

console.log('\n━━ 4. Nothing set up yet ━━');
{
  const s = seed(); delete s.net;
  const { ctx, p } = await open_(s, 375);
  ok('no deductions section until asked for', !(await p.isVisible('#netsetup')));
  await press(p, '#payMode button[data-p="net"]');
  ok('NET goes straight to the form', await p.isVisible('#nSave') && await p.isVisible('#stubScan'));
  await press(p, '#nCancel');
  ok('Cancel leaves no trace', !(await p.isVisible('#netsetup')) && (await p.evaluate(() => netCfg().configured)) === false);
  await ctx.close();
}

await b.close(); srv.close();
console.log(fails ? `\n❌ ${fails} failed` : '\n✅ all passed');
process.exit(fails ? 1 : 0);
