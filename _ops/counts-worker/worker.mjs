// Share the signup service’s list map. Only issue GET requests to Brevo.
import regions from '../signup-worker/src/regions.json' with { type: 'json' };

const SITE = 'https://nzgrants.org';
const ENDPOINT = 'https://api.brevo.com/v3/contacts/lists';
const MIN_READERS = 20;
const TTL = 600;
const CACHE_KEY = 'https://nzgrants-counts.nakiwreckremoval.workers.dev/_snapshot/v2';
const CORS = {
  'Access-Control-Allow-Origin': SITE,
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Max-Age': '86400',
  Vary: 'Origin',
};
const TEST_DOMAINS = new Set(['example.com', 'example.org', 'example.invalid', 'test.com']);
const entries = Object.entries(regions);
let snapshot;
let retryAt = 0;

function eligibleAddress(contact, id) {
  if (contact?.emailBlacklisted !== false || typeof contact.email !== 'string') return;
  const suppressed = contact.listUnsubscribed ?? [];
  if (!Array.isArray(suppressed) || suppressed.some(n => Number(n) === id)) return;
  if (Array.isArray(contact.listIds) && !contact.listIds.some(n => Number(n) === id)) return;
  const email = contact.email.trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+$/.test(email)) return;
  const [name, domain] = email.split('@');
  if (TEST_DOMAINS.has(domain) || name.includes('+qa') || name.split('+')[0] === 'nzfundinglist') return;
  return email;
}

// The API no longer guarantees totalSubscribers. uniqueSubscribers is only an
// upper bound: we check actual eligible contacts before displaying any number.
async function countLists(secret) {
  const deadline = Date.now() + 15000;
  let remaining = 36;
  async function page(path, field, offset, limit) {
    const budget = Math.min(5000, deadline - Date.now());
    if (budget <= 0 || remaining-- <= 0) throw Error('counts_budget');
    const url = ENDPOINT + path + '?limit=' + limit + '&offset=' + offset + '&sort=asc';
    const res = await fetch(url, {
      method: 'GET',
      headers: { 'api-key': secret, Accept: 'application/json' },
      redirect: 'manual',
      signal: AbortSignal.timeout(budget),
    });
    if (!res.ok) throw Error('counts_upstream');
    const data = await res.json();
    const rows = data[field];
    if (!Array.isArray(rows) || rows.length > limit) throw Error('counts_format');
    // A truncated page could turn a partial count into an apparent total.
    if (Number.isInteger(data.count) && rows.length < limit && offset + rows.length < data.count)
      throw Error('counts_truncated');
    return { rows, more: rows.length === limit && (!Number.isInteger(data.count) || offset + limit < data.count) };
  }

  const listSizes = new Map();
  for (let offset = 0; ; offset += 50) {
    const { rows, more } = await page('', 'lists', offset, 50);
    for (const row of rows) listSizes.set(row.id, row.uniqueSubscribers);
    if (!more || entries.every(([, { listId }]) => listSizes.has(listId))) break;
  }

  if (!entries.some(([, { listId }]) => Number.isSafeInteger(listSizes.get(listId))))
    throw Error('counts_catalog');

  const counts = {};
  for (const [slug, { listId }] of entries) {
    counts[slug] = null;
    const size = listSizes.get(listId);
    if (!Number.isSafeInteger(size) || size < MIN_READERS) continue;
    // Only request the contact pages needed for a visible tally. Per-list
    // membership matters: someone may be unsubscribed in just one edition.
    const readers = new Set();
    for (let offset = 0; ; offset += 500) {
      const { rows, more } = await page('/' + listId + '/contacts', 'contacts', offset, 500);
      for (const row of rows) {
        const email = eligibleAddress(row, listId);
        if (email) readers.add(email);
      }
      if (!more) break;
    }
    if (readers.size >= MIN_READERS) counts[slug] = readers.size;
  }
  return counts;
}

function valid(data) {
  if (!data || data.until <= Date.now() || !Number.isFinite(data.until) || !data.counts) return false;
  const keys = Object.keys(data.counts);
  return keys.length === entries.length && entries.every(([slug]) => {
    const n = data.counts[slug];
    return n === null || (Number.isSafeInteger(n) && n >= MIN_READERS);
  });
}

async function getSnapshot(secret) {
  if (valid(snapshot)) return snapshot;
  if (Date.now() < retryAt) throw Error('counts_cooling_down');
  try {
    const hit = await caches.default.match(CACHE_KEY);
    if (hit?.ok) {
      const data = await hit.json();
      if (valid(data)) {
        snapshot = data;
        return data;
      }
    }
  } catch { /* The edge cache is optional. */ }

  let counts;
  try {
    counts = await countLists(secret);
  } catch {
    retryAt = Date.now() + 60000;
    throw Error('counts_unavailable');
  }

  // Nothing identifying a person leaves the calculation or enters either cache.
  const data = { counts, until: Date.now() + TTL * 1000 };
  snapshot = data;
  try {
    await caches.default.put(CACHE_KEY, Response.json(data, {
      headers: { 'Cache-Control': 'public, max-age=' + TTL },
    }));
  } catch { /* A memory hit still works if the edge cache is unavailable. */ }
  return data;
}

export default {
  async fetch(request, env) {
    const { method } = request;
    const failure = (status, error, extra = {}) => new Response(method === 'HEAD' ? null : JSON.stringify({ error }), {
      status,
      headers: { ...CORS, 'Cache-Control': 'no-store', 'Content-Type': 'application/json', ...extra },
    });
    if (new URL(request.url).pathname !== '/') return failure(404, 'not_found');
    if (method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    if (!['GET', 'HEAD'].includes(method)) return failure(405, 'method_not_allowed', { Allow: 'GET, HEAD, OPTIONS' });
    if (!env.BREVO_API_KEY) return failure(503, 'unavailable');
    try {
      const { counts, until } = await getSnapshot(env.BREVO_API_KEY);
      const left = Math.max(0, Math.floor((until - Date.now()) / 1000));
      return new Response(method === 'HEAD' ? null : JSON.stringify(counts), {
        headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=' + left },
      });
    } catch {
      return failure(502, 'unavailable');
    }
  },
};
