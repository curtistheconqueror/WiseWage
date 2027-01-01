/* Asking the setup questions again: filled in, Keep as is, and nothing lost. */
import { chromium } from 'playwright';
import http from 'node:http'; import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..') + '/';
const CHROME = process.env.PW_CHROME || undefined;
const KEY = 'payclock.v1';
const TY = { '.html':'text/html', '.js':'text/javascript', '.webmanifest':'application/manifest+json', '.png':'image/png' };
const srv = http.createServer((q, r) => {
  let p = decodeURIComponent(q.url.split('?')[0]); if (p === '/') p = '/index.html';
  if (!existsSync(ROOT + p)){ r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'Content-Type': TY[p.slice(p.lastIndexOf('.'))] || 'application/octet-stream' });
  r.end(readFileSync(ROOT + p));
}).listen(8184);
let fails = 0; const ok = (n, c, x = '') => { console.log(`  ${c ? 'ok  ' : 'FAIL'} ${n}${x ? '  → ' + x : ''}`); if (!c) fails++; };
const b = await chromium.launch({ executablePath: CHROME });

const at = d => Date.UTC(2026, 7, d, 14);
const seed = { configured:true, mode:'full', cfg:{ rate:30, otMultiplier:1.5, otMode:'weekly', weeklyThreshold:40,
    periodAnchor:'2026-08-09', periodLengthDays:14, payDateOffsetDays:11, schedStart:'08:00', schedEnd:'16:30',
    lunchMins:30, workDays:[false,true,true,true,true,true,false], perDay:false,
    splitOn:true, splitBy:'none', daySplit:{ 1:{ from:'11:00', to:'12:00' }, 2:{ from:'12:00', to:'14:00' } },
    holidayHours:8, holidays:[{ id:'mine', name:'Shop Day', rule:{ m:3, d:3 }, on:true, ot:false }],
    banks:[{ id:'s1', name:'Sick days', count:5, hours:8, ot:false, makeUp:false, slots:[], usedBefore:1, usedYear:2026 }],
    daysOff:[{ id:'d1', bankId:'s1', date:'2026-08-05' }] },
  sessions:[{ id:'a', start:at(10), end:at(10) + 8 * 3600000 }], activeStart:null, sound:false, ui:{ open:{} }, net:{} };

async function boot(path, data){
  const ctx = await b.newContext({ viewport:{ width:390, height:844 }, isMobile:true, hasTouch:true,
    timezoneId:'America/Chicago', locale:'en-US' });
  const p = await ctx.newPage();
  p.on('pageerror', e => { console.log('  PAGE ERROR:', e.message); fails++; });
  await p.addInitScript(([k, v]) => { if (sessionStorage.getItem('__s')) return;
    sessionStorage.setItem('__s', '1'); if (v) localStorage.setItem(k, JSON.stringify(v)); }, [KEY, data]);
  await p.clock.install({ time: new Date(at(12)) });
  await p.goto('http://localhost:8184/' + path); await p.waitForTimeout(700);
  return { ctx, p };
}
// read through the app, which knows where the current job's settings live
const saved = p => p.evaluate(() => JSON.parse(JSON.stringify({ cfg: state.cfg, sessions: state.sessions })));
const next = async p => { await p.click('#wzNext'); await p.waitForTimeout(120); };
const toDone = async p => { for (let i = 0; i < 12 && await p.isVisible('#wzNext'); i++) await next(p); };

