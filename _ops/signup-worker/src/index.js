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
// TURNSTILE_SECRET is a separate secret. Check the token before asking for a confirmation in any region.

import liveRegions from './regions.json' with { type: 'json' };

const SITE = 'https://nzgrants.org';
const BREVO_DOI = 'https://api.brevo.com/v3/contacts/doubleOptinConfirmation';
const HELP = 'nzfundinglist@gmail.com';
const EMAIL_SHAPE = /^[^\s@<>()[\]\\,;:"]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;

// A newer page presents both spellings before requesting a challenge. Refuse
// an unreviewed likely typo from a cached page too. Never rewrite a mailbox.
const LIKELY_DOMAINS = {
  'gmail.org': 'gmail.com', 'gmail.con': 'gmail.com', 'gmail.cmo': 'gmail.com',
  'gamil.com': 'gmail.com', 'gmial.com': 'gmail.com', 'gmai.com': 'gmail.com',
  'gmal.com': 'gmail.com', 'gmail.cm': 'gmail.com', 'gmaill.com': 'gmail.com',
  'hotmail.con': 'hotmail.com', 'outlook.con': 'outlook.com', 'yahoo.con': 'yahoo.com'
};

const TEXT = {
  verify: 'We could not verify this signup. Refresh the page and try again, or email us for help.',
  unavailable: 'The spam check is temporarily unavailable. Please try again in a minute, or email us for help.',
  retry: 'Please check your email address above and try again.',
  consent: 'Please refresh this page and tick the box to receive the newsletter.',
  repeat: 'Please check your inbox and spam folder. Wait at least a minute before trying again.',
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

// Workers pinned before 2026-12-22 reject redirect: "error" before sending.
// Use manual at both providers and treat all non-2xx responses as failures.
const CHECK_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const MAX_BODY = 8192;
const host = new URL(SITE).hostname;

// Both the browser fetch and its ordinary form fallback send URL-encoded text.
// Bound the stream even when a client omits Content-Length.
async function readFields(request) {
  const type = (request.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
  if (type !== 'application/x-www-form-urlencoded' || !request.body ||
      Number(request.headers.get('Content-Length')) > MAX_BODY) return null;
  const reader = request.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0, text = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY) {
        await reader.cancel();
        return null;
      }
      text += decoder.decode(value, { stream: true });
    }
    const form = new URLSearchParams(text + decoder.decode());
    for (const name of ['EMAIL', 'ORGANISATION', 'email_address_check', 'locale', 'consent', 'cf-turnstile-response', 'checked_domain']) {
      if (form.getAll(name).length > 1) return null;
    }
    return form;
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

// Never send the reader's email, group or other form fields for verification.
// A valid check on one regional page cannot be used on another.
async function verify(secret, token, slug, ip) {
  if (!token || token.length > 2048 || /\s/.test(token)) return 'invalid';
  if (!secret) return 'unavailable';
  let step = 'request';
  try {
    const body = new URLSearchParams({ secret, response: token });
    if (ip) body.set('remoteip', ip);
    const res = await fetch(CHECK_URL, {
      method: 'POST', body, signal: AbortSignal.timeout(6000), redirect: 'manual',
    });
    if (!res.ok) {
      console.error('signup verification upstream HTTP ' + res.status);
      return 'unavailable';
    }
    step = 'response';
    const data = await res.json();
    if (data.success === true && data.hostname === host && data.action === 'join-' + slug) return 'ok';
    const codes = Array.isArray(data['error-codes']) ? data['error-codes'] : [];
    const upstream = ['internal-error', 'invalid-input-secret', 'missing-input-secret'].find(code => codes.includes(code));
    if (upstream) {
      console.error('signup verification upstream ' + upstream);
      return 'unavailable';
    }
    return 'invalid';
  } catch (e) {
    const kind = ['SyntaxError','RangeError','ReferenceError','TypeError','AbortError','TimeoutError'].includes(e?.name) ? e.name : 'failure';
    console.error('signup verification ' + step + ' ' + kind);
    return 'unavailable';
  }
}

// Rate-limit by a short-lived opaque key. Never use a raw address in a limiter or a log.
async function mailboxKey(email) {
  const data = new TextEncoder().encode(email.toLowerCase());
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  return Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('');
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

  const ip = request.headers.get('CF-Connecting-IP');
  const visitor = ip || 'unknown';
  const form = await readFields(request);
  if (!form) return answer(400, false, TEXT.failed);
  const field = name => form.get(name) || '';
  if (field('email_address_check').trim()) return answer(422, false, TEXT.retry);
  const raw = field('EMAIL');
  const email = raw.trim();
  const [local, domain] = email.split('@');
  if (email.length < 6 || email.length > 254 || /[\u0000-\u001f\u007f]/.test(raw) ||
      !EMAIL_SHAPE.test(email) || local.length > 64 || local.startsWith('.') || local.endsWith('.') ||
      local.includes('..') || domain.split('.').some(s => s.length > 63 || s.startsWith('-') || s.endsWith('-'))) {
    return answer(400, false, TEXT.email, 'EMAIL');
  }
  const typed = domain.toLowerCase();
  if (Object.hasOwn(LIKELY_DOMAINS, typed) && field('checked_domain') !== typed) {
    return answer(400, false,
      `Did you mean @${LIKELY_DOMAINS[typed]}? Check your email address. Refresh this page to keep the spelling you entered.`,
      'EMAIL');
  }
  const organisation = field('ORGANISATION').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!env.BREVO_API_KEY) return answer(503, false, TEXT.closed);

  if (field('consent') !== 'yes') return answer(400, false, TEXT.consent);
  const token = field('cf-turnstile-response');
  if (!token) return answer(403, false, TEXT.verify);
  if (!(await allowed(env.LIMIT_PER_VISITOR, slug + ':' + visitor)) ||
      !(await allowed(env.LIMIT_ALL_REGIONS, visitor))) return answer(429, false, TEXT.busy);
  const check = await verify(env.TURNSTILE_SECRET, token, slug, ip);
  if (check === 'unavailable') {
    console.error('signup verification unavailable');
    return answer(503, false, TEXT.unavailable);
  }
  if (check !== 'ok') return answer(403, false, TEXT.verify);

  // Invalid checks cannot lock a genuine reader out of their own mailbox.
  const mailbox = await mailboxKey(email);
  if (!(await allowed(env.LIMIT_ADDRESS, slug + ':' + mailbox)) ||
      !(await allowed(env.LIMIT_MAILBOX, mailbox))) return answer(429, false, TEXT.repeat);
  if (!(await allowed(env.LIMIT_ALL, 'all'))) return answer(429, false, TEXT.busy);

  const attributes = { REGION: slug };
  if (organisation) attributes.ORGANISATION = organisation;
  let brevo;
  try {
    brevo = await fetch(BREVO_DOI, {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(8500),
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
  // Only log the region and status. Keep addresses and provider error bodies out of logs.
  console.error(`brevo refused region=${slug} status=${brevo.status}`);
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
      if (slug === 'health') {
        const keySet = Boolean(env.BREVO_API_KEY);
        const protectedForms = Boolean(env.TURNSTILE_SECRET);
        const limits = ['LIMIT_PER_VISITOR','LIMIT_ALL_REGIONS','LIMIT_ADDRESS','LIMIT_MAILBOX','LIMIT_ALL']
          .every(name => typeof env[name]?.limit === 'function');
        return json(200, { ok: keySet && protectedForms && limits, keySet, protectedForms, limits, regions: Object.keys(regions) });
      }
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
