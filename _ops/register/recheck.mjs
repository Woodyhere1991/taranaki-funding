// The weekly re-check. Reads every fund's official page again and decides, fund by fund:
//
//   confirmed   the page still says what the register says  -> checked_on is renewed
//   second read something moved, or the page could not prove it -> a different AI model reads the page text
//   page failed the page would not load                       -> left alone; it goes stale and is held out of drafts
//
// Three ways of reading a source, tried in this order:
//   1. a plain fetch (and curl, for sites that turn Node away)
//   2. a real browser (headless Chrome through Playwright), only for pages that come back almost empty
//      because they fill themselves in with JavaScript
//   3. for a PDF, the words are pulled out with pdftotext (it comes with Git for Windows)
// A site that answers with a "prove you are human" check, a CAPTCHA or a firewall block is never pushed past.
// Those funds stay as "page failed". What the re-check does instead is go slowly enough not to set the check off:
// many councils share one web host, and that host starts asking "are you human?" when it gets a burst of requests.
// So sites on the same host are read one page at a time with a pause between pages, and if a site still asks,
// the re-check waits, tries that page once more, and then leaves the site alone.
//
// Nothing here guesses. A fund is only renewed when the words on the official page still back it up.
// Anything unsure is left to go stale, and build.mjs keeps stale funds out of every draft.
//
//   node _ops/register/recheck.mjs                    look only: fetch, compare, write the report
//   node _ops/register/recheck.mjs --write            also renew checked_on for confirmed funds
//   node _ops/register/recheck.mjs --write --gemini   also send the unsure ones to Gemini (Antigravity) for a second read
//   node _ops/register/recheck.mjs --only wellington  only records whose file name or id contains this text
//   node _ops/register/recheck.mjs --ids a,b,c        only the funds with exactly these ids
//   node _ops/register/recheck.mjs --failed-last-run  only the funds whose page would not load in the last full run
//   node _ops/register/recheck.mjs --no-browser       do not open a browser     --no-pdf   do not read PDFs
//
// Report: _ops/register/_build/recheck.md   Page copies: _ops/register/_snapshots/ (not in git)
// A run on a chosen set of funds (--only, --ids, --failed-last-run) writes recheck-partial.md instead,
// so it never wipes the report of the last full run.

