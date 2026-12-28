// Makes every region's sign-up, thank-you and confirmed pages from one template each,
// plus the three things that list all the regions: the front page, the sitemap and the share page's region map.
//
//   node _ops/make-region.mjs --check          rebuild everything in memory and compare with the files on disk
//   node _ops/make-region.mjs --all            write every live region's pages, the front page, the sitemap and the share map
//   node _ops/make-region.mjs kapiti --out tmp write one region's three pages under tmp/ (a dry run, live or not)
//
// A region's facts come from two files:
//   _ops/register/districts.json   name, send day, districts
//   _ops/regions.json              the "Covers ..." line, how it signs people up, its neighbours, a lead local funder if there is one
//
// The weekly issue (sample.html) is not made here. It comes from the register build, or from the editor.
// A region cannot be made until it has a send day and its own Brevo list and double opt-in template.

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ops = dirname(fileURLToPath(import.meta.url));
const root = join(ops, '..');
const read = (file) => readFileSync(file, 'utf8').replace(/^﻿/, '').replace(/\r\n/g, '\n');
const editions = JSON.parse(read(join(ops, 'register', 'districts.json'))).editions;
const regionsFile = JSON.parse(read(join(ops, 'regions.json')));
const pages = regionsFile.regions;
const PAGES = ['index.html', 'thank-you.html', 'confirmed.html'];
const HELPER = 'https://nzgrants-signup.nakiwreckremoval.workers.dev/';
const NUMBER = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty', 'twenty-one', 'twenty-two', 'twenty-three'];

const live = Object.keys(editions).filter((slug) => pages[slug] && pages[slug].live);
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// Set to false and rebuild when the five places fill. Keep the old URL useful.
const pilotOpen = true;
const pilotLink = '<aside class="draft-link" aria-label="Grant writing pilot"><a class="wrap" href="/draft-pilot/"><b>Need help writing a grant application?</b> <span>Free first drafts for five community groups.</span> <strong>See how it works <span aria-hidden="true">→</span></strong></a></aside>';
const fill = (template, facts) => read(join(ops, 'templates', template)).replace(/\{\{(\w+)\}\}/g, (whole, key) => {
  if (key === 'pilotLink') return pilotOpen ? pilotLink : '';
  if (key === 'masthead') return read(join(ops, 'templates', 'masthead.html')).trim();
  if (!(key in facts)) throw new Error(`Template ${template} asks for {{${key}}}, which is not a known fact`);
  return facts[key];
});

function formAction(slug) {
  const page = pages[slug];
  if (page.formAction) throw new Error(`"${slug}" cannot use a direct form. The signup service must check every request.`);
  const b = page.brevo;
  if (!b || !Number.isInteger(b.listId) || !Number.isInteger(b.templateId)) throw new Error(`"${slug}" needs its own Brevo list and template (brevo) before its page can be made`);
  return HELPER + slug;
}

function facts(slug, liveList) {
  const edition = editions[slug];
  const page = pages[slug];
  if (!edition) throw new Error(`No edition called "${slug}" in districts.json`);
  if (!page) throw new Error(`"${slug}" has no entry in _ops/regions.json yet`);
  if (!edition.day) throw new Error(`"${slug}" needs a send day in districts.json`);
  if (!/^Covers .+\.$/.test(page.covers || '')) throw new Error(`"${slug}" needs a covers line that starts "Covers" and ends with a full stop`);
  for (const text of [edition.name, page.covers, page.leadFunder || '']) if (/[–—]/.test(text)) throw new Error(`"${slug}" has an en or em dash in its text`);
  const near = (page.near || []).filter((s) => s !== slug && liveList.includes(s));
  for (const s of page.near || []) if (!editions[s]) throw new Error(`"${slug}" lists a neighbour "${s}" that is not an edition`);
  if (near.length > 4) throw new Error(`"${slug}" lists more than four neighbours`);
  return {
    slug,
    name: esc(edition.name),
    day: edition.day,
    covers: esc(page.covers),
    formAction: formAction(slug),
    leadFunder: page.leadFunder ? esc(page.leadFunder) + ', ' : '',
    otherRegions: [...near.map((s) => `<a href="/${s}/">${esc(editions[s].name)}</a>`), '<a href="/">All regions</a>'].join(' '),
    editionCount: NUMBER[liveList.length],
  };
}

function build(slug, liveList) {
  const f = facts(slug, liveList);
  const out = {};
  for (const page of PAGES) out[page] = fill(page, f);
  return out;
}

// ----- the things that list every live region -----
function home(liveList) {
  const order = regionsFile.homeOrder || {};
  const listed = [...(order.north || []), ...(order.south || [])];
  for (const slug of liveList) if (!listed.includes(slug)) throw new Error(`"${slug}" is live but is not in homeOrder in _ops/regions.json`);
  const item = (slug) => `<li data-districts="${esc(editions[slug].districts.join(' '))}"><a href="/${slug}/"><img src="/${slug}/place.webp" width="288" height="270" loading="lazy" decoding="async" alt=""><div><b>${esc(editions[slug].name)}</b><span>${esc(pages[slug].covers.replace(/^Covers /, '').replace(/^./, (c) => c.toUpperCase()))}</span></div></a></li>`;
  const list = (slugs) => (slugs || []).filter((s) => liveList.includes(s)).map(item).join('\n');
  const count = NUMBER[liveList.length];
  return fill('home.html', { regionCount:String(liveList.length), northList: list(order.north), southList: list(order.south), editionCount: count, editionCountCap: count.charAt(0).toUpperCase() + count.slice(1) });
}

