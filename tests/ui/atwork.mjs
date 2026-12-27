/* The arrival screens. They belong to the Android app, which hands the page a bridge
   (window.WiseWageAndroid); here a stand-in plays the phone. */
import { chromium } from 'playwright';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..') + '/';
const CHROME = process.env.PW_CHROME || undefined;
const srv = http.createServer((q, r) => {
  if (/sw\.js|\.png|manifest/.test(q.url)) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'Content-Type': 'text/html' }); r.end(readFileSync(ROOT + 'index.html'));
}).listen(8611);
let fails = 0;
const ok = (n, c, x = '') => { console.log(`  ${c ? 'ok  ' : 'FAIL'} ${n}${x ? '  → ' + x : ''}`); if (!c) fails++; };
const b = await chromium.launch({ executablePath: CHROME });

const at = (s) => new Date(`2026-11-17T${s}:00-06:00`);          // a Tuesday
const sec = (s) => +at(s);
const BASE = { configured: true, mode: 'full', sound: false, atAsked: true,
  cfg: { rate: 25, periodAnchor: '2026-11-08', periodLengthDays: 14, schedStart: '14:00', schedEnd: '22:30',
         workDays: [true, true, true, true, true, false, false], lunchMins: 30 },
  sessions: [] };

async function open({ time = at('12:00'), state = {}, phone = {}, bridge = true } = {}) {
  const c = await b.newContext({ viewport: { width: 390, height: 780 }, timezoneId: 'America/Chicago', locale: 'en-US' });
  const p = await c.newPage();
  p.on('pageerror', e => { console.log('  💥', e.message); fails++; });
  await p.clock.install({ time });
  await p.addInitScript(([st, ph, br]) => {
    if (!sessionStorage.getItem('seeded')) {
      sessionStorage.setItem('seeded', '1');
      localStorage.setItem('payclock.v1', JSON.stringify(st));
    }
    if (!br) return;
    const A = window.__phone = Object.assign({ on: false, radius: 201, waiting: false, action: null, calls: [], synced: null }, ph);
    window.WiseWageAndroid = {
      status: () => JSON.stringify({ on: A.on, radius: A.radius, waiting: A.waiting }),
      takeAction: () => { const a = A.action; A.action = null; return a ? JSON.stringify(a) : ''; },
      done: () => { A.calls.push('done'); A.waiting = false; },
      setPlace: r => { A.calls.push('setPlace ' + r); A.on = true; A.radius = r; setTimeout(() => window.wwPlace(true, 'Saved.'), 10); },
      setRadius: r => { A.calls.push('setRadius ' + r); A.radius = r; },
      turnOff: () => { A.calls.push('turnOff'); A.on = false; },
      test: () => A.calls.push('test'),
      sync: j => { A.synced = JSON.parse(j); },
      saveFile: (name) => A.calls.push('saveFile ' + name),
    };
  }, [{ ...BASE, ...state }, phone, bridge]);
  await p.goto('http://localhost:8611/'); await p.waitForTimeout(400);
  return { c, p };
}
const shown = (p, id) => p.isVisible('#' + id);
const st = p => p.evaluate(() => ({ activeStart: state.activeStart, pendingIn: state.pendingIn }));
const phone = p => p.evaluate(() => window.__phone);
const text = (p, id) => p.evaluate(i => document.getElementById(i).textContent, id);

console.log('\n━━ In a browser, none of it shows ━━');
{
  const { c, p } = await open({ bridge: false, state: { atAsked: false } });
  ok('no sheet', !(await shown(p, 'atSheet')));
  ok('no setting', !(await shown(p, 'atWorkRow')));
  ok('nothing is held', !(await shown(p, 'pendingRow')));
  await c.close();
}

console.log('\n━━ Turning it on ━━');
{
  const { c, p } = await open({ state: { atAsked: false } });
  ok('offered once, on the first opening', await shown(p, 'at-setup'));
  await p.click('#atClose'); await p.reload(); await p.waitForTimeout(400);
  ok('and not again after Not now', !(await shown(p, 'atSheet')));
  ok('the setting says Off', await text(p, 'atWorkBtn') === 'Off');
  await p.evaluate(() => document.getElementById('atWorkBtn').click());
  await p.click('#atUse'); await p.waitForTimeout(150);
  ok('asks the phone to save this spot, 1/8 mile', (await phone(p)).calls.includes('setPlace 201'));
  ok('says it saved', await text(p, 'atMsg') === 'Saved.');
  await p.click('#atRadius [data-r="402"]');
  ok('a new distance goes to the phone', (await phone(p)).calls.includes('setRadius 402'));
  ok('and shows on the setting', await text(p, 'atWorkBtn') === 'On · 1/4 mile');
  await p.click('#atTest');
  ok('a test notification can be asked for', (await phone(p)).calls.includes('test'));
  await p.click('#atOff');
  ok('and it can be turned off', (await phone(p)).calls.includes('turnOff') && await text(p, 'atWorkBtn') === 'Off');
  const sync = (await phone(p)).synced;
  ok('the phone is told the week, and nothing about place or pay',
     JSON.stringify(sync) === JSON.stringify({ clockedIn: false, pendingIn: 0, ready: true, starts: [840, 840, 840, 840, 840, -1, -1],
       auto: [false, false, false, false, false, false, false], autoLast: '' }),
     JSON.stringify(sync));
  await c.close();
}

