// The weekly re-check. Reads every fund's official page again and decides, fund by fund:
//
//   confirmed   the page still says what the register says  -> checked_on is renewed
//   second read something moved, or the page could not prove it -> a different AI model reads the page text
//   page failed the page would not load                       -> left alone; it goes stale and is held out of drafts
//
// Nothing here guesses. A fund is only renewed when the words on the official page still back it up.
// Anything unsure is left to go stale, and build.mjs keeps stale funds out of every draft.
//
//   node _ops/register/recheck.mjs                    look only: fetch, compare, write the report
//   node _ops/register/recheck.mjs --write            also renew checked_on for confirmed funds
//   node _ops/register/recheck.mjs --write --gemini   also send the unsure ones to Gemini (Antigravity) for a second read
//   node _ops/register/recheck.mjs --only wellington  only records whose file name or id contains this text
//
// Report: _ops/register/_build/recheck.md   Page copies: _ops/register/_snapshots/ (not in git)

import { readFileSync, writeFileSync, readdirSync, mkdirSync, existsSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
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
const today = value('--date') || new Date().toLocaleDateString('en-CA', { timeZone: 'Pacific/Auckland' });
const AGY = process.env.AGY_PATH || 'C:\\Users\\nakiw\\agy\\bin\\agy.exe';
const NEAR_DAYS = 70; // every closing date this close must be found on the page

const SKIP = new Set(['districts.json', 'gaming-societies-by-district.json', 'tips.json']);
const files = readdirSync(here).filter((f) => f.endsWith('.json') && !SKIP.has(f)).sort();
const data = {};
const records = [];
for (const file of files) {
  data[file] = JSON.parse(readFileSync(join(here, file), 'utf8').replace(/^\uFEFF/, ''));
  for (const rec of data[file]) if (!only || file.includes(only) || String(rec.id).includes(only)) records.push({ rec, file });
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
        if (/pdf|octet-stream|msword|officedocument/i.test(type.join(' '))) return resolve({ ok: false, why: 'it is a PDF or document, not a web page' });
        const text = pageText(stdout.slice(0, cut));
        if (text.length < 300) return resolve({ ok: false, why: 'the page came back almost empty (it may need a real browser)' });
        if (BLOCKED.test(text.slice(0, 1500)) && text.length < 4000) return resolve({ ok: false, why: 'the site asked for a human check' });
        resolve({ ok: true, text });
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
    if (/pdf|octet-stream|msword|officedocument/i.test(type)) return { ok: false, why: 'it is a PDF or document, not a web page' };
    const text = pageText(await res.text());
    if (text.length < 300) return { ok: false, why: 'the page came back almost empty (it may need a real browser)' };
    if (BLOCKED.test(text.slice(0, 1500)) && text.length < 4000) return { ok: false, why: 'the site asked for a human check' };
    return { ok: true, text };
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
const urls = [...new Set(records.map((r) => r.rec.source_url).filter(Boolean))];
const pages = new Map();
console.log(`Re-check for ${today}: ${records.length} funds, ${urls.length} official pages to read.`);

const byHost = new Map();
for (const url of urls) {
  let host = 'bad';
  try { host = new URL(url).host; } catch (err) { /* handled below */ }
  if (!byHost.has(host)) byHost.set(host, []);
  byHost.get(host).push(url);
}
const queues = [...byHost.values()];
let done = 0;
async function worker() {
  for (;;) {
    const queue = queues.shift();
    if (!queue) return;
    for (const url of queue) { // one site at a time, politely
      let page;
      if (!/^https?:\/\//.test(url)) page = { ok: false, why: 'the link is not a web address' };
      else {
        page = await fetchPage(url);
        if (!page.ok && /too long|could not be reached|answered [45]|almost empty|human check/.test(page.why)) { await new Promise((r) => setTimeout(r, 1500)); const second = await curlPage(url); if (second.ok || /PDF/.test(second.why)) page = second; }
      }
      pages.set(url, page);
      done++;
      if (done % 40 === 0) console.log(`  ${done} of ${urls.length} pages read`);
      await new Promise((r) => setTimeout(r, 400));
    }
  }
}
await Promise.all(Array.from({ length: 8 }, worker));

// ---------- third way in: a real browser, for sites that only fill the page in with JavaScript ----------
// Needs Playwright (set NODE_PATH to a folder that has it) and Chrome. Without them this step is skipped.
const needBrowser = [...pages].filter(([, p]) => !p.ok && /almost empty|human check|answered 403/.test(p.why)).map(([url]) => url);
if (needBrowser.length && !flag('--no-browser')) {
  let chromium = null;
  try { chromium = createRequire(import.meta.url)('playwright').chromium; } catch (err) { console.log(`  ${needBrowser.length} pages need a real browser, but Playwright was not found (set NODE_PATH). Skipped.`); }
  if (chromium) {
    console.log(`  Opening ${needBrowser.length} pages in a real browser`);
    const chrome = process.env.PLAYWRIGHT_CHROME || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
    let browser = null;
    try {
      browser = await chromium.launch({ headless: true, ...(existsSync(chrome) ? { executablePath: chrome } : {}) });
      const context = await browser.newContext({ userAgent: UA, locale: 'en-NZ' });
      for (const url of needBrowser) {
        const tab = await context.newPage();
        try {
          await tab.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
          await tab.waitForTimeout(3500);
          const text = pageText(await tab.content());
          if (text.length >= 300 && !(BLOCKED.test(text.slice(0, 1500)) && text.length < 4000)) pages.set(url, { ok: true, text });
        } catch (err) { /* keep the earlier failure */ }
        await tab.close();
      }
    } catch (err) {
      console.log('  The browser would not start. Skipped.');
    } finally {
      if (browser) await browser.close();
    }
  }
}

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
  const quoteOk = rec.source_quote ? looseText.includes(loose(rec.source_quote)) : null;
  const upcoming = ((rec.schedule && rec.schedule.next_closes) || []).filter((c) => c && c.date >= today);
  const near = upcoming.filter((c) => (Date.parse(c.date) - Date.parse(today)) / 86400000 <= NEAR_DAYS);
  const dates = upcoming.map((c) => ({ date: c.date, found: dateOnPage(c.date, text) }));
  const nearMissing = near.filter((c) => dateOnPage(c.date, text) === 'no').map((c) => c.date);
  const alarmNow = ALARM.test(page.text) ? page.text.match(ALARM)[0] : '';
  const alarmNew = alarmNow && !(oldText && ALARM.test(oldText));
  const expectsDates = rec.schedule && rec.schedule.kind === 'fixed-dates' && !upcoming.length;

  const worries = [];
  if (quoteOk === false) worries.push('the quoted words are no longer on the page');
  if (quoteOk === null && !near.length) worries.push('the record has no quote to check against');
  if (nearMissing.length) worries.push(`closing date ${nearMissing.join(', ')} was not found on the page`);
  if (alarmNew && rec.schedule.kind !== 'closed') worries.push(`the page now says "${alarmNow}"`);
  if (expectsDates) worries.push('the register has no upcoming date for this fund, so the page may have new ones');

  results.push({ ...out, verdict: worries.length ? 'second read' : 'confirmed', why: worries.join('; '), dates, key, unchanged: page.unchanged });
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
      rec.dispute = `Second read on ${today} disagrees: ${String(r.second.reason || r.second.page_says || '').replace(/[\u2013\u2014]/g, '-').slice(0, 200)}`;
      disputed++; touched.add(r.file);
    }
  }
  for (const file of touched) writeFileSync(join(here, file), JSON.stringify(data[file], null, 2) + '\n');
}