import { readFileSync, writeFileSync, readdirSync, mkdirSync, existsSync, rmSync, mkdtempSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { resolveCname } from 'node:dns/promises';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { spawnSync, execFile } from 'node:child_process';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const value = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
const WRITE = flag('--write');
const GEMINI = flag('--gemini');
const only = value('--only');
const NO_BROWSER = flag('--no-browser');
const NO_PDF = flag('--no-pdf');
const today = value('--date') || new Date().toLocaleDateString('en-CA', { timeZone: 'Pacific/Auckland' });
const AGY = process.env.AGY_PATH || 'C:\\Users\\nakiw\\agy\\bin\\agy.exe';
const NEAR_DAYS = 70; // every closing date this close must be found on the page

const SKIP = new Set(['districts.json', 'gaming-societies-by-district.json', 'tips.json']);
const files = readdirSync(here).filter((f) => f.endsWith('.json') && !SKIP.has(f)).sort();
// A chosen set of funds: --ids a,b,c, or --failed-last-run (the funds the last full run could not load).
let chosen = null;
if (value('--ids')) chosen = new Set(value('--ids').split(',').map((s) => s.trim()).filter(Boolean));
if (flag('--failed-last-run')) {
  const last = join(here, '_build', 'recheck.json');
  if (!existsSync(last)) { console.log(`Stopped: there is no last run to read (${last}). Run the full re-check first.`); process.exit(1); }
  const failed = JSON.parse(readFileSync(last, 'utf8')).filter((r) => r.verdict === 'page failed').map((r) => r.id);
  chosen = new Set([...(chosen || []), ...failed]);
  console.log(`The last full run could not load the page for ${failed.length} funds. Trying those again.`);
}
const PARTIAL = Boolean(only || chosen);
const data = {};
const records = [];
for (const file of files) {
  data[file] = JSON.parse(readFileSync(join(here, file), 'utf8').replace(/^\uFEFF/, ''));
  for (const rec of data[file]) {
    if (chosen && !chosen.has(String(rec.id))) continue;
    if (!only || file.includes(only) || String(rec.id).includes(only)) records.push({ rec, file });
  }
}
if (chosen) {
  const known = new Set(records.map((r) => String(r.rec.id)));
  const missing = [...chosen].filter((id) => !known.has(id));
  if (missing.length && !only) console.log(`Not in the register, so skipped: ${missing.join(', ')}`);
}

// ---------- reading a page ----------
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '-', mdash: '-', rsquo: "'", lsquo: "'", rdquo: '"', ldquo: '"', hellip: '...', middot: ' ' };
function pageText(html) {
  return html
    .replace(/<(script|style|noscript|svg|template)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/(p|div|li|tr|h[1-6]|td|th|br|section|article)>/gi, ' \n ')
    .replace(/<br\s*\/?>/gi, ' \n ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#(\d+);/g, (m, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (m, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, n) => (n.toLowerCase() in ENT ? ENT[n.toLowerCase()] : ' '))
    .replace(/[ \t\r\f\v\u00a0]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim();
}
// For comparing: lower case, one kind of dash and quote, no ordinals (5th -> 5), single spaces.
const flat = (s) => String(s || '').toLowerCase()
  .replace(/[\u2010-\u2015\u2212]/g, '-').replace(/[\u2018\u2019\u201a\u2032]/g, "'").replace(/[\u201c\u201d\u201e]/g, '"')
  .replace(/(\d)(st|nd|rd|th)\b/g, '$1').replace(/\s+/g, ' ').trim();
const loose = (s) => flat(s).replace(/[^a-z0-9\u00c0-\u024f]+/g, ' ').trim();

const BLOCKED = /just a moment|verify(ing)? (that )?you are (a )?human|prove you('|a)?re human|enable javascript and cookies|access denied|attention required|request unsuccessful|are you a robot|captcha/i;
// Marks left in the code of a page by a firewall's "are you a person" test. Such a page often shows no words at all.
const CHALLENGE = /_Incapsula_Resource|cf-chl|cf_chl_opt|challenge-platform|awsWafCookieDomainList|gokuProps|captcha-delivery|px-captcha|sucuri_cloudproxy|bm-verify|__imp_apg/i;
const WHY_EMPTY = 'the page came back almost empty (it may need a real browser)';
const WHY_HUMAN = 'the site asked for a human check';
const WHY_PDF = 'it is a PDF or document, not a web page';
// One rule for every way of reading a page. A human check is named first, so it is never mistaken for an empty page and retried in a browser.
function readHtml(html) {
  const text = pageText(html);
  if (text.length < 4000 && BLOCKED.test(text.slice(0, 1500))) return { ok: false, why: WHY_HUMAN };
  if (text.length < 300) return { ok: false, why: CHALLENGE.test(html) ? WHY_HUMAN : WHY_EMPTY };
  return { ok: true, text };
}
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';

// Some council and government sites turn away Node's built-in fetch but answer curl, which ships with Windows.
function curlPage(url) {
  return new Promise((resolve) => {
    execFile('curl', ['-s', '-L', '--compressed', '--max-time', '30', '-A', UA, '-H', 'Accept: text/html,application/xhtml+xml', '-H', 'Accept-Language: en-NZ,en;q=0.8', '-w', '\n@@STATUS@@ %{http_code} %{content_type}', url],
      { encoding: 'utf8', maxBuffer: 30 * 1024 * 1024, windowsHide: true }, (err, stdout) => {
        if (err || !stdout) return resolve({ ok: false, why: 'the site could not be reached' });
        const cut = stdout.lastIndexOf('@@STATUS@@');
        if (cut < 0) return resolve({ ok: false, why: 'the site could not be reached' });
        const [status, ...type] = stdout.slice(cut + 10).trim().split(' ');
        if (status !== '200') return resolve({ ok: false, why: `the site answered ${status}` });
        if (/pdf|octet-stream|msword|officedocument/i.test(type.join(' '))) return resolve({ ok: false, why: WHY_PDF, document: true });
        resolve(readHtml(stdout.slice(0, cut)));
      });
  });
}

// ---------- reading a PDF ----------
// pdftotext pulls the words out of a PDF. It comes with Git for Windows. Set PDFTOTEXT to point somewhere else.
const PDFTOTEXT = [process.env.PDFTOTEXT, 'C:\\Program Files\\Git\\mingw64\\bin\\pdftotext.exe', 'C:\\Program Files (x86)\\Git\\mingw64\\bin\\pdftotext.exe'].find((p) => p && existsSync(p))
  || (spawnSync('pdftotext', ['-v'], { windowsHide: true }).error ? null : 'pdftotext');
const PDF_MAX = 30 * 1024 * 1024;
let pdfDir = null; // a new, empty folder for downloaded PDFs, removed at the end
function pdfFile(url) {
  if (!pdfDir) pdfDir = mkdtempSync(join(tmpdir(), 'nzgrants-pdf-'));
  return join(pdfDir, createHash('sha256').update(url).digest('hex').slice(0, 20) + '.pdf');
}
function pdfWords(file) {
  if (!PDFTOTEXT) return { ok: false, why: 'it is a PDF, and the PDF reader (pdftotext) was not found on this computer' };
  if (readFileSync(file).subarray(0, 1024).indexOf('%PDF-') < 0) return { ok: false, why: 'it is a document that is not a PDF, so it could not be read' };
  const words = (mode) => {
    const run = spawnSync(PDFTOTEXT, [...mode, '-enc', 'UTF-8', '-q', file, '-'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 60000, windowsHide: true });
    if (run.error || run.status !== 0) return null;
    // NFKC turns joined letters (the single "fi" character PDFs use) back into plain ones, so quotes still match.
    return run.stdout.normalize('NFKC').replace(/\f/g, '\n').replace(/[ \t\r\v\u00a0]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
  };
  const text = words([]);
  if (text === null) return { ok: false, why: 'the PDF could not be opened' };
  if (text.length < 300) return { ok: false, why: 'the PDF has almost no words in it (it may be a scan)' };
  // The same PDF read a second time row by row, so a line of a table (round, opens, closes) stays together as it is printed.
  const rows = words(['-table']);
  return { ok: true, text: rows ? `${text}\n\n${rows}` : text, how: 'pdf' };
}
// Used when Node's own fetch was turned away but curl got through to a PDF.
function curlPdf(url) {
  return new Promise((resolve) => {
    const file = pdfFile(url);
    execFile('curl', ['-s', '-L', '--compressed', '--max-time', '60', '--max-filesize', String(PDF_MAX), '-A', UA, '-o', file, '-w', '%{http_code}', url],
      { encoding: 'utf8', windowsHide: true }, (err, stdout) => {
        if (err || String(stdout).trim() !== '200' || !existsSync(file)) return resolve({ ok: false, why: 'the PDF could not be downloaded' });
        resolve(pdfWords(file));
      });
  });
}

async function fetchPage(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 25000);
  try {
    const res = await fetch(url, { redirect: 'follow', signal: ctrl.signal, headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5', 'Accept-Language': 'en-NZ,en;q=0.8' } });
    const type = res.headers.get('content-type') || '';
    if (!res.ok) return { ok: false, why: `the site answered ${res.status}` };
    if (/pdf|octet-stream|msword|officedocument/i.test(type)) {
      if (NO_PDF) return { ok: false, why: WHY_PDF };
      if (Number(res.headers.get('content-length') || 0) > PDF_MAX) return { ok: false, why: 'the PDF is too big to read' };
      const bytes = Buffer.from(await res.arrayBuffer());
      if (bytes.length > PDF_MAX) return { ok: false, why: 'the PDF is too big to read' };
      const file = pdfFile(url);
      writeFileSync(file, bytes);
      return pdfWords(file);
    }
    return readHtml(await res.text());
  } catch (err) {
    return { ok: false, why: err.name === 'AbortError' ? 'the site took too long' : 'the site could not be reached' };
  } finally {
    clearTimeout(timer);
  }
}

// ---------- looking for a date on a page ----------
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
function dateOnPage(iso, text) {
  const [y, m, d] = iso.split('-').map(Number);
  const mon = `(?:${MONTHS[m - 1]}|${MONTHS[m - 1].slice(0, 3)}|${m === 9 ? 'sept' : MONTHS[m - 1].slice(0, 3)})\\.?`;
  const day = `0?${d}`;
  const yr = `(?:${y}|'?${String(y).slice(2)})`;
  const withYear = [
    `(?<![0-9])${day},? (?:of )?${mon},? ${yr}(?![0-9])`,
    `\\b${mon} ${day},? ${yr}(?![0-9])`,
    `(?<![0-9])${day}[/.-]0?${m}[/.-]${yr}(?![0-9])`,
    `(?<![0-9])${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}(?![0-9])`,
  ];
  const noYear = [`(?<![0-9])${day} (?:of )?${mon}(?![a-z0-9])`, `\\b${mon} ${day}(?![0-9])`];
  if (withYear.some((p) => new RegExp(p, 'i').test(text))) return 'yes';
  if (noYear.some((p) => new RegExp(p, 'i').test(text))) return 'no year';
  return 'no';
}
const ALARM = /fully allocated|fully subscribed|funds? (?:is|are|has been|have been) (?:now )?(?:exhausted|fully|all)|closed early|no longer (?:available|accepting|open|offered)|has been (?:paused|suspended|discontinued|cancelled|postponed|disestablished)|on hold|not accepting applications|temporarily closed/i;

// ---------- fetch every page once ----------
const snapDir = join(here, '_snapshots');
mkdirSync(snapDir, { recursive: true });
const urlKey = (url) => createHash('sha256').update(url).digest('hex').slice(0, 20);
const urls = [...new Set(records.flatMap(({rec}) => [rec.source_url, rec.time_source_url]).filter(Boolean))];
const pages = new Map();
console.log(`Re-check for ${today}: ${records.length} funds, ${urls.length} official pages to read.`);

// Many sites share one web host (eighteen councils sit behind the same Datacom front door, for example), and the host
// counts all of them together. So pages are grouped by the company that serves them, found from the site's DNS alias,
// and each group is read one page at a time.
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
async function hostGroup(host) {
  let name = host;
  for (let i = 0; i < 6; i++) {
    try { const alias = await resolveCname(name); if (!alias.length) break; name = alias[0]; } catch (err) { break; }
  }
  if (name === host) return host;
  const parts = name.toLowerCase().split('.');
  // datascape.cloud, fastly.net ... but three parts for names like something.govt.nz or something.com.au
  return parts.slice(parts.length > 2 && parts.at(-1).length === 2 && parts.at(-2).length <= 4 ? -3 : -2).join('.');
}
const hostsSeen = new Map();
for (const url of urls) {
  let host = 'bad';
  try { host = new URL(url).host; } catch (err) { /* handled below */ }
  if (!hostsSeen.has(host)) hostsSeen.set(host, []);
  hostsSeen.get(host).push(url);
}
const byGroup = new Map();
await Promise.all([...hostsSeen].map(async ([host, list]) => {
  const group = host === 'bad' ? host : await hostGroup(host);
  if (!byGroup.has(group)) byGroup.set(group, []);
  byGroup.get(group).push(...list);
}));
const SLOW_GAP = 12000; // between pages of a web host we read more than 20 pages from
const GAP = 3000;       // between pages of any other site
const HUMAN_WAIT = 90000; // how long to stand back when a site asks for a human check
const gapFor = (queue) => (queue.length > 20 ? SLOW_GAP : GAP);
const queues = [...byGroup.values()].sort((x, y) => y.length - x.length); // the long ones first, so they are not left to the end
const slowest = Math.max(0, ...queues.map((q) => (q.length - 1) * gapFor(q)));
if (slowest > 120000) console.log(`  Going slowly on the busiest web hosts. This takes about ${Math.ceil(slowest / 60000) + 2} minutes.`);
const stillAsking = new Map(); // site -> pages that asked for a human check even after a wait
let done = 0;
async function readOne(url) {
  let page = await fetchPage(url);
  if (!page.ok && /too long|could not be reached|answered [45]/.test(page.why)) {
    await pause(1500);
    const second = await curlPage(url);
    if (second.ok) page = second;
    else if (second.document) page = NO_PDF ? second : await curlPdf(url);
    else if (second.why === WHY_HUMAN) page = second;
  }
  return page;
}
async function worker() {
  for (;;) {
    const queue = queues.shift();
    if (!queue) return;
    const gap = gapFor(queue);
    for (const url of queue) { // one page at a time, politely
      let page;
      let host = '';
      try { host = new URL(url).host; } catch (err) { /* not a web address */ }
      if (!/^https?:\/\//.test(url)) page = { ok: false, why: 'the link is not a web address' };
      else if ((stillAsking.get(host) || 0) >= 2) page = { ok: false, why: WHY_HUMAN }; // this site keeps asking: leave it alone
      else {
        page = await readOne(url);
        if (!page.ok && page.why === WHY_HUMAN) {
          // Never answer the check. Stand back, then ask for the page once more in the ordinary way.
          await pause(HUMAN_WAIT);
          page = await readOne(url);
          if (!page.ok && page.why === WHY_HUMAN) stillAsking.set(host, (stillAsking.get(host) || 0) + 1);
        }
      }
      pages.set(url, page);
      done++;
      if (done % 40 === 0) console.log(`  ${done} of ${urls.length} pages read`);
      await pause(gap);
    }
  }
}
await Promise.all(Array.from({ length: 8 }, worker));

// ---------- a real browser, for pages that only fill themselves in with JavaScript ----------
// Needs Playwright (set NODE_PATH to a folder that has it) and Chrome. Without them this step is skipped and the report says so.
// Only pages that came back almost empty are opened. A page that answered with a human check or a firewall block is left alone.
const needBrowser = [...pages].filter(([, p]) => !p.ok && p.why === WHY_EMPTY).map(([url]) => url);
let browserNote = '';
if (needBrowser.length && !NO_BROWSER) {
  let chromium = null;
  try { chromium = createRequire(import.meta.url)('playwright').chromium; } catch (err) { browserNote = `${needBrowser.length} pages need a real browser, but Playwright was not found (set NODE_PATH), so they were not tried.`; }
  if (chromium) {
    console.log(`  Opening ${needBrowser.length} pages in a real browser`);
    const chrome = process.env.PLAYWRIGHT_CHROME || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
    let browser = null;
    try {
      browser = await chromium.launch({ headless: true, ...(existsSync(chrome) ? { executablePath: chrome } : {}) });
      const context = await browser.newContext({ userAgent: UA, locale: 'en-NZ' });
      // Only the words are wanted, so pictures, fonts and video are not downloaded.
      await context.route('**/*', (route) => (['image', 'media', 'font'].includes(route.request().resourceType()) ? route.abort() : route.continue()));
      const hostQueues = [...byGroup.values()].map((list) => list.filter((url) => needBrowser.includes(url))).filter((list) => list.length);
      let opened = 0, filled = 0;
      const browse = async () => {
        for (;;) {
          const queue = hostQueues.shift();
          if (!queue) return;
          for (const url of queue) { // one page of a site at a time
            const tab = await context.newPage();
            try {
              const answer = await tab.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
              await tab.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
              // Wait until the page has words on it and has stopped growing, for up to about 12 more seconds.
              let html = '', size = -1;
              for (let i = 0; i < 8; i++) {
                html = await tab.content();
                const now = pageText(html).length;
                if (now >= 300 && now === size) break;
                size = now;
                await tab.waitForTimeout(1500);
              }
              const read = readHtml(html);
              if (answer && answer.status() >= 400) { /* an error page: keep the earlier failure */ }
              else if (read.ok) { pages.set(url, { ok: true, text: read.text, how: 'browser' }); filled++; }
              else if (read.why === WHY_HUMAN) pages.set(url, read); // a human check: say so, and go no further
            } catch (err) { /* keep the earlier failure */ }
            await tab.close().catch(() => {});
            opened++;
            if (opened % 10 === 0) console.log(`  ${opened} of ${needBrowser.length} opened`);
            await pause(GAP);
          }
        }
      };
      await Promise.all([browse(), browse()]); // two sites at a time at most
      console.log(`  The browser filled in ${filled} of ${needBrowser.length} pages`);
    } catch (err) {
      browserNote = 'The browser would not start, so the pages that need one were not tried.';
    } finally {
      if (browser) await browser.close().catch(() => {});
    }
  }
  if (browserNote) console.log('  ' + browserNote);
}
if (pdfDir) rmSync(pdfDir, { recursive: true, force: true });

// ---------- judge every fund ----------
const results = [];
for (const { rec, file } of records) {
  const url = rec.source_url;
  const page = pages.get(url) || { ok: false, why: 'no source link' };
  const out = { id: rec.id, file, url, fund: `${rec.funder}: ${rec.fund}` };
  if (!page.ok) { results.push({ ...out, verdict: 'page failed', why: page.why }); continue; }

  const key = urlKey(url);
  const snapFile = join(snapDir, key + '.json');
  const old = existsSync(snapFile) ? JSON.parse(readFileSync(snapFile, 'utf8')) : null;
  const hash = createHash('sha256').update(flat(page.text)).digest('hex');
  const oldText = old && existsSync(join(snapDir, key + '.txt')) ? readFileSync(join(snapDir, key + '.txt'), 'utf8') : '';
  page.key = key; page.hash = hash; page.unchanged = Boolean(old && old.hash === hash);

  const text = flat(page.text);
  const looseText = loose(page.text);
  const timePage = rec.time_source_url ? pages.get(rec.time_source_url) : page;
  // A missing or changed time must not be renewed by a second read of only the date.
  const timeChanged = Boolean(rec.time_quote && (!timePage?.ok ||
    !(' ' + loose(timePage.text) + ' ').includes(' ' + loose(rec.time_quote) + ' ')));
  const quoteOk = rec.source_quote ? looseText.includes(loose(rec.source_quote)) : null;
  const upcoming = ((rec.schedule && rec.schedule.next_closes) || []).filter((c) => c && c.date >= today);
  const near = upcoming.filter((c) => (Date.parse(c.date) - Date.parse(today)) / 86400000 <= NEAR_DAYS);
  const dates = upcoming.map((c) => ({ date: c.date, found: dateOnPage(c.date, text) }));
  const nearMissing = near.filter((c) => dateOnPage(c.date, text) === 'no').map((c) => c.date);
  const alarmNow = ALARM.test(page.text) ? page.text.match(ALARM)[0] : '';
  const alarmNew = alarmNow && !(oldText && ALARM.test(oldText));
  const expectsDates = rec.schedule && rec.schedule.kind === 'fixed-dates' && !upcoming.length;

  const worries = [];
  if (rec.schedule?.early_action?.quote && !(' ' + looseText + ' ').includes(' ' + loose(rec.schedule?.early_action?.quote) + ' ')) {
    results.push({ ...out, verdict: 'disagrees', why: 'The required action before closing no longer matches the official timetable. Review the applicant dates.', dates, key });
    continue;
  }
  if (timeChanged) {
    results.push({ ...out, verdict: 'disagrees', why: (timePage?.ok ? 'Closing time quote no longer matches. ' : 'Time source unavailable: ' + (timePage?.why || 'check URL') + '. ') + (rec.time_source_url || url), dates, key });
    continue;
  }
  if (rec.awaiting_round && !page.unchanged) worries.push('waiting for a new round and the source changed. Check for published closing dates');
  if (quoteOk === false) worries.push('the quoted words are no longer on the page');
  if (quoteOk === null && !near.length) worries.push('the record has no quote to check against');
  if (nearMissing.length) worries.push(`closing date ${nearMissing.join(', ')} was not found on the page`);
  if (alarmNew && rec.schedule.kind !== 'closed') worries.push(`the page now says "${alarmNow}"`);
  if (expectsDates) worries.push('the register has no upcoming date for this fund, so the page may have new ones');

  results.push({ ...out, verdict: worries.length ? 'second read' : 'confirmed', why: worries.join('; '), dates, key, unchanged: page.unchanged, how: page.how || 'page' });
}

// ---------- save page copies for next week ----------
for (const [url, page] of pages) {
  if (!page.ok || !page.key) continue;
  writeFileSync(join(snapDir, page.key + '.json'), JSON.stringify({ url, hash: page.hash, fetched_on: today, length: page.text.length }) + '\n');
  writeFileSync(join(snapDir, page.key + '.txt'), page.text);
}

// ---------- second read by a different model (Gemini, through the Antigravity CLI) ----------
const outDir = join(here, '_build');
const packDir = join(outDir, 'recheck');
if (existsSync(packDir)) rmSync(packDir, { recursive: true, force: true });
mkdirSync(packDir, { recursive: true });
const recById = new Map(records.map((r) => [r.rec.id, r.rec]));
const unsure = results.filter((r) => r.verdict === 'second read');

function excerpt(text, rec) {
  if (text.length <= 14000) return text;
  const words = [...new Set(loose(`${rec.fund} ${rec.funder}`).split(' ').filter((w) => w.length > 4))];
  const hot = new RegExp(`clos|deadline|due |round|open|appl|${MONTHS.join('|')}|20\\d\\d${words.length ? '|' + words.join('|') : ''}`, 'gi');
  const marks = new Array(Math.ceil(text.length / 500)).fill(0);
  for (const m of text.matchAll(hot)) marks[Math.floor(m.index / 500)]++;
  const order = marks.map((n, i) => [n, i]).sort((a, b) => b[0] - a[0]).slice(0, 26).map((x) => x[1]).sort((a, b) => a - b);
  return order.map((i) => text.slice(i * 500, i * 500 + 500)).join('\n[...]\n');
}
for (const r of unsure) {
  const rec = recById.get(r.id);
  const page = pages.get(r.url);
  writeFileSync(join(packDir, r.id + '.txt'), [
    `FUND ID: ${rec.id}`,
    `FUND: ${rec.funder}: ${rec.fund}`,
    `WHAT OUR REGISTER SAYS (last checked ${rec.checked_on}):`,
    `  open or closed: ${rec.schedule.kind}`,
    `  pattern: ${rec.schedule.pattern || '(none)'}`,
    `  upcoming closing dates: ${((rec.schedule.next_closes || []).filter((c) => c.date >= today).map((c) => c.date + (c.time ? ' ' + c.time : '') + (c.label ? ' (' + c.label + ')' : '')).join('; ')) || '(none recorded)'}`,
    `WHY IT NEEDS A SECOND READ: ${r.why}`,
    `OFFICIAL PAGE: ${r.url}`,
    `TEXT OF THE OFFICIAL PAGE, FETCHED ${today}${page.text.length > 14000 ? ' (the most relevant parts of a long page)' : ''}:`,
    '-----',
    excerpt(page.text, rec),
  ].join('\n'));
}

const verdicts = new Map();
if (GEMINI && unsure.length) {
  if (!existsSync(AGY)) console.log(`Antigravity CLI not found at ${AGY}. Skipping the second read.`);
  else {
    const folder = packDir.replace(/\\/g, '/');
    const settings = join(outDir, 'recheck-agy-settings.json');
    writeFileSync(settings, JSON.stringify({ permissions: { allow: [`read_file(${folder})`, `write_file(${folder})`] } }), 'ascii');
    const BATCH = 8;
    for (let i = 0; i < unsure.length; i += BATCH) {
      const batch = unsure.slice(i, i + BATCH);
      const answerFile = join(packDir, `answers-${i / BATCH + 1}.json`);
      const prompt = [
        'You are the second checker for a register of New Zealand community grant funds. A wrong date would send volunteers to a closed fund, so be strict and never guess.',
        `Today is ${today} (New Zealand). Use your read-file tool, not shell commands, to read each of these files. Each holds what our register says about one fund, then the text of the fund's official web page fetched today:`,
        ...batch.map((r) => `- ${folder}/${r.id}.txt`),
        '',
        'For each file decide, from the page text only:',
        '- "matches": the page text supports what the register says (same open or closed state, and every upcoming closing date the register lists is stated or clearly implied by a rule on the page).',
        '- "differs": the page text clearly states something different (a different closing date, a new round with dates the register lacks, or the fund is now closed, paused or fully allocated). Say exactly what the page states.',
        '- "cannot-tell": the page text does not show enough to decide (for example the dates are in a PDF or a table that did not come through).',
        '',
        `Write your answers with your write-file tool to ${answerFile.replace(/\\/g, '/')} as a JSON array, one object per file, exactly in this shape and nothing else in the file:`,
        '[{"id":"the FUND ID","verdict":"matches|differs|cannot-tell","page_says":"under 25 words, the words on the page that decided it","dates_on_page":["YYYY-MM-DD"],"reason":"under 25 words"}]',
        'Then reply with the single word DONE.',
      ].join('\n');
      console.log(`  Gemini second read: funds ${i + 1} to ${i + batch.length} of ${unsure.length}`);
      const run = spawnSync(AGY, ['-p', prompt, '--output-format', 'json', '--mode', 'accept-edits', '--print-timeout', '8m', '--settings', settings], { cwd: packDir, encoding: 'utf8', timeout: 9 * 60000, windowsHide: true });
      let answers = [];
      try {
        answers = JSON.parse(readFileSync(answerFile, 'utf8').replace(/^\uFEFF/, ''));
      } catch (err) {
        // Fall back to a JSON array in the reply itself.
        try {
          const reply = JSON.parse(run.stdout.slice(run.stdout.indexOf('{'))).response || '';
          answers = JSON.parse(reply.slice(reply.indexOf('['), reply.lastIndexOf(']') + 1));
        } catch (err2) { console.log('    no usable answer for this batch; those funds are left as they are'); }
      }
      for (const a of Array.isArray(answers) ? answers : []) {
        if (a && batch.some((r) => r.id === a.id) && ['matches', 'differs', 'cannot-tell'].includes(a.verdict)) verdicts.set(a.id, a);
      }
    }
  }
}

// A second read only renews a fund when it agrees AND the dates it read match the register's near dates.
for (const r of results) {
  const v = verdicts.get(r.id);
  if (!v) continue;
  const rec = recById.get(r.id);
  const near = ((rec.schedule.next_closes || []).filter((c) => c.date >= today && (Date.parse(c.date) - Date.parse(today)) / 86400000 <= NEAR_DAYS)).map((c) => c.date);
  const seen = new Set(Array.isArray(v.dates_on_page) ? v.dates_on_page : []);
  r.second = v;
  if (v.verdict === 'matches' && near.every((d) => seen.has(d))) r.verdict = 'confirmed by second read';
  else if (v.verdict === 'differs') r.verdict = 'disagrees';
  else if (v.verdict === 'matches') { r.verdict = 'second read'; r.why += '; Gemini agreed but did not list the same near dates'; }
}

// ---------- write back ----------
let renewed = 0, disputed = 0;
if (WRITE) {
  const touched = new Set();
  for (const r of results) {
    const rec = recById.get(r.id);
    if (r.verdict === 'confirmed' || r.verdict === 'confirmed by second read') {
      rec.checked_on = today;
      rec.checked_how = r.verdict === 'confirmed' ? 'auto: the quoted words and near dates are still on the official page' : 'second read by Gemini of the official page text';
      renewed++; touched.add(r.file);
    } else if (r.verdict === 'disagrees') {
      rec.dispute = `Verification on ${today} needs review: ${String(r.second?.reason || r.second?.page_says || r.why || '').replace(/[\u2013\u2014]/g, '-').slice(0, 200)}`;
      disputed++; touched.add(r.file);
    }
  }
  for (const file of touched) writeFileSync(join(here, file), JSON.stringify(data[file], null, 2) + '\n');
}

// ---------- report ----------
const count = (v) => results.filter((r) => r.verdict === v).length;
const lines = [
  PARTIAL ? `# Re-check of a chosen set of funds, ${today}` : `# Weekly re-check, ${today}`, '',
  `${records.length} funds, ${urls.length} official pages.`, '',
  `- Confirmed by the page itself: ${count('confirmed')}`,
  `- Confirmed by a second read (Gemini): ${count('confirmed by second read')}`,
  `- Verification disagreements: ${count('disagrees')}`,
  `- Still unsure (left alone; held out of drafts once a week old): ${count('second read')}`,
  `- Page would not load (left alone; held out of drafts once a week old): ${count('page failed')}`,
  `- Read with a real browser because the plain page was empty: ${results.filter((r) => r.how === 'browser').length} funds. Read from a PDF: ${results.filter((r) => r.how === 'pdf').length} funds.`,
  ...(browserNote ? [`- ${browserNote}`] : []),
  WRITE ? `- Records renewed in the register: ${renewed}. Marked in dispute: ${disputed}.` : '- Look-only run: nothing in the register was changed.', '',
];
const section = (title, verdict, row) => {
  const rows = results.filter((r) => r.verdict === verdict);
  if (!rows.length) return;
  lines.push(`## ${title} (${rows.length})`, '');
  for (const r of rows) lines.push(`- **${r.id}** (${r.file}): ${row(r)} ${r.url}`);
  lines.push('');
};
section('Verification disagreements', 'disagrees', (r) => !r.second ? r.why : `${r.second.reason || ''} Page says: "${r.second.page_says || ''}".`);
section('Still unsure, needs a person or a research agent', 'second read', (r) => `${r.why}.${r.second ? ' Gemini: ' + (r.second.reason || r.second.verdict) + '.' : ''}`);
section('Page would not load', 'page failed', (r) => `${r.why}.`);
mkdirSync(outDir, { recursive: true });
const reportName = PARTIAL ? 'recheck-partial' : 'recheck';
writeFileSync(join(outDir, reportName + '.md'), lines.join('\n'));
writeFileSync(join(outDir, reportName + '.json'), JSON.stringify(results.map(({ second, ...r }) => ({ ...r, second: second || null })), null, 2) + '\n');
console.log(lines.slice(4, lines.indexOf('', 4)).join('\n'));
console.log(`Report: ${join(outDir, reportName + '.md')}`);
