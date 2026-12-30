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
const settings={BREVO_API_KEY:'test-key',TURNSTILE_SECRET:'fake-only'};
const verified={success:true,hostname:'nzgrants.org',action:'join-kapiti'};
let verifications=[],result=verified;
let verification=()=>Response.json(result);
import routes from './src/regions.json' with { type:'json' };
globalThis.fetch = async (url, options) => {
  assert.equal(options.redirect,'manual','Worker compatibility requires manual redirect handling');
  if (String(url)==='https://challenges.cloudflare.com/turnstile/v0/siteverify') {
    verifications.push(Object.fromEntries(options.body));
    return verification();
  }
  calls.push({ url: String(url), options, body: JSON.parse(options.body) });
  return brevoAnswer();
};

const post = (path, fields, { origin = SITE, env = settings, headers = {} } = {}) => {
  const h = { 'Content-Type': 'application/x-www-form-urlencoded', ...headers };
  if (origin) h.Origin = origin;
  return worker.fetch(new Request(URL_BASE + path, { method: 'POST', headers: h, body: new URLSearchParams(fields) }), env);
};
const good = { EMAIL: 'secretary@exampleclub.org.nz', email_address_check: '', locale: 'en', consent:'yes', 'cf-turnstile-response':'test-response' };

let passed = 0;
const test = async (name, fn) => {
  calls = [];
  verifications=[];
  result=verified;
  verification=()=>Response.json(result);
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

await test('the hidden trap field: shows a recoverable error, Brevo is never called', async () => {
  const res = await post('/kapiti?isAjax=1', { ...good, email_address_check: 'bot@spam.example' });
  assert.equal(res.status,422);
  assert.equal((await res.json()).success,false);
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
  const env = { ...settings, LIMIT_PER_VISITOR: { limit: async () => ({ success: false }) } };
  const res = await post('/kapiti?isAjax=1', good, { env });
  assert.equal(res.status, 429);
  assert.equal(calls.length, 0);
  const broken = { ...settings, LIMIT_ALL: { limit: async () => { throw new Error('limiter down'); } } };
  const ok = await post('/kapiti?isAjax=1', good, { env: broken });
  assert.equal(ok.status, 200);
});

await test('health says whether the key is set, and never shows it', async () => {
  const bound={...settings};
  for(const name of ['LIMIT_PER_VISITOR','LIMIT_ALL','LIMIT_ALL_REGIONS','LIMIT_ADDRESS','LIMIT_MAILBOX']) bound[name]={limit:async()=>({success:true})};
  const res = await worker.fetch(new Request(URL_BASE + '/health'), bound);
  const text = await res.text();
  assert.deepEqual(JSON.parse(text), { ok: true, keySet: true, protectedForms: true, limits:true, regions: ['kapiti'] });
  assert.ok(!text.includes('test-key')&&!text.includes('fake-only'));
  assert.equal((await (await worker.fetch(new Request(URL_BASE+'/health'),settings)).json()).ok,false);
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

await test('missing verification, consent, duplicates and invalid input cannot start delivery', async () => {
  for (const [field, value, status] of [
    ['cf-turnstile-response', '', 403], ['cf-turnstile-response', 'x'.repeat(2049),403],
    ['cf-turnstile-response','not a token',403], ['consent', '',400], ['consent','no',400],
    ['EMAIL','a..b@club.nz',400], ['EMAIL','person@-group.nz',400], ['EMAIL','a@club.nz\n',400],
    ['ORGANISATION','x'.repeat(8300),400]
  ]) {
    const r = await post('/kapiti?isAjax=1', { ...good, [field]: value });
    assert.equal(r.status, status, field);
    assert.equal((await r.json()).success, false);
  }
  for (const field of Object.keys(good)) {
    const fields = new URLSearchParams(good);
    fields.append(field, 'extra');
    assert.equal((await post('/kapiti',fields)).status,400);
  }
  assert.equal((await post('/kapiti',good,{ headers: { 'Content-Type':'text/plain' }})).status,400);
  assert.equal((await post('/kapiti', { ...good, 'cf-turnstile-response':'' })).status,403);
  assert.equal(calls.length,0);
  assert.equal(verifications.length,0);
});

await test('a response must be valid, on our own site and for the right region', async () => {
  for (const bad of [
    { success:false, 'error-codes':['timeout-or-duplicate'] },
    { success:'true' }, { hostname:'another.example' }, { hostname:undefined },
    { action:'join-manawatu' }, { action:undefined }
  ]) {
    result = { ...verified, ...bad };
    for (const url of ['/kapiti', '/kapiti?isAjax=1']) {
      const r = await post(url,good);
      assert.equal(r.status,403);
      assert.equal(r.headers.get('Location'),null);
    }
  }
  assert.equal(calls.length,0);
});

await test('verification outage or missing configuration never falls through to Brevo', async () => {
  assert.equal((await post('/kapiti',good,{env:{BREVO_API_KEY:'test-key'}})).status,503);
  for (const outcome of [()=>{throw Error('offline')},()=>new Response('invalid'),()=>new Response('{}',{status:503}),
    ()=>Response.json({success:false,'error-codes':['invalid-input-secret']})]) {
    verification = outcome;
    const res=await post('/kapiti?isAjax=1',good);
    assert.equal(res.status,503);
    assert.equal((await res.json()).success,false);
  }
  assert.equal(calls.length,0);
});

await test('regional limits use opaque mailbox keys and apply only after a valid check', async () => {
  let buckets=[];
  const env={...settings,LIMIT_ADDRESS:{limit:async ({key})=>{buckets.push(key);return {success:buckets.length===1}}}};
  result={success:false};
  assert.equal((await post('/kapiti',good,{env})).status,403);
  assert.equal(buckets.length,0);
  result=verified;
  assert.equal((await post('/kapiti',good,{env})).status,303);
  assert.equal((await post('/kapiti?isAjax=1',{...good,EMAIL:good.EMAIL.toUpperCase()},{env})).status,429);
  assert.equal(buckets.length,2);
  assert.equal(buckets[0],buckets[1]);
  assert.match(buckets[0],/^kapiti:[0-9a-f]{64}$/);
  assert.equal(calls.length,1);
  assert.ok(!JSON.stringify(calls[0].body).includes('test-response'));
  for (const limiter of ['LIMIT_ALL_REGIONS','LIMIT_MAILBOX','LIMIT_ALL']) {
    const deny={...settings,[limiter]:{limit:async()=>({success:false})}};
    assert.equal((await post('/kapiti?isAjax=1',good,{env:deny})).status,429);
    assert.equal(calls.length,1);
  }
});

await test('each region checks its own action then sends to exactly its own list and template', async () => {
  const production=makeWorker(routes);
  const seen=new Set(),templates=new Set();
  assert.equal(Object.keys(routes).length,23);
  for(const [slug,r] of Object.entries(routes)) {
    result={...verified,action:'join-'+slug};
    const req=new Request(URL_BASE+'/'+slug+'?isAjax=1',{method:'POST',headers:{Origin:SITE,'CF-Connecting-IP':'192.0.2.1'},body:new URLSearchParams(good)});
    const reply=await production.fetch(req,settings);
    assert.equal(reply.status,200,slug);
    assert.deepEqual(calls.at(-1).body.includeListIds,[r.listId]);
    assert.equal(calls.at(-1).body.templateId,r.templateId);
    assert.equal(calls.at(-1).body.redirectionUrl,SITE+'/'+slug+'/confirmed.html');
    assert.equal(calls.at(-1).body.attributes.REGION,slug);
    assert.deepEqual(verifications.at(-1),{secret:'fake-only',response:'test-response',remoteip:'192.0.2.1'});
    assert.ok(!seen.has(r.listId)&&!templates.has(r.templateId));
    seen.add(r.listId);templates.add(r.templateId);
  }
  for (const [slug,expected] of Object.entries({taranaki:[4,5],whanganui:[5,6],manawatu:[6,7],horowhenua:[9,42]})) {
    assert.deepEqual([routes[slug].listId,routes[slug].templateId],expected);
  }
  assert.equal(calls.length,23);
  assert.equal(verifications.length,23);
});

await test('common domain slips stop before verification or delivery and require an explicit choice', async () => {
  const typo = 'Fictional+committee@Gmail.ORG';
  for (const [path, checked] of [['/kapiti', ''], ['/kapiti?isAjax=1','gmail.com'], ['/kapiti?isAjax=1', 'gmail.con']]) {
    const reply=await post(path,{...good,EMAIL:typo,checked_domain:checked});
    assert.equal(reply.status,400);
    const message=await reply.text();
    assert.match(message, /Did you mean @gmail.com/);
    assert(!message.includes('Fictional'));
  }
  const fields=new URLSearchParams({...good,EMAIL:typo,checked_domain:'gmail.org'});
  fields.append('checked_domain','gmail.org');
  assert.equal((await post('/kapiti', fields)).status,400);
  assert.equal(calls.length,0);
  assert.equal(verifications.length,0);
  const accepted=await post('/kapiti?isAjax=1',{...good,EMAIL:typo,checked_domain:'gmail.org'});
  assert.equal(accepted.status,200);
  assert.equal(calls.length,1);
  assert.equal(verifications.length,1);
  assert.equal(calls[0].body.email,typo);
  assert(!JSON.stringify(calls[0].body).includes('checked_domain'));
});
await test('confirmed spelling is still subject to consent and spam checks',async()=>{
  const q={...good,EMAIL:'not-a-user@gmial.com',checked_domain:'gmial.com'};
  assert.equal((await post('/kapiti',{...q,consent:''})).status,400);
  assert.equal((await post('/kapiti',{...q,'cf-turnstile-response':''})).status,403);
  assert.equal(calls.length,0);
  for (const domain of ['gmail.com','club.gmail.org','example.org.nz','outlook.com']) {
    const address='test+'+domain.split('.')[0]+'@'+domain;
    const res=await post('/kapiti?isAjax=1',{...good,EMAIL:address});
    assert.equal(res.status,200);
    assert.equal(calls.at(-1).body.email,address);
  }
});

globalThis.fetch = realFetch;
console.log(process.exitCode ? '\nSOME TESTS FAILED' : `\nPASS: ${passed} sign-up helper tests. Brevo was pretend, no email was sent.`);
