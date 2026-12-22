// Drive the published UI, including actual downloads. Freeze the clock for archived samples.
const {chromium,webkit}=require('playwright');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const base='https://nzgrants.org/', live=process.argv.includes('--live');
const slugs=Object.keys(require('./regions.json').regions).filter(k=>require('./regions.json').regions[k].live);
async function run(engine) {
 const b=await engine.launch();
 try {
  const p=await b.newPage({viewport:{width:320,height:720},timezoneId:'America/New_York',acceptDownloads:true});
  p.setDefaultTimeout(7000);
  const errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  await p.clock.setFixedTime(new Date('2026-12-22T20:30:00Z'));
  await p.route('**/*',r=>{
   const u=new URL(r.request().url());
   if(u.protocol==='blob:')return r.continue();
   assert.equal(u.origin+'/',base);
   if(live)return r.continue();
   return r.fulfill({path:path.join(__dirname,'..',u.pathname.slice(1))});
  });
  async function download(){
   const [file]=await Promise.all([p.waitForEvent('download'),p.click('#calendar-download')]);
   const buf=fs.readFileSync(await file.path(),'utf8');
   assert(!buf.includes('\uFFFD'));
   assert(buf.split('\r\n').every(l=>Buffer.byteLength(l)<=75));
   const ics=buf.replaceAll('\r\n ','');
   assert(ics.startsWith('BEGIN:VCALENDAR\r\n')&&ics.endsWith('END:VCALENDAR\r\n'));
   const events=ics.split('BEGIN:VEVENT\r\n').slice(1);
   assert(events.length);
   for(const e of events){
    assert.match(e,/TRIGGER:PT0S\r\n/);assert.match(e,/URL:https:\/\//);
    assert.match(e,/SUMMARY:Check /);assert.match(e,/DTEND:\d{8}T\d{6}Z/);
    assert.match(e,/END:VALARM\r\nEND:VEVENT/);
   }
   return events;
  }
  let total=0, dated=0;
  for(const slug of slugs){
   await p.goto(base+slug+'/sample.html');
   const result=await p.evaluate(()=>{
    const rows=[...document.querySelectorAll('.g:has(.save-grant)')];
    const ready=[];
    for(const [i,el] of rows.entries()){
     el.querySelector('.save-grant').click();
     el.querySelector('.remind-grant').click();
     const panel=document.querySelector('#grant-calendar');
     if(document.documentElement.scrollWidth>innerWidth+1)throw Error('overflow '+i);
     if(panel.querySelector('#calendar-title').textContent==='Deadline reminder'){
      if(panel.querySelector('#calendar-download').disabled)throw Error('invalid default '+i);
      ready.push(i);
     }
     panel.querySelector('#calendar-cancel').click();
     el.querySelector('.save-grant').click();
    }
    return [rows.length,ready];
   });
   const [n,ready]=result;
   total+=n;dated+=ready.length;
   assert(ready.length,slug);
   const first=p.locator('.g:has(.save-grant)').nth(ready[0]);
   await first.locator('.save-grant').click();
   await first.locator('.remind-grant').click();
   await p.selectOption('#calendar-lead','1');
   await p.selectOption('#calendar-hour','12');
   const [event]=await download();
   assert(event.includes('URL:'+await first.locator('a').first().getAttribute('href')),slug);
   if(slug==='canterbury')assert.match(event,/DTSTART:20261230T230000Z/);
   await p.click('#calendar-cancel');
   if(ready.length>=2){
    await p.locator('.save-grant').nth(ready[1]).click();
    await p.click('#saved-only');await p.click('#remind-all');
    const events=await download();
    assert.equal(events.length,2,slug);
    assert.equal(new Set(events.map(e=>e.match(/UID:(.*)/)[1])).size,2);
   }
  }
  await p.goto(base+'taranaki/sample.html');
  await p.evaluate(()=>{localStorage.clear();});
  await p.reload();
  await p.locator('.save-grant').first().click();
  await p.locator('.remind-grant').first().click();
  assert(await p.isVisible('#calendar-day'));
  for(const iso of ['2026-11-30','2026-12-23','2027-04-04','2027-09-26']){
   await p.fill('#calendar-day',iso);
   if(iso.startsWith('2026'))assert(await p.isDisabled('#calendar-download'));
   else assert((await download())[0].includes(iso.endsWith('04-04')?'DTSTART:20270403T210000Z':'DTSTART:20270925T200000Z'));
  }
  assert.deepEqual(errors,[]);
  console.log('PASS',engine.name(),live?'live':'local',slugs.length,'regions',total,'linked entries',dated,'upcoming with a default, single/bulk ICS, past dates and NZ DST.');
 } finally {await b.close();}
}
(async()=>{await run(chromium);if(!live)await run(webkit);})().catch(e=>{console.error(e);process.exitCode=1;});
