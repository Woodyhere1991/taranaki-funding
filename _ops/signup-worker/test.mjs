// Tests for the sign-up helper. Brevo is pretend: nothing leaves this computer and no email is sent.
//
//   node _ops/signup-worker/test.mjs

import assert from 'node:assert/strict';
import { makeWorker } from './src/index.js';

const regions = { kapiti: { name: 'Kāpiti Funding', listId: 12, templateId: 50 } };
const worker = makeWorker(regions);
const URL_BASE = 'https://nzgrants-signup.example.workers.dev';
const SITE = 'https://nzgrants.org';

let calls = [];
let brevoAnswer = () => new Response('{}', { status: 201 });
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, options) => {
  calls.push({ url: String(url), options, body: JSON.parse(options.body) });
  return brevoAnswer();
};

const post = (path, fields, { origin = SITE, env = { BREVO_API_KEY: 'test-key' }, headers = {} } = {}) => {
  const h = { 'Content-Type': 'application/x-www-form-urlencoded', ...headers };
  if (origin) h.Origin = origin;
  return worker.fetch(new Request(URL_BASE + path, { method: 'POST', headers: h, body: new URLSearchParams(fields) }), env);
};
const good = { EMAIL: 'secretary@exampleclub.org.nz', email_address_check: '', locale: 'en' };

let passed = 0;
const test = async (name, fn) => {
  calls = [];
  brevoAnswer = () => new Response('{}', { status: 201 });
  try { await fn(); passed++; console.log('PASS ' + name); } catch (err) { console.log('FAIL ' + name + '\n  ' + err.message); process.exitCode = 1; }
};

await test('a good sign-up from signup.js asks Brevo for the right list, template and confirmed page', async () => {
  const res = await post('/kapiti?isAjax=1', { ...good, ORGANISATION: '  Ōtaki   Surf Club ' }, { headers: { Accept: 'application/json' } });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { success: true });
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), SITE);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.brevo.com/v3/contacts/doubleOptinConfirmation');
  assert.equal(calls[0].options.headers['api-key'], 'test-key');
  assert.deepEqual(calls[0].body, {
    email: 'secretary@exampleclub.org.nz',
    attributes: { REGION: 'kapiti', ORGANISATION: 'Ōtaki Surf Club' },
    includeListIds: [12],
    templateId: 50,
    redirectionUrl: 'https://nzgrants.org/kapiti/confirmed.html',
  });
});

await test('a blank organisation is left out', async () => {
  await post('/kapiti?isAjax=1', good);
  assert.deepEqual(calls[0].body.attributes, { REGION: 'kapiti' });
});

await test('a plain form post is sent on to the thank-you page', async () => {
  const res = await post('/kapiti', good);
  assert.equal(res.status, 303);
  assert.equal(res.headers.get('Location'), 'https://nzgrants.org/kapiti/thank-you.html');
  assert.equal(calls.length, 1);
});

await test('the hidden trap field: looks like success, Brevo is never called', async () => {
  const res = await post('/kapiti?isAjax=1', { ...good, email_address_check: 'bot@spam.example' });
  assert.deepEqual(await res.json(), { success: true });
  assert.equal(calls.length, 0);
});

await test('a bad email address is refused without calling Brevo', async () => {
  for (const EMAIL of ['', 'nope', 'a@b', 'two words@club.nz', 'x@club.nz\r\nBcc: other@club.nz', 'a'.repeat(250) + '@club.nz']) {
    const res = await post('/kapiti?isAjax=1', { ...good, EMAIL });
    assert.equal(res.status, 400, EMAIL);
    const data = await res.json();
    assert.equal(data.success, false);
    assert.ok(data.errors.EMAIL);
  }
  assert.equal(calls.length, 0);
});

await test('a post from another website is refused', async () => {
  for (const origin of ['https://evil.example', 'https://nzgrants.org.evil.example', 'null']) {
    const res = await post('/kapiti?isAjax=1', good, { origin });
    assert.equal(res.status, 403, origin);
  }
  const none = await post('/kapiti?isAjax=1', good, { origin: null });
  assert.equal(none.status, 403);
  const referer = await post('/kapiti?isAjax=1', good, { origin: null, headers: { Referer: 'https://nzgrants.org/kapiti/' } });
  assert.equal(referer.status, 200);
  assert.equal(calls.length, 1);
});

