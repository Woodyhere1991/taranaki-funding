// Mobile signup recovery, across both delivery paths. No network traffic leaves the browser.
const { chromium, webkit } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.join(__dirname, '..');
const { regions } = require('./regions.json');
const { editions } = require('./register/districts.json');
const slugs = Object.keys(regions).filter(k => regions[k].live);
const origin = 'https://nzgrants.org';

// Stand-in only in these offline Playwright contexts. Never load an external service.
function mockTurnstile(route) {
  return route.fulfill({contentType:'application/javascript', body:`
    window.turnstile = {
      ready() { throw Error('Asynchronous script must use onload') }, remove() {},
      render(el, opts) {
        if (!opts.sitekey || opts['response-field'] !== false ||
          opts.action !== 'join-' + location.pathname.split('/')[1]) throw Error('Wrong verification settings');
        setTimeout(() => opts.callback('offline-'+opts.action), 5);
        return 'fixture';
      }
    };
  `});
}

async function run(engine) {
  const browser = await engine.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true });
    page.setDefaultTimeout(12000);
    let mode, posts, errors = [];
    page.on('pageerror', err => errors.push(err.message));
    await page.route('**/*', async route => {
      const req = route.request();
      const url = new URL(req.url());
      if (req.url() === 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit') return mockTurnstile(route);
      if (req.method() === 'POST') {
        const body = new URLSearchParams(req.postData());
        assert.equal(body.get('cf-turnstile-response'), 'offline-join-' + url.pathname.slice(1));
        assert.equal(body.get('consent'), 'yes');
        posts.push([url.origin + url.pathname, url.search, body.get('EMAIL'), body.get('email_address_check'), body.get('ORGANISATION')]);
        if (mode === 'block') return route.abort('blockedbyclient');
        if (mode === 'bad-response') {
          if (url.search) return route.abort();
          return route.fulfill({ contentType: 'text/html', body: '<p>Not accepted</p>' });
        }
        return route.fulfill({ json: { success: true }, headers: { 'Access-Control-Allow-Origin': origin } });
      }
      if (url.origin !== origin) return route.fulfill({ json: {} });
      const name = url.pathname.endsWith('/') ? url.pathname + 'index.html' : url.pathname;
      const file = path.join(root, name);
      if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) return route.abort();
      return route.fulfill({ path: file });
    });
    // Keep the real timeout for Taranaki. Accelerate the same fallback timer elsewhere.
    await page.addInitScript(() => {
      const later = window.setTimeout;
      window.setTimeout = function (fn, ms, ...args) {
        return later.call(window, fn, ms === 8000 && location.pathname !== '/taranaki/' &&
          document.querySelector('button[type=submit]')?.textContent === 'Still trying...' ? 450 : ms, ...args);
      };
    });
    await page.goto(origin + '/');
    const search = page.locator('#search');
    for (const slug of slugs) {
      for (const district of editions[slug].districts) {
        await search.fill(district.normalize('NFD').replace(/[\u0300-\u036f]/g, ''));
        const link = page.locator('.pick a[href="/' + slug + '/"]');
        assert.ok(await link.isVisible(), district);
      }
    }
    await search.fill('No such district');
    assert.equal(await page.locator('.pick a:visible').count(), 0);
    await search.fill('');
    assert.equal(await page.locator('.pick a:visible').count(), slugs.length);
    for (const slug of slugs) {
      const here = origin + '/' + slug + '/';
      const action = 'https://nzgrants-signup.nakiwreckremoval.workers.dev/' + slug;
      const email = 'reader@example.invalid';
      const expected = [action, '?isAjax=1', email, '', 'Local club'];
      const button = page.locator('#signup button[type=submit]');
      posts = [];
      await page.goto(here + '?fbclid=example');
      assert.equal(await page.locator('#signup').getAttribute('action'), action);
      await page.fill('#email', email);
      await page.fill('#organisation', 'Local club');
      await page.check('.cb input');
      await page.locator('.hp input').evaluate(el => { el.value = 'reader@example.invalid'; });
      await button.tap();
      assert.equal(await button.innerText(), 'Try again');
      assert.equal(await page.locator('.hp input').inputValue(), '');
      assert.deepEqual(posts, []);
      mode = 'block';
      await button.tap();
      await page.waitForFunction(() => document.querySelector('#form-error')?.textContent.includes('inbox'));
      assert.equal(page.url(), here + '?fbclid=example');
      assert.equal(await page.locator('iframe').count(), 0);
      assert.equal(await page.locator('#signup-help a').first().getAttribute('href'), here);
      assert.ok(await page.locator('#signup-help').isVisible());
      assert.ok(await page.locator('#email').isEditable());
      assert.ok(await page.locator('#organisation').isEditable());
      assert.ok(await page.locator('.cb input').isChecked());
      assert.ok(await page.locator('.cb input').isEnabled());
      assert.equal(await button.innerText(), 'Try again');
      assert.deepEqual(posts, [expected, [action, '', email, '', 'Local club']]);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      mode = 'ok';
      await button.tap();
      await page.waitForURL(here + 'thank-you.html');
      assert.equal(posts.length, 3);
      assert.deepEqual(posts[2], expected);
      assert.equal(await page.locator('a.share').getAttribute('href'), origin + '/share/?r=' + slug);
    }
    mode = 'bad-response';
    await page.goto(origin + '/manawatu/');
    await page.fill('#email', 'reader@example.invalid');
    await page.check('.cb input');
    await page.tap('button[type=submit]');
    await page.waitForSelector('#signup-help:visible');
    assert.equal(await page.locator('button[type=submit]').innerText(), 'Try again');
    assert.deepEqual(errors, []);
    console.log('PASS', engine.name(), slugs.length, 'regions, district search, trap, blocked POSTs, retry, unexpected response');
  } finally { await browser.close(); }
}
Promise.all([run(chromium), run(webkit)]).catch(err => { console.error(err); process.exitCode = 1; });
