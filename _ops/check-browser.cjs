const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { chromium, webkit } = require('playwright');
const root = path.resolve(__dirname, '..');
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


(async () => {
  const server = http.createServer(async (req, res) => {
    try {
      assert.equal(req.method, 'GET');
      let name = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
      if (name.endsWith('/')) name += 'index.html';
      const file = path.resolve(root, '.' + name);
      assert.ok(file.startsWith(root + path.sep));
      const body = await fs.readFile(file);
      let type = 'application/octet-stream';
      if (file.endsWith('.js')) type = 'text/javascript';
      else if (file.endsWith('.css')) type = 'text/css; charset=utf-8';
      else if (file.endsWith('.webp')) type = 'image/webp';
      else if (file.endsWith('.svg')) type = 'image/svg+xml';
      else if (file.endsWith('.mp4')) type = 'video/mp4';
      else if (file.endsWith('.png')) type = 'image/png';
      else if (file.endsWith('.html')) type = 'text/html; charset=utf-8';
      else if (file.endsWith('.json')) type = 'application/json; charset=utf-8';
      if (tasteOverride && name.indexOf('/data/taste-') === 0 && name.endsWith('.json')) {
        res.statusCode = tasteOverride.status;
        res.setHeader('Content-Type', tasteOverride.type || 'application/json; charset=utf-8');
        res.end(tasteOverride.body);
        return;
      }
      res.setHeader('Content-Type', type);
      res.end(body);
    } catch { res.statusCode = 404; res.end('Not found'); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  // WebKit cannot mock 303 responses with route.fulfill. Use a real loopback
  // redirect on a second origin so the native form and frame are exercised.
  const redirector = http.createServer((req, res) => {
    const slug = req.url.slice(1);
    if (!regions.includes(slug) || req.method !== 'POST') {
      res.writeHead(400).end();
      return;
    }
    req.resume();
    res.writeHead(303, { location: base + '/' + slug + '/thank-you.html' }).end();
  });
  await new Promise(resolve => redirector.listen(0, '127.0.0.1', resolve));
  const mock = 'http://127.0.0.1:' + redirector.address().port;
  let browser;
  let checks = 0;
  // Every live region, straight from the files the pages are made from.
  const readJson = (file) => JSON.parse(require('node:fs').readFileSync(path.join(root, file), 'utf8').replace(/^\uFEFF/, ''));
  const editions = readJson('_ops/register/districts.json').editions;
  const regionPages = readJson('_ops/regions.json').regions;
  const regions = Object.keys(editions).filter(slug => regionPages[slug] && regionPages[slug].live);
  const regionLabels = Object.fromEntries(regions.map(slug => [slug, editions[slug].name + ' Funding']));
  const sendDay = Object.fromEntries(regions.map(slug => [slug, editions[slug].day]));
  const HELPER = 'https://nzgrants-signup.nakiwreckremoval.workers.dev/';
  const isSignupPost = (url, region) => url.split('?')[0] === HELPER + region;
  // Keep full transport coverage of the four migrated editions and two other regions.
  const deepRegions = ['taranaki','whanganui','manawatu','horowhenua','rangitikei-ruapehu','southland'];

  let expectedOrganisation = null;
  // Count thresholds apply to all regions, including editions added after launch.
  const counts = Object.fromEntries(regions.map((region, i) => [region, 20 + i]));
  Object.assign(counts, { horowhenua: 7, 'hawkes-bay': 20, tararua: null, otago: 19 });
  delete counts.northland;
  let countsHandler = null;
  let countsStatus = 0;
  let tasteOverride = null;

  function describeRequest(req) {
    const url = new URL(req.url());
    const body = new URLSearchParams(req.postData() || '');
    return {
      isAjax: url.searchParams.get('isAjax') === '1',
      email: body.get('EMAIL'),
      token: body.get('cf-turnstile-response'),
      consent: body.get('consent'),
      region: url.pathname.slice(1),
      locale: body.get('locale'),
      honeypot: body.get('email_address_check'),
      organisation: body.has('ORGANISATION') ? body.get('ORGANISATION') : null,
      keys: Array.from(body.keys()).sort()
    };
  }

  function assertPayload(entry) {
    assert.equal(entry.email, 'test@example.invalid');
    assert.equal(entry.locale, 'en');
    assert.equal(entry.honeypot, '');
    assert.equal(entry.organisation, expectedOrganisation);
    assert.equal(entry.consent, 'yes');
    assert.equal(entry.token, 'offline-join-' + entry.region);
    const keys = ['EMAIL', 'email_address_check', 'locale', 'consent', 'cf-turnstile-response'];
    if (expectedOrganisation !== null) keys.push('ORGANISATION');
    assert.deepEqual(entry.keys, keys.sort());
  }

  function assertNative(entry) {
    assert.equal(entry.isAjax, false);
    assertPayload(entry);
  }

  async function launchBrowser(engine, engineName) {
    const options = { headless: true };
    if (engineName === 'chromium') {
      const chrome = process.env.PLAYWRIGHT_CHROME || '/usr/bin/google-chrome';
      try {
        await fs.access(chrome);
        options.executablePath = chrome;
      } catch (ignore) {}
    }
    return engine.launch(options);
  }

  try {
    async function runSignup(engine, engineName) {
      try {
        browser = await launchBrowser(engine, engineName);
      } catch (err) {
        if (engineName === 'webkit') {
          console.log('SKIP signup: webkit (' + String(err.message || err).split('\n')[0] + ')');
          return;
        }
        throw err;
      }
      async function setup(region, handler) {
        const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
        const page = await context.newPage();
        const requests = [];
        const jsErrors = [];
        page.on('pageerror', err => jsErrors.push(err.message));
        await context.route('**/*', async route => {
          const req = route.request();
          if (req.url().startsWith(base + '/')) return route.continue();
          if (req.url() === 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit') return mockTurnstile(route);
          if (/^https:\/\/nzgrants-counts\.nakiwreckremoval\.workers\.dev\/?$/.test(req.url())) {
            assert.equal(req.method(), 'GET');
            const body = countsHandler ? countsHandler() : JSON.stringify(counts);
            const status = countsStatus || 200;
            await route.fulfill({ status, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body });
            return;
          }
          // Every other external request is intercepted. Never create a production signup.
          assert.ok(req.url().split('?')[0] === mock + '/' + region, 'unexpected outside request: ' + req.url());
          assert.equal(req.method(), 'POST');
          const entry = describeRequest(req);
          assertPayload(entry);
          requests.push(entry);
          if (!entry.isAjax) {
            assertNative(entry);
            assert.equal(req.headers().origin, base);
            assert.equal(req.url(), mock + '/' + region);
            await route.continue();
            return;
          }
          await handler(route, requests.length);
        });
        expectedOrganisation = null;
        await page.goto(`${base}/${region}/`);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        const labels = regionLabels;
        if (!countsHandler && !countsStatus) {
          await page.waitForFunction(() => {
            const el = document.getElementById('join-count');
            return el && el.getAttribute('data-ready') === '1';
          });
          // A missing, suppressed or small tally must be invisible.
          if (counts[region] >= 20) {
            assert.equal(await page.locator('#join-count').getAttribute('hidden'), null);
            assert.equal(await page.locator('#join-count').innerText(), `${counts[region]} people have joined ${labels[region]} so far`);
          } else {
            assert.equal(await page.locator('#join-count').getAttribute('hidden'), '');
            assert.equal(await page.locator('#join-count').innerText(), '');
          }
        }
        assert.equal((await page.locator('#signup').getAttribute('method')).toLowerCase(), 'post');
        assert.ok(isSignupPost(await page.locator('#signup').getAttribute('action'), region));
        assert.equal(await page.locator('#join-count').getAttribute('data-label'), regionLabels[region]);
        assert.match(await page.locator('script[src*="signup.js"]').getAttribute('src'), /signup\.js\?v=20261230a$/);
        const names = await page.locator('#signup [name]').evaluateAll(els => els.map(el => el.getAttribute('name')).sort());
        assert.deepEqual(names, ['EMAIL', 'ORGANISATION', 'email_address_check', 'locale']);
        assert.equal(await page.locator('label[for="organisation"]').innerText(), 'Your group or organisation (optional)');
        assert.equal(await page.locator('#organisation').getAttribute('required'), null);
        assert.equal(await page.locator('#organisation').getAttribute('maxlength'), '200');
        assert.equal(await page.locator('#email').getAttribute('name'), 'EMAIL');
        assert.equal(await page.locator('input[name="email_address_check"]').count(), 1);
        assert.equal(await page.locator('#signup input[type="checkbox"]').getAttribute('name'), null);
        assert.equal(await page.locator('.hp input').evaluate(el => el.readOnly), true);
        await page.locator('#signup').evaluate((form, url) => { form.action = url; }, mock + '/' + region);
        await page.locator('#email').fill('test@example.invalid');
        await page.locator('input[type=checkbox]').check();
        return { context, page, requests, jsErrors };
      }
      function waitForNativePost(page, region) {
        return page.waitForURL(base + '/' + region + '/thank-you.html', { timeout: 11000 });
      }
      async function errorVisible(page) {
        await page.waitForFunction(() => document.getElementById('form-error').textContent.length > 0);
        assert.equal(await page.locator('button[type=submit]').isEnabled(), true);
        assert.equal(await page.locator('#email').inputValue(), 'test@example.invalid');
        assert.equal(await page.locator('input[type=checkbox]').isChecked(), true);
        assert.equal(await page.locator('#signup').getAttribute('aria-busy'), null);
      }
      const reply = (status, body, type = 'application/json') => route => route.fulfill({ status, contentType: type, body });
      const scenarios = [
        ['HTML success page', reply(200, '<html>Not accepted</html>', 'text/html')],
        ['malformed JSON', reply(200, '{')],
        ['missing success', reply(200, '{"message":"ok"}')],
        ['truthy string success', reply(200, '{"success":"true"}')],
        ['HTTP failure claiming success', reply(500, '{"success":true}')],
        ['explicit rejection', reply(200, '{"success":false,"errors":{"EMAIL":["Please check the address."]}}')],
        ['redirect', route => engineName === 'webkit'
          ? route.abort('failed')
          : route.fulfill({ status: 302, headers: { location: base + '/taranaki/thank-you.html' } })],
        ['network failure', route => route.abort('failed')]
      ];
      for (const region of deepRegions) {
        for (const [label, handler] of scenarios) {
          const { page, context, requests, jsErrors } = await setup(region, handler);
          try {
            await page.locator('button[type=submit]').click();
            if (label === 'explicit rejection') {
              await errorVisible(page);
              assert.equal(new URL(page.url()).pathname, `/${region}/`);
              assert.equal(requests.length, 1);
              assert.equal(requests[0].isAjax, true);
              assert.match(await page.locator('#form-error').innerText(), /Please check the address/);
              assert.doesNotMatch(await page.locator('#form-error').innerText(), /Check your inbox/);
            } else {
              await waitForNativePost(page, region);
              assert.equal(requests.filter(item => item.isAjax).length, 1);
              assert.equal(requests.filter(item => !item.isAjax).length, 1, engineName + ' ' + label + ' native fallback');
            }
            assert.deepEqual(jsErrors, []);
            checks++;
          } finally { await context.close(); }
        }
        {
          const { page, context, requests, jsErrors } = await setup(region, reply(200, '{"success":true}'));
          await page.locator('button[type=submit]').click();
          await page.waitForURL(`${base}/${region}/thank-you.html`);
          assert.equal(requests.length, 1);
          assert.equal(requests[0].isAjax, true);
          assert.equal(requests[0].organisation, null);
          assert.deepEqual(jsErrors, []);
          await context.close(); checks++;
        }
        {
          const { page, context, requests, jsErrors } = await setup(region, reply(200, '{"success":true}'));
          expectedOrganisation = 'Manawatū Club';
          await page.locator('#organisation').fill('Manawatū Club');
          await page.locator('button[type=submit]').click();
          await page.waitForURL(`${base}/${region}/thank-you.html`);
          assert.equal(requests.length, 1);
          assert.equal(requests[0].isAjax, true);
          assert.equal(requests[0].organisation, 'Manawatū Club');
          assert.deepEqual(jsErrors, []);
          await context.close(); checks++;
        }
        {
          const { page, context, requests } = await setup(region, reply(200, '{"success":true}'));
          await page.locator('#organisation').fill('Manawatū Club');
          await page.locator('#organisation').fill('');
          await page.locator('button[type=submit]').click();
          await page.waitForURL(`${base}/${region}/thank-you.html`);
          assert.equal(requests.length, 1);
          assert.equal(requests[0].isAjax, true);
          assert.equal(requests[0].organisation, null);
          await context.close(); checks++;
        }
        {
          const { page, context, requests } = await setup(region, reply(200, '{"success":true}'));
          expectedOrganisation = 'Manawatū Club';
          await page.locator('#organisation').fill('Manawatū Club');
          await page.evaluate(() => {
            window.fetch = function () { return Promise.reject(new TypeError('Load failed')); };
          });
          await page.locator('button[type=submit]').click();
          await waitForNativePost(page, region);
          assert.equal(requests.length, 1, engineName + ' filled organisation uses one native POST');
          assert.equal(requests[0].isAjax, false);
          assert.equal(requests[0].organisation, 'Manawatū Club');
          await context.close(); checks++;
        }
        for (const noAbortController of [false, true]) {
          let release;
          const { page, context, requests } = await setup(region, async route => {
            await new Promise(resolve => { release = resolve; });
            await route.fulfill({ status: 200, contentType: 'application/json', body: '{"success":true}' }).catch(() => {});
          });
          try {
            if (noAbortController) await page.evaluate(() => { window.AbortController = undefined; });
            await page.clock.install();
            await page.locator('button[type=submit]').click();
            await page.waitForFunction(() => document.getElementById('signup').getAttribute('aria-busy') === 'true');
            await page.locator('#signup').evaluate(form => { form.dispatchEvent(new Event('submit', { cancelable: true })); });
            await page.waitForTimeout(50);
            assert.equal(requests.length, 1, 'duplicate submit must not send another request');
            await page.clock.runFor(8001);
            await waitForNativePost(page, region);
            assert.equal(requests.filter(item => item.isAjax).length, 1);
            assert.equal(requests.filter(item => !item.isAjax).length, 1, 'timeout must fall back once, not replay the ajax POST');
          } finally {
            if (release) release();
            await context.close();
          }
          checks++;
        }
        {
          const { page, context, requests } = await setup(region, reply(200, '{"success":true}'));
          await page.evaluate(() => {
            window.fetch = function () { return Promise.reject(new TypeError('Load failed')); };
          });
          await page.locator('button[type=submit]').click();
          await waitForNativePost(page, region);
          assert.equal(requests.length, 1, engineName + ' fetch failure must send one native POST');
          assert.equal(requests[0].isAjax, false);
          assertNative(requests[0]);
          await context.close(); checks++;
        }
        {
          const { page, context, requests } = await setup(region, reply(200, '{"success":true}'));
          await page.locator('input[type=checkbox]').uncheck();
          await page.locator('button[type=submit]').click();
          await page.waitForFunction(() => document.getElementById('form-error').textContent === 'Please tick the box to agree before signing up.');
          assert.equal(await page.evaluate(() => document.activeElement && document.activeElement.type === 'checkbox'), true);
          assert.equal(requests.length, 0);
          await page.locator('input[type=checkbox]').check();
          assert.equal(await page.locator('#form-error').innerText(), '');
          await page.locator('#email').fill('invalid');
          await page.locator('#signup').evaluate(form => form.dispatchEvent(new Event('submit', { cancelable: true })));
          assert.equal(requests.length, 0);
          await context.close(); checks++;
        }
        {
          countsStatus = 500;
          const { page, context, requests, jsErrors } = await setup(region, reply(200, '{"success":true}'));
          countsStatus = 0;
          await page.waitForFunction(() => {
            const el = document.getElementById('join-count');
            return el && el.getAttribute('data-ready') === '1';
          });
          assert.equal(await page.locator('#join-count').getAttribute('hidden'), '');
          assert.equal(await page.locator('#join-count').innerText(), '');
          await page.locator('button[type=submit]').click();
          await page.waitForURL(`${base}/${region}/thank-you.html`);
          assert.equal(requests.length, 1);
          assert.equal(requests[0].isAjax, true);
          assert.deepEqual(jsErrors, []);
          await context.close(); checks++;
        }
      }
      await browser.close();
      browser = null;
      console.log(`PASS signup: ${engineName} at 390px`);
    }

    await runSignup(chromium, 'chromium');
    await runSignup(webkit, 'webkit');

    browser = await launchBrowser(chromium, 'chromium');
    const context = await browser.newContext({ viewport: { width: 320, height: 720 } });
    await context.route('**/*', route => route.request().url().startsWith(base + '/') ? route.continue() : route.abort());
    const page = await context.newPage();
    for (const region of regions) {
      await page.goto(`${base}/share/?r=${region}`);
      assert.equal(await page.locator('#share-url').inputValue(), `https://nzgrants.org/${region}/`);
      assert.equal(await page.locator('#signup').getAttribute('href'), `https://nzgrants.org/${region}/`);
      assert.ok((await page.locator('#email').getAttribute('href')).includes(encodeURIComponent(`https://nzgrants.org/${region}/`)));
      assert.ok((await page.locator('#facebook').getAttribute('href')).includes(encodeURIComponent(`https://nzgrants.org/${region}/`)));
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      checks++;
    }
    for (const region of regions) {
      await page.goto(`${base}/${region}/thank-you.html`);
      assert.match(await page.locator('h1').innerText(), /check your email/i);
      assert.equal(await page.getByRole('link', {name:'check your address and try again'}).getAttribute('href'), '/' + region + '/#signup');
      assert.ok((await page.locator('body').innerText()).includes(`Your weekly emails start after you confirm. Look out for them on ${sendDay[region]}.`));
      assert.doesNotMatch(await page.locator('body').innerText(), /Once you have confirmed your subscription/);
      await page.goto(`${base}/${region}/confirmed.html`);
      assert.equal(await page.locator('h1').innerText(), "You're in!");
      assert.equal(await page.title(), "You're in! | " + regionLabels[region]);
      assert.ok((await page.locator('body').innerText()).includes(`Thanks for confirming. Your first ${regionLabels[region]} email will arrive next ${sendDay[region]} morning`));
      assert.equal(await page.locator('a.share').getAttribute('href'), `https://nzgrants.org/share/?r=${region}`);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      checks++;
    }
    async function waitForTaste() {
      await page.waitForFunction(() => {
        const el = document.getElementById('taste');
        return el && el.getAttribute('data-ready') === '1';
      });
    }
    for (const region of regions) {
      const todayNz = new Date().toLocaleDateString('en-CA', { timeZone: 'Pacific/Auckland' });
      // Dated cards without a printed cut-off last through the NZ closing day.
      const local = new Intl.DateTimeFormat('en-GB', {timeZone:'Pacific/Auckland',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date());
      const taste = JSON.parse(await fs.readFile(path.join(root, 'data', `taste-${region}.json`), 'utf8')).filter(item => {
        if (!item.closes_iso || item.closes_iso > todayNz) return true;
        if (item.closes_iso < todayNz) return false;
        const deadline = /^(\d{1,2})(?:[.:](\d{2}))?\s*(am|pm)/i.exec(item.closes);
        if (!deadline) return !/^midday/i.test(item.closes) || local < '12:00';
        const hour = Number(deadline[1]) % 12 + (deadline[3].toLowerCase() === 'pm' ? 12 : 0);
        return local < String(hour).padStart(2, '0') + ':' + (deadline[2] || '00');
      });
      assert.ok(taste.length > 0, `every item in data/taste-${region}.json has closed; refresh it`);
      // The date is typed twice per item (closes and closes_iso). They must agree.
      for (const item of taste) {
        if (!item.closes_iso) continue;
        const d = new Date(item.closes_iso + 'T12:00:00Z');
        const expected = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getUTCDay()] + ' ' + d.getUTCDate() + ' ' + ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()];
        assert.ok(item.closes.includes(expected), `${region}: "${item.closes}" does not match closes_iso ${item.closes_iso} (${expected})`);
      }
      await page.goto(`${base}/${region}/`);
      await waitForTaste();
      // The page names itself, lists only live neighbours, and links to the front page.
      assert.equal(await page.locator('h1').innerText(), regionLabels[region]);
      assert.equal(await page.locator('.regions a[href="/"]').innerText(), 'All regions');
      for (const href of await page.locator('.regions a').evaluateAll(els => els.map(el => el.getAttribute('href')))) {
        assert.ok(href === '/' || regions.includes(href.replace(/\//g, '')), region + ' links to a region that is not live: ' + href);
      }
      assert.ok(isSignupPost(await page.locator('#signup').getAttribute('action'), region));
      assert.equal(await page.locator('a[href="sample.html"]').innerText(), 'Search a sample email');
      assert.equal(await page.locator('#taste').getAttribute('hidden'), null);
      assert.equal(await page.locator('#taste').isVisible(), true);
      assert.equal(await page.locator('#taste-list p').count(), taste.length);
      for (let i = 0; i < taste.length; i++) {
        const row = page.locator('#taste-list p').nth(i);
        // An earlier action is distinct from the funder's closing date.
        const label = /^(Request form|Submit) by /i.test(taste[i].closes) ? '' : 'Closes ';
        assert.equal(await row.locator('b').innerText(), label + taste[i].closes + ':');
        assert.equal(await row.locator('a').innerText(), taste[i].title);
        assert.equal(await row.locator('a').getAttribute('href'), taste[i].url);
        assert.equal(await row.locator('a').getAttribute('target'), '_blank');
      }
      // Coming back with the Back button (page restored from memory) must not leave the button stuck.
      await page.evaluate(() => {
        const b = document.querySelector('#signup button[type=submit]');
        b.disabled = true; b.textContent = 'Signing you up...';
        document.getElementById('signup').setAttribute('aria-busy', 'true');
        window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
      });
      assert.equal(await page.locator('#signup button[type=submit]').isDisabled(), false);
      assert.equal(await page.locator('#signup button[type=submit]').innerText(), "Sign me up, it's free");
      assert.equal(await page.locator('#signup').getAttribute('aria-busy'), null);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      checks++;
    }
    for (const region of deepRegions) {
      for (const [label, override] of [
        ['missing', { status: 404, type: 'text/plain', body: 'Not found' }],
        ['empty', { status: 200, type: 'application/json; charset=utf-8', body: '[]' }],
        ['invalid', { status: 200, type: 'application/json; charset=utf-8', body: '{' }]
      ]) {
        tasteOverride = override;
        await page.goto(`${base}/${region}/`);
        await waitForTaste();
        assert.equal(await page.locator('#taste').isVisible(), false, region + ' taste should hide on ' + label);
        assert.equal(await page.locator('#taste').getAttribute('hidden'), '');
        assert.equal(await page.locator('#taste-list p').count(), 0);
        checks++;
      }
      tasteOverride = {
        status: 200,
        type: 'application/json; charset=utf-8',
        body: JSON.stringify([
          { title: '<img src=x onerror=alert(1)>Unsafe', closes: 'Mon 30 Nov', url: 'https://example.org/official' },
          { title: 'Skip me', closes: 'Tue 1 Dec', url: 'javascript:alert(1)' },
          { title: 'Also skip', closes: 'Wed 2 Dec', url: 'http://example.org/insecure' },
          { title: 'Closed already', closes: 'Mon 5 Jan 2026', closes_iso: '2026-01-05', url: 'https://example.org/closed' }
        ])
      };
      await page.goto(`${base}/${region}/`);
      await waitForTaste();
      assert.equal(await page.locator('#taste').isVisible(), true);
      assert.equal(await page.locator('#taste-list p').count(), 1);
      assert.equal(await page.locator('#taste-list a').innerText(), '<img src=x onerror=alert(1)>Unsafe');
      assert.equal(await page.locator('#taste-list img').count(), 0);
      assert.equal(await page.locator('#taste-list script').count(), 0);
      assert.equal(await page.locator('#taste-list a').getAttribute('href'), 'https://example.org/official');
      checks++;
      tasteOverride = null;
    }
    for (const region of regions) {
      await page.goto(`${base}/${region}/sample.html`);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      assert.match(await page.locator('[data-unsubscribe-request]').getAttribute('href'), /^mailto:nzfundinglist@gmail.com\?subject=UNSUBSCRIBE/);
      assert.equal(await page.getByRole('heading', { name: 'Tip of the week' }).count(), 1);
      // The website-only banner and sign-up button, each inside sample-only markers so they never reach an email.
      const sampleHtml = await fs.readFile(path.join(root, region, 'sample.html'), 'utf8');
      assert.equal((sampleHtml.match(/<!--sample-only-->[\s\S]*?<!--\/sample-only-->/g) || []).length, 2);
      assert.equal(await page.locator('.sp a').getAttribute('href'), './');
      assert.equal(await page.locator('.cta a').getAttribute('href'), './');
      assert.equal(await page.locator('.cta a').innerText(), `Sign up for the free ${sendDay[region]} email`);
      assert.equal(await page.locator('.h h1').innerText(), regionLabels[region]);
      assert.doesNotMatch(sampleHtml, /\[EDITOR|DRAFT|[\u2013\u2014]/);
      checks++;
    }
    // The front page lists every live region once, and nothing else.
    await page.goto(base + '/');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.deepEqual((await page.locator('.pick a').evaluateAll(els => els.map(el => el.getAttribute('href')))).sort(), regions.map(slug => `/${slug}/`).sort());
    for (const region of regions) assert.equal(await page.locator(`.pick a[href="/${region}/"] b`).innerText(), editions[region].name);
    checks++;
    for (const [oldPath, target] of [['/sample.html', '/taranaki/sample.html'], ['/thank-you.html', '/taranaki/thank-you.html']]) {
      await page.goto(base + oldPath + '?source=old#keep');
      await page.waitForURL(base + target + '?source=old#keep'); checks++;
    }
    await page.goto(base + '/advertising/');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.match(await page.locator('header').innerText(), /Ads have not started yet/);
    for (const region of regions) assert.equal(await page.locator(`.regions a[href="/${region}/"]`).count(), 1);
    assert.equal(await page.locator('.regions a[href="/"]').count(), 1);
    checks++;
    await fs.mkdir(path.join(root, '_qa-output'), { recursive: true });
    await page.goto(base + '/manawatu/');
    await page.screenshot({ path: path.join(root, '_qa-output', 'manawatu-phone.png'), fullPage: true });
    await context.close();
    console.log(`PASS: ${checks} browser scenarios; external requests intercepted, no live signup or email.`);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => redirector.close(resolve));
    await new Promise(resolve => server.close(resolve));
  }
})().catch(err => { console.error(err); process.exitCode = 1; });
