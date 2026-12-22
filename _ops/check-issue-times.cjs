// Uses the public December 2026 editions. No form submissions or calendar imports.
const fs = require('node:fs'), path = require('node:path');
const assert = require('node:assert/strict');
const { chromium, webkit } = require('playwright');
const root = path.resolve(__dirname, '..');
const live = process.argv.includes('--live');
const site = 'https://nzgrants.org';
async function check(engine) {
  const browser = await engine.launch();
  try {
    const page = await browser.newPage({
      viewport: { width:320, height:700 }, timezoneId:'America/Los_Angeles', acceptDownloads:true
    });
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*', route=>{
      const u = new URL(route.request().url());
      if (u.protocol==='blob:') return route.continue();
      assert.equal(u.origin,site);
      assert.equal(route.request().method(),'GET');
      if (live) return route.continue();
      const file = path.resolve(root, u.pathname.slice(1));
      assert(file.startsWith(root+path.sep));
      return route.fulfill({path:file});
    });
    async function open(slug,day) {
      const response=await page.goto(site+'/'+slug+'/issue-2026-12-'+day+'.html');
      assert(response.ok());
      await page.waitForSelector('#grant-search');
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    }
    const grant = name=>page.locator('.g').filter({hasText:name}).first();
    await page.clock.install({time:new Date('2026-12-23T00:00:00Z')});
    await page.clock.pauseAt(new Date('2026-12-23T00:01:00Z'));
    // Advance in steps below the 32-bit timer limit.
    async function advanceTo(utc) {
      const ms = Date.parse(utc);
      let left = ms - await page.evaluate(()=>Date.now());
      assert(left>0);
      while (left>0) {
        const step = Math.min(left,10*86400000);
        await page.clock.fastForward(step);
        left -= step;
      }
      assert.equal(await page.evaluate(()=>Date.now()),ms);
    }
    for (const [slug,day] of [['auckland',24],['waikato',23]]) {
      await open(slug,day);
      const dates = await page.locator('#closing-soon').locator('..').locator('.d').allTextContents();
      const index = dates.findIndex(d=>d.startsWith('Submit by Fri 8 Jan 2027'));
      assert(index!==-1 && index<dates.findIndex(d=>d.startsWith('Closes Mon 11 Jan 2027')),slug);
    }
    await open('waikato',23);
    // Old bookmarks include both a heading-and-badge card and a one-line listing.
    await page.evaluate(()=>{
      const key='nzgrants:picks:waikato:Wednesday 23 December 2026';
      localStorage.setItem(key,JSON.stringify([
        'https://www.pubcharitylimited.org.nz/grants/deadlines|Pub Charity|Closes Tue 5 Jan 2027',
        'https://www.transpower.co.nz/communitycare-fund|Transpower: CommunityCare Fund closes Fri 30 Apr 2027.|'
      ]));
    });
    await page.reload();
    await page.click('#saved-only');
    assert.equal(await page.locator('.g:visible').count(),2);
    assert.equal(await page.locator('.date-correction:visible').count(),0);
    for (const [name,hour] of [['Pub Charity','5pm'],['Transpower','11:59pm']]) {
      const row=grant(name);
      await row.locator('.remind-grant').click();
      assert((await page.textContent('#calendar-why')).includes(hour+' NZ time'));
      const [file]=await Promise.all([page.waitForEvent('download'),page.click('#calendar-download')]);
      const event=fs.readFileSync(await file.path(),'utf8').replaceAll('\r\n ','');
      assert(event.includes(hour+' NZ time'),name);
      assert.equal((event.match(/BEGIN:VEVENT/g)||[]).length,1);
      await page.click('#calendar-cancel');
    }
    await grant('Transpower').locator('.save-grant').click();
    await page.reload();await page.click('#saved-only');
    assert.equal(await page.locator('.g:visible').count(),1);
    assert(await grant('Pub Charity').isVisible());
    // 17:00 NZDT is 04:00 UTC. An open tab must update without resetting filters.
    await advanceTo('2027-01-05T03:59:40Z');
    assert.equal(await page.locator('.past-deadline:visible').count(),0);
    await page.clock.runFor(20500);
    assert.equal(await page.locator('.past-deadline:visible').textContent(),'Time passed');
    assert.equal(await page.getAttribute('#saved-only','aria-pressed'),'true');
    await page.click('#saved-only');
    assert.equal(await grant('One Foundation').locator('.past-deadline:visible').count(),0);
    await page.clock.fastForward(86400000);
    assert.equal(await grant('Pub Charity').locator('.past-deadline').textContent(),'Date passed');
    await open('canterbury',25);
    await advanceTo('2027-02-04T22:59:00Z');
    const midday=grant('Creative Communities Scheme (Christchurch)');
    assert.equal(await midday.locator('.past-deadline:visible').count(),0);
    await page.clock.runFor(61000);
    assert.equal(await midday.locator('.past-deadline:visible').count(),1);
    assert.deepEqual(errors,[]);
    console.log('PASS',engine.name(),live?'live':'local','earlier action order, stored cards and lines, ICS descriptions, NZ clock and noon expiry.');
  } finally { await browser.close(); }
}
(async()=>{await check(chromium);await check(webkit)})().catch(e=>{console.error(e);process.exitCode=1});
