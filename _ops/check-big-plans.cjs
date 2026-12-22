// Run with NODE_PATH set for Playwright. --live checks published bytes as well.
const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.join(__dirname, '..');
const slugs = Object.entries(require('./regions.json').regions).filter(([,r]) => r.live).map(([s]) => s);
const cacheKey = Date.now();
const live = process.argv.includes('--live');
const site = 'https://nzgrants.org';
const local = url => path.join(root, url.endsWith('/') ? url + 'index.html' : url);
async function verify(p, file) {
  const bytes = fs.readFileSync(local(file));
  if (live) {
    const resp = await p.request.get(site + file + '?check=' + cacheKey);
    assert(resp.ok(), file);
    const got = await resp.body();
    if (/\.(webp|png|jpg|mp4)$/.test(file)) assert(got.equals(bytes), file);
    else assert.equal(got.toString().replaceAll('\r','') === bytes.toString().replaceAll('\r',''),true,file);
  }
}
(async () => {
  // Installed Chrome provides the codecs visitors need for the H.264/AAC version.
  const b = await chromium.launch({channel: process.env.CHROME_CHANNEL || 'chrome'});
  try {
    const p = await b.newPage();
    p.setDefaultTimeout(12000);
    let movie = 0;
    const errors = [];
    p.on('pageerror',error => errors.push(error.message));
    await p.route('**/*', r => {
      const req = r.request(), url = new URL(req.url());
      if (req.method() !== 'GET') return r.abort();
      if (url.origin !== site) return r.fulfill({json:{}});
      if (url.pathname.endsWith('.mp4')) movie++;
      if (live) return r.continue();
      const file = local(url.pathname);
      if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) return r.abort();
      // A range request is required to seek in Chrome.
      const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers().range || '');
      if (range && file.endsWith('.mp4')) {
        const data = fs.readFileSync(file);
        const from = Number(range[1]), to = Math.min(Number(range[2] || data.length - 1),data.length - 1);
        return r.fulfill({status:206, contentType:'video/mp4',body:data.subarray(from,to+1),
          headers:{'accept-ranges':'bytes','content-range':'bytes '+from+'-'+to+'/'+data.length}});
      }
      return r.fulfill({ path:file });
    });
    for (const file of ['/regions.js','/grants.css','/community.webp','/big-plans.mp4','/a-little-help.vtt']) await verify(p,file);
    for (const name of ['place.webp','landscape.webp','mail-scene.jpg','share.png']) {
      const images = slugs.map(slug=>fs.readFileSync(local('/'+slug+'/'+name)).toString('base64'));
      assert.equal(new Set(images).size,slugs.length,name+' must be unique to each region');
    }
    const home = fs.readFileSync(local('/'),'utf8');
    for (const slug of slugs) {
      assert(home.includes('src="/'+slug+'/place.webp"'),slug+' missing small region image');
      assert(fs.statSync(local('/'+slug+'/place.webp')).size < 49152,slug+' region picker image exceeds 48 KiB');
    }
    for (const slug of ['',...slugs]) {
      const file = slug ? '/' + slug + '/' : '/';
      const preview = slug ? file + 'share.png' : '/big-plans.png';
      assert(fs.readFileSync(local(file),'utf8').includes('property="og:image" content="' + site + preview + '"'));
      await Promise.all([verify(p,file),verify(p,preview)]);
      if (slug) await Promise.all(['place.webp','landscape.webp','mail-scene.jpg'].map(name=>verify(p,file+name)));
      const buf = fs.readFileSync(local(preview));
      assert.equal(buf.readUInt32BE(16),1200);
      assert.equal(buf.readUInt32BE(20),630);
    }
    console.log('Verified pages, assets and previews for home and',slugs.length,'editions');
    for (const width of [320,375,700,701,850,851,1280]) {
      await p.setViewportSize({width,height:760});
      const count = movie;
      await p.goto(site + '/');
      assert.equal(movie,count);
      assert(await p.locator('.town').evaluate(el => el.naturalWidth > 0));
      assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await p.locator('.watch').click();
      await p.waitForFunction(() => document.querySelector('#cinema[open] video')?.currentTime > .12);
      const duration = await p.locator('video').evaluate(v => v.duration);
      assert(Math.abs(duration - 30) < .1);
      if (width === 375) {
        await p.locator('video').evaluate(v=>{v.textTracks[0].mode='showing';});
        await p.waitForFunction(()=>document.querySelector('video').textTracks[0].cues?.length===8);
        await p.locator('video').evaluate(v => { v.currentTime = 29.4; });
        await p.waitForFunction(() => document.querySelector('video').ended);
      }
      assert(await p.locator('#cinema .film-region').evaluate(el => el.offsetHeight < 48), 'film signup fits one line');
      assert(await p.locator('#cinema').evaluate(el => el.scrollWidth <= el.clientWidth), 'player overflow');
      if (width === 375 || width === 1280) {
        await p.locator('#cinema .film-region').click();
        await p.waitForURL('**/#regions');
        await p.waitForFunction(() => document.activeElement.id === 'regions');
      }
      else if (width === 320) await p.keyboard.press('Escape');
      else await p.locator('#cinema button').click();
      await p.waitForFunction(() => !document.querySelector('video').hasAttribute('src'));
      await p.locator('.go').click();
      assert(p.url().endsWith('#regions'));
      await p.locator('#search').fill('Taupo');
      assert(await p.locator('.pick a[href="/taupo/"]').isVisible());
    }
    console.log('Playback, seek, close, region navigation and search OK at seven widths');
    if (!live) for (const mode of ['normal','blocked']) {
      if (mode === 'blocked') await p.route('**/grants.css*',r => r.abort());
      for (const slug of slugs) {
        await p.goto(site + '/' + slug + '/');
        for (const width of [320,851,1440]) {
          await p.setViewportSize({width,height:820});
          if (mode === 'normal') assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),slug);
          await p.locator('.cb input').check();
          await p.locator('.cb input').uncheck();
        }
      }
      console.log('Consent reachable with styles',mode,'in every edition');
    }
    assert.deepEqual(errors,[]);
  } finally { await b.close(); }
})().catch(err => { console.error(err); process.exitCode=1; });
