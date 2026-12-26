// Run with node _ops/check-deadline-rollover.cjs. Only synthetic grants and in-memory routes.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium, webkit } = require('playwright');
const { regions } = require('./regions.json');
const slugs = Object.keys(regions).filter(s => regions[s].live);
const source = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const origin = 'https://grants.invalid';
const scripts = new Map(['signup.js','issue-search.js','issue-search.css'].map(name => ['/'+name, source(name)]));
const preview = source('_ops/templates/index.html').match(/<section id="taste"[^]*?<\/section>/)[0];
const cards = [
  ['Evening','11.59pm Thu 31 Dec','2026-12-31'],
  ['All day','Thu 31 Dec','2026-12-31'],
  ['New Year','midnight (end of day) Fri 1 Jan 2027','2027-01-01'],
  ['Weekend','Request form by Sun 3 Jan 2027','2027-01-03'],
].map(([title,closes,closes_iso],i) => ({title,closes,closes_iso,url:'https://example.invalid/'+i}));

async function check(engine) {
  const { searchable, datedCopy } = await import('./issue-finder.mjs');
  const labels = [
    'Closes TODAY, Thu 31 Dec, 11.59pm', 'Closes TODAY, Thu 31 Dec',
    'Submit by TODAY, Thu 31 Dec', 'Request form by TODAY, Thu 31 Dec',
    'Closes Fri 1 Jan 2027, midnight (end of day)', 'Request form by Sun 3 Jan 2027',
  ];
  const rows = labels.map((label,i) => '<div class="g"><b>Example '+i+'</b><span class="d">'+label+
    '</span><p><a href="https://example.invalid/'+i+'">Details</a></p></div>').join('');
  const sample = searchable('<!doctype html><html><head></head><body><div class="h"><h1>Test issue</h1>'+
    '<p>Thursday 31 December 2026</p></div><img src="https://nzgrants.org/grant-hills.png">'+
    '<div class="s"><h2 style="color:green">Closing this week</h2>'+rows+'</div></body></html>')
    .replace(/<img [^>]*>/,'');
  const b = await engine.launch();
  try {
    const p = await b.newPage({ timezoneId:'America/Los_Angeles', serviceWorkers:'block', viewport:{width:340,height:700} });
    p.setDefaultTimeout(8000);
    const errors = [];
    p.on('pageerror', e => errors.push(e.message));
    let slug;
    await p.route('**/*', route => {
      const req = route.request(), url = new URL(req.url()), file = url.pathname;
      if (url.origin === origin && req.method() === 'GET') {
        if (scripts.has(file)) return route.fulfill({ body:scripts.get(file), contentType:file.endsWith('.js')?'text/javascript':'text/css' });
        if (file === '/data/taste-'+slug+'.json') return route.fulfill({ json:cards });
        if (file === '/'+slug+'/') return route.fulfill({ contentType:'text/html', body:preview.replace('{{slug}}',slug)+'<script src="/signup.js"></script>' });
        if (file === '/'+slug+'/sample.html') return route.fulfill({ contentType:'text/html', body:sample });
        if (file === '/'+slug+'/issue-2026-12-31.html') return route.fulfill({ contentType:'text/html', body:datedCopy(sample) });
      }
      errors.push('Unexpected request '+file);
      return route.abort();
    });
    await p.clock.install({ time:new Date('2026-12-29T00:00Z') });
    await p.clock.pauseAt(new Date('2026-12-29T00:01Z'));
    const set = utc => p.clock.setSystemTime(new Date(utc));
    const restore = async utc => {
      await set(utc);
      await p.evaluate(() => window.dispatchEvent(new Event('pageshow')));
    };
    const titles = () => p.locator('#taste-list a').allTextContents();
    const badges = () => p.locator('.d').allTextContents();
    const expired = () => p.locator('.past-deadline:not([hidden])').allTextContents();
    const warning = p.locator('.old-edition:not([hidden])');
    for (slug of slugs) {
      const base = origin+'/'+slug+'/';
      await set('2026-12-31T10:58:59Z'); // 23:58:59 NZDT
      await p.goto(base);
      await p.locator('#taste[data-ready="1"]').waitFor({state:'attached'});
      assert.deepEqual(await titles(), ['Evening','All day','New Year','Weekend'], slug);
      await p.clock.runFor(1200);
      assert.deepEqual(await titles(), ['All day','New Year','Weekend'], slug);
      await p.clock.runFor(60000);
      assert.deepEqual(await titles(), ['New Year','Weekend'], slug);
      await restore('2027-01-01T11:00Z'); // Saturday 2 January
      assert.deepEqual(await titles(), ['Weekend'], slug);
      await restore('2027-01-03T11:00Z'); // Monday 4 January
      assert.equal(await p.locator('#taste').isHidden(), true, slug);

      await set('2026-12-30T10:59:59Z'); // still Wednesday, before this issue
      await p.goto(base+'sample.html');
      assert.equal(await warning.count(), 0, slug);
      assert.deepEqual(await badges(), labels.map(s => s.replace('TODAY, ','')), slug+' future issue');
      await p.clock.runFor(1200);
      assert.deepEqual(await badges(), labels, slug+' issue day');
      await p.locator('.save-grant').nth(1).click();
      await p.locator('#saved-only').click();
      await p.locator('#grant-search').fill('today');
      assert.equal(await p.locator('.g:not([hidden])').count(), 1, slug+' today search');
      await restore('2026-12-31T10:58:59Z');
      await p.clock.runFor(1200);
      assert.deepEqual(await expired(), ['Time passed'], slug);
      assert.deepEqual(await badges(), labels.map((s,i) => i ? s : s.replace('TODAY, ','')), slug+' after cutoff');
      assert.equal(await warning.count(), 0, slug);
      await p.clock.runFor(60000);
      assert.equal(await warning.count(), 1, slug+' at New Year');
      assert.match(await warning.textContent(), /31 December 2026/);
      assert.deepEqual(await expired(), Array(4).fill('Date passed'), slug);
      assert.deepEqual(await badges(), labels.map(s => s.replace('TODAY, ','')), slug+' after midnight');
      assert.equal(await p.getAttribute('#saved-only','aria-pressed'), 'true');
      assert.equal(await p.locator('.g:not([hidden])').count(), 0, slug+' refreshed search');
      await p.goto(base+'issue-2026-12-31.html#saved');
      assert.equal(await p.locator('.save-grant').nth(1).getAttribute('aria-pressed'), 'true', slug+' saved identity');
      assert.equal(await p.locator('.date-correction').count(), 0);
      await restore('2027-01-01T11:00Z');
      assert.deepEqual(await expired(), Array(5).fill('Date passed'), slug);
      await restore('2027-01-03T11:00Z');
      assert.deepEqual(await expired(), Array(6).fill('Date passed'), slug);
      assert.equal(await warning.count(), 1, slug+' restored');
    }
    assert.deepEqual(errors, []);
    console.log('PASS', engine.name(), slugs.length, 'regional previews, sample and dated issues, NZ cutoff, midnight, weekend restore and saves');
  } finally { await b.close(); }
}
(async () => {
  assert.equal(slugs.length, 23);
  await check(chromium);
  await check(webkit);
})().catch(e => { console.error(e); process.exitCode=1; });