function draftPilot() {
  const body = [
    'Kia ora,', '', 'Our group is interested in the free drafting pilot.', '',
    'District and type of group', '', 'Project in a sentence', '', 'Amount needed (NZD)', '',
    'Public grant link and closing date, if known', '', 'I understand this is an enquiry only.'
  ].join('\r\n');
  const pilotMail = 'mailto:nzfundinglist@gmail.com?subject=Draft%20pilot&amp;body=' + encodeURIComponent(body);
  return fill('draft-pilot.html', pilotOpen ? {
    description: 'Tell us what your group needs. We’ll help turn your project into an editable grant application and a checklist of evidence to include.',
    action: '<a class="go" href="#enquire">Ask about a place <span aria-hidden="true">↓</span></a>',
    invitation: fill('draft-invitation.html', { pilotMail }).trim()
  } : {
    description: 'The five-place pilot is closed to new enquiries. You can still find grants in your region for free.',
    action: '<a class="go" href="/#regions">Find my region <span aria-hidden="true">→</span></a>',
    invitation: ''
  });
}

function sitemap(liveList) {
  return ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">', '  <url><loc>https://nzgrants.org/</loc></url>',
    '  <url><loc>https://nzgrants.org/support/</loc></url>',
    '  <url><loc>https://nzgrants.org/advertising/</loc></url>',
    ...(pilotOpen ? ['  <url><loc>https://nzgrants.org/draft-pilot/</loc></url>'] : []),
    ...liveList.map((s) => `  <url><loc>https://nzgrants.org/${s}/</loc></url>`),
    ...liveList.map((s) => `  <url><loc>https://nzgrants.org/${s}/sample.html</loc></url>`),
    '</urlset>', ''].join('\n');
}

const SHARE_START = '  var regions = /*regions:start (made by _ops/make-region.mjs)*/';
const SHARE_END = '/*regions:end*/;';
function share(liveList, current) {
  const from = current.indexOf(SHARE_START);
  const to = current.indexOf(SHARE_END);
  if (from < 0 || to < from) throw new Error('share/index.html has lost its regions:start / regions:end markers');
  const map = {};
  for (const slug of liveList) map[slug] = { brand: editions[slug].name + ' Funding', name: editions[slug].name, url: `https://nzgrants.org/${slug}/` };
  return current.slice(0, from) + SHARE_START + JSON.stringify(map, null, 2).replace(/\n/g, '\n  ') + current.slice(to);
}

function everything(liveList) {
  const files = {};
  for (const slug of liveList) {
    const made = build(slug, liveList);
    for (const page of PAGES) files[`${slug}/${page}`] = made[page];
  }
  files['index.html'] = home(liveList);
  files['draft-pilot/index.html'] = draftPilot();
  files['sitemap.xml'] = sitemap(liveList);
  files['share/index.html'] = share(liveList, read(join(root, 'share', 'index.html')));
  return files;
}

const args = process.argv.slice(2);
if (args.includes('--check')) {
  let bad = 0;
  const files = everything(live);
  for (const [name, text] of Object.entries(files)) {
    let onDisk = null;
    try { onDisk = read(join(root, name)); } catch (ignore) {}
    if (onDisk !== text) { bad++; console.log(`DIFFERENT: ${name}`); }
  }
  console.log(bad ? `${bad} file(s) differ. Run: node _ops/make-region.mjs --all` : `OK: ${live.length} live regions, ${Object.keys(files).length} files match the templates.`);
  process.exitCode = bad ? 1 : 0;
} else if (args.includes('--all')) {
  const files = everything(live);
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  }
  console.log(`Wrote ${Object.keys(files).length} files for ${live.length} live regions.`);
  console.log('Each region also needs <region>/sample.html and data/taste-<region>.json (node _ops/register/build.mjs --publish), and the helper needs: node _ops/signup-worker/sync-regions.mjs, then a deploy.');
} else {
  const slug = args.find((a) => !a.startsWith('--'));
  if (!slug) throw new Error('Say --check, --all, or one region for a dry run, for example: node _ops/make-region.mjs kapiti --out tmp');
  if (!args.includes('--out')) throw new Error('One region on its own is a dry run and needs --out <folder>. To write the real pages use --all.');
  const outRoot = args[args.indexOf('--out') + 1];
  const liveList = live.includes(slug) ? live : Object.keys(editions).filter((s) => live.includes(s) || s === slug);
  const made = build(slug, liveList);
  mkdirSync(join(outRoot, slug), { recursive: true });
  for (const page of PAGES) writeFileSync(join(outRoot, slug, page), made[page]);
  console.log(`Wrote ${slug}/index.html, thank-you.html and confirmed.html under ${outRoot}`);
}
