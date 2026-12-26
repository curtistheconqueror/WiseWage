/* Net pay from a pay stub: read or type one period's stub, check it, use it. The big number
   flips between gross and net when tapped, and the period total follows it.
   Every figure here is invented. */
import { chromium } from 'playwright';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..') + '/';
const KEY = 'payclock.v1';
const srv = http.createServer((q, r) => {
  const u = q.url || '/';
  if (u.startsWith('/sw.js')) { r.writeHead(404); return r.end(); }
  if (u.startsWith('/manifest')) { r.writeHead(200, {'Content-Type':'application/manifest+json'}); return r.end(readFileSync(ROOT+'manifest.webmanifest')); }
  if (u.indexOf('.png') > -1) { r.writeHead(404); return r.end(); }
  r.writeHead(200, {'Content-Type':'text/html'}); r.end(readFileSync(ROOT+'index.html'));
}).listen(8448);

let fails = 0;
const ok = (n, c, x='') => { console.log(`  ${c ? 'ok  ' : 'FAIL'} ${n}${x ? '  → ' + x : ''}`); if (!c) fails++; };
const b = await chromium.launch({ executablePath: process.env.PW_CHROME || undefined });

const START = +new Date(2026, 10, 17, 8, 0);
const seed = (extra = {}) => Object.assign({ configured: true, mode: 'full', holRule: 1,
  cfg: { rate: 25, otMode: 'weekly', weeklyThreshold: 40, lunchMins: 0, periodAnchor: '2026-11-15',
         periodLengthDays: 14, payDateOffsetDays: 11, holidays: [], banks: [], daysOff: [] },
  sessions: [], activeStart: START, unit: 'min', sound: false }, extra);

const STUB = `Gross 2000.00
Social Security Tax -117.80 4,000.00
Medicare Tax -27.55
IL State Income Tax -90.09
Federal Income Tax
Med Plan Pretx -100.00*
Union Dues -30.00
401k Vol -80.00*
401 Loan 1 -150.00`;

async function open_(state, now = new Date(2026, 10, 17, 12, 0), route) {
  const ctx = await b.newContext({ viewport: { width: 390, height: 900 }, isMobile: true, hasTouch: true,
    timezoneId: 'America/Chicago', locale: 'en-US' });
  const p = await ctx.newPage();
  p.on('pageerror', e => { console.log('  PAGE ERROR:', e.message); fails++; });
  if (route) await p.route('https://api.anthropic.com/**', route);
  await p.addInitScript(([k, v]) => {
    if (sessionStorage.getItem('__seeded')) return;
    sessionStorage.setItem('__seeded', '1'); localStorage.setItem(k, JSON.stringify(v));
  }, [KEY, state]);
  await p.clock.install({ time: now });
  await p.goto('http://localhost:8448/');
  await p.waitForTimeout(600);
  return { ctx, p };
}
const text = (p, id) => p.evaluate(i => document.getElementById(i).textContent.replace(/\s+/g, ' ').trim(), id);
const num = async (p, id) => parseFloat((await text(p, id)).replace(/[^0-9.-]/g, ''));
const nc = p => p.evaluate(() => JSON.parse(JSON.stringify(netCfg())));
const press = async (p, sel) => { await p.click(sel); await p.waitForTimeout(350); };

