import { chromium } from 'playwright';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
// The app under test sits two directories up from tests/ui/.
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..') + '/';
// Set PW_CHROME to point at a specific build; otherwise Playwright finds its own.
const CHROME = process.env.PW_CHROME || undefined;
// Scratch files (backups under test, screenshots) go to a temp dir, never the repo.
const TMP = join(process.env.TMPDIR || '/tmp', 'wisewage-tests');
try { (await import('node:fs')).mkdirSync(TMP, { recursive: true }); } catch {}


const KEY='payclock.v1';
const srv = http.createServer((q, r) => {
  const R = ROOT;
  if (q.url.startsWith('/sw.js')) { r.writeHead(200,{'Content-Type':'text/javascript'}); return r.end(readFileSync(R+'sw.js')); }
  if (q.url.startsWith('/manifest')) { r.writeHead(200,{'Content-Type':'application/manifest+json'}); return r.end(readFileSync(R+'manifest.webmanifest')); }
  if (q.url.indexOf('.png') > -1) { r.writeHead(404); return r.end(); }
  r.writeHead(200,{'Content-Type':'text/html'}); r.end(readFileSync(R+'index.html'));
}).listen(8102);
let fails=0; const ok=(n,c,x='')=>{console.log(`  ${c?'ok  ':'FAIL'} ${n}${x?'  → '+x:''}`); if(!c)fails++;};
const openAll=async pg=>{ try{ await pg.evaluate(()=>document.querySelectorAll('.col').forEach(c=>c.classList.add('open'))); }catch(e){} };
const b=await chromium.launch({executablePath: CHROME});
/* Open a day, type into it, close it — the way a thumb would. */
const day = d => `.calcell[data-d="${d}"]`;
const openDay = async (pg, d) => { await pg.click(day(d)); await pg.waitForTimeout(150); };
const setHours = async (pg, d, h) => { await openDay(pg, d); await pg.fill('#calHrs', String(h)); await pg.click('#calDone'); await pg.waitForTimeout(150); };
const val = (pg, d) => pg.locator(`.calval[data-v="${d}"]`).textContent();
const saved = pg => pg.evaluate(() => JSON.parse(localStorage.getItem('payclock.v1')).calCal.hours);

async function boot(ctx, seed, at='2026-08-11T17:00:00Z'){
  const p=await ctx.newPage();
  p.on('pageerror',e=>{console.log('  PAGE ERROR:',e.message);fails++;});
  p.on('console',m=>{if(m.type()==='error'){console.log('  CONSOLE ERROR:',m.text());fails++;}});
  await p.addInitScript(([k,v])=>{
    if (sessionStorage.getItem('__seeded')) return;
    sessionStorage.setItem('__seeded','1');
    if (v) localStorage.setItem(k,JSON.stringify(v)); else localStorage.removeItem(k);
  },[KEY,seed]);
  await p.clock.install({time:new Date(at)});
  await p.goto('http://localhost:8102/'); await p.waitForTimeout(400); await openAll(p);
  // The calendar draws on the next render after its section opens, so wait for it rather than guess.
  await p.waitForSelector('.calmon');
  return p;
}
// Period anchored Sun Aug 2 2026, 14 days -> Aug 2–15, payday +13 = Fri Aug 28. $38/hr, weekly 40h.
const base={configured:true,cfg:{rate:38,otMultiplier:1.5,otMode:'weekly',weeklyThreshold:40,periodThreshold:80,
  weekStartDay:0,periodAnchor:'2026-08-02',periodLengthDays:14,payDateOffsetDays:13},
  sessions:[],activeStart:null,unit:'sec',planOn:false,sound:false};

