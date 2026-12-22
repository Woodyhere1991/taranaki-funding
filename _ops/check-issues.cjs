// After prepare-campaigns.mjs, check both the web samples and the actual inbox
// versions. Optional argument: isolated folder used for a preparation dry run.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium, webkit } = require('playwright');
const { regions } = require('./regions.json');
const { editions } = require('./register/districts.json');
const root = path.resolve(__dirname, '..');
const output = process.argv[2] ? path.resolve(process.argv[2]) : path.join(root, '_campaign-build');
const slugs = Object.keys(regions).filter(k => regions[k].live);
const bannerFor = slug => 'https://nzgrants.org/'+slug+'/mail-scene.jpg';
const read = file => fs.readFileSync(file, 'utf8');
const grantLinks = html => [...html.matchAll(/href="(https:\/\/(?!nzgrants\.org\/)[^"]+)"/g)].map(m => m[1]);
const issues = slugs.map(slug => {
  const sample = read(path.join(root, slug, 'sample.html'));
  const email = read(path.join(output, slug + '.html'));
  const banner = bannerFor(slug);
  assert.ok(sample.includes('src="'+banner+'"'),slug);
  const brand = editions[slug].name + ' Funding';
  const url = 'https://nzgrants.org/' + slug + '/';
  assert.deepEqual(grantLinks(email), grantLinks(sample), slug);
  assert.ok(grantLinks(email).length > 0);
  assert.doesNotMatch(email.replace(/<[^>]*>/g, ''), /https?:\/\//, slug + ' shows a raw URL');
  assert.equal(email.split('{{ unsubscribe }}').length, 2);
  assert.ok(email.includes('reply UNSUBSCRIBE') && email.includes('Just hit reply'));
  assert.ok(email.includes('Sent by ' + brand + ' &middot; <a href="mailto:news@nzgrants.org"'));
  assert.doesNotMatch(email, /<script|<style| class=|[–—]|sample issue|public sample|\[EDITOR|href="(?!https:\/\/|mailto:|{{ unsubscribe }})/i);
  assert.ok(email.includes('href="' + url + '"') && email.includes('src="' + banner + '"'));
  assert.ok(sample.includes('Sign up for the free ' + editions[slug].day + ' email'));
  assert.ok(sample.includes('data-unsubscribe-request href="mailto:nzfundinglist@gmail.com?subject=UNSUBSCRIBE'));
  assert.ok(!sample.includes('{{ unsubscribe }}'));
  return { slug, brand, email, sample };
});

async function check(engine) {
  const browser = await engine.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 320, height: 720 }, isMobile: true, hasTouch: true });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    let images, banner, artwork;
    await page.route('**/*', route => {
      if (route.request().url() === banner && images) return route.fulfill({ path: artwork });
      return route.abort();
    });
    for (const { slug, brand, email, sample } of issues) {
      banner=bannerFor(slug); artwork=path.join(root,slug,'mail-scene.jpg');
      for (const type of ['sample', 'email', 'no-image']) {
        images = type !== 'no-image';
        const html = type === 'sample' ? sample : email;
        // Use a fresh blocked URL so a previously drawn image cannot be reused.
        await page.setContent(images ? html : html.replace(banner, banner + '?blocked=' + slug));
        const info = await page.evaluate(() => ({
          title: document.querySelector('h1').textContent,
          tip: Array.from(document.querySelectorAll('h2')).filter(h => h.innerText === 'Tip of the week').length,
          image: document.querySelector('img').naturalWidth,
          fits: document.documentElement.scrollWidth <= innerWidth,
          tiny: Array.from(document.links).filter(a => a.textContent.startsWith('Grant details') && a.offsetHeight < 40).length,
          sampleLinks: document.querySelectorAll('a[href="./"]').length,
          unsubscribe: Array.from(document.links).find(a => a.getAttribute('href') === '{{ unsubscribe }}')?.offsetHeight || 0
        }));
        assert.equal(info.title, brand, slug);
        assert.equal(info.tip, 1, slug);
        assert.equal(info.fits, true, slug);
        assert.equal(info.image > 0, images, slug);
        assert.equal(info.tiny, 0, slug);
        assert.equal(info.sampleLinks, type === 'sample' ? 2 : 0, slug);
        assert.equal(info.unsubscribe > 0, type !== 'sample', slug);
      }
    }
    assert.deepEqual(errors, []);
    console.log('PASS', engine.name(), issues.length, 'samples and inbox layouts with and without artwork.');
  } finally { await browser.close(); }
}
console.log('Compared', issues.reduce((sum,i) => sum + grantLinks(i.email).length, 0), 'grant links. Largest HTML email', Math.max(...issues.map(i => Buffer.byteLength(i.email))), 'bytes.');
Promise.all([check(chromium), check(webkit)]).catch(e => { console.error(e); process.exitCode = 1; });