await test('an unknown region is refused', async () => {
  for (const path of ['/nowhere?isAjax=1', '/constructor?isAjax=1', '/__proto__?isAjax=1', '/?isAjax=1', '/kapiti/extra?isAjax=1']) {
    const res = await post(path, good);
    assert.equal(res.status, 404, path);
    assert.equal((await res.json()).success, false);
  }
  assert.equal(calls.length, 0);
});

await test('no Brevo key yet: a clear "not open yet" answer, Brevo is never called', async () => {
  const res = await post('/kapiti?isAjax=1', good, { env: {} });
  assert.equal(res.status, 503);
  const data = await res.json();
  assert.equal(data.success, false);
  assert.match(data.errors.form, /not open yet/);
  assert.equal(calls.length, 0);
});

await test('signing up twice gets the same answer as a new reader', async () => {
  brevoAnswer = () => new Response(JSON.stringify({ code: 'duplicate_request', message: 'x' }), { status: 400 });
  const res = await post('/kapiti?isAjax=1', good);
  assert.deepEqual(await res.json(), { success: true });
});

await test('Brevo refusing or being down gives a plain message, never Brevo\'s own words or the key', async () => {
  brevoAnswer = () => new Response(JSON.stringify({ code: 'unauthorized', message: 'Key test-key not found' }), { status: 401 });
  const a = await post('/kapiti?isAjax=1', good);
  assert.equal(a.status, 502);
  const text = JSON.stringify(await a.json());
  assert.ok(!text.includes('test-key') && !text.includes('not found'));
  brevoAnswer = () => { throw new Error('network down'); };
  const b = await post('/kapiti?isAjax=1', good);
  assert.equal(b.status, 502);
  brevoAnswer = () => new Response(JSON.stringify({ code: 'invalid_parameter', message: 'Invalid email' }), { status: 400 });
  const c = await post('/kapiti?isAjax=1', good);
  assert.equal(c.status, 400);
  assert.ok((await c.json()).errors.EMAIL);
});

await test('a failed plain form post gets a small page with a way back, and the message is escaped', async () => {
  const res = await post('/kapiti', { ...good, EMAIL: 'nope' });
  assert.equal(res.status, 400);
  const html = await res.text();
  assert.match(res.headers.get('Content-Type'), /text\/html/);
  assert.ok(html.includes('https://nzgrants.org/kapiti/'));
  assert.ok(!/[–—]/.test(html));
});

await test('too many tries: told to wait, Brevo is never called', async () => {
  const env = { BREVO_API_KEY: 'test-key', LIMIT_PER_VISITOR: { limit: async () => ({ success: false }) } };
  const res = await post('/kapiti?isAjax=1', good, { env });
  assert.equal(res.status, 429);
  assert.equal(calls.length, 0);
  const broken = { BREVO_API_KEY: 'test-key', LIMIT_ALL: { limit: async () => { throw new Error('limiter down'); } } };
  const ok = await post('/kapiti?isAjax=1', good, { env: broken });
  assert.equal(ok.status, 200);
});

await test('health says whether the key is set, and never shows it', async () => {
  const res = await worker.fetch(new Request(URL_BASE + '/health'), { BREVO_API_KEY: 'test-key' });
  const text = await res.text();
  assert.deepEqual(JSON.parse(text), { ok: true, keySet: true, regions: ['kapiti'] });
  assert.ok(!text.includes('test-key'));
  const off = await worker.fetch(new Request(URL_BASE + '/health'), {});
  assert.equal((await off.json()).keySet, false);
});

await test('other requests: preflight is answered, a browser visit goes to the site, odd methods are refused', async () => {
  const pre = await worker.fetch(new Request(URL_BASE + '/kapiti', { method: 'OPTIONS', headers: { Origin: SITE } }), {});
  assert.equal(pre.status, 204);
  const get = await worker.fetch(new Request(URL_BASE + '/kapiti'), {});
  assert.equal(get.status, 302);
  assert.equal(get.headers.get('Location'), 'https://nzgrants.org/');
  const del = await worker.fetch(new Request(URL_BASE + '/kapiti', { method: 'DELETE' }), {});
  assert.equal(del.status, 405);
});

globalThis.fetch = realFetch;
console.log(process.exitCode ? '\nSOME TESTS FAILED' : `\nPASS: ${passed} sign-up helper tests. Brevo was pretend, no email was sent.`);
