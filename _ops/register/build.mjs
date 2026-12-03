// Checks the national funder register and builds a draft for every edition.
//
//   node _ops/register/build.mjs                 check + build for today's NZ date
//   node _ops/register/build.mjs --date 2026-12-07   build as if it were that day (the send day)
//   node _ops/register/build.mjs --check         check only, write nothing
//
// Output goes to _ops/register/_build/ (not in git):
//   coverage.md              one line per edition: how many funds, how many dated, ready or not
//   problems.md              every record that broke a rule in README.md
//   <edition>.html           draft issue in the same layout as <region>/sample.html
//   <edition>.taste.json     the three cards for the sign-up page
//   <edition>.facebook.txt   draft Facebook post
//
// Drafts are drafts. An editor reads them before anything is sent or posted.

import { readFileSync, writeFileSync, readdirSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const checkOnly = args.includes('--check');
const dateArg = args.includes('--date') ? args[args.indexOf('--date') + 1] : null;
const today = dateArg || new Date().toLocaleDateString('en-CA', { timeZone: 'Pacific/Auckland' });
if (!/^\d{4}-\d{2}-\d{2}$/.test(today)) throw new Error('Bad --date, use YYYY-MM-DD');

const readJson = (file) => JSON.parse(readFileSync(join(here, file), 'utf8').replace(/^﻿/, ''));
const districtsFile = readJson('districts.json');
const editions = districtsFile.editions;
const knownDistricts = new Set(Object.values(editions).flatMap((e) => e.districts));
const venueFile = readJson('gaming-societies-by-district.json');

const SKIP = new Set(['districts.json', 'gaming-societies-by-district.json']);
const TYPES = new Set(['gaming-trust', 'council', 'community-trust', 'government', 'energy-trust', 'sports-trust', 'foundation', 'other']);
const KINDS = new Set(['fixed-dates', 'monthly', 'open-all-year', 'closed', 'unknown']);
const CONF = new Set(['verified', 'partly', 'unverified']);

// ---------- load ----------
const records = [];
const problems = [];
const note = (level, rec, msg) => problems.push({ level, file: rec.__file, id: rec.id || '(no id)', msg });

for (const file of readdirSync(here).filter((f) => f.endsWith('.json') && !SKIP.has(f)).sort()) {
  let data;
  try { data = readJson(file); } catch (err) {
    problems.push({ level: 'error', file, id: '(file)', msg: 'Not valid JSON: ' + err.message });
    continue;
  }
  const list = Array.isArray(data) ? data : data.records || data.funds || [];
  if (!list.length) problems.push({ level: 'warn', file, id: '(file)', msg: 'No records found in this file' });
  for (const rec of list) records.push({ ...rec, __file: file });
}

// ---------- check ----------
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z')) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;
const strings = (value, out = []) => {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) value.forEach((v) => strings(v, out));
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) if (k !== '__file') strings(v, out);
  return out;
};
const seen = new Map();
for (const rec of records) {
  for (const field of ['id', 'funder', 'fund', 'type', 'source_url', 'checked_on', 'confidence']) {
    if (!rec[field] || typeof rec[field] !== 'string') note('error', rec, `Missing ${field}`);
  }
  if (rec.id) {
    if (seen.has(rec.id)) note('error', rec, `Same id as a record in ${seen.get(rec.id)}`);
    else seen.set(rec.id, rec.__file);
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(rec.id)) note('warn', rec, 'id should be short kebab-case');
  }
  if (rec.type && !TYPES.has(rec.type)) note('error', rec, `Unknown type "${rec.type}"`);
  if (rec.confidence && !CONF.has(rec.confidence)) note('error', rec, `Unknown confidence "${rec.confidence}"`);
  if (!Array.isArray(rec.areas) || !rec.areas.length) note('error', rec, 'areas is empty');
  else for (const area of rec.areas) if (area !== 'NZ' && !knownDistricts.has(area)) note('error', rec, `Area "${area}" is not a district name from districts.json`);
  const sched = rec.schedule;
  if (!sched || !KINDS.has(sched.kind)) note('error', rec, 'schedule.kind is missing or unknown');
  else {
    if (sched.next_closes != null && !Array.isArray(sched.next_closes)) note('error', rec, 'schedule.next_closes must be a list');
    for (const close of sched.next_closes || []) {
      if (!close || !isDate(close.date || '')) note('error', rec, `Bad closing date "${close && close.date}"`);
    }
    if (sched.kind === 'fixed-dates' && !(sched.next_closes || []).some((c) => c.date >= today)) note('warn', rec, 'fixed-dates but no closing date from today on');
  }
  if (rec.checked_on && !isDate(rec.checked_on)) note('error', rec, `Bad checked_on "${rec.checked_on}"`);
  for (const field of ['apply_url', 'source_url']) {
    if (rec[field] && !/^https:\/\//.test(rec[field])) note(/^http:\/\//.test(rec[field]) ? 'warn' : 'error', rec, `${field} is not an https link`);
  }
  if (rec.confidence === 'verified' && !rec.source_quote) note('warn', rec, 'verified but no source_quote');
  if (rec.source_quote && rec.source_quote.trim().split(/\s+/).length > 15) note('warn', rec, 'source_quote is over 15 words');
  for (const text of strings(rec)) {
    if (/[–—]/.test(text)) { note('error', rec, 'Has an en or em dash: ' + text.slice(0, 60)); break; }
  }
  for (const text of strings({ ...rec, apply_url: '', source_url: '' })) {
    const mail = text.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[a-z]{2,}/);
    if (mail && /^[a-z]+[._][a-z]+@/i.test(mail[0])) {
      note('warn', rec, `Check this email is a generic one, not a person: ${mail[0]}`);
      break;
    }
  }
}