console.log('\n━━ Always there, one month, today ━━');
const PHONE = {viewport:{width:390,height:844},isMobile:true,hasTouch:true,timezoneId:'America/New_York',locale:'en-US'};
let ctx = await b.newContext(PHONE);
let p = await boot(ctx, base);
ok('no switch to find first', (await p.locator('#qCalOn').count())===0 && await p.isVisible('#qCalBody'));
ok('one month on screen', (await p.locator('.calmon').count())===1);
ok('and it is this month', (await p.textContent('#qCalTitle'))==='August 2026', await p.textContent('#qCalTitle'));
const gridInfo = await p.evaluate(()=>{
  const cells=[...document.querySelector('.calmon .calgrid').children];
  let lead=0; while(cells[lead] && cells[lead].classList.contains('out')) lead++;
  return { lead };
});
ok('August 2026 starts with 6 days of July (Aug 1 is a Saturday)', gridInfo.lead===6, String(gridInfo.lead));
ok('six whole weeks, 31 of them August', (await p.locator('.calcell[data-d]').count())===42 && (await p.locator('.calcell:not(.out)').count())===31);
ok('today is marked', (await p.locator('.calcell.today').getAttribute('data-d'))==='2026-08-11');
ok('pay period start Aug 2 is flagged', (await p.locator(day('2026-08-02')).getAttribute('class')).includes('pstart'));
const look = d => p.evaluate(d => { const c = document.querySelector(`.calcell[data-d="${d}"]`);
  return { cls: c.className, bg: getComputedStyle(c).backgroundColor, text: c.textContent, label: c.getAttribute('aria-label') }; }, d);
const pay = await look('2026-08-14'), other = await look('2026-08-13');
ok('payday Aug 14 is the solid green day, with no word on it', /\bpayday\b/.test(pay.cls) && pay.bg === 'rgb(61, 220, 132)'
   && !/PAY/.test(pay.text) && /payday/.test(pay.label), JSON.stringify(pay));
ok('and an ordinary day is not green', other.bg !== pay.bg && !/\bpayday\b/.test(other.cls), other.bg);

console.log('\n━━ Tap a day, get pay ━━');
await openDay(p, '2026-08-10');
ok('a panel opens for that day', await p.isVisible('#calSheet') && (await p.textContent('#calDayName')).includes('Monday, Aug 10'),
   await p.textContent('#calDayName'));
ok('it does not open the keyboard by itself', await p.evaluate(()=>document.activeElement.id!=='calHrs'));
await p.click('#calChips button[data-h="8"]');
ok('a chip fills the day', (await p.inputValue('#calHrs'))==='8' && (await p.textContent('#calWorth')).includes('$304.00'),
   await p.textContent('#calWorth'));
await p.click('#calPlus'); await p.click('#calPlus');
ok('+ steps by half an hour', (await p.inputValue('#calHrs'))==='9', await p.inputValue('#calHrs'));
await p.click('#calMinus'); await p.click('#calMinus');
await p.click('#calDone'); await p.waitForTimeout(200);
ok('Done closes it', !(await p.isVisible('#calSheet')));
ok('day shows its money', (await val(p,'2026-08-10'))==='$304', await val(p,'2026-08-10'));
ok('and is dashed as planned', (await p.locator(day('2026-08-10')).getAttribute('class')).includes('planned'));
let sums = await p.textContent('#qCalSums');
ok('period total under the month', sums.includes('$304.00') && sums.includes('8 h'), sums);
ok('with its range and payday', sums.includes('Aug 2 – Aug 15') && sums.includes('Fri Aug 28, 2026'), sums);
await openDay(p, '2026-08-28');
ok('a payday says what it pays', (await p.textContent('#calWorth')).includes('Payday for Sun Aug 2'), await p.textContent('#calWorth'));
await p.click('#calDone');

console.log('\n━━ Overtime arrives at the real 40 h line ━━');
for (const d of ['2026-08-09','2026-08-10','2026-08-11','2026-08-12']) await setHours(p, d, 10);
ok('four 10 h days are all straight time', (await val(p,'2026-08-12'))==='$380', await val(p,'2026-08-12'));
await setHours(p, '2026-08-13', 10);
ok('the 5th day is entirely overtime', (await val(p,'2026-08-13'))==='$570', await val(p,'2026-08-13'));
sums = await p.textContent('#qCalSums');
ok('period shows 50 h with 10 h overtime', sums.includes('50 h') && sums.includes('10 h overtime') && sums.includes('$2,090.00'), sums);

console.log('\n━━ Past 8 h a day ━━');
await p.click('.wcal-more:not(#qCalHolBox) summary');
await p.click('#qCalOt button[data-s="daily"]'); await p.waitForTimeout(200);
ok('rule note switches', (await p.textContent('#qCalRule')).includes('past 8 h in a day'), await p.textContent('#qCalRule'));
ok('every 10 h day is now $418', (await val(p,'2026-08-09'))==='$418', await val(p,'2026-08-09'));
await p.click('#qCalOt button[data-s="accrue"]'); await p.waitForTimeout(200);

