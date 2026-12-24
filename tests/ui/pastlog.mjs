import { openDisclosure } from '../ui-disclosure.mjs';
/* Past pay periods in the shift log.

   Pay periods are not records — they are counted off from a start date — so the only thing
   that can be edited is a shift inside one. Until now the log showed the current period and
   nothing else, which left a mistake in an earlier period with no way to reach it. */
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
}).listen(8441);

let fails = 0;
const ok = (n, c, x='') => { console.log(`  ${c ? 'ok  ' : 'FAIL'} ${n}${x ? '  → ' + x : ''}`); if (!c) fails++; };
const b = await chromium.launch({ executablePath: process.env.PW_CHROME || undefined });

const at = (mo, d, h, mi = 0) => +new Date(2026, mo - 1, d, h, mi);
const sh = (id, mo, d, job = 'j1') => ({ id, jobId: job, start: at(mo, d, 14), end: at(mo, d, 22, 30), note: '' });
const CFG = { rate: 34.40, otMode: 'eight40', otMultiplier: 1.5, weeklyThreshold: 40,
  schedStart: '14:00', schedEnd: '22:30', lunchMins: 30,
  workDays: [true, true, true, true, true, false, false],
  periodAnchor: '2026-07-26', periodLengthDays: 14, payDateOffsetDays: 11,
  holidays: [], banks: [], daysOff: [], vacations: [] };
const seed = (sessions, extra = {}) => Object.assign({ configured: true, mode: 'full', cfg: CFG,
  jobs: [{ id: 'j1', name: 'My job', profession: '', primary: true, cfg: CFG },
         { id: 'j2', name: 'Other', profession: '', primary: false, cfg: CFG }],
  activeJob: 'j1', sessions, absences: [], units: [], stipends: [], otHist: [],
  activeStart: null, unit: 'sec', planOn: false, sound: false }, extra);

const SHIFTS = [sh('cur', 11, 15), sh('n1', 11, 2), sh('n2', 11, 3), sh('o1', 10, 19),
                sh('other', 11, 4, 'j2')];

async function open_(state, size = { width: 390, height: 1800 }) {
  const ctx = await b.newContext({ viewport: size, isMobile: true, hasTouch: true,
    timezoneId: 'America/Chicago', locale: 'en-US' });
  const p = await ctx.newPage();
  p.on('pageerror', e => { console.log('  PAGE ERROR:', e.message); fails++; });
  await p.addInitScript(([k, v]) => {
    if (sessionStorage.getItem('__seeded')) return;
    sessionStorage.setItem('__seeded', '1'); localStorage.setItem(k, JSON.stringify(v));
  }, [KEY, state]);
  await p.clock.install({ time: new Date(2026, 10, 16, 11, 0) });
  await p.goto('http://localhost:8441/');
  await p.waitForTimeout(600);
  await p.evaluate(() => document.querySelectorAll('.col').forEach(c => c.classList.add('open')));
  await p.waitForTimeout(300);
  return { ctx, p };
}
const rows = p => p.evaluate(() => [...document.querySelectorAll('#logBody tbody tr[data-row]')].map(r => r.dataset.row));
const ids = p => p.evaluate(() => state.sessions.map(s => s.id).sort().join(','));
const periodValue = (p, contains) => p.evaluate(t =>
  [...document.querySelectorAll('#logPick option')].find(o => o.textContent.includes(t))?.value, contains);
const shown = p => p.evaluate(() => document.getElementById('logPick').selectedOptions[0].textContent);
const pick = async (p, contains) => { await p.selectOption('#logPick', await periodValue(p, contains)); await p.waitForTimeout(300); };
const tapRow = async (p, id) => { await p.locator(`#logBody tr[data-row="${id}"] td.c-day`).click(); await p.waitForTimeout(300); };

console.log('\n━━ 1. Nothing earlier, no picker ━━');
{
  const { ctx, p } = await open_(seed([sh('cur', 11, 15)]));
  ok('the picker stays out of the way', !(await p.isVisible('#logPick')));
  ok('and the log is headed as before', (await p.textContent('#logTitle')) === 'this period');
  await ctx.close();
}

console.log('\n━━ 2. Choosing an earlier period ━━');
{
  const { ctx, p } = await open_(seed(SHIFTS));
  ok('the current period is what opens', (await rows(p)).join() === 'cur', (await rows(p)).join());
  await pick(p, 'Nov 1');
  ok('its shifts are listed', (await rows(p)).sort().join() === 'n1,n2', (await rows(p)).join());
  ok('the heading says it is not the current one', (await p.textContent('#logTitle')) === 'past period');
  ok('and the picker names the dates', /Nov 1 – .*Nov 14/.test(await shown(p)), await shown(p));
  ok('counting this job only', (await p.textContent('#sum_log')).startsWith('2 shifts'), await p.textContent('#sum_log'));
  /* The log redraws every second. A picker rebuilt under an open thumb would slam shut. */
  await p.evaluate(() => { window.__opt = document.querySelector('#logPick option'); });
  await p.clock.runFor(3000);
  ok('the picker is not rebuilt by the once-a-second redraw',
     await p.evaluate(() => window.__opt === document.querySelector('#logPick option')));
  ok('and stays on the chosen period', (await rows(p)).length === 2);
  const h = await p.evaluate(() => Math.round(document.getElementById('logPick').getBoundingClientRect().height));
  ok('the picker is finger-sized', h >= 44, h + 'px');
  await pick(p, 'This period');
  ok('and back again', (await rows(p)).join() === 'cur' && (await p.textContent('#logTitle')) === 'this period');
  await ctx.close();
}

