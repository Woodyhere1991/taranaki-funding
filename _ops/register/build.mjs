import { issueFile, datedCopy } from '../issue-finder.mjs';
// Checks the national funder register and builds a draft for every edition.
//
//   node _ops/register/build.mjs                 check + build for today's NZ date
//   node _ops/register/build.mjs --date 2026-12-07   build as if it were that day (the send day)
//   node _ops/register/build.mjs --check         check only, write nothing
//   node _ops/register/build.mjs --publish       also write <region>/sample.html and data/taste-<region>.json
//                                                for every live region whose issue is "register" in _ops/regions.json.
//                                                Each is dated its next send day. Only verified funds checked in the
//                                                last 7 days go in, so a published issue has nothing left for an editor to fix.
//        --only kapiti,otago                     publish just these regions
//        --tip venues | --tip 3                  pick the tip (default: rotates by week)
//
// Output goes to _ops/register/_build/ (not in git):
//   coverage.md              one line per edition: how many funds, how many dated, ready or not
//   problems.md              every record that broke a rule in README.md
//   <edition>.html           draft issue in the same layout as <region>/sample.html
//   <edition>.taste.json     the three cards for the sign-up page
//   <edition>.facebook.txt   draft Facebook post
//   <edition>.deadlines.json  every verified, freshly checked closing date, with the districts it suits (used for invite emails)
//   <edition>.deadlines.md    a plain research sheet of every usable fund, for writing or checking an issue by hand
//
// Drafts are drafts. An editor reads them before anything is sent or posted.

