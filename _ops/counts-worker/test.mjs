// No network. All Brevo responses, contact records and caches are local fixtures.
import assert from 'node:assert/strict';
import regions from '../signup-worker/src/regions.json' with { type: 'json' };

const base = 'https://counts.example.invalid/';
const env = { BREVO_API_KEY: 'test-only' };
const endpoint = 'https://api.brevo.com/v3/contacts/lists';
const ids = Object.values(regions).map(r => r.listId);
assert.equal(ids.length, 23);
assert.equal(new Set(ids).size, 23);
assert(!ids.includes(8), 'Test copies must never be counted');
let clock = 1730000000000;
const now = Date.now;
const actualFetch = globalThis.fetch;
Date.now = () => clock;
let worker;
let freshId = 0;
let cached;
let calls;
let handler;
const fail = [];
const callsFor = (key) => calls.filter(url => url.pathname.endsWith('/' + key + '/contacts'));
const contact = (n, patch = {}) => ({
  email: 'reader' + n + '@unit.invalid',
  emailBlacklisted: false,
  ...patch,
});
const people = (n) => Array.from({ length: n }, (_, i) => contact(i));
const allLists = (sizes = {}) => ids.map(id => ({ id, uniqueSubscribers: sizes[id] ?? 0, totalSubscribers: 0 }));
const reply = (o) => Response.json(o);

globalThis.fetch = async (raw, options) => {
  try {
    const url = new URL(raw);
    assert.equal(url.origin, 'https://api.brevo.com');
    assert(url.pathname === '/v3/contacts/lists' || ids.some(id => url.pathname === '/v3/contacts/lists/' + id + '/contacts'));
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect, 'manual');
    assert.equal(options.headers['api-key'], env.BREVO_API_KEY);
    assert(!raw.includes('@'));
    calls.push(url);
    return handler(url);
  } catch (error) {
    fail.push(error.message);
    throw error;
  }
};

function initCache() {
  globalThis.caches = { default: {
    async match(key) { if (key === cached?.key) return Response.json(cached.data); },
    async put(key, response) {
      const data = await response.json();
      cached = { key, data, cacheControl: response.headers.get('Cache-Control') };
    },
  } };
}

async function fresh(reset = true) {
  if (reset) {
    cached = undefined;
    calls = [];
    initCache();
  }
  worker = (await import('./worker.mjs?instance=' + ++freshId)).default;
}
const request = (method = 'GET', path = '', bindings = env) =>
  worker.fetch(new Request(base + path, { method }), bindings);

function serve(lists, contacts) {
  return url => {
    const limit = +url.searchParams.get('limit');
    const offset = +url.searchParams.get('offset');
    const list = url.href.startsWith(endpoint + '?');
    const id = list ? 0 : Number(url.pathname.split('/').at(-2));
    assert.equal(limit, list ? 50 : 500);
    const rows = list ? lists : contacts[id];
    return reply({ [list ? 'lists' : 'contacts']: rows.slice(offset, offset + limit), count: rows.length });
  };
}