console.log('\n━━ You pull up at noon ━━');
{
  const { c, p } = await open({ phone: { on: true, waiting: true } });
  ok('it asks', await shown(p, 'at-ask'));
  ok('with the shift time', await text(p, 'atSub') === 'Your shift starts at 2:00 PM.', await text(p, 'atSub'));
  ok('now, or at 2:00', (await text(p, 'atNow')).startsWith('Now · 12:00') && (await text(p, 'atSched')) === 'At 2:00 PM');
  await p.click('#atNow');
  ok('Now starts the clock', Math.abs((await st(p)).activeStart - sec('12:00')) < 5000);
  ok('and the phone is told', (await phone(p)).calls.includes('done') && (await phone(p)).synced.clockedIn === true);
  await c.close();
}
{
  const { c, p } = await open({ phone: { on: true, waiting: true } });
  await p.click('#atSched');
  let s = await st(p);
  ok('At 2:00 holds the punch', !s.activeStart && s.pendingIn === sec('14:00'), JSON.stringify([s.activeStart, s.pendingIn]));
  ok('and says so', await shown(p, 'pendingRow') && (await text(p, 'pendingTxt')) === 'Clocking in at 2:00 PM');
  await p.clock.fastForward('02:00:30'); await p.waitForTimeout(1500);
  s = await st(p);
  ok('at 2:00 the clock starts from 2:00', s.activeStart === sec('14:00') && !s.pendingIn, String(s.activeStart));
  ok('the note is gone', !(await shown(p, 'pendingRow')));
  await c.close();
}
{
  const { c, p } = await open({ phone: { on: true, waiting: true } });
  await p.click('#atSched'); await p.click('#pendingCancel');
  ok('a held punch can be cancelled', !(await st(p)).pendingIn && !(await shown(p, 'pendingRow')));
  await c.close();
}
{
  const { c, p } = await open({ phone: { on: true, waiting: true } });
  await p.click('#atOther');
  await p.fill('#atTime', '11:45'); await p.click('#atCheck');
  ok('another time, ticked, starts from then', (await st(p)).activeStart === sec('11:45'));
  await c.close();
}
{
  const { c, p } = await open({ phone: { on: true, waiting: true } });
  await p.click('#atNotYet');
  const s = await st(p);
  ok('Not yet leaves the clock alone', !s.activeStart && !s.pendingIn && !(await shown(p, 'atSheet')));
  await p.evaluate(() => window.wwArrival());
  ok('and it does not ask twice', !(await shown(p, 'atSheet')));
  await c.close();
}

console.log('\n━━ Buttons on the notification ━━');
{
  const { c, p } = await open({ phone: { on: true, action: { action: 'now', at: sec('12:00') } } });
  ok('“Clock in now” clocks in', (await st(p)).activeStart && !(await shown(p, 'atSheet')));
  await p.evaluate(() => { window.__phone.action = { action: 'now' }; window.wwArrival(); });
  ok('a second press does not move the start', Math.abs((await st(p)).activeStart - sec('12:00')) < 5000);
  await c.close();
}
{
  const { c, p } = await open({ time: at('14:10'), phone: { on: true, action: { action: 'sched', at: sec('14:10') } } });
  ok('“Clock in at 2:00” after 2:00 counts from 2:00', (await st(p)).activeStart === sec('14:00'));
  await c.close();
}
{
  const { c, p } = await open({ phone: { on: true, action: { action: 'other' } } });
  ok('“Other time” opens the time picker', await shown(p, 'at-time'));
  await c.close();
}

console.log('\n━━ A day off, and a closed app ━━');
{
  const { c, p } = await open({ time: new Date('2026-11-21T09:00:00-06:00'), phone: { on: true, waiting: true } });
  ok('a Saturday still asks', await shown(p, 'at-ask'));
  ok('with no scheduled time to offer', !(await shown(p, 'atSched')));
  await c.close();
}
{
  const { c, p } = await open({ time: at('15:00'), state: { pendingIn: sec('14:00') } });
  ok('a punch held while the app was closed is filled in', (await st(p)).activeStart === sec('14:00'));
  await c.close();
}

await b.close(); srv.close();
console.log(`\n${fails === 0 ? '✅ ALL PASSED' : '❌ ' + fails + ' FAILED'}`);
process.exit(fails ? 1 : 0);