console.log('\n━━ 3. From the list of previous pay periods ━━');
{
  const { ctx, p } = await open_(seed(SHIFTS));
  await p.click('#pastBtn'); await p.waitForTimeout(300);
  await p.evaluate(() => document.getElementById('log').classList.remove('open'));
  await p.locator('#pastList button[data-logk]').last().click();     // oldest: Oct 18
  await p.waitForTimeout(500);
  ok('the log opens on that period', (await rows(p)).join() === 'o1', (await rows(p)).join());
  ok('even if the card was folded', await p.evaluate(() => document.getElementById('log').classList.contains('open')));
  await ctx.close();
}

console.log('\n━━ 4. Deleting and editing there ━━');
{
  const { ctx, p } = await open_(seed(SHIFTS));
  await pick(p, 'Nov 1');
  await openDisclosure(p, 'logMore'); await p.click('#pickDelete'); await tapRow(p, 'n1');
  await p.click('#logBody button[data-del-yes="n1"]'); await p.waitForTimeout(400);
  ok('the tapped shift is gone, nothing else', (await ids(p)) === 'cur,n2,o1,other', await ids(p));
  ok('and the view has not jumped away', (await rows(p)).join() === 'n2', (await rows(p)).join());
  await openDisclosure(p, 'logMore'); await p.click('#pickEdit'); await tapRow(p, 'n2');
  ok('the editor opens on it', (await p.inputValue('#eDate')) === '2026-11-03', await p.inputValue('#eDate'));
  await p.fill('#eOut', '23:45'); await p.click('#eSave'); await p.waitForTimeout(400);
  const end = await p.evaluate(() => state.sessions.find(s => s.id === 'n2').end);
  ok('the change is saved', end === at(11, 3, 23, 45), new Date(end).toString());
  ok('still on that period', (await rows(p)).join() === 'n2');
  await ctx.close();
}

console.log('\n━━ 5. Adding a day that was never logged ━━');
{
  const { ctx, p } = await open_(seed(SHIFTS));
  await pick(p, 'Nov 1');
  await p.click('#addShift'); await p.waitForTimeout(300);
  /* Nov 1 is a Sunday, rostered, with nothing on it: the likeliest day to be missing. */
  ok('the date starts on the first empty rostered day', (await p.inputValue('#eDate')) === '2026-11-01', await p.inputValue('#eDate'));
  await p.click('#eSave'); await p.waitForTimeout(400);
  ok('it lands in the period on screen', (await rows(p)).length === 3, (await rows(p)).join());
  await p.click('#addShift'); await p.fill('#eDate', '2026-10-20'); await p.click('#eSave'); await p.waitForTimeout(400);
  ok('a shift saved into another period takes the view with it',
     /Oct 18 – /.test(await shown(p)), await shown(p));
  await ctx.close();
}

console.log('\n━━ 6. Clearing a past period ━━');
{
  const { ctx, p } = await open_(seed(SHIFTS));
  await pick(p, 'Nov 1');
  await openDisclosure(p, 'logMore'); await p.click('#clearPeriod'); await p.waitForTimeout(250);
  const txt = await p.textContent('#clearTxt');
  ok('it says what will go', /Delete 2 shifts from .*Nov 1 – .*Nov 14/.test(txt), txt);
  await p.click('#clearYes'); await p.waitForTimeout(400);
  ok('only that period, and only this job', (await ids(p)) === 'cur,o1,other', await ids(p));
  await ctx.close();
}

console.log('\n━━ 7. In Lite too ━━');
{
  const { ctx, p } = await open_(seed(SHIFTS, { mode: 'lite' }));
  ok('the picker is there', await p.isVisible('#logPick'));
  await pick(p, 'Nov 1');
  ok('and works', (await rows(p)).length === 2);
  const wide = await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  ok('no sideways scrolling', wide);
  await ctx.close();
}

console.log('\n━━ 8. Refresh ━━');
{
  const { ctx, p } = await open_(seed(SHIFTS));
  const t = await p.textContent('#appRefresh');
  ok('the button is at the top and names the build', /v\d+/.test(t) && /refresh/i.test(await p.getAttribute('#appRefresh','aria-label')), t);
  const h = await p.evaluate(() => Math.round(document.getElementById('appRefresh').getBoundingClientRect().height));
  ok('and is finger-sized', h >= 44, h + 'px');
  await ctx.setOffline(true);
  await p.evaluate(() => { window.__same = 1; });
  await p.click('#appRefresh'); await p.clock.runFor(4000);
  ok('offline, it says so and does not reload', (await p.evaluate(() => window.__same)) === 1);
  await ctx.setOffline(false);
  await ctx.close();
}

console.log(`\n${fails === 0 ? '✅' : '❌'}  ${fails === 0 ? 'all passed' : fails + ' failed'}\n`);
await b.close(); srv.close();
process.exit(fails ? 1 : 0);
