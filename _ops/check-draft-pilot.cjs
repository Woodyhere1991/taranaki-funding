// Validate the temporary invitation separately from signup. GET-only, no email client.
const { chromium, webkit } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const site = 'https://nzgrants.org';
const live = process.argv.includes('--live');
const pictures = process.argv.includes('--screens');
const slugs = Object.entries(require('./regions.json').regions).filter(([,r]) => r.live).map(([s]) => s);
const file = url => path.join(root, url.endsWith('/') ? url + 'index.html' : url);
const local = url => fs.readFileSync(file(url),'utf8').replace(/\r/g,'');
const open = local('/draft-pilot/').includes('id="enquire"');
const link = 'href="/draft-pilot/"';
const pages = ['/', ...slugs.map(s => '/' + s + '/')];

async function verify(url) {
  const html = local(url);
  if (live) {
    const response = await fetch(site + url + '?pilotcheck=' + Date.now(), {signal:AbortSignal.timeout(20000)});
    assert.equal(response.status, 200, url);
    const remote = (await response.text()).replace(/\r/g,'');
    assert.ok(html.trim() === remote.trim(), url + ' differs from the checked local file');
  }
  return html;
}

(async () => {
  for (const url of pages) {
    const html = await verify(url);
    assert.equal(html.split(link).length - 1, Number(open), url);
    if (url === '/') assert.ok(html.includes('/big-plans.mp4?v=v8'));
    else {
      assert.ok(html.includes('id="signup"'));
      if (open) assert.ok(html.indexOf('</form>') < html.indexOf(link));
      for (const name of ['thank-you.html','confirmed.html']) assert.ok(!local(url+name).includes(link));
    }
  }
  assert.equal((await verify('/sitemap.xml')).includes('<loc>'+site+'/draft-pilot/</loc>'),open);
  const html = await verify('/draft-pilot/');
  assert.doesNotMatch(html, /<form\b|<input\b|<script\b|<iframe\b|stripe\.com|\{\{|cases\.json|_ops|bot-tools/i);
  await verify('/draft-pilot/pilot.css');
  await verify('/grants.css');
  const support = await verify('/support/');
  const policy = await verify('/advertising/');
  assert.doesNotMatch(html + support + policy, /grok|\bxai\b/i);
  assert.ok(support.includes('intelligent tools'));
  if (open) assert.ok(html.includes('We use intelligent tools'));
  assert.ok(policy.includes('href="/support/#community-admin"'));
  if (open) assert.match(html,/free whether or not you get the grant/i);
  if (open) assert.ok(html.includes('href="/support/#community-admin"'));
  assert.ok(support.includes('id="community-admin"') && support.includes('No automatic renewal'));
  assert.equal((support.match(/buy\.stripe\.com/g)||[]).length, 2);
  const sponsor = new URL(support.match(/class="sponsor-ask" href="([^"]+)"/)[1]);
  assert.equal(sponsor.href,'https://buy.stripe.com/28E8wP1J1bAp7JVe2ugEg08');
  assert.doesNotMatch(support, /Ask about sponsoring|agree terms before any payment/);
  await verify('/support/community.css');
  console.log((live?'Live':'Local') + ' invitation ' + (open?'open':'closed') + ', home and ' + slugs.length + ' regions checked');
  for(const engine of [chromium,webkit]) {
    const b = await engine.launch();
    try {
      const p = await b.newPage({javaScriptEnabled:false});
      p.setDefaultTimeout(9000);
      const wrong = [];
      await p.route('**/*', route => {
        const req = route.request(), url = new URL(req.url());
        if(req.method() !== 'GET' || url.origin !== site) {
          wrong.push(url.pathname);
          return route.abort();
        }
        if(live) return route.continue();
        const f=file(url.pathname);
        if(!f.startsWith(root+path.sep)||!fs.existsSync(f)) return route.abort();
        return route.fulfill({path:f});
      });
      for(const width of [320,375,430,760,761,850,901,1024,1440]) {
        await p.setViewportSize({width,height:810});
        await p.goto(site + (width === 430 ? '/taranaki/' : '/'));
        assert.ok(await p.evaluate(() => document.documentElement.scrollWidth<=innerWidth), 'banner ' + width);
        if(pictures && engine===chromium && [375,1440].includes(width))
          await p.screenshot({path:file('/_qa-output/invitation-'+width+'.png')});
        if(open) await p.locator('.draft-link a').click();
        else await p.goto(site+'/draft-pilot/');
        await p.waitForURL(site+'/draft-pilot/');
        assert.ok(await p.evaluate(() => document.documentElement.scrollWidth<=innerWidth), 'pilot ' + width);
        assert.ok(await p.locator('.picture img').evaluate(el=>el.naturalWidth>0));
        if(pictures && engine===chromium && [375,901,1440].includes(width))
          await p.screenshot({path:file('/_qa-output/pilot-'+width+'.png'),fullPage:true});
        if(!open) {
          assert.equal(await p.locator('a[href*="Draft%20pilot"]').count(),0);
          continue;
        }
        await p.locator('.go').click();
        await p.waitForURL(site+'/draft-pilot/#enquire');
        assert.ok(await p.locator('#enquire').isVisible());
        const mail = new URL(await p.locator('.compose').getAttribute('href'));
        assert.equal(mail.protocol,'mailto:');
        assert.equal(mail.pathname,'nzfundinglist@gmail.com');
        assert.deepEqual([...mail.searchParams.keys()],['subject','body']);
        assert.equal(mail.searchParams.get('subject'),'Draft pilot');
        assert.match(mail.searchParams.get('body'),/District.*group[\s\S]*Project[\s\S]*Rough cost.*if known[\s\S]*Public grant link/);
        const manual = p.locator('.letter .small a');
        assert.equal(await manual.innerText(),mail.pathname);
        assert.equal(await manual.getAttribute('href'),'mailto:'+mail.pathname+'?subject=Draft%20pilot');
        assert.match(await p.locator('#enquire').innerText(),/intelligent tools to manage enquiries and prepare every draft/);
        assert.match(await p.locator('#enquire').innerText(),/approve a short summary before we start writing/);
        assert.match(await p.locator('.steps').innerText(),/Woody reviews the facts/);
        assert.doesNotMatch(await p.locator('body').innerText(),/manual draft|without (?:any |using )?intelligent tools|draft by hand/i);
        await p.locator('.next summary').click();
        assert.ok(await p.locator('.next details p').first().isVisible());
      }
      if (open) {
        await p.locator('.backers a').click();
        await p.waitForURL(site+'/support/#community-admin');
        assert.ok(await p.locator('#community-admin').isVisible());
        assert.equal(await p.locator('#community-admin a[href*="stripe"]').count(), 1);
        assert.equal(await p.locator('.sponsor-ask').getAttribute('href'), sponsor.href);
        await p.locator('#community-admin a[href="/draft-pilot/"]').click();
        await p.waitForURL(site+'/draft-pilot/');
      }
      assert.deepEqual(wrong,[]);
      console.log(engine.name() + ' passed at nine widths, no application data sent');
    } finally { await b.close(); }
  }
})().catch(error => { console.error(error); process.exitCode=1; });