import { formatIssue } from '../issue-layout.mjs';
import { readFileSync, writeFileSync, readdirSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const checkOnly = args.includes('--check');
const dateArg = args.includes('--date') ? args[args.indexOf('--date') + 1] : null;
const baseDate = dateArg || new Date().toLocaleDateString('en-CA', { timeZone: 'Pacific/Auckland' });
if (!/^\d{4}-\d{2}-\d{2}$/.test(baseDate)) throw new Error('Bad --date, use YYYY-MM-DD');
// "today" is the day an issue is written for. A published issue is written for its next send day.
let today = baseDate;
const publish = args.includes('--publish');
const only = args.includes('--only') ? args[args.indexOf('--only') + 1].split(',') : null;
const tipArg = args.includes('--tip') ? args[args.indexOf('--tip') + 1] : null;

const readJson = (file) => JSON.parse(readFileSync(join(here, file), 'utf8').replace(/^﻿/, ''));
const districtsFile = readJson('districts.json');
const editions = districtsFile.editions;
const knownDistricts = new Set(Object.values(editions).flatMap((e) => e.districts));
const venueFile = readJson('gaming-societies-by-district.json');
const pages = readJson('../regions.json').regions;
const tips = readJson('tips.json').tips;

const SKIP = new Set(['districts.json', 'gaming-societies-by-district.json', 'tips.json']);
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
// Match whole times, including the common NZ portal phrase "midnight (end of day)".
// A separate time quote must be checked on its official page by recheck.mjs.
const flatTime = (s) => String(s || '').toLowerCase().replace(/([ap])\.m\.?/g, '$1m')
  .replace(/(\d)[.](\d\d)/g, '$1:$2').replace(/:00(?=\s*[ap]m\b)/g, '')
  .replace(/(\d)\s+([ap]m\b)/g, '$1$2').replace(/[^a-z0-9:]+/g, ' ').trim();
const timeOnPage = (rec, time) => {
  const t = flatTime(time);
  if (!t) return false;
  return [rec.source_quote, rec.time_quote].some(q => (' ' + flatTime(q) + ' ').includes(' ' + t + ' '));
};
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
  if (rec.leave_out != null && (typeof rec.leave_out !== 'string' || !rec.leave_out.trim())) note('error', rec, 'leave_out must be a short reason in plain words');
  if (rec.edge_only != null) {
    if (typeof rec.edge_only !== 'object' || Array.isArray(rec.edge_only)) note('error', rec, 'edge_only must pair district names with plain words');
    else for (const [district, words] of Object.entries(rec.edge_only)) {
      if (!Array.isArray(rec.areas) || !rec.areas.includes(district)) note('error', rec, `edge_only names "${district}", which is not in areas`);
      if (typeof words !== 'string' || !words.trim()) note('error', rec, `edge_only for "${district}" needs plain words on who is inside`);
    }
  }
  if (rec.time_source_url && (!rec.time_quote || !/^https:\/\//.test(rec.time_source_url))) note('error', rec, 'A second time source requires HTTPS and its own quote');
  if (rec.time_quote != null && (typeof rec.time_quote !== 'string' || !rec.time_quote.trim() || rec.time_quote.trim().split(/\s+/).length > 15)) note('error', rec, 'A time quote must have 1 to 15 words');
  if (rec.awaiting_round && (!['unknown','closed'].includes(rec.schedule?.kind) || rec.schedule?.next_closes?.length || !rec.notes?.trim())) note('error',rec,'Check the unpublished round status before listing a date');
  const sched = rec.schedule;
  // Keep the official dates for source checks. The reader needs to act earlier
  // if submitting or obtaining the form is mandatory a week in advance.
  if (sched?.early_action != null) {
    const { kind, quote, days } = sched.early_action;
    const rule = kind === 'submit' ? /submitted (?:1|one) week prior to the closing date/i :
      kind === 'form' ? /access an application form at least (?:1|one) week before the round closes/i : null;
    if (sched.kind !== 'fixed-dates' || days !== 7 || typeof quote !== 'string' ||
        !rule?.test(quote) || quote.trim().split(/\s+/).length > 15) {
      note('error',rec,'Check the required action and lead time against the official timetable');
    }
  }
  if (!sched || !KINDS.has(sched.kind)) note('error', rec, 'schedule.kind is missing or unknown');
  else {
    if (sched.next_closes != null && !Array.isArray(sched.next_closes)) note('error', rec, 'schedule.next_closes must be a list');
    for (const close of sched.next_closes || []) {
      if (!close || !isDate(close.date || '')) note('error', rec, `Bad closing date "${close && close.date}"`);
      else if (close.time && close.date >= today && !timeOnPage(rec, close.time)) note('warn', rec, `Closing time "${close.time}" is not in either official quote, so issues leave the time out. Quote the words that state it to bring it back`);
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
function applicantDate(rec, listed) {
  const days = rec.schedule.early_action?.days;
  if (!Number.isInteger(days) || days < 1 || days > 365) return listed;
  // Never copy a clock time from a different day.
  const date = new Date(toMs(listed.date) - days * DAY).toISOString().slice(0,10);
  return { ...listed, date, listedDate: listed.date, time: null, action: rec.schedule.early_action.kind };
}
const actionLabel = c => c.action === 'form' ? 'Request form by' : c.action === 'submit' ? 'Submit by' : 'Closes';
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
  // The fund's own name is enough when it already says whose it is. A common first word ("Community ...") does not count.
  const first = funder.toLowerCase().split(' ')[0];
  const common = new Set(['community', 'the', 'new', 'sport', 'creative', 'regional', 'district', 'city', 'trust', 'te', 'ngā']);
  const says = common.has(first) ? rec.fund.toLowerCase().includes(funder.toLowerCase()) : rec.fund.toLowerCase().includes(first);
  return says ? rec.fund : `${funder}: ${rec.fund}`;
};
// The same sentence can sit in two fields of a record. Say it once.
const sayOnce = (text) => {
  const said = new Set();
  return text.split(/(?<=[.!?])\s+/).filter((s) => { const key = s.toLowerCase(); if (said.has(key)) return false; said.add(key); return true; }).join(' ');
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
const published = [];
const notPublished = [];
const nextSendDay = (dayName) => {
  const want = FULLWD.indexOf(dayName);
  for (let i = 0; i < 7; i++) {
    const iso = new Date(toMs(baseDate) + i * DAY).toISOString().slice(0, 10);
    if (new Date(iso + 'T00:00:00Z').getUTCDay() === want) return iso;
  }
  return baseDate;
};
for (const tip of tips) if (/[–—]/.test(tip)) problems.push({ level: 'error', file: 'tips.json', id: '(tip)', msg: 'Has an en or em dash: ' + tip.slice(0, 60) });

for (const [slug, edition] of Object.entries(editions)) {
  const districts = edition.districts;
  const page = pages[slug] || {};
  const publishThis = publish && page.live && page.issue === 'register' && (!only || only.includes(slug));
  today = publishThis ? nextSendDay(edition.day) : baseDate;
  const mine = records.filter((r) => Array.isArray(r.areas) && r.areas.some((a) => a === 'NZ' || districts.includes(a)));
  // leave_out: a fund readers cannot simply apply to (by invitation only, or a loan) is kept in the register but never listed.
  const usable = mine.filter((r) => r.confidence !== 'unverified' && !r.leave_out && r.schedule && KINDS.has(r.schedule.kind));
  const thisWeek = [], soon = [], later = [], open = [], left = [];

  for (const rec of usable) {
    const dates = (rec.schedule.next_closes || []).filter(c => c && isDate(c.date || ''))
      .map(c => applicantDate(rec,c)).filter(c => c.date >= today).sort((a,b) => a.date.localeCompare(b.date))
      .map((c) => (c.time && !timeOnPage(rec, c.time) ? { ...c, time: null } : c));
    const next = dates[0];
    // How long since the funder's page was last read, counted from the real day, not the issue's date.
    const age = isDate(rec.checked_on || '') ? Math.round((toMs(baseDate) - toMs(rec.checked_on)) / DAY) : 999;
    // A fund that reaches only a corner of this edition (every district of ours it names is in edge_only) is listed with those words, and never as a teaser.
    const named = rec.areas.includes('NZ') ? [] : districts.filter((d) => rec.areas.includes(d));
    const edge = rec.edge_only && named.length && named.every((d) => rec.edge_only[d]) ? listWords(named.map((d) => rec.edge_only[d])) : '';
    const item = { rec, next, after: dates[1], venues: venuesFor(rec, districts), age, edge, hold: age > STALE_DAYS || Boolean(rec.dispute) };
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

  const fresh = [...thisWeek, ...soon, ...later, ...open].filter((i) => !i.hold && i.rec.confidence === 'verified');
  const stale = usable.length - left.length - fresh.length;
  // Catch the same deadline under different record IDs before issuing the newsletter.
  const seenDeadlines = new Map();
  for (const { rec, next } of fresh) {
    if (!next) continue;
    const key = JSON.stringify([title(rec).trim().toLowerCase(), next.date, link(rec)]);
    if (seenDeadlines.has(key)) note('error', rec, slug + ': duplicate closing date for the same grant as ' + seenDeadlines.get(key));
    seenDeadlines.set(key, rec.id);
  }
  const dated = [...thisWeek, ...soon].filter((i) => !i.hold && i.rec.confidence === 'verified').length;
  const verified = mine.filter((r) => r.confidence === 'verified').length;
  const ready = fresh.length >= 12 && dated >= 3;
  coverage.push({ slug, name: edition.name, wave: edition.wave, total: mine.length, verified, dated, stale, open: open.length, later: later.length, left: left.length + (mine.length - usable.length), ready });

  // ----- draft issue -----
  const where = (item) => {
    // No venue counts: they change, and nobody can re-check them each week. The districts come from the DIA venue list.
    if (item.venues.length) return `For groups near its gaming venues in ${listWords(item.venues.map((v) => shortArea(v.district)))}; check its venue list. `;
    if (item.edge) return sentence('Only for ' + item.edge) + ' ';
    return item.rec.area_note ? sentence(item.rec.area_note) + ' ' : '';
  };
  const closeLine = (close) => `${shortDate(close.date)}${close.time ? ', ' + close.time : ''}`;
  const entry = (item, showDate) => {
    const { rec, next, after } = item;
    const bits = [where(item), sentence(rec.who_can_apply), rec.amounts ? sentence(rec.amounts) : '', !next && rec.schedule.pattern ? sentence(rec.schedule.pattern) : ''];
    if (next && next.label) bits.push(sentence(next.label.charAt(0).toUpperCase() + next.label.slice(1)));
    if (showDate && next?.listedDate) bits.unshift(next.action === 'form' ?
      `Request the form from ${rec.funder} at least a week before applications close on ${shortDate(next.listedDate)}.` :
      `Submit a complete and correct application one week before the listed cut-off of ${shortDate(next.listedDate)}.`);
    if (showDate && after) bits.push(after.listedDate ? `For the ${shortDate(after.listedDate)} round, ${actionLabel(after).toLowerCase()} ${closeLine(after)}.` : `The one after this closes ${closeLine(after)}.`);
    const dateHtml = showDate && next ? ` <span class="d">${actionLabel(next)} ${esc(daysFromToday(next.date) === 0 ? 'TODAY, ' : '')}${esc(closeLine(next))}</span>` : '';
    const warn = (text) => ` <span style="background:#ffe08a">[EDITOR: ${text}]</span>`;
    const flag = (rec.dispute ? warn('in dispute, leave out until settled') : '') + (item.age > STALE_DAYS ? warn(`last checked ${rec.checked_on}, re-read the funder page before sending`) : '') + (rec.confidence === 'partly' ? warn('only partly verified, check before sending') : '');
    return `<div class="g"><b>${esc(title(rec))}</b>${dateHtml}${flag}<p>${esc(sayOnce(bits.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim()))} <a href="${esc(link(rec))}">Details</a></p></div>`;
  };
  const oneLine = (item) => item.next?.listedDate ? entry(item, true) : `<div class="g"><p>${esc(title(item.rec))} ${actionLabel(item.next).toLowerCase()} ${esc(daysFromToday(item.next.date) === 0 ? 'TODAY, ' : '')}${esc(closeLine(item.next))}.${item.edge ? ' ' + esc(sentence('Only for ' + item.edge)) : ''} <a href="${esc(link(item.rec))}">Details</a></p></div>`;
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
${section('Closing this week', thisWeek.map((i) => entry(i, true)))}${section('Closing soon', soon.map((i) => entry(i, true)))}${section('Open now', open.map((i) => entry(i, false)))}${section('Coming up', later.map(oneLine))}<div class="s"><h2>Tip of the week</h2><div class="tip">[EDITOR: write this week's tip]</div></div>
<div class="f"><p><b>Please check with the funder.</b> Dates and criteria can change without notice. Always confirm on the funder's own website before you apply. This email is a free guide only and isn't linked to any funder.</p></div>
</div></body></html>
`;

  const taste = [...thisWeek, ...soon, ...later].filter((i) => daysFromToday(i.next.date) >= 1 && i.rec.confidence === 'verified' && !i.hold && !i.edge && String(link(i.rec) || '').startsWith('https://')).slice(0, 3)
    .map((i) => ({ title: title(i.rec), closes: (i.next.listedDate ? actionLabel(i.next) + ' ' : i.next.time ? i.next.time + ' ' : '') + shortDate(i.next.date), url: link(i.rec), closes_iso: i.next.date }));

  const fbItems = [...thisWeek, ...soon].filter((i) => i.rec.confidence === 'verified' && !i.hold && !i.edge).slice(0, 5);
  const facebook = fbItems.length ? [
    `Grant deadlines coming up for ${edition.name} clubs and community groups:`,
    '',
    ...fbItems.map((i) => `${title(i.rec)}: ${actionLabel(i.next).toLowerCase()} ${daysFromToday(i.next.date) === 0 ? 'today, ' : ''}${closeLine(i.next)}`),
    '',
    page.live
      ? `The full list goes out free every ${day}: https://nzgrants.org/${slug}/`
      : `[EDITOR: this region is not live yet. Add the sign-up link once its page exists.]`,
    'Always check the funder\'s own page before you apply.',
    '',
  ].join('\n') : '';

  // Closing dates that are safe to quote to a group, with the districts each one suits.
  // A gaming trust suits only the districts where it has venues; anything else suits the districts it names (or all of them if national).
  // A district the fund only reaches a corner of (edge_only) is left out, so nobody is told about a fund they cannot use.
  const deadlines = [...thisWeek, ...soon, ...later]
    .filter((i) => i.rec.confidence === 'verified' && !i.hold && !i.edge && String(link(i.rec) || '').startsWith('https://'))
    .map((i) => ({
      id: i.rec.id, title: title(i.rec), type: i.rec.type, closes_iso: i.next.date, closes: closeLine(i.next), url: link(i.rec),
      ...(i.next.listedDate ? { listed_close_iso: i.next.listedDate, action: i.next.action } : {}),
      fund: i.rec.fund, who: i.rec.who_can_apply || '', national: i.rec.areas.includes('NZ'),
      districts: i.rec.type === 'gaming-trust' ? i.venues.map((v) => v.district) : districts.filter((d) => i.rec.areas.includes('NZ') || (i.rec.areas.includes(d) && !(i.rec.edge_only && i.rec.edge_only[d]))),
    }));

  // A plain research sheet for whoever writes or checks this edition by hand: every usable fund, its dates,
  // the funder's own quoted words and the day they were last read.
  const sheetLine = (i) => `- ${title(i.rec)} | ${i.next ? `${actionLabel(i.next).toLowerCase()} ${closeLine(i.next)}${i.after ? ', then ' + closeLine(i.after) : ''}` : (i.rec.schedule.pattern || i.rec.schedule.kind)} | ${i.rec.confidence}${i.hold ? ', HELD BACK' : ''}, read ${i.rec.checked_on}${i.edge ? ` | only for ${i.edge}` : ''} | "${i.rec.source_quote || 'no quote'}" | ${link(i.rec)}` + (i.rec.schedule.early_action?.quote ? ' | Required action "' + i.rec.schedule.early_action?.quote + '". Listed cut-off ' + (i.next?.listedDate || 'to check') : '') + (i.rec.time_quote && !i.rec.schedule.early_action?.quote ? ' | Time rule "' + i.rec.time_quote + '" ' + (i.rec.time_source_url || link(i.rec)) : '');
  const sheetPart = (heading, items) => items.length ? [`## ${heading}`, '', ...items.map(sheetLine), ''] : [];
  const sheet = [`# ${edition.name}: deadlines from the register`, '',
    `Built for ${longDate(today)}. Each line: fund | next closing dates | how sure, and the day the funder's page was last read | the funder's own words | the page. A closing time is shown only when the quoted words state it. HELD BACK means it was not re-read this week or is in dispute, so do not use it.`, '',
    ...sheetPart('Closing this week', thisWeek), ...sheetPart('Closing soon', soon), ...sheetPart('Coming up', later), ...sheetPart('Open now', open)].join('\n');

  outputs.push({ slug, html, taste, facebook, deadlines, sheet });

  // ----- published issue: the public sample page, which is also the email -----
  if (publishThis) {
    // A fund goes in only when it is verified, freshly checked, and its link is a secure (https) one that will work from an inbox.
    const good = (i) => !i.hold && i.rec.confidence === 'verified' && String(link(i.rec) || '').startsWith('https://');
    const closing = [...thisWeek, ...soon].filter(good);
    // This week's full entries appear once, with the same eligibility and reminder support as later grants.
    const closingWeek = thisWeek.filter(good);
    const closingLocal = soon.filter((i) => good(i) && reach(i) < 2);
    const closingNational = soon.filter((i) => good(i) && reach(i) === 2);
    const openLocal = open.filter((i) => good(i) && reach(i) < 2);
    const openNational = open.filter((i) => good(i) && reach(i) === 2);
    const coming = later.filter(good).slice(0, 12);
    const firstSentence = (s) => { const t = String(s || '').trim(); const m = t.match(/^.*?[.!?](?=\s|$)/); return sentence(m ? m[0] : t); };
    const compact = (item) => `<div class="g"><p><b>${esc(title(item.rec))}.</b> ${esc(firstSentence(item.rec.who_can_apply))} <a href="${esc(link(item.rec))}">Details</a></p></div>`;
    // The tip. Tip 0 is made from the venue list; the rest come from tips.json and rotate by week.
    const trusts = usable.filter((r) => r.type === 'gaming-trust').map((r) => ({ name: title(r), venues: venuesFor(r, districts).reduce((n, v) => n + v.venues, 0) })).filter((t) => t.venues > 0).sort((a, b) => b.venues - a.venues || a.name.localeCompare(b.name));
    const venueTip = trusts.length < 2 ? '' : `Gaming trusts mostly fund groups near their own venues. ${trusts.length <= 6
      ? `For ${edition.name} groups that means ${listWords(trusts.map((t) => t.name))}, which all have venues here, so check those first.`
      : `For ${edition.name} groups, the trusts with the most venues here are ${listWords(trusts.slice(0, 6).map((t) => t.name))}, so check those first.`} Keep your latest financial statements, bank account proof and quotes ready in one folder too.`;
    const week = Math.floor(toMs(today) / (7 * DAY));
    let tipIndex = tipArg === 'venues' ? 0 : tipArg != null ? Number(tipArg) : week % (tips.length + 1);
    if (!Number.isInteger(tipIndex) || tipIndex < 0 || tipIndex > tips.length) throw new Error('Bad --tip');
    const tip = tipIndex === 0 ? (venueTip || tips[week % tips.length]) : tips[tipIndex - 1];
    const brand = `${edition.name} Funding`;
    const pageUrl = `https://nzgrants.org/${slug}/`;
    const issue = formatIssue(`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="/favicon.ico" sizes="any"><link rel="icon" href="/favicon.svg" type="image/svg+xml"><title>${esc(brand)}</title>
</head><body><div class="w">
<!--sample-only--><div class="sp"><b>This is a sample of the weekly email.</b> Some dates in it may have passed. <a href="./">Get this week's list free</a></div><!--/sample-only-->
<div class="h"><h1>${esc(brand)}</h1><p>${esc(longDate(today))} &middot; Free weekly email for ${esc(edition.name)} clubs, schools, marae and community groups<br>${esc(page.covers)}</p></div>
<div class="s"><p style="margin:0;font-size:15px;line-height:1.5">Kia ora! Here are the funding rounds closing soon and open now for ${esc(edition.name)} groups. Each entry links to the funder, so you can check the details and apply.</p></div>
${section('Closing this week', closingWeek.map((i) => entry(i, true)))}${section('Closing soon', closingLocal.map((i) => entry(i, true)))}${section('Closing soon, anywhere in New Zealand', closingNational.map((i) => entry(i, true)))}${section('Open now', openLocal.map((i) => entry(i, false)))}${section('Open all year, anywhere in New Zealand', openNational.map(compact))}${section('Coming up', coming.map(oneLine))}<div class="s"><h2>Tip of the week</h2><div class="tip">${esc(tip)}</div></div>
<!--email-only <div class="s" style="text-align:center;font-size:15px">Know a fund we missed, or spotted something wrong? Just hit reply and tell us. Thank you!</div> -->
<div class="s" style="text-align:center;font-size:15px"><b>Know a club treasurer or secretary?</b> Forward this to them, or share the signup link: <a href="${pageUrl}">${pageUrl}</a></div>
<!--sample-only--><div class="cta"><a href="./">Sign up for the free ${edition.day} email</a></div><!--/sample-only-->
<div class="f"><p><b>Please check with the funder.</b> Dates and criteria can change without notice. Always confirm on the funder's own website before you apply. This email is a free guide only and isn't linked to any funder.</p>
<p>You're getting this because you signed up for ${esc(brand)} at <a href="${pageUrl}">${pageUrl}</a>.<br>Sent by ${esc(brand)} &middot; <a href="mailto:nzfundinglist@gmail.com">nzfundinglist@gmail.com</a><br>This is a public sample. To stop receiving emails, <a data-unsubscribe-request href="mailto:nzfundinglist@gmail.com?subject=UNSUBSCRIBE&amp;body=${esc(encodeURIComponent(`Please unsubscribe this email address from ${brand}.`))}">email an unsubscribe request</a> from your subscribed address, or reply UNSUBSCRIBE to a newsletter. Requests are handled by us. Your email address is stored with our email provider, Brevo, only to send this newsletter.</p></div>
</div></body></html>
`) + "\n";
    const count = closing.length + openLocal.length + openNational.length + coming.length;
    const goodTaste = taste.length > 0;
    if (count < 8 || !closing.length || !goodTaste || /\[EDITOR|[–—]/.test(issue)) notPublished.push(`${slug}: ${count} funds, ${closing.length} closing soon, ${taste.length} taste cards`);
    else published.push({ slug, issue, taste, date: today, count, closing: closing.length });
  }
}
today = baseDate;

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
  const waiting = records.filter(r => r.awaiting_round);
  writeFileSync(join(out, 'awaiting-rounds.md'), [
    '# Unpublished deadlines for review, ' + baseDate, '',
    'Check for new announcements each week. Clear awaiting_round only after confirming a new round.', '',
    ...waiting.map(r => '- ' + r.id + ' (' + r.schedule.kind + '): ' + (r.dispute || r.schedule.pattern || r.notes) + ' ' + r.source_url), ''
  ].join('\n'));
  console.log(waiting.length + ' unpublished rounds tracked separately in awaiting-rounds.md.');
  for (const o of outputs) {
    writeFileSync(join(out, `${o.slug}.html`), o.html);
    writeFileSync(join(out, `${o.slug}.taste.json`), JSON.stringify(o.taste, null, 2) + '\n');
    writeFileSync(join(out, `${o.slug}.facebook.txt`), o.facebook);
    writeFileSync(join(out, `${o.slug}.deadlines.json`), JSON.stringify(o.deadlines, null, 2) + '\n');
    writeFileSync(join(out, `${o.slug}.deadlines.md`), o.sheet);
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
if (publish) {
  if (checkOnly) throw new Error('--publish and --check cannot go together');
  const site = join(here, '..', '..');
  if (errors.length) console.log('\nNothing published: the register has errors.');
  else {
    for (const p of published) {
      mkdirSync(join(site, p.slug), { recursive: true });
      writeFileSync(join(site, p.slug, 'sample.html'), p.issue);
      writeFileSync(join(site, p.slug, issueFile(p.issue)), datedCopy(p.issue));
      writeFileSync(join(site, 'data', `taste-${p.slug}.json`), JSON.stringify(p.taste, null, 2) + '\n');
    }
    console.log(`\nPublished ${published.length} sample issues: ` + published.map((p) => `${p.slug} (${p.date}, ${p.count} funds)`).join(', '));
  }
  if (notPublished.length) {
    console.log('\nNOT published, too thin to send as they are:');
    for (const line of notPublished) console.log('  ' + line);
    process.exitCode = 1;
  }
}
if (errors.length) {
  console.log('\nFirst errors:');
  for (const p of errors.slice(0, 15)) console.log(`  ${p.file} ${p.id}: ${p.msg}`);
  process.exitCode = 1;
}
