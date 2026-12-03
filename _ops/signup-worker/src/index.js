// nzgrants sign-up helper.
//
// One Cloudflare Worker that takes the sign-up form for any region and asks Brevo to send
// that region's confirmation (double opt-in) email. A region needs only a Brevo list and a
// confirmation template; there is no hand-made Brevo form per region.
//
//   POST /<region>            from a plain form post: answers with a redirect to the thank-you page
//   POST /<region>?isAjax=1   from signup.js: answers with JSON {success:true} or {success:false, errors}
//   GET  /health              says whether the Brevo key is set and which regions are switched on
//
// The Brevo key is a Worker secret called BREVO_API_KEY. It is never in this repository.
// The four older regions (Taranaki, Whanganui, Manawatū, Horowhenua) still use their own Brevo
// forms and do not come through here.

import liveRegions from './regions.json' with { type: 'json' };

const SITE = 'https://nzgrants.org';
const BREVO_DOI = 'https://api.brevo.com/v3/contacts/doubleOptinConfirmation';
const HELP = 'nzfundinglist@gmail.com';
const EMAIL_SHAPE = /^[^\s@<>()[\]\\,;:"]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;

const TEXT = {
  email: 'Please check your email address and try again.',
  closed: `Sign-ups for this region are not open yet. Please email ${HELP} and we will add you.`,
  busy: 'Lots of people are signing up right now. Please wait a minute and try again.',
  failed: `Sorry, your signup did not go through. Please try again, or email ${HELP} for help.`,
  unknown: 'We could not find that region. Please go back to nzgrants.org and try again.',
  origin: 'Please sign up from the form on nzgrants.org.',
};

const cors = {
  'Access-Control-Allow-Origin': SITE,
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Accept, Content-Type',
  'Access-Control-Max-Age': '86400',
  Vary: 'Origin',
};
const noStore = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };

const json = (status, body) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors, ...noStore },
});

const escapeHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// A plain form post cannot read JSON, so a failure gets a small page with a way back.
const failPage = (status, message, slug) => new Response(
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Signup did not go through | NZ Grants</title><style>body{margin:0;font-family:Arial,Helvetica,sans-serif;color:#222;background:#f4f7f5;text-align:center}header{background:#1f5f4a;color:#fff;padding:32px 20px}h1{margin:0;font-size:26px;line-height:1.3}main{max-width:560px;margin:0 auto;padding:20px}.card{background:#fff;border-radius:10px;padding:20px;box-shadow:0 1px 4px rgba(0,0,0,.08)}p{font-size:17px;line-height:1.5;margin:0 0 14px}a{color:#1f5f4a}</style></head><body><header><h1>Your signup did not go through</h1></header><main><div class="card"><p>${escapeHtml(message)}</p><p><a href="${SITE}/${slug ? escapeHtml(slug) + '/' : ''}">Back to the signup page</a></p></div></main></body></html>`,
  { status, headers: { 'Content-Type': 'text/html; charset=utf-8', ...noStore } },
);

function fromOurSite(request) {
  const origin = request.headers.get('Origin');
  if (origin) return origin === SITE;
  const referer = request.headers.get('Referer') || '';
  return referer === SITE || referer.startsWith(SITE + '/');
}

async function allowed(limiter, key) {
  if (!limiter || typeof limiter.limit !== 'function') return true;
  try {
    const { success } = await limiter.limit({ key });
    return success;
  } catch (err) {
    return true; // a broken limiter must not stop real sign-ups
  }
}

async function signUp(request, env, slug, wantsJson, regions) {
  const answer = (status, ok, message, field) => {
    if (wantsJson) return json(status, ok ? { success: true } : { success: false, errors: { [field || 'form']: message } });
    if (ok) return new Response(null, { status: 303, headers: { Location: `${SITE}/${slug}/thank-you.html`, ...noStore } });
    return failPage(status, message, regions[slug] ? slug : '');
  };

  if (!fromOurSite(request)) return answer(403, false, TEXT.origin);
  const region = Object.prototype.hasOwnProperty.call(regions, slug) ? regions[slug] : null;
  if (!region) return answer(404, false, TEXT.unknown);

  let form;
  try {
    form = await request.formData();
  } catch (err) {
    return answer(400, false, TEXT.failed);
  }
  const field = (name) => { const v = form.get(name); return typeof v === 'string' ? v : ''; };

  // The hidden trap field. A person never fills it in. Answer as if it worked and do nothing.
  if (field('email_address_check').trim() !== '') return answer(200, true);

  const email = field('EMAIL').trim();
  if (email.length < 6 || email.length > 254 || !EMAIL_SHAPE.test(email)) return answer(400, false, TEXT.email, 'EMAIL');
  const organisation = field('ORGANISATION').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);

  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  if (!(await allowed(env.LIMIT_PER_VISITOR, `${slug}:${ip}`))) return answer(429, false, TEXT.busy);
  if (!(await allowed(env.LIMIT_ALL, 'all'))) return answer(429, false, TEXT.busy);

  if (!env.BREVO_API_KEY) return answer(503, false, TEXT.closed);

  const attributes = { REGION: slug };
  if (organisation) attributes.ORGANISATION = organisation;
  let brevo;
  try {
    brevo = await fetch(BREVO_DOI, {
      method: 'POST',
      headers: { 'api-key': env.BREVO_API_KEY, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        email,
        attributes,
        includeListIds: [region.listId],
        templateId: region.templateId,
        redirectionUrl: `${SITE}/${slug}/confirmed.html`,
      }),
    });
  } catch (err) {
    console.error(`brevo unreachable region=${slug}`);
    return answer(502, false, TEXT.failed);
  }
  if (brevo.ok) return answer(200, true);

  let code = '';
  try { code = String((await brevo.json()).code || ''); } catch (err) { /* no body */ }
  // Never log the email address. The region, status and Brevo's code are enough to find the cause.
  console.error(`brevo refused region=${slug} status=${brevo.status} code=${code}`);
  // Someone signing up twice gets the same answer as a new reader, so the form never reveals who is on the list.
  if (code === 'duplicate_request' || code === 'duplicate_parameter') return answer(200, true);
  if (brevo.status === 400 && code === 'invalid_parameter') return answer(400, false, TEXT.email, 'EMAIL');
  return answer(502, false, TEXT.failed);
}

// makeWorker takes the region table so the tests can run it with a pretend one.
export function makeWorker(regions) {
  return {
  async fetch(request, env) {
    const url = new URL(request.url);
    const slug = url.pathname.replace(/^\/+|\/+$/g, '').toLowerCase();

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...cors, ...noStore } });

    if (request.method === 'GET' || request.method === 'HEAD') {
      if (slug === 'health') return json(200, { ok: true, keySet: Boolean(env.BREVO_API_KEY), regions: Object.keys(regions) });
      return Response.redirect(`${SITE}/`, 302);
    }

    if (request.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET, POST, OPTIONS', ...noStore } });

    const wantsJson = url.searchParams.get('isAjax') === '1' || (request.headers.get('Accept') || '').includes('application/json');
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) {
      return wantsJson ? json(404, { success: false, errors: { form: TEXT.unknown } }) : failPage(404, TEXT.unknown, '');
    }
    return signUp(request, env, slug, wantsJson, regions);
  },
  };
}

export default makeWorker(liveRegions);