console.log('\n━━ 1. Typing a stub in ━━');
{
  const { ctx, p } = await open_(seed());
  await press(p, '#money');
  ok('before any deductions, tapping the number does nothing', !(await p.isVisible('#netsetup')) && (await nc(p)).enabled === false);
  await press(p, '#payMode button[data-p="net"]');
  ok('NET opens the setup with the stub button on top', await p.isVisible('#stubScan'));
  await press(p, '#stubScan');
  ok('with no key it says so and offers typing', /key/.test(await text(p, 'stubErr')) && await p.isVisible('#stubText'));
  await p.fill('#stubText', STUB);
  await press(p, '#stubRead');
  const rows = await text(p, 'stubRows');
  ok('each line is listed with how it behaves', /401k Vol\$80\.004% of pay/.test(rows) && /Union Dues\$30\.00same every check/.test(rows), rows);
  ok('and proved against the stub’s own total', /takes \$595\.44\. The app works out \$595\.44\. ✓/.test(await text(p, 'stubCheck')), await text(p, 'stubCheck'));
  ok('nothing is saved yet', (await nc(p)).configured === false && (await nc(p)).pcts.length === 0);
  await press(p, '#stubUse');
  const n = await nc(p);
  ok('one tap uses them', n.configured && n.enabled && n.pcts.length === 1 && n.items.length === 3 && n.fedExempt === true,
     JSON.stringify({ items: n.items.length, pcts: n.pcts.length }));
  ok('the form closes', !(await p.isVisible('#nSave')));
  ok('the label says which figure this is', (await text(p, 'moneyLbl')) === 'this shift · net', await text(p, 'moneyLbl'));
  ok('the period total is take-home too', (await text(p, 'permoneyLbl')) === 'paycheck · net', await text(p, 'permoneyLbl'));
  ok('with its gross beneath', /^expected gross \$1,600\.00$/.test(await text(p, 'pergross')), await text(p, 'pergross'));
  ok('and net is the smaller figure', await num(p, 'permoney') < await num(p, 'pergross'),
     `${await text(p, 'permoney')} / ${await text(p, 'pergross')}`);

  console.log('\n━━ 2. Flipping ━━');
  const net = await num(p, 'money');
  await press(p, '#money');
  const gross = await num(p, 'money');
  ok('one tap on the number shows gross', gross === 100 && net < gross && (await text(p, 'moneyLbl')) === 'this shift', `${net} → ${gross}`);
  ok('gross view shows no net at all', (await text(p, 'permoneyLbl')) === 'pay period total' && await num(p, 'permoney') === 100
     && !(await p.isVisible('#pergross')) && !(await p.isVisible('#netline')),
     `${await text(p, 'permoneyLbl')} ${await text(p, 'permoney')}`);
  ok('nor do the folded section headers', !/kept/.test(await text(p, 'sum_progress')), await text(p, 'sum_progress'));
  await press(p, '#money');
  ok('and another brings net back', Math.abs(await num(p, 'money') - net) < 0.02);

  console.log('\n━━ 3. Net climbs as money is earned ━━');
  const before = await num(p, 'permoney');
  await p.clock.setFixedTime(new Date(2026, 10, 17, 16, 0)); await p.waitForTimeout(1200);
  const after = await num(p, 'permoney');
  ok('hours on the schedule were already counted', after === before, `${before} → ${after}`);
  await p.clock.setFixedTime(new Date(2026, 10, 17, 20, 0)); await p.waitForTimeout(1200);
  const more = await num(p, 'permoney');
  ok('hours past it raise the cheque', more > after, `${after} → ${more}`);
  const same = await p.evaluate(() => {
    const n = netCfg();
    return periodNetView(1700, 68, n.items, n, state.cfg, 'hole', 0, 0).net;
  });
  ok('it is the app’s own net for the period', Math.abs(more - same) < 0.02, `${more} vs ${same.toFixed(2)}`);

  console.log('\n━━ 4. Back to the deductions ━━');
  await p.reload(); await p.waitForTimeout(700);
  ok('the choice of NET is remembered', (await text(p, 'permoneyLbl')) === 'paycheck · net' && (await nc(p)).configured);
  await p.click('#clockDisplay > summary'); await p.waitForTimeout(200);
  await press(p, '#dedOpen');
  ok('the deductions are one tap away', await p.isVisible('#dedList'));
  await press(p, '#dedEditBtn');
  ok('with the stub lines in them', (await p.inputValue('#nPcts input[data-pf="name"]')) === '401k Vol');
  await ctx.close();
}