console.log('\n━━ Hours instead of money ━━');
await p.click('#qCalShow button[data-s="hours"]'); await p.waitForTimeout(200);
ok('days read in hours', (await val(p,'2026-08-10'))==='10 h', await val(p,'2026-08-10'));
await p.click('#qCalShow button[data-s="money"]'); await p.waitForTimeout(200);

console.log('\n━━ Typing is never interrupted ━━');
await openDay(p, '2026-08-14');
await p.locator('#calHrs').pressSequentially('7.25', {delay:70});
await p.clock.runFor(1500);
ok('field keeps exactly what was typed', (await p.inputValue('#calHrs'))==='7.25', await p.inputValue('#calHrs'));
/* iOS leaves the field focused when a button is tapped; .click() from script does the same. */
const tapKeepingFocus = sel => p.evaluate(sel => { document.getElementById('calHrs').focus(); document.querySelector(sel).click();
  return document.getElementById('calHrs').value; }, sel);
let shown = await tapKeepingFocus('#calPlus');
ok('+ repaints a focused field', shown==='7.75', shown);
shown = await tapKeepingFocus('#calChips button[data-h="12"]');
ok('so does a chip', shown==='12', shown);
shown = await tapKeepingFocus('#calClearDay');
ok('and Clear this day', shown==='', shown);
await p.fill('#calHrs', '7.25');
await p.click('#calDone');
ok('and it counts', (await p.textContent('#qCalSums')).includes('57.25 h'), await p.textContent('#qCalSums'));

console.log('\n━━ Turning the month: arrows and swipe ━━');
/* August 2026 needs six weeks and September five; nothing below the grid may move. */
const spots = () => p.evaluate(()=>['qCalShow','qCalScroll','qCalSums','qCalHolBox'].map(i=>Math.round(document.getElementById(i).getBoundingClientRect().top + scrollY)));
ok('Today is quiet on this month', await p.isDisabled('#qCalToday'));
const still = await spots();
await p.click('#qCalNext');
ok('› goes to September', (await p.textContent('#qCalTitle'))==='September 2026');
ok('Today wakes up', await p.isEnabled('#qCalToday'));
ok('turning the month moves nothing', JSON.stringify(await spots())===JSON.stringify(still), JSON.stringify([still, await spots()]));
await p.click('#qCalPrev'); await p.click('#qCalPrev');
ok('in either direction', JSON.stringify(await spots())===JSON.stringify(still), JSON.stringify([still, await spots()]));
await p.click('#qCalNext'); await p.click('#qCalNext');
await setHours(p, '2026-09-01', 8);
sums = await p.textContent('#qCalSums');
ok('the card follows the day just filled', sums.includes('Aug 30 – Sep 12') && sums.includes('Fri Sep 25, 2026'), sums);
const swipe = dx => p.evaluate(dx => {
  const el = document.getElementById('qCalScroll'), t = x => new Touch({identifier:1, target:el, clientX:x, clientY:300});
  el.dispatchEvent(new TouchEvent('touchstart', {touches:[t(200)], bubbles:true}));
  el.dispatchEvent(new TouchEvent('touchend', {touches:[], changedTouches:[t(200+dx)], bubbles:true}));
}, dx);
await swipe(-120);
ok('swipe left goes forward', (await p.textContent('#qCalTitle'))==='October 2026', await p.textContent('#qCalTitle'));
await swipe(120); await swipe(120);
ok('swipe right goes back', (await p.textContent('#qCalTitle'))==='August 2026', await p.textContent('#qCalTitle'));
await swipe(20);
ok('a wobble is not a swipe', (await p.textContent('#qCalTitle'))==='August 2026');
/* The old bug: a coasting scroll walked the calendar years into the past. */
await p.evaluate(()=>{ const s=document.getElementById('qCalScroll'); for(let i=0;i<60;i++){ s.scrollTop=100; s.dispatchEvent(new Event('scroll')); } });
ok('touching it a lot never moves the year', (await p.textContent('#qCalTitle'))==='August 2026' && (await p.locator('.calmon').count())===1);
await p.click('#qCalNext'); await p.click('#qCalToday');
ok('Today goes back', (await p.textContent('#qCalTitle'))==='August 2026' && await p.isDisabled('#qCalToday'));

