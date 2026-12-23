// Local Cloudflare workerd test, no network allowed outside this process.
const { Miniflare, convertV4MiniflareOptions } = require('miniflare'),
  assert = require('node:assert/strict'),
  path = require('path'),
  fs = require('fs');
const dir = __dirname,
  config = fs.readFileSync(path.join(dir, 'wrangler.toml'), 'utf8');
const ratelimits = Object.fromEntries(
  Array.from(
    config.matchAll(
      /name = "(LIMIT_[A-Z_]+)"\s+namespace_id = "(\d+)"\s+\[ratelimits.simple\]\s+limit = (\d+)\s+period = (\d+)/g,
    ),
    ([, key, namespace_id, l, p]) => [key, { namespace_id, simple: { limit: +l, period: +p } }],
  ),
);
assert.equal(Object.keys(ratelimits).length, 5);
const regions = JSON.parse(fs.readFileSync(path.join(dir, 'src/regions.json'), 'utf8')),
  all = Object.keys(regions);
let sent = 0,
  verified = 0,
  slug = 'manawatu',
  verifyStatus = 200,
  brevoStatus = 201,
  fail = [];
const handler = async (request) => {
  try {
    const u = new URL(request.url);
    assert.equal(request.method, 'POST');
    if (u.href === 'https://challenges.cloudflare.com/turnstile/v0/siteverify') {
      verified++;
      const form = await request.formData();
      assert.equal(form.get('secret'), 'offline');
      assert(!form.has('EMAIL'));
      assert(!form.has('ORGANISATION'));
      return Response.json(
        {
          success: form.get('response') === 'test-verified',
          hostname: 'nzgrants.org',
          action: 'join-' + slug,
        },
        { status: verifyStatus },
      );
    }
    assert.equal(u.href, 'https://api.brevo.com/v3/contacts/doubleOptinConfirmation');
    const d = await request.json();
    assert.deepEqual(d.includeListIds, [regions[slug].listId]);
    assert.equal(d.templateId, regions[slug].templateId);
    assert.equal(d.redirectionUrl, 'https://nzgrants.org/' + slug + '/confirmed.html');
    assert.equal(d.attributes.REGION, slug);
    assert.equal(request.headers.get('api-key'), 'fake');
    sent++;
    return Response.json({}, { status: brevoStatus });
  } catch (e) {
    fail.push(e.message.slice(0, 150));
    return new Response('fixture error', { status: 500 });
  }
};
const mf = new Miniflare(
  convertV4MiniflareOptions({
    host: '127.0.0.1',
    cf: false,
    port: 0,
    workers: [
      {
        name: 'test-signup',
        compatibilityDate: config.match(/compatibility_date = "([^"]+)"/)[1],
        modules: true,
        script: fs
          .readFileSync(path.join(dir, 'src/index.js'), 'utf8')
          .replace(/import liveRegions from [^;]+;/, 'const liveRegions=' + JSON.stringify(regions) + ';'),
        bindings: { BREVO_API_KEY: 'fake', TURNSTILE_SECRET: 'offline' },
        ratelimits,
        outboundService: handler,
      },
    ],
  }),
);
const request = (ip, fields = {}) =>
  mf.dispatchFetch('https://local.example/' + slug + '?isAjax=1', {
    method: 'POST',
    headers: { Origin: 'https://nzgrants.org', 'CF-Connecting-IP': '192.0.2.' + ip },
    body: new URLSearchParams({
      EMAIL: 'test-' + slug + '@example.invalid',
      consent: 'yes',
      'cf-turnstile-response': 'test-verified',
      ...fields,
    }),
  });
(async () => {
  const h = await (await mf.dispatchFetch('https://local.example/health')).json();
  assert.equal(h.regions.length, 23);
  assert.equal(h.ok, true);
  assert.equal((await request(1, { 'cf-turnstile-response': '' })).status, 403);
  assert.equal((await request(1, { 'cf-turnstile-response': 'bad' })).status, 403);
  assert.equal(sent, 0);
  assert.equal(verified, 1);
  let step = 2;
  for (slug of all) {
    const out = await request(step++);
    assert.equal(out.status, 200, slug + ' ' + JSON.stringify(fail));
    assert.equal((await out.json()).success, true);
  }
  assert.equal(sent, 23);
  assert.equal(verified, 24);
  assert.deepEqual(fail, []);
  slug = 'manawatu';
  const repeated = await request(67);
  assert.equal(repeated.status, 429);
  assert.equal(sent, 23);
  verifyStatus = 302;
  assert.equal((await request(80, { EMAIL: 'other@example.invalid' })).status, 503);
  assert.equal(sent, 23);
  verifyStatus = 200;
  brevoStatus = 302;
  assert.equal((await request(81, { EMAIL: 'reader@example.invalid' })).status, 502);
  assert.equal(sent, 24);
  assert.deepEqual(fail, []);
  console.log(
    'PASS workerd using wrangler.toml. 23 unique DOI routes, invalid/absent token handling, per-address throttling and both provider redirects. No live mail.',
  );
})()
  .catch((e) => {
    console.error(e.stack?.slice(0, 750), fail);
    process.exitCode = 1;
  })
  .finally(() => mf.dispose());