// The same fund written up by two researchers, under two ids.
const norm = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const byName = new Map();
for (const rec of records) {
  const key = norm(rec.funder) + ' | ' + norm(rec.fund);
  const first = byName.get(key);
  if (first && first.id !== rec.id) note('warn', rec, 'Looks like the same fund as ' + first.id + ' in ' + first.__file);
  else if (!first) byName.set(key, rec);
}
// Two files pointing at the same official page with a similar fund name.
const pageKey = (u) => String(u || '').replace(/^https?:\/\/(www\.)?/, '').replace(/[\/#?]+$/, '').toLowerCase();
const byPage = new Map();
for (const rec of records) {
  const key = pageKey(rec.source_url) + ' | ' + norm(rec.fund).split(' ').slice(0, 2).join(' ');
  const first = byPage.get(key);
  if (first && first.__file !== rec.__file) note('warn', rec, `Same source page and a similar name to ${first.id} in ${first.__file}. Check it is not the same fund twice`);
  else if (!first) byPage.set(key, rec);
}

// ---------- helpers ----------
const DAY = 86400000;
const toMs = (iso) => Date.parse(iso + 'T00:00:00Z');
const daysFromToday = (iso) => Math.round((toMs(iso) - toMs(today)) / DAY);
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const FULLWD = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const FULLMON = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const shortDate = (iso) => {
  const d = new Date(iso + 'T00:00:00Z');
  const year = iso.slice(0, 4) === today.slice(0, 4) ? '' : ' ' + iso.slice(0, 4);
  return `${WD[d.getUTCDay()]} ${d.getUTCDate()} ${MON[d.getUTCMonth()]}${year}`;
};
const longDate = (iso) => {
  const d = new Date(iso + 'T00:00:00Z');
  return `${FULLWD[d.getUTCDay()]} ${d.getUTCDate()} ${FULLMON[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
};
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const sentence = (s) => { const t = String(s || '').trim(); return !t ? '' : /[.!?]$/.test(t) ? t : t + '.'; };
const shortArea = (name) => name.replace(/ (District|City|Territory)$/, '');
const listWords = (items) => items.length < 2 ? items.join('') : items.slice(0, -1).join(', ') + ' and ' + items[items.length - 1];
const title = (rec) => {
  const funder = rec.funder.replace(/\s*\([^)]*\)\s*$/, '').replace(/\s+(Limited|Ltd|Incorporated|Inc)\.?$/, '');
  if (rec.type === 'gaming-trust') return funder;
  return rec.fund.toLowerCase().includes(funder.toLowerCase().split(' ')[0]) ? rec.fund : `${funder}: ${rec.fund}`;
};
const link = (rec) => rec.source_url || rec.apply_url;

// Which trusts have venues in which district, from the DIA venue list.
const venuesFor = (rec, districts) => {
  if (rec.type !== 'gaming-trust' || !rec.dia_name) return [];
  const out = [];
  for (const district of districts) {
    const row = (venueFile.districts[district] || []).find((r) => r.society === rec.dia_name);
    if (row) out.push({ district, venues: row.venues });
  }
  return out;
};

// ---------- build each edition ----------
const SOON_DAYS = 56;
const STALE_DAYS = 7; // a fund not re-read in the last week is held back until it is
const coverage = [];
const outputs = [];

for (const [slug, edition] of Object.entries(editions)) {
  const districts = edition.districts;
  const mine = records.filter((r) => Array.isArray(r.areas) && r.areas.some((a) => a === 'NZ' || districts.includes(a)));
  const usable = mine.filter((r) => r.confidence !== 'unverified' && r.schedule && KINDS.has(r.schedule.kind));
  const thisWeek = [], soon = [], later = [], open = [], left = [];

  for (const rec of usable) {
    const dates = (rec.schedule.next_closes || []).filter((c) => c && isDate(c.date || '') && c.date >= today).sort((a, b) => a.date.localeCompare(b.date));
    const next = dates[0];
    const age = isDate(rec.checked_on || '') ? -daysFromToday(rec.checked_on) : 999;
    const item = { rec, next, after: dates[1], venues: venuesFor(rec, districts), age, hold: age > STALE_DAYS || Boolean(rec.dispute) };
    if (next && daysFromToday(next.date) <= 6) thisWeek.push(item);
    else if (next && daysFromToday(next.date) <= SOON_DAYS) soon.push(item);
    else if (next) later.push(item);
    else if (rec.schedule.kind === 'open-all-year' || (rec.schedule.kind === 'monthly' && rec.schedule.pattern)) open.push(item);
    else left.push(item);
  }
  const byDate = (a, b) => a.next.date.localeCompare(b.next.date) || title(a.rec).localeCompare(title(b.rec));
  thisWeek.sort(byDate); soon.sort(byDate); later.sort(byDate);
  // Local funds first in "Open now", then the wider ones.
  const reach = (item) => item.rec.areas.includes('NZ') ? 2 : item.rec.areas.length > districts.length + 3 ? 1 : 0;
  open.sort((a, b) => reach(a) - reach(b) || title(a.rec).localeCompare(title(b.rec)));

  const fresh = [...thisWeek, ...soon, ...later, ...open].filter((i) => !i.hold);
  const stale = usable.length - left.length - fresh.length;
  const dated = [...thisWeek, ...soon].filter((i) => !i.hold).length;
  const verified = mine.filter((r) => r.confidence === 'verified').length;
  const ready = fresh.length >= 12 && dated >= 3;
  coverage.push({ slug, name: edition.name, wave: edition.wave, total: mine.length, verified, dated, stale, open: open.length, later: later.length, left: left.length + (mine.length - usable.length), ready });

  // ----- draft issue -----
  const where = (item) => {
    if (item.venues.length) {
      const parts = item.venues.map((v) => `${v.venues} in ${shortArea(v.district)}`);
      const total = item.venues.reduce((n, v) => n + v.venues, 0);
      return `For groups near its gaming venues (${districts.length > 1 ? listWords(parts) : total + ' in ' + shortArea(districts[0])}). `;
    }
    return item.rec.area_note ? sentence(item.rec.area_note) + ' ' : '';
  };
  const closeLine = (close) => `${shortDate(close.date)}${close.time ? ', ' + close.time : ''}`;
  const entry = (item, showDate) => {
    const { rec, next, after } = item;
    const bits = [where(item), sentence(rec.who_can_apply), rec.amounts ? sentence(rec.amounts) : '', !next && rec.schedule.pattern ? sentence(rec.schedule.pattern) : ''];
    if (next && next.label) bits.push(sentence(next.label.charAt(0).toUpperCase() + next.label.slice(1)));
    if (showDate && after) bits.push(`The one after this closes ${closeLine(after)}.`);
    const dateHtml = showDate && next ? ` <span class="d">Closes ${esc(daysFromToday(next.date) === 0 ? 'TODAY, ' : '')}${esc(closeLine(next))}</span>` : '';
    const warn = (text) => ` <span style="background:#ffe08a">[EDITOR: ${text}]</span>`;
    const flag = (rec.dispute ? warn('in dispute, leave out until settled') : '') + (item.age > STALE_DAYS ? warn(`last checked ${rec.checked_on}, re-read the funder page before sending`) : '') + (rec.confidence === 'partly' ? warn('only partly verified, check before sending') : '');
    return `<div class="g"><b>${esc(title(rec))}</b>${dateHtml}${flag}<p>${esc(bits.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim())} <a href="${esc(link(rec))}">Details</a></p></div>`;
  };
  const oneLine = (item) => `<div class="g"><p>${esc(title(item.rec))} closes ${esc(daysFromToday(item.next.date) === 0 ? 'TODAY, ' : '')}${esc(closeLine(item.next))}. <a href="${esc(link(item.rec))}">Details</a></p></div>`;
  const section = (heading, body) => body.length ? `<div class="s"><h2>${heading}</h2>\n${body.join('\n')}\n</div>\n` : '';
  const day = edition.day || 'Monday';
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(edition.name)} Funding (draft)</title>
<style>body{margin:0;background:#eef2f0;font-family:Arial,Helvetica,sans-serif;color:#222}
.w{max-width:600px;margin:0 auto;background:#fff}.h{background:#1f5f4a;color:#fff;padding:22px 24px}.h h1{margin:0;font-size:24px}.h p{margin:6px 0 0;font-size:14px;opacity:.9}
.s{padding:18px 24px;border-bottom:1px solid #e3e3e3}h2{font-size:18px;margin:0 0 10px;color:#1f5f4a}
.g{margin:0 0 14px}.g b{font-size:15px}.g .d{color:#b23a1d;font-weight:bold;font-size:14px}.g p{margin:3px 0;font-size:14px;line-height:1.4}a{color:#1f5f4a}
.tip{background:#eaf5ef;padding:12px;border-radius:6px;font-size:14px;line-height:1.45}.draft{background:#ffe08a;padding:10px 16px;font-size:13px;line-height:1.4}
.f{padding:18px 24px;font-size:12px;color:#666;line-height:1.5}</style></head><body><div class="w">
<div class="draft"><b>DRAFT built from the register on ${esc(longDate(today))}.</b> ${fresh.length} funds checked in the last week (${stale} held back as stale or in dispute), ${dated} with a closing date in the next 8 weeks. Not checked by an editor yet. Do not send.</div>
<div class="h"><h1>${esc(edition.name)} Funding</h1><p>${esc(longDate(today))} &middot; Free weekly email for ${esc(edition.name)} clubs, schools, marae and community groups</p></div>
<div class="s"><p style="margin:0;font-size:15px;line-height:1.5">Kia ora! Here are the funding rounds closing soon and open now for ${esc(edition.name)} groups. Each entry links to the funder, so you can check the details and apply.</p></div>
${section('Closing this week', thisWeek.map(oneLine))}${section('Closing soon', [...thisWeek, ...soon].map((i) => entry(i, true)))}${section('Open now', open.map((i) => entry(i, false)))}${section('Coming up', later.map(oneLine))}<div class="s"><h2>Tip of the week</h2><div class="tip">[EDITOR: write this week's tip]</div></div>
<div class="f"><p><b>Please check with the funder.</b> Dates and criteria can change without notice. Always confirm on the funder's own website before you apply. This email is a free guide only and isn't linked to any funder.</p></div>
</div></body></html>
`;

  const taste = [...thisWeek, ...soon, ...later].filter((i) => daysFromToday(i.next.date) >= 1 && i.rec.confidence === 'verified' && !i.hold).slice(0, 3)
    .map((i) => ({ title: title(i.rec), closes: shortDate(i.next.date), url: link(i.rec), closes_iso: i.next.date }));

  const fbItems = [...thisWeek, ...soon].filter((i) => i.rec.confidence === 'verified' && !i.hold).slice(0, 5);
  const facebook = fbItems.length ? [
    `Grant deadlines coming up for ${edition.name} clubs and community groups:`,
    '',
    ...fbItems.map((i) => `${title(i.rec)}: closes ${daysFromToday(i.next.date) === 0 ? 'today, ' : ''}${closeLine(i.next)}`),
    '',
    edition.wave === 0
      ? `The full list goes out free every ${day}: https://nzgrants.org/${slug}/`
      : `[EDITOR: this region is not live yet. Add the sign-up link once its page exists.]`,
    'Always check the funder\'s own page before you apply.',
    '',
  ].join('\n') : '';

  outputs.push({ slug, html, taste, facebook });
}

// ---------- report ----------
const errors = problems.filter((p) => p.level === 'error');
const warns = problems.filter((p) => p.level === 'warn');
const pad = (s, n) => String(s).padEnd(n);
console.log(`Register: ${records.length} records in ${new Set(records.map((r) => r.__file)).size} files. Built for ${today}.`);
console.log(`${errors.length} errors, ${warns.length} warnings.`);
console.log('');
console.log(pad('Edition', 30) + pad('Wave', 6) + pad('Funds', 7) + pad('Verified', 10) + pad('Dated 8wk', 11) + pad('Stale', 7) + pad('Open', 6) + 'Ready');
for (const c of coverage) console.log(pad(c.name, 30) + pad(c.wave, 6) + pad(c.total, 7) + pad(c.verified, 10) + pad(c.dated, 11) + pad(c.stale, 7) + pad(c.open, 6) + (c.ready ? 'yes' : 'no'));

if (!checkOnly) {
  const out = join(here, '_build');
  mkdirSync(out, { recursive: true });
  for (const o of outputs) {
    writeFileSync(join(out, `${o.slug}.html`), o.html);
    writeFileSync(join(out, `${o.slug}.taste.json`), JSON.stringify(o.taste, null, 2) + '\n');
    writeFileSync(join(out, `${o.slug}.facebook.txt`), o.facebook);
  }
  writeFileSync(join(out, 'coverage.md'), [
    `# Register coverage, built for ${today}`, '',
    `${records.length} records. An edition is ready when it has at least 12 funds checked in the last 7 days and 3 with a closing date in the next 8 weeks. A fund not checked in the last 7 days, or marked in dispute, is held back.`, '',
    '| Edition | Wave | Funds | Verified | Dated in 8 weeks | Stale or disputed | Open all year | Later | Not usable | Ready |', '|---|---|---|---|---|---|---|---|---|---|',
    ...coverage.map((c) => `| ${c.name} | ${c.wave} | ${c.total} | ${c.verified} | ${c.dated} | ${c.stale} | ${c.open} | ${c.later} | ${c.left} | ${c.ready ? 'yes' : 'no'} |`), '',
  ].join('\n'));
  writeFileSync(join(out, 'problems.md'), [
    `# Register problems, ${today}`, '', `${errors.length} errors, ${warns.length} warnings.`, '',
    ...problems.map((p) => `- ${p.level.toUpperCase()} ${p.file} ${p.id}: ${p.msg}`), '',
  ].join('\n'));
  console.log(`\nDrafts written to ${out}`);
}
if (errors.length) {
  console.log('\nFirst errors:');
  for (const p of errors.slice(0, 15)) console.log(`  ${p.file} ${p.id}: ${p.msg}`);
  process.exitCode = 1;
}