console.log('\n━━ The year ━━');
await p.click('#qCalTitle');
ok('12 month tiles', (await p.locator('.calmonths button').count())===12);
ok('August carries its total', (await p.locator('.calmonths button[data-m="7"] span').textContent()).startsWith('$2.'),
   await p.locator('.calmonths button[data-m="7"] span').textContent());
ok('and the year adds up, Labor Day included', (await p.textContent('#qCalYear')).includes('73.25 h'), await p.textContent('#qCalYear'));
await p.click('.calmonths button[data-m="8"]');
ok('tapping a month opens it', (await p.textContent('#qCalTitle'))==='September 2026');
await p.click('#qCalToday');

console.log('\n━━ The quick link from the clock ━━');
ok('the payday line is a button', (await p.locator('#openCal').boundingBox()).height>=44);
await p.click('#openCal'); await p.waitForTimeout(300);
ok('it opens full screen', await p.isVisible('#calFull') && await p.evaluate(()=>document.getElementById('qCalBody').closest('#calFull')!==null));
ok('one calendar, moved not copied', (await p.locator('#qCalBody').count())===1 && (await p.locator('.calmon').count())===1);
await setHours(p, '2026-08-15', 8);
ok('and works there', (await val(p,'2026-08-15')).startsWith('$'));
ok('a message shows over it', await p.evaluate(()=>+getComputedStyle(document.getElementById('toast')).zIndex > +getComputedStyle(document.getElementById('calFull')).zIndex));
ok('nothing overflows sideways', (await p.evaluate(()=>document.getElementById('calFull').scrollWidth))<=391);
await p.screenshot({path:join(TMP, 'cal-full.png')});
await p.click('#calClose'); await p.waitForTimeout(300);
ok('✕ goes back', !(await p.isVisible('#calFull')) && await p.evaluate(()=>document.getElementById('qCalBody').closest('#calc')!==null));
await setHours(p, '2026-08-15', 0);

console.log('\n━━ Independent of the rows above, and of the real log ━━');
let res = await p.textContent('#qResult');
ok('rows total is unchanged by calendar entries', res.includes('8.00 h — gross') && res.includes('$304.00'), res);
ok('no real shifts were created', (await p.evaluate(()=>JSON.parse(localStorage.getItem('payclock.v1')).sessions.length))===0);

console.log('\n━━ Survives a reload ━━');
await p.reload(); await p.waitForTimeout(500); await openAll(p); await p.waitForSelector('.calval');
ok('hours still there', (await val(p,'2026-08-10'))==='$380' && (await saved(p))['2026-08-10']===10, JSON.stringify(await saved(p)));
ok('totals still there', (await p.textContent('#qCalSums')).includes('57.25 h'), await p.textContent('#qCalSums'));

console.log('\n━━ Clear one day; clear all asks twice ━━');
await openDay(p, '2026-08-14'); await p.click('#calClearDay'); await p.click('#calDone');
ok('one day cleared', !('2026-08-14' in (await saved(p))));
await p.click('.wcal-more:not(#qCalHolBox) summary');
await p.click('#qCalClear'); await p.waitForTimeout(150);
ok('first tap only arms it', (await p.textContent('#qCalClear')).includes('Tap again') && (await saved(p))['2026-08-10']===10);
await p.click('#qCalClear'); await p.waitForTimeout(250);
ok('second tap clears', Object.keys(await saved(p)).length===0 && (await p.locator('.calval').count())===0);

console.log('\n━━ Calendar colours are themeable ━━');
for (const tk of ['calbg','calgrid','calfill']) ok(tk+' swatch exists', (await p.locator(`input[data-tk="${tk}"]`).count())===1);
const bg = () => p.evaluate(()=>getComputedStyle(document.querySelector('.calcell:not(.pp)')).backgroundColor);
ok('paper is black by default', (await bg())==='rgb(0, 0, 0)', await bg());
await p.evaluate(()=>{ const i=document.querySelector('input[data-tk="calbg"]');
  i.value='#221133'; i.dispatchEvent(new Event('input',{bubbles:true})); });
await p.waitForTimeout(300);
ok('picking a colour repaints the calendar', (await bg())==='rgb(34, 17, 51)', await bg());

console.log('\n━━ Nothing under the grid moves, across months and years ━━');
await p.close();
/* Holidays on, nothing logged at all, and every day of 2027 typed long, so the card carries its
   longest line (overtime and holiday together) and next year has no shifts behind it. */
