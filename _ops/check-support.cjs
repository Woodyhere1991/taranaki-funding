// Reader support is optional. Exercise copy, share, cancellation, mail links and safe fallback offline.
// NODE_PATH must point to an installation of Playwright with Chromium and WebKit available.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium, webkit} = require('playwright');
const root = path.join(__dirname, '..');
const origin = 'https://nzgrants.org';
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const support = read('support/index.html');
const regions = [...read('sitemap.xml').matchAll(/nzgrants\.org\/([\w-]+)\/sample\.html/g)].map(m=>m[1]);
const payment = [...support.matchAll(/href="([^"]*stripe[^"]*)"/gi)].map(m=>m[1]);
assert.equal(regions.length, 23);
assert.equal(new Set(regions).size, 23);
assert.equal((read('sitemap.xml').match(/nzgrants\.org\/support\//g)||[]).length, 1);
assert.equal((read('sitemap.xml').match(/nzgrants\.org\/advertising\//g)||[]).length, 1);
assert.doesNotMatch(support, /test_|sk_live|pk_live|\{\{|<form\b|<iframe\b|<input\b|<script(?! src="\/support\/share\.js)/i);
// Pin both public payment destinations separately. Never treat a tip as sponsorship.
const tipLink = 'https://buy.stripe.com/6oU5kDfzR47Xc0b3nQgEg07';
const sponsorLink = 'https://buy.stripe.com/28E8wP1J1bAp7JVe2ugEg08';
assert.deepEqual(payment, [tipLink, sponsorLink]);
assert.notEqual(tipLink, sponsorLink);
assert.match(support, /one-off tip/i);
assert.match(support, /NZ\$1 to NZ\$500 on Stripe/);
assert.match(support, /NZ\$10 suggestion/);
assert.match(support, /Woody’s Apps/);
assert.match(support, /WOODYS APPS/);
assert.match(support, /No subscription/);
assert.match(support, /don’t issue charitable donation receipts/);
assert.match(support, /Never email card details/);
assert.doesNotMatch(support, /aren’t open yet|Ask about sponsoring|agree terms before any payment/i);
for (const page of ['index.html','advertising/index.html', ...regions.map(s=>s+'/index.html')]) {
  assert.equal((read(page).match(/href="\/support\/"/g)||[]).length, page.startsWith('advertising/')?2:1, page);
}
for (const slug of regions) for (const page of ['thank-you.html','confirmed.html']) {
  assert.doesNotMatch(read(slug+'/'+page), /buy\.stripe|href="\/support\/"/i);
}
const mime = {html:'text/html; charset=utf-8', css:'text/css', js:'text/javascript', webp:'image/webp', jpg:'image/jpeg', svg:'image/svg+xml', ico:'image/x-icon'};
const testing = process.env.PREVIEW_SUPPORT;
(async()=>{
  for (const engine of [chromium,webkit]) {
    const browser = await engine.launch();
    try {
      const errors = [];
      const context = await browser.newContext();
      await context.route('**/*', async route=>{
        const url = new URL(route.request().url());
        const p = url.pathname.replace(/\/$/,'/index.html');
        const file = path.resolve(root, '.'+p);
        if (url.origin !== origin || !file.startsWith(root+path.sep) || !fs.existsSync(file)) {
          errors.push(url.href);
          return route.abort();
        }
        await route.fulfill({body:fs.readFileSync(file),contentType:mime[path.extname(file).slice(1)]});
      });
      await context.addInitScript(()=>{
        Object.defineProperty(navigator, 'share', {value: async data => {
          if(window.cancelled) throw new DOMException('Cancelled', 'AbortError');
          if(window.denied) throw new DOMException('Denied', 'NotAllowedError');
          window.lastShare = data;
        }});
        Object.defineProperty(navigator, 'clipboard', {value:{writeText:async text=>{
          if (window.denied) throw new Error('Permission denied');
          window.copied=text;
        }}});
      });
      const page = await context.newPage();
      page.setDefaultTimeout(4000);
      page.on('pageerror',e=>errors.push(e.message));
      for (const section of ['/support/','/advertising/']) {
        await page.goto(origin+section+'?payment=https://example.org/&reader=test#test');
        for (const width of [1440,1024,820,800,640,390,360,320]) {
          await page.setViewportSize({width,height:900});
          const check = await page.evaluate(()=>{
            const elements = [...document.querySelectorAll('h1, h2, h3, img, a:not([hidden]), button:not([hidden]), summary')];
            return {
              overflow:document.documentElement.scrollWidth > innerWidth + 1,
              outside:elements.filter(el=>{const rect=el.getBoundingClientRect();return rect.x < -1 || rect.right > innerWidth+1}).map(e=>e.outerHTML.slice(0,80)),
              titles:document.querySelectorAll('h1').length,
              mail:[...document.links].filter(a=>a.protocol==='mailto:').map(a=>a.href),
              remote:[...document.links].filter(a=>a.protocol==='https:'&&a.origin!==location.origin).map(a=>a.href)
            }
          });
          assert.equal(check.overflow, false, engine.name()+' '+section+' '+width);
          assert.deepEqual(check.outside, [], engine.name()+' '+section+' '+width);
          assert.equal(check.titles, 1);
          assert.deepEqual(check.remote, section==='/support/' ? payment : []);
          for (const link of check.mail) {
            const mail = new URL(link);
            assert.equal(mail.pathname,'nzfundinglist@gmail.com');
            for (const key of mail.searchParams.keys()) assert.ok(['subject','body'].includes(key));
          }
          if (testing && engine===chromium && [1440,390,320,820].includes(width)) {
            await page.screenshot({path:path.join(testing,section.split('/')[1]+width+'.png'),fullPage:true});
          }
        }
      }
      await page.locator('.regions summary').click();
      assert.equal(await page.locator('.regions a').count(), 24);
      for (const region of regions) {
        assert.equal(await page.locator('.regions a[href="/'+region+'/"]').count(), 1, region);
      }
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth), true);
      await page.goto(origin+'/support/?reader=test#test');
      await page.locator('picture img').evaluate(img=>img.decode());
      const mails=await page.locator('main a.next').evaluateAll(els=>els.map(e=>new URL(e.href).searchParams.get('body')));
      assert.equal(mails.length,2);
      assert.match(mails[0],/funder link/);
      assert.match(mails[1],/issue date/);
      assert.equal(await page.locator('#ideas, #future, .letter').count(),0);
      assert.doesNotMatch(await page.locator('main').innerText(),/a note from woody|who could use a good idea/i);
      const url=origin+'/#regions';
      const click=key=>page.locator('[data-'+key+']').click();
      assert.equal(await page.locator('a.cta').getAttribute('href'), tipLink);
      assert.equal(await page.locator('a.cta').getAttribute('rel'), 'noreferrer');
      assert.equal(await page.locator('a.cta').getAttribute('aria-describedby'), 'tip-info');
      assert.equal(await page.locator('#tip-info').isVisible(), true);
      await page.locator('.business-link a').click();
      await page.waitForURL('**/support/?reader=test#community-admin');
      const sponsor = page.locator('#community-admin .sponsor-ask');
      assert.equal(await sponsor.getAttribute('href'), sponsorLink);
      assert.equal(await sponsor.getAttribute('rel'), 'noreferrer');
      assert.equal(await sponsor.getAttribute('aria-describedby'), 'sponsor-terms');
      assert.match(await sponsor.innerText(), /Sponsor NZ\$100/);
      assert.match(await page.locator('#sponsor-terms').innerText(), /No GST added\. No automatic renewal\./);
      assert.match(await page.locator('.time-goal').innerText(), /target is five volunteer hours saved/);
      assert.match(await page.locator('.sponsor-help').getAttribute('href'),/^mailto:nzfundinglist@gmail\.com\?subject=Community%20admin%20sponsorship$/);
      // Click the actual button with a local, network-free intercept. No transaction or form.
      const navigations = [];
      await page.route('https://buy.stripe.com/**', route => {
        navigations.push([route.request().method(), route.request().url(), route.request().headers().referer]);
        return route.fulfill({status:204});
      });
      await sponsor.click();
      assert.deepEqual(navigations,[['GET',sponsorLink,undefined]]);
      assert.equal(await page.locator('a.cta').getAttribute('href'), tipLink);
      await click('copy');
      assert.equal(await page.evaluate(()=>window.copied),url);
      assert.match(await page.locator('#status').textContent(),/copied/);
      await click('share');
      assert.equal(await page.evaluate(()=>window.lastShare.url),url);
      await page.evaluate(()=>window.cancelled=true);
      await click('share');
      assert.equal(await page.locator('#status').textContent(),'');
      await page.evaluate(()=>{window.cancelled=false;window.denied=true});
      await click('copy');
      assert.equal(await page.locator('[data-public]').isVisible(),true);
      assert.equal(await page.locator('[data-public]').getAttribute('href'),url);
      assert.match(await page.locator('#status').textContent(), /address/);
      await click('share');
      assert.match(await page.locator('#status').textContent(), /address/);
      assert.equal(await page.locator('.helping + .trust').isVisible(),true);
      assert.match(await page.locator('.trust').innerText(), /Tips are optional/);
      await page.route('**/support/share.js*',route=>route.abort());
      await page.reload();
      assert.equal(await page.locator('[data-public]').isVisible(),true);
      assert.equal(await page.locator('[data-copy]').isVisible(),false);
      assert.equal(await page.locator('[data-share]').isVisible(),false);
      assert.deepEqual(errors,[]);
      console.log(engine.name()+': support and advertising pass at 8 widths, share, copy, cancel, fallback, mail links and isolation pass.');
    } finally {await browser.close()}
  }
  console.log('Homepage and 23 signup pages link to support. All 46 confirmation steps remain free of payment prompts.');
})().catch(e=>{console.error(e);process.exitCode=1});
