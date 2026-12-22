// Regression tests use the dated 2026 holiday editions and isolated browser storage.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {chromium,webkit}=require('playwright');
const live=process.argv.includes('--live');
const origin='https://nzgrants.org', root=path.resolve(__dirname,'..');
async function run(engine){
 const b=await engine.launch();
 try{
  const p=await b.newPage({viewport:{width:320,height:680},timezoneId:'America/Los_Angeles',acceptDownloads:true});
  p.setDefaultTimeout(9500);
  await p.clock.setFixedTime(new Date('2026-12-22T22:00:00Z'));
  const errors=[]; p.on('pageerror',e=>errors.push(e.message));
  await p.route('**/*',route=>{
   const u=new URL(route.request().url());
   if(u.protocol==='blob:')return route.continue();
   assert.equal(u.origin,origin);
   assert.equal(route.request().method(),'GET');
   if(live)return route.continue();
   const file=path.resolve(root,u.pathname.slice(1));
   assert(file.startsWith(root+path.sep));
   return route.fulfill({path:file})
  });
  async function visit(s,date,hash=''){
    const resp=await p.goto(origin+'/'+s+'/issue-'+date+'.html'+hash);
    assert(resp.ok(),s+' '+date);
    await p.waitForSelector('#grant-search');
    assert(!await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1));
  }
  async function download(){
    const [file]=await Promise.all([p.waitForEvent('download'),p.click('#calendar-download')]);
    return fs.readFileSync(await file.path(),'utf8').replaceAll('\r\n ','');
  }
  const dec='2026-12-',nov='2026-11-30';
  for(const [region,old,newer] of [['taranaki',nov,dec+21],['whanganui',nov,dec+21],['manawatu',nov,dec+21],['horowhenua',dec+'01',dec+22]]){
   await visit(region,old);
   await p.locator('.save-grant').first().click();
   const chosen=await p.locator('.g:has(.save-grant[aria-pressed="true"]) a').first().getAttribute('href');
   await visit(region,newer);
   if(region==='taranaki')await p.evaluate(()=>{
     const key='nzgrants:picks:taranaki:';
     localStorage.setItem(key+'Monday 28 December 2026','{');
     localStorage.setItem(key+'../../broken','["x"]');
     localStorage.setItem(key+'Sunday 32 December 2026','["x"]');
   });
   await p.click('#saved-only');
   const links=p.locator('#saved-issues a');
   assert.equal(await links.count(),1,region+' saved history only in this edition’s region');
   assert.equal(await links.first().getAttribute('href'),'issue-'+old+'.html#saved');
   await links.first().click();await p.waitForURL('**/issue-'+old+'.html#saved');
   assert.equal(await p.locator('.g:visible').count(),1,region);
   assert.equal(await p.locator('.g:visible a').first().getAttribute('href'),chosen);
   assert.equal(await p.getAttribute('#saved-only','aria-pressed'),'true');
   await p.locator('.g:visible .save-grant').click();
   await visit(region,newer,'#saved');
   assert.equal(await p.isVisible('#saved-issues'),false);
  }
  await visit('wellington',dec+22);
  await p.evaluate(()=>localStorage.setItem('nzgrants:picks:wellington:Tuesday 22 December 2026',
    JSON.stringify(['https://onefoundation.nz/|One Foundation|Closes Fri 15 Jan 2027'])));
  await p.reload();
  await p.click('#saved-only');
  assert.equal(await p.locator('.g:visible').count(),1);
  assert.match(await p.locator('.g:visible .d').textContent(),/Submit by Fri 8 Jan 2027/);
  assert(await p.isVisible('.date-correction'));
  await p.click('.remind-grant:visible');
  assert.match(await p.textContent('#calendar-why'),/Submit by Fri,? 8 Jan 2027/);
  const event=await download();
  assert.match(event,/DTSTART:20261231T200000Z/);
  assert.match(event,/Submit by Fri.{0,3} 8 Jan 2027/);
  await p.click('#calendar-cancel');await p.click('.g:visible .save-grant');
  await p.reload();
  assert.equal(await p.locator('.save-grant[aria-pressed="true"]').count(),0);
  await visit('whanganui',dec+21);
  await p.fill('#grant-search','tu manawa');
  assert.equal(await p.locator('.g:visible').count(),2);
  await p.locator('.g:visible .save-grant').first().click();
  await p.locator('.remind-grant:visible').click();
  assert.match(await p.textContent('#calendar-why'),/Request form by Sun,? 24 Jan 2027/);
  assert.match(await download(),/DTSTART:20270116T200000Z/);
  await p.click('#calendar-cancel');
  // On 29 December the first two closes in this issue are under seven days away.
  await p.clock.setFixedTime(new Date('2026-12-28T22:00:00Z'));
  await visit('manawatu',dec+21);
  await p.locator('.save-grant').first().click();
  await p.locator('.save-grant').nth(1).click();
  await p.click('#saved-only');await p.click('#remind-all');
  assert.equal(await p.inputValue('#calendar-lead'),'1');
  const file=await download();
  assert.equal((file.match(/BEGIN:VEVENT/g)||[]).length,2);
  assert.equal((file.match(/DTSTART:20261229T200000Z/g)||[]).length,2);
  await p.clock.setFixedTime(new Date('2026-12-31T11:05:00Z'));await p.reload();
  assert.equal(await p.locator('.past-deadline:visible').count(),2);
  assert.deepEqual(errors,[]);
  console.log('PASS',engine.name(),live?'live':'local','four edition archives, stored corrections, early application and form requests, imminent batch and NZ year rollover.');
 }finally{await b.close()}
}
(async()=>{await run(chromium);await run(webkit)})().catch(e=>{console.error(e);process.exitCode=1});