console.log('\n━━ The link, for someone already set up ━━');
{
  const { ctx, p } = await boot('?setup', seed);
  const before = await saved(p);
  ok('the questions open, with the app out of the way', await p.isVisible('#setup') && !(await p.isVisible('#hero')) && !(await p.isVisible('#cfg')));
  ok('the link is cleaned up so a reload does not ask again', !/setup/.test(await p.evaluate(() => location.search)));
  ok('the rate is filled in and Keep as is is ticked', (await p.inputValue('#sRate')) === '30' && await p.isChecked('#wzAsIs'));
  await p.fill('#sRate', '31');
  ok('changing an answer unticks it', !(await p.isChecked('#wzAsIs')));
  await p.check('#wzAsIs');
  ok('ticking it again puts the old answer back', (await p.inputValue('#sRate')) === '30');
  await next(p);
  ok('a payday the short list lacks is kept', (await p.inputValue('#sPay')) === '11' && await p.isChecked('#wzAsIs'));
  await next(p);
  await p.click('#sWorkDays button[data-w="6"]');
  ok('tapping a day unticks it', !(await p.isChecked('#wzAsIs')));
  await p.check('#wzAsIs');
  ok('and ticking it puts the days back', !(await p.evaluate(() => document.querySelector('#sWorkDays button[data-w="6"]').classList.contains('on'))));
  await toDone(p);
  ok('the last screen has no box to tick', !(await p.isVisible('#wzAsIs')) && (await p.textContent('#sSave')) === 'Save changes');
  await p.click('#sSave'); await p.waitForTimeout(400);
  const after = await saved(p);
  ok('keeping everything changes nothing', !!before.cfg && JSON.stringify(after.cfg) === JSON.stringify(before.cfg), JSON.stringify(after.cfg));
  ok('with the custom holiday, day taken and both split times in place', after.cfg.holidays[0].id === 'mine'
     && after.cfg.daysOff.length === 1 && after.cfg.daySplit[2].to === '14:00' && after.cfg.banks[0].id === 's1');
  ok('and the shifts are still there', after.sessions.length === 1 && await p.isVisible('#hero') && !(await p.isVisible('#setup')));
  await ctx.close();
}

console.log('\n━━ From Settings, changing one answer ━━');
{
  const { ctx, p } = await boot('', seed);
  const before = await saved(p);
  await p.evaluate(() => { document.querySelector('#cfg > details').open = true; document.getElementById('gMore').open = true; });
  await p.click('#cfgRerun'); await p.waitForTimeout(200);
  await p.fill('#sRate', '32');
  await toDone(p);
  await p.click('#sSave'); await p.waitForTimeout(400);
  const after = await saved(p);
  ok('the new rate is saved', after.cfg.rate === 32, String(after.cfg.rate));
  const rest = c => JSON.stringify({ ...c, rate:0 });
  ok('custom holiday, days off taken, sick days and split times all stay', rest(after.cfg) === rest(before.cfg), rest(after.cfg));
  await ctx.close();
}

console.log('\n━━ Days with their own split times ━━');
{
  const { ctx, p } = await boot('?setup', seed);
  await next(p); await next(p); await next(p); await next(p);
  ok('it says other days keep their own times', await p.isVisible('#sSplitOwn'));
  await p.fill('#sSplitTo', '12:15');
  await p.click('#sSplitDays button[data-d="3"]');
  await toDone(p); await p.click('#sSave'); await p.waitForTimeout(400);
  const d = (await saved(p)).cfg.daySplit;
  ok('the day that was shown takes the new time', d[1].to === '12:15', JSON.stringify(d));
  ok('a day with its own times keeps them', d[2].from === '12:00' && d[2].to === '14:00', JSON.stringify(d));
  ok('an added day takes the new time', !!d[3] && d[3].to === '12:15', JSON.stringify(d));
  await ctx.close();
}

console.log('\n━━ Nothing jumps ━━');
{
  const { ctx, p } = await boot('?setup', seed);
  const top = () => p.evaluate(() => document.querySelector('.wzstep:not(.hide) h2, .wzstep:not(.hide) .wzq, .wzstep:not(.hide)').getBoundingClientRect().top + window.scrollY);
  const tops = [await top()];
  for (let i = 0; i < 12 && await p.isVisible('#wzNext'); i++){ await next(p); tops.push(await top()); }
  ok('every question starts at the same height', Math.max(...tops) - Math.min(...tops) < 1, tops.map(Math.round).join(','));
  await ctx.close();
}

console.log('\n━━ Backing out ━━');
{
  const { ctx, p } = await boot('?setup', seed);
  await p.fill('#sRate', '99');
  await p.click('#wzKeep'); await p.waitForTimeout(200);
  ok('Cancel leaves everything as it was', (await saved(p)).cfg.rate === 30 && await p.isVisible('#hero') && !(await p.isVisible('#setup')));
  await ctx.close();
}

console.log('\n━━ Someone new on the same link ━━');
{
  const { ctx, p } = await boot('?setup', null);
  ok('gets the ordinary first run', await p.isVisible('#welcome') && !(await p.isVisible('#wzAsIs')) && !(await p.isVisible('#wzKeep')));
  await ctx.close();
}
await b.close(); srv.close();
console.log(fails ? `\n❌  rerun: ${fails} failure(s)` : '\n✅  rerun: 0 failure(s)');
process.exit(fails ? 1 : 0);