try {
  await fresh();
  assert.equal((await request('OPTIONS')).status, 204);
  assert.equal((await request('POST')).status, 405);
  assert.equal((await request('GET', 'other')).status, 404);
  assert.equal((await request('GET', '', {})).status, 503);
  assert.equal(calls.length, 0);
  const mixed = people(20).concat([
    contact(20, { email: ' READER0@UNIT.INVALID ' }),
    contact(21, { email: 'admin+qa-a@unit.invalid' }),
    contact(22, { email: 'nzfundinglist+sample@unit.invalid' }),
    contact(23, { email: 'fixture@example.com' }),
    contact(24, { emailBlacklisted: true }),
    contact(25, { listUnsubscribed: [4, '15'] }),
    contact(26, { listIds: [22] }),
    contact(27, { email: '' }),
    contact(28, { listUnsubscribed: [11], listIds: [4, 15] }),
  ]);
  handler = serve(
    allLists({ 4: 21, 5: 19, 6: 500, 9: 20, 15: mixed.length, 28: 501 }).concat({ id: 8, uniqueSubscribers: 999 }),
    { 4: people(21), 6: people(500), 9: people(19).concat(contact(19, { emailBlacklisted: true })),
      15: mixed, 28: people(501) },
  );
  const result = await request();
  assert.equal(result.status, 200);
  assert.equal(result.headers.get('Access-Control-Allow-Origin'), 'https://nzgrants.org');
  const output = await result.json();
  assert.equal(Object.keys(output).length, 23);
  for (const key of Object.keys(regions)) {
    assert.equal(output[key], ({ taranaki: 21, manawatu: 500, 'hawkes-bay': 21, southland: 501 })[key] ?? null, key);
  }
  assert.equal(callsFor(5).length, 0);
  assert.equal(callsFor(28).length, 2);
  assert.equal(callsFor(6).length, 1);
  assert.equal(calls.length, 7);
  assert.equal(cached.cacheControl, 'public, max-age=600');
  assert.deepEqual(cached.data.counts, output);
  assert(!/unit\.invalid|test-only|reader|@|listId/.test(JSON.stringify(cached)));
  const head = await request('HEAD');
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
  clock += 590000;
  await fresh(false);
  const warm = await request('GET', '?different');
  assert.equal(warm.headers.get('Cache-Control'), 'public, max-age=10');
  assert.deepEqual(await warm.json(), output);
  assert.equal(calls.length, 7);
  clock += 10001;
  handler = serve(allLists({ 5: 20 }), { 5: people(20) });
  assert.equal((await (await request()).json()).whanganui, 20);
  assert.equal(calls.length, 9);

  await fresh();
  const other = Array.from({ length: 50 }, (_, i) => ({ id: 101 + i, uniqueSubscribers: 1000 }));
  handler = serve(other.concat(allLists(Object.fromEntries(ids.map(id => [id, 20])))),
    Object.fromEntries(ids.map(id => [id, people(20)])));
  const everyRegion = await (await request()).json();
  assert.equal(calls.length, 25);
  assert.deepEqual(Object.keys(everyRegion), Object.keys(regions));
  assert(Object.values(everyRegion).every(n => n === 20));

  for (const invalid of [
    () => new Response(null, { status: 302, headers: { Location: 'https://other.invalid' } }),
    () => new Response('rate limited', { status: 429 }),
    () => Promise.reject(Error('no connection')),
    () => reply({ counts: {} }),
    () => reply({ lists: [], count: 28 }),
    () => reply({ lists: [{ id: 4, totalSubscribers: 0 }] }),
    () => reply({ lists: [{ id: 8, uniqueSubscribers: 99 }] }),
    url => url.href.startsWith(endpoint + '?') ? reply({ lists: allLists({ 4: 40 }) }) : reply({ contacts: people(20), count: 40 }),
    () => new Response('not JSON'),
  ]) {
    await fresh();
    handler = invalid;
    const res = await request();
    assert.equal(res.status, 502);
    assert.equal(res.headers.get('Cache-Control'), 'no-store');
    assert.deepEqual(await res.json(), { error: 'unavailable' });
    const used = calls.length;
    assert.equal((await request('HEAD')).status, 502);
    assert.equal(calls.length, used);
    assert.equal(cached, undefined);
    clock += 60001;
    handler = serve(allLists({ 4: 20 }), { 4: people(20) });
    assert.equal((await (await request()).json()).taranaki, 20);
  }
  assert.deepEqual(fail, []);
  console.log('PASS 23 regions, 20-reader boundary, exclusions, deduplication, pagination, redirects, HTTP methods, cache expiry, failure cooldown and recovery. No live API calls.');
} finally {
  Date.now = now;
  globalThis.fetch = actualFetch;
  delete globalThis.caches;
}