const long = {};
for (let t = Date.UTC(2027,0,1); t < Date.UTC(2028,0,1); t += 864e5) long[new Date(t).toISOString().slice(0,10)] = 12.25;
const HOLS = [{id:'ny',name:"New Year's Day",rule:{kind:'md',month:0,day:1},on:true,ot:false},
  {id:'tg',name:'Thanksgiving Day',rule:{kind:'nth',month:10,n:4,dow:4},on:true,ot:false}];
for (const width of [320, 390]){
  ctx = await b.newContext({...PHONE, viewport:{width,height:844}});
  p = await boot(ctx, {...base, cfg:{...base.cfg, holidays:HOLS}, calCal:{show:'money',otStyle:'accrue',dailyAfter:8,hours:long}}, '2026-12-15T17:00:00Z');
  const moved = await p.evaluate(()=>{
    const sel=['#qCalShow','#qCalScroll','#qCalSums','#qCalHolBox','.wcal-more:not(#qCalHolBox)'];
    const root=document.getElementById('qCalBody'), first=[], out=[];
    for (const y of [2026,2027,2028]) for (let m=0;m<12;m++) for (const d of [1,15,28]){
      const v=calAt(); v.y=y; v.m=m; v.focus=y+'-'+String(m+1).padStart(2,'0')+'-'+String(d).padStart(2,'0'); drawCal();
      const top=root.getBoundingClientRect().top;
      sel.forEach((s,i)=>{ const t=Math.round(root.querySelector(s).getBoundingClientRect().top-top);
        if (first[i]==null) first[i]=t; else if (Math.abs(t-first[i])>1) out.push(y+'-'+(m+1)+' '+s+' '+(t-first[i])); });
    }
    return out;
  });
  ok(`${width}px: nothing moves over three years`, moved.length===0, moved.slice(0,4).join(' | '));
  const listed = await p.evaluate(()=>{ const v=calAt(); v.y=2028; v.m=0; drawCal(); return document.getElementById('qCalHols').textContent; });
  ok(`${width}px: a year with no shifts still lists its holidays`, listed.includes('2028') && listed.includes("New Year's Day") && listed.includes('Thanksgiving')
     && !listed.includes('BEFORE TRACKING'), listed);
  await p.close();
}
p = await (await b.newContext(PHONE)).newPage();

console.log('\n━━ Worked days come from the clock ━━');
await p.close();
ctx = await b.newContext(PHONE);
const at = (d,h) => Date.parse(`2026-08-${d}T${h}:00-04:00`);
p = await boot(ctx, {...base, sessions:[{id:'a',start:at('10','09'),end:at('10','17')}],
  calCal:{show:'money',otStyle:'accrue',dailyAfter:8,hours:{'2026-08-10':12,'2026-08-13':8}}});
await p.waitForTimeout(300);
ok('the logged day is filled in', (await p.locator(day('2026-08-10')).getAttribute('class')).includes('worked'));
ok('with the log, not what was typed', (await val(p,'2026-08-10'))==='$304', await val(p,'2026-08-10'));
ok('the card adds worked and planned', (await p.textContent('#qCalSums')).includes('$608.00'), await p.textContent('#qCalSums'));
await openDay(p, '2026-08-10');
ok('a worked day is not edited here', !(await p.isVisible('#calHrs')) && (await p.textContent('#calDayTag')).includes('from your clock'));
await p.click('#calDone');

console.log('\n━━ One pay period picked out ━━');
await p.close();
ctx = await b.newContext(PHONE);
p = await boot(ctx, {...base, cfg:{...base.cfg, workDays:[true,true,true,true,true,false,false], schedStart:'09:00', schedEnd:'17:30', lunchMins:30},
  sessions:[{id:'a',start:at('10','09'),end:at('10','17')}], calCal:{show:'hours',otStyle:'accrue',dailyAfter:8,hours:{'2026-08-20':5}}});