// ---------- report ----------
const count = (v) => results.filter((r) => r.verdict === v).length;
const lines = [
  `# Weekly re-check, ${today}`, '',
  `${records.length} funds, ${urls.length} official pages.`, '',
  `- Confirmed by the page itself: ${count('confirmed')}`,
  `- Confirmed by a second read (Gemini): ${count('confirmed by second read')}`,
  `- Second read disagrees (now marked in dispute, held out of drafts): ${count('disagrees')}`,
  `- Still unsure (left alone; held out of drafts once a week old): ${count('second read')}`,
  `- Page would not load (left alone; held out of drafts once a week old): ${count('page failed')}`,
  WRITE ? `- Records renewed in the register: ${renewed}. Marked in dispute: ${disputed}.` : '- Look-only run: nothing in the register was changed.', '',
];
const section = (title, verdict, row) => {
  const rows = results.filter((r) => r.verdict === verdict);
  if (!rows.length) return;
  lines.push(`## ${title} (${rows.length})`, '');
  for (const r of rows) lines.push(`- **${r.id}** (${r.file}): ${row(r)} ${r.url}`);
  lines.push('');
};
section('Second read disagrees', 'disagrees', (r) => `${r.second.reason || ''} Page says: "${r.second.page_says || ''}".`);
section('Still unsure, needs a person or a research agent', 'second read', (r) => `${r.why}.${r.second ? ' Gemini: ' + (r.second.reason || r.second.verdict) + '.' : ''}`);
section('Page would not load', 'page failed', (r) => `${r.why}.`);
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'recheck.md'), lines.join('\n'));
writeFileSync(join(outDir, 'recheck.json'), JSON.stringify(results.map(({ second, ...r }) => ({ ...r, second: second || null })), null, 2) + '\n');
console.log(lines.slice(4, 11).join('\n'));
console.log(`Report: ${join(outDir, 'recheck.md')}`);
