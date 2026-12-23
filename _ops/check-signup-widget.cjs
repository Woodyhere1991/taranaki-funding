// Localhost only. Use the documented test widget, never the private keys.
// https://developers.cloudflare.com/turnstile/troubleshooting/testing/
// No connection to the public signup service, subscriber data or email provider.
const fs = require('node:fs'),
  p = require('node:path'),
  http = require('node:http'),
  assert = require('node:assert/strict'),
  { chromium, webkit } = require('playwright');
const root = p.resolve(__dirname, '..'),
  contents = (file) => fs.readFileSync(p.join(root, file), 'utf8'),
  pageHTML = contents('manawatu/index.html'),
  source = contents('signup.js');
const keys = { ok: '1x00000000000000000000AA', fail: '2x00000000000000000000AB' };
const observed = [];
let origin,
  mode = 'ok',
  browser;
const server = http.createServer((req, res) => {
  const name = new URL(req.url, origin).pathname;
  if (name === '/manawatu/' && req.method === 'GET') {
    const copy = pageHTML
      .replace(/data-sitekey="[^"]+"/, 'data-sitekey="' + keys[mode] + '"')
      .replace(/action="https:[^"]+"/, 'action="' + origin + '/verify-only"');
    if (!copy.includes(keys[mode]) || copy.includes('nzgrants-signup.nakiwreckremoval'))
      return res.writeHead(400).end();
    return res.writeHead(200, { 'content-type': 'text/html;charset=utf-8' }).end(copy);
  }
  if (name === '/signup.js') return res.writeHead(200, { 'content-type': 'text/javascript' }).end(source);
  if (name === '/grants.css')
    return res.writeHead(200, { 'content-type': 'text/css' }).end(contents('grants.css'));
  if (name === '/verify-only' && req.method === 'POST') {
    let b = '';
    req.on('data', (s) => (b += s));
    req.on('end', () => {
      const params = new URLSearchParams(b);
      observed.push({
        consent: params.get('consent'),
        tokens: params.getAll('cf-turnstile-response').length,
        hasToken: !!params.get('cf-turnstile-response'),
      });
      res.writeHead(200, { 'content-type': 'application/json' }).end('{"success":true}');
    });
    return;
  }
  if (name === '/manawatu/thank-you.html')
    return res.writeHead(200, { 'content-type': 'text/html' }).end('Fixture complete');
  if (name.endsWith('.json')) return res.writeHead(200, { 'content-type': 'application/json' }).end('{}');
  res.writeHead(404).end();
});
(async () => {
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  origin = 'http://127.0.0.1:' + server.address().port;
  for (const eng of [chromium, webkit]) {
    browser = await eng.launch();
    try {
      for (mode of ['ok', 'fail']) {
        let count = observed.length,
          errors = [];
        let tab = await browser.newPage({ viewport: { width: mode === 'ok' ? 320 : 400, height: 800 } });
        await tab.route('**/*', (route) => {
          const url = new URL(route.request().url());
          if (url.origin === origin || url.origin === 'https://challenges.cloudflare.com')
            return route.continue();
          if (url.hostname === 'nzgrants-counts.nakiwreckremoval.workers.dev')
            return route.fulfill({ json: {} });
          return route.abort();
        });
        tab.on('console', (m) => {
          if (m.text().includes('[Cloudflare')) errors.push(m.text().slice(0, 168));
        });
        tab.on('pageerror', (e) => errors.push(e.message.slice(0, 110)));
        await tab.goto(origin + '/manawatu/');
        await tab.fill('#email', 'reader@example.invalid');
        await tab.check('.cb input');
        await tab.click('button[type=submit]');
        await tab.waitForFunction(
          () =>
            location.pathname.endsWith('thank-you.html') || document.getElementById('form-error')?.innerText,
          null,
          { timeout: 36000 },
        );
        let success = tab.url().endsWith('thank-you.html');
        console.log(
          eng.name(),
          mode,
          success ? 'test server accepted' : 'recoverable message',
          errors.slice(-2),
        );
        if (mode === 'ok') {
          assert(success);
          assert.equal(observed.length, count + 1);
          assert.deepEqual(observed.at(-1), { consent: 'yes', tokens: 1, hasToken: true });
        } else {
          assert(!success);
          assert.equal(observed.length, count);
          assert(await tab.isEnabled('button[type=submit]'));
          assert(await tab.isEditable('#email'));
        }
        await tab.close();
      }
    } finally {
      await browser.close();
    }
  }
})()
  .catch((e) => {
    console.error(e.message.slice(0, 170));
    process.exitCode = 1;
  })
  .finally(() => server.close());