const picked = () => p.evaluate(()=>[...document.querySelectorAll('.calcell.pp')].map(c=>c.dataset.d));
let pp = await picked();
ok('the 14 days of this period', pp.length===14 && pp[0]==='2026-08-02' && pp[13]==='2026-08-15', pp.join());
ok('the rest step back', +(await p.locator(day('2026-08-20')).evaluate(e=>getComputedStyle(e).opacity)) < 0.5);
ok('arrows are thumb sized', (await p.locator('#qPerNext').boundingBox()).width>=44);
await p.click('#qPerNext');
pp = await picked();
ok('› takes the next period', pp.length===14 && pp[0]==='2026-08-16' && (await p.textContent('#qCalSums')).includes('Aug 16 – Aug 29'), pp.join());
ok('still on August', (await p.textContent('#qCalTitle'))==='August 2026');
await p.click('#qPerNext');
pp = await picked();
ok('a period over the month end is whole', pp.length===14 && pp[0]==='2026-08-30' && pp[13]==='2026-09-12', pp.join());
await p.click('#qPerPrev'); await p.click('#qPerPrev'); await p.click('#qPerPrev');
ok('‹ walks back', (await p.textContent('#qCalSums')).includes('Jul 19 – Aug 1'), await p.textContent('#qCalSums'));
ok('Today is live on another period', await p.isEnabled('#qCalToday'));
await p.click('#qCalToday');
ok('and comes back to this one', (await picked())[0]==='2026-08-02' && await p.isDisabled('#qCalToday'));
await openDay(p, '2026-08-18'); await p.click('#calDone'); await p.waitForTimeout(150);
ok('tapping a day picks its period', (await picked())[0]==='2026-08-16');

console.log('\n━━ What if I work all my days? ━━');
await p.click('#qCalToday');
await p.click('#qCalFill'); await p.waitForTimeout(200);
let h = await saved(p);
ok('fills the scheduled days still to come', ['2026-08-11','2026-08-12','2026-08-13'].every(k=>h[k]===8), JSON.stringify(h));
ok('and no others', Object.keys(h).length===4 && !h['2026-08-07'] && !h['2026-08-09'] && !h['2026-08-14'], JSON.stringify(h));
ok('total counts them', (await p.textContent('#qCalSums')).includes('31.5 h'), await p.textContent('#qCalSums'));
ok('the button now offers to clear', (await p.textContent('#qCalFill')).includes('planned hours'), await p.textContent('#qCalFill'));
await p.click('#qCalFill');
ok('one tap only arms it', (await p.textContent('#qCalFill')).includes('Tap again') && (await saved(p))['2026-08-11']===8);
await p.click('#qCalFill'); await p.waitForTimeout(150);
h = await saved(p);
ok('second tap clears this period only', Object.keys(h).length===1 && h['2026-08-20']===5, JSON.stringify(h));
await p.click('#qPerPrev');
ok('a finished period has nothing to fill', await p.isDisabled('#qCalFill'));
ok('no shifts were created', (await p.evaluate(()=>JSON.parse(localStorage.getItem('payclock.v1')).sessions.length))===1);

console.log('\n━━ A week longer than 40 hours ━━');
await p.close();
ctx = await b.newContext(PHONE);
/* Mon–Fri 08:00–18:00, no lunch. Aug 2–15 has ten such days; today is Sun Aug 2. */
p = await boot(ctx, {...base, cfg:{...base.cfg, workDays:[false,true,true,true,true,true,false], schedStart:'08:00', schedEnd:'18:00',
  lunchMins:0, vacations:[{id:'v1',name:'Vacation',from:'2026-08-05',to:'2026-08-05',hours:8}]}}, '2026-08-02T12:00:00Z');
await p.click('#qCalFill'); await p.waitForTimeout(200);
h = await saved(p);
ok('each day is the whole scheduled shift', Object.keys(h).length===9 && Object.values(h).every(v=>v===10), JSON.stringify(h));
ok('a vacation day is left alone', !h['2026-08-05']);
sums = await p.textContent('#qCalSums');
ok('90 h worked and 8 h of vacation, with the overtime', sums.includes('98 h') && sums.includes('overtime'), sums);

console.log('\n━━ The way out stays put ━━');
await p.click('#openCal'); await p.waitForTimeout(300);
const close = () => p.locator('#calClose').boundingBox();
const y0 = (await close()).y;
await p.evaluate(()=>{ document.getElementById('calFull').scrollTop = 9999; }); await p.waitForTimeout(150);
ok('✕ does not scroll away', (await p.evaluate(()=>document.getElementById('calFull').scrollTop))>0 && Math.abs((await close()).y - y0)<1,
   String((await close()).y - y0));

console.log(`\n${fails===0?'✅':'❌'}  ${fails===0?'all passed':fails+' failed'}`);
await b.close(); srv.close();
process.exit(fails===0?0:1);
