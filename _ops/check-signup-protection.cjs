// Offline only. Exercise challenge states without calling Cloudflare or Brevo.
const { chromium, webkit } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const root = path.resolve(__dirname, '..');
const site = 'https://nzgrants.org';
const target = site + '/manawatu/';
const api = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
const fixtures = `window.turnstile = {
  ready() { throw Error('Asynchronous script must use onload') },
  render(el, opt) {
    window.settings = opt;
    const simulated = document.createElement('button');
    simulated.type = 'button';
    simulated.textContent = 'Verify test';
    simulated.onclick = () => {
      opt.callback('checked-once');
      opt.callback('duplicate');
    };
    el.appendChild(simulated);
    opt['before-interactive-callback']();
    return 'offline';
  },
  remove() {}
}`;
async function run(engine) {
  const browser = await engine.launch();
  try {
    const ctx = await browser.newContext({
      viewport: { width: 320, height: 710 },
      isMobile: true,
      hasTouch: true,
    });
    let checks = 0,
      posts = 0,
      block = false;
    const errors = [];
    await ctx.route('**/*', async (route) => {
      const req = route.request(),
        url = new URL(req.url());
      if (req.url() === api) {
        checks++;
        return block
          ? route.abort()
          : route.fulfill({ contentType: 'application/javascript', body: fixtures });
      }
      if (req.method() === 'POST') {
        const data = new URLSearchParams(req.postData());
        assert.equal(url.pathname, '/manawatu');
        assert.equal(url.hostname, 'nzgrants-signup.nakiwreckremoval.workers.dev');
        assert.deepEqual(data.getAll('cf-turnstile-response'), ['checked-once']);
        assert.deepEqual(data.getAll('consent'), ['yes']);
        posts++;
        return route.fulfill({ json: { success: true }, headers: { 'Access-Control-Allow-Origin': site } });
      }
      if (url.origin !== site) return route.fulfill({ json: {} });
      const filename = path.resolve(
        root,
        '.' + url.pathname + (url.pathname.endsWith('/') ? 'index.html' : ''),
      );
      if (!filename.startsWith(root + path.sep) || !fs.existsSync(filename)) return route.abort();
      return route.fulfill({ path: filename });
    });
    const page = await ctx.newPage();
    page.setDefaultTimeout(7500);
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(target);
    const button = page.locator('button[type=submit]');
    await page.fill('#email', 'reader@example.invalid');
    await button.click();
    assert.equal(checks, 0);
    assert.equal(posts, 0);
    await page.check('.cb input');
    block = true;
    await button.tap();
    await page.waitForSelector('#signup-help:visible');
    assert.ok(await page.isEditable('#email'));
    assert.ok(await page.isChecked('.cb input'));
    assert.equal(posts, 0);
    block = false;
    for (const event of ['expired-callback', 'timeout-callback', 'unsupported-callback', 'error-callback']) {
      await button.tap();
      await page.waitForSelector('#signup-check button');
      const params = await page.evaluate(() => [
        settings.action,
        settings.size,
        settings.appearance,
        settings['response-field'],
      ]);
      assert.deepEqual(params, ['join-manawatu', 'compact', 'interaction-only', false]);
      await page.evaluate((name) => {
        const late = settings.callback;
        settings[name]();
        late('stale');
      }, event);
      await page.waitForSelector('#signup-help:visible');
      assert.equal(await page.locator('[name="cf-turnstile-response"]').count(), 0);
      assert.ok(await button.isEnabled());
      assert.ok(await page.isChecked('.cb input'));
      assert.equal(posts, 0);
    }
    await page.setViewportSize({ width: 1080, height: 800 });
    await button.click();
    await page.waitForSelector('#signup-check button');
    assert.equal(await page.evaluate(() => settings.size), 'flexible');
    await page.click('#signup-check button');
    await page.waitForURL(target + 'thank-you.html');
    assert.equal(posts, 1);
    assert.deepEqual(errors, []);
    const plain = await browser.newPage({ javaScriptEnabled: false, viewport: { width: 320, height: 750 } });
    await plain.route('**/*', (route) =>
      route.request().url() === target
        ? route.fulfill({ path: path.join(root, 'manawatu', 'index.html') })
        : route.abort(),
    );
    await plain.goto(target);
    assert.equal(await plain.locator('form:visible').count(), 0);
    assert.equal(await plain.locator('noscript a[href^="mailto:"]:visible').count(), 1);
    console.log(
      'PASS',
      engine.name(),
      'consent, script blocked, 4 verification errors, late and repeat callbacks, size, recovery, no-script assistance.',
    );
  } finally {
    await browser.close();
  }
}
(async () => {
  await run(chromium);
  await run(webkit);
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