console.log('\n━━ 5. Scanning a photo ━━');
{
  let sent = null;
  const reply = { gross: 2000, filing: 'single', lines: [
    { name: 'Medicare Tax', amount: 29, pretax: false }, { name: 'Social Security Tax', amount: 124 },
    { name: '401k', amount: 100, pretax: true }, { name: 'Credit <Union>', amount: 75 } ] };
  const { ctx, p } = await open_(seed({ scanKey: 'sk-test-not-real' }), undefined, async route => {
    sent = route.request().postDataJSON();
    await route.fulfill({ status: 200, contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify({ content: [{ type: 'text', text: JSON.stringify(reply) }] }) });
  });
  await press(p, '#payMode button[data-p="net"]');
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWpW+wAAAABJRU5ErkJggg==', 'base64');
  await p.setInputFiles('#stubFile', { name: 'stub.png', mimeType: 'image/png', buffer: png });
  await p.waitForFunction(() => !document.getElementById('stubReview').classList.contains('hide'), null, { timeout: 15000 })
    .catch(() => {});
  const parts = sent && sent.messages[0].content;
  ok('the photo goes with the stub question', !!parts && parts[0].type === 'image' && /pay stub/.test(parts[1].text));
  ok('which asks for no names or account numbers', !!parts && /Do not include[^.]*account numbers/.test(parts[1].text));
  const rows = await text(p, 'stubRows');
  ok('the lines come back for checking', /401k\$100\.005% of pay/.test(rows), rows);
  ok('a name with brackets is shown as text', rows.includes('Credit <Union>'), rows);
  await press(p, '#stubCancel');
  ok('cancel changes nothing', (await nc(p)).configured === false && !(await p.isVisible('#stubReview')));
  await ctx.close();
}

console.log('\n━━ 6. Nothing jumps when flipping ━━');
for (const [w, view] of [[320, 'net'], [390, 'net'], [1280, 'net'], [320, 'hole'], [361, 'hole'], [375, 'hole'], [390, 'hole'], [375, 'net']]) {
  {
    const { ctx, p } = await open_(seed({ net: { enabled: false, configured: true, view, state: 'IL',
      statePct: 4.95, filing: 'single', items: [{ id: 'a', name: 'Dues', amount: 30, basis: 'none' }], pcts: [] } }));
    await p.setViewportSize({ width: w, height: 900 }); await p.waitForTimeout(400);
    const at = () => p.evaluate(() => ['timer', 'permoneyLbl', 'clockPayday', 'clockDisplay', 'totals']
      .map(i => Math.round(document.getElementById(i).getBoundingClientRect().top + window.scrollY)));
    const gross = await at();
    await p.evaluate(() => setPayMode('net')); await p.waitForTimeout(500);
    const net = await at();
    ok(`${w}px ${view} view: the screen holds still`,
       gross.every((v, i) => Math.abs(v - net[i]) <= 1), `${gross} / ${net}`);
    /* Fonts differ from one machine to the next, so a label that only just fits here wraps there. */
    const room = await p.evaluate(() => ['moneyLbl', 'permoneyLbl'].map(i => {
      const e = document.getElementById(i), r = document.createRange();
      e.style.whiteSpace = 'nowrap'; r.selectNodeContents(e);
      const used = r.getBoundingClientRect().width / e.clientWidth; e.style.whiteSpace = '';
      return Math.round(used * 100); }));
    ok(`${w}px ${view} view: labels have room to spare`,
       room.every(v => v <= 90), room.join('% / ') + '%');
    await ctx.close();
  }
}

console.log('\n━━ 7. A public pension survives a save ━━');
{
  const { ctx, p } = await open_(seed());
  await press(p, '#payMode button[data-p="net"]');
  await press(p, '#stubType');
  await p.fill('#stubText', 'Gross 2000.00\nMedicare Tax 29.00\nTRS Pension 180.00');
  await press(p, '#stubRead');
  ok('a first stub has nothing to replace', !/replaces/.test(await text(p, 'stubCheck')));
  await press(p, '#stubUse');
  await p.click('#clockDisplay > summary'); await p.waitForTimeout(200);
  await press(p, '#dedOpen');
  await press(p, '#dedEditBtn');
  ok('the pension box is ticked', await p.isChecked('#nPenOn'));
  await press(p, '#stubType');
  await p.fill('#stubText', 'Gross 2000.00\nUnion Dues 30.00');
  await press(p, '#stubRead');
  ok('a second stub says what it will replace', /replaces your saved deductions/.test(await text(p, 'stubCheck')));
  await press(p, '#stubCancel');
  await press(p, '#nSave');
  const n = await nc(p);
  ok('saving with no edits keeps Social Security off', n.ssOn === false && n.pension && n.pension.rate === 9, JSON.stringify(n.pension));
  await ctx.close();
}

console.log(`\n${fails === 0 ? '✅' : '❌'}  ${fails === 0 ? 'all passed' : fails + ' failed'}\n`);
await b.close(); srv.close();
process.exit(fails ? 1 : 0);
