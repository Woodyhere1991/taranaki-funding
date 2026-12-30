// Is the live website healthy right now? Reads the real site, changes nothing.
//
//   node _ops/check-live.mjs
//
// For every live region in _ops/regions.json it checks, on https://nzgrants.org:
//   - the sign-up page loads, and its form posts to the right place (our protected signup service)
//   - the sample email page, the thank-you page and the confirmed page all load
// It also checks the front page lists every live region, the private _ops folder is NOT on the website,
// the support page, reader policy and links from all signup pages match the release,
// and the sign-up helper says it is healthy, has its key, and knows every region that relies on it.
// Exit code 0 means all good. Anything else prints the list of problems.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ops = dirname(fileURLToPath(import.meta.url));
const SITE = 'https://nzgrants.org';
const HELPER = 'https://nzgrants-signup.nakiwreckremoval.workers.dev/';
const { regions } = JSON.parse(readFileSync(join(ops, 'regions.json'), 'utf8'));
const live = Object.entries(regions).filter(([, r]) => r.live);
const problems = [];
const localPilot = readFileSync(join(ops, '..', 'draft-pilot', 'index.html'), 'utf8');
const pilotOpen = localPilot.includes('id="enquire"');
const pilotLink = 'href="/draft-pilot/"';

async function get(url) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(20000), headers: { 'cache-control': 'no-cache' } });
      const text = await res.text();
      if (res.status < 500 || attempt === 3) return { status: res.status, text };
    } catch (err) {
      if (attempt === 3) return { status: 0, text: '', error: String(err.message || err) };
    }
    await new Promise((r) => setTimeout(r, 1500 * attempt));
  }
}

async function page(path, mustContain) {
  const res = await get(SITE + path);
  if (res.status !== 200) { problems.push(`${path} returned ${res.status || 'no answer'}${res.error ? ' (' + res.error + ')' : ''}`); return ''; }
  if (mustContain && !res.text.includes(mustContain)) problems.push(`${path} loads but is missing: ${mustContain}`);
  return res.text;
}

async function region([slug, r]) {
  const wanted = HELPER + slug;
  if (r.formAction || !r.brevo) problems.push('/' + slug + '/ lacks a protected regional route');
  const html = await page(`/${slug}/`);
  if (html && (!html.includes('id="signup-check"') || !html.includes('data-region="'+slug+'"') ||
      !html.includes('data-sitekey="0x4AAAAAAG9gg1lBZCG0x4v2"') ||
      !html.includes('/signup.js?v=20261230a') || html.includes('.sibforms.com/serve/'))) {
    problems.push('/' + slug + '/ has stale or missing signup protection');
  }
  if (html && !html.includes('href="/support/"')) problems.push('/' + slug + '/ has no reader support link');
  if (html && !html.includes(`action="${wanted}"`)) problems.push(`/${slug}/ sign-up form does not post to ${wanted}`);
  if (html && html.includes(pilotLink) !== pilotOpen) problems.push(slug + ' has stale pilot information');
  await Promise.all([page(`/${slug}/sample.html`), page(`/${slug}/thank-you.html`), page(`/${slug}/confirmed.html`)]);
}

// A few regions at a time, so we are polite to the site.
for (let i = 0; i < live.length; i += 4) await Promise.all(live.slice(i, i + 4).map(region));

const home = await page('/', 'href="/support/"');
const support = await page('/support/', 'href="/advertising/"');
const localSupport = readFileSync(join(ops, '..', 'support', 'index.html'), 'utf8');
const clean = s => s.replace(/\r/g, '').trim();
if (support && clean(support) !== clean(localSupport)) problems.push('/support/ differs from the reviewed local version');
await page('/advertising/', 'href="/support/"');
const pilot = await page('/draft-pilot/');
if (pilot && clean(pilot) !== clean(localPilot)) problems.push('Drafting pilot differs from local release');
if (home && home.includes(pilotLink) !== pilotOpen) problems.push('Stale homepage pilot information');
for (const [slug] of live) if (home && !home.includes(`href="/${slug}/"`)) problems.push(`front page has no link to /${slug}/`);

const hidden = await get(SITE + '/_ops/regions.json');
if (hidden.status === 200) problems.push('/_ops/regions.json is public on the website. The _ops folder must never be published.');

await page('/signup.js?v=20261230a', 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit');
const needHelper = live.map(([slug]) => slug);
if (needHelper.length) {
  const health = await get(HELPER + 'health');
  let body = null;
  try { body = JSON.parse(health.text); } catch { /* not JSON */ }
  if (health.status !== 200 || !body || body.ok !== true) problems.push(`sign-up helper did not answer healthy (status ${health.status || 'none'})`);
  else {
    if (body.protectedForms !== true || body.limits !== true) problems.push('signup verification or rate limits are unavailable');
    if (body.keySet !== true) problems.push('sign-up helper has lost its Brevo key, so new sign-ups will fail');
    const known = new Set(body.regions || []);
    for (const slug of needHelper) if (!known.has(slug)) problems.push(`sign-up helper does not know the region ${slug}`);
  }
}

// An omitted region used to hide a valid count indefinitely. Verify the exact
// set of slugs and reject small counts or unexpected data in the public feed.
const counts = await get('https://nzgrants-counts.nakiwreckremoval.workers.dev/');
let tallies;
try { tallies = JSON.parse(counts.text); } catch { /* handled below */ }
if (counts.status !== 200 || !tallies || Array.isArray(tallies) ||
    Object.keys(tallies).length !== live.length ||
    !live.every(([slug]) => tallies[slug] === null || (Number.isSafeInteger(tallies[slug]) && tallies[slug] >= 20))) {
  problems.push('Regional count feed unavailable or missing the expected public region fields');
}

if (problems.length) {
  console.log(`LIVE SITE: ${problems.length} problem(s)\n- ` + problems.join('\n- '));
  process.exit(1);
}
console.log(`OK: live site healthy. ${live.length} regions, ${live.length * 4 + 4} pages checked, sign-up helper and counts healthy for ${needHelper.length} regions.`);
