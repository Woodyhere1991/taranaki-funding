// Makes a region's sign-up, thank-you and confirmed pages from one template each.
//
//   node _ops/make-region.mjs --check          rebuild every live region in memory and compare with the files on disk
//   node _ops/make-region.mjs kapiti           write kapiti/index.html, thank-you.html and confirmed.html
//   node _ops/make-region.mjs kapiti --out tmp write them under tmp/ instead (a dry run)
//
// A region's facts come from two files:
//   _ops/register/districts.json   name, send day, districts
//   _ops/regions.json              the "Covers ..." line, the Brevo form address, a lead local funder if there is one
//
// The weekly issue (sample.html) is not made here. It comes from the register build.
// A region cannot be made until it has its own Brevo form address and a send day.

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ops = dirname(fileURLToPath(import.meta.url));
const root = join(ops, '..');
const read = (file) => readFileSync(file, 'utf8').replace(/^﻿/, '').replace(/\r\n/g, '\n');
const editions = JSON.parse(read(join(ops, 'register', 'districts.json'))).editions;
const pages = JSON.parse(read(join(ops, 'regions.json'))).regions;
const PAGES = ['index.html', 'thank-you.html', 'confirmed.html'];
const NUMBER = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty', 'twenty-one', 'twenty-two', 'twenty-three'];

const live = Object.keys(editions).filter((slug) => pages[slug] && pages[slug].live);
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function facts(slug, liveList) {
  const edition = editions[slug];
  const page = pages[slug];
  if (!edition) throw new Error(`No edition called "${slug}" in districts.json`);
  if (!page) throw new Error(`"${slug}" has no entry in _ops/regions.json yet`);
  if (!/^https:\/\/[a-z0-9]+\.sibforms\.com\/serve\/[A-Za-z0-9_=-]+$/.test(page.formAction || '')) throw new Error(`"${slug}" needs its own Brevo form address (formAction) before its page can be made`);
  if (!edition.day) throw new Error(`"${slug}" needs a send day in districts.json`);
  if (!/^Covers .+\.$/.test(page.covers || '')) throw new Error(`"${slug}" needs a covers line that starts "Covers" and ends with a full stop`);
  for (const text of [edition.name, page.covers, page.leadFunder || '']) if (/[–—]/.test(text)) throw new Error(`"${slug}" has an en or em dash in its text`);
  const others = liveList.filter((s) => s !== slug);
  if (others.length > 6) throw new Error('More than seven live regions: the "Other regions" line needs the all-regions page first');
  return {
    slug,
    name: esc(edition.name),
    day: edition.day,
    covers: esc(page.covers),
    formAction: page.formAction,
    leadFunder: page.leadFunder ? esc(page.leadFunder) + ', ' : '',
    otherRegions: others.map((s) => `<a href="/${s}/">${esc(editions[s].name)}</a>`).join(' '),
    editionCount: NUMBER[liveList.length],
  };
}

function build(slug, liveList) {
  const f = facts(slug, liveList);
  const out = {};
  for (const page of PAGES) {
    const html = read(join(ops, 'templates', page)).replace(/\{\{(\w+)\}\}/g, (whole, key) => {
      if (!(key in f)) throw new Error(`Template ${page} asks for {{${key}}}, which is not a known fact`);
      return f[key];
    });
    out[page] = html;
  }
  return out;
}

const args = process.argv.slice(2);
if (args.includes('--check')) {
  let bad = 0;
  for (const slug of live) {
    const made = build(slug, live);
    for (const page of PAGES) {
      const onDisk = read(join(root, slug, page));
      if (onDisk !== made[page]) { bad++; console.log(`DIFFERENT: ${slug}/${page}`); }
    }
  }
  console.log(bad ? `${bad} page(s) differ from the template.` : `OK: ${live.length} live regions, ${live.length * PAGES.length} pages match the templates.`);
  process.exitCode = bad ? 1 : 0;
} else {
  const slug = args.find((a) => !a.startsWith('--'));
  if (!slug) throw new Error('Say which region, for example: node _ops/make-region.mjs kapiti');
  const outRoot = args.includes('--out') ? args[args.indexOf('--out') + 1] : root;
  const liveList = live.includes(slug) ? live : Object.keys(editions).filter((s) => live.includes(s) || s === slug);
  const made = build(slug, liveList);
  mkdirSync(join(outRoot, slug), { recursive: true });
  for (const page of PAGES) writeFileSync(join(outRoot, slug, page), made[page]);
  console.log(`Wrote ${slug}/index.html, thank-you.html and confirmed.html under ${outRoot}`);
  if (!live.includes(slug)) {
    console.log(`
"${slug}" is new. Before it goes live it also needs:
  1. "live": true in _ops/regions.json, then: node _ops/make-region.mjs <each live region>  (so every page lists it under Other regions)
  2. ${slug}/sample.html and data/taste-${slug}.json from the register build
  3. signup.js: the label map and the region check near the bottom
  4. share/index.html: the region map
  5. sitemap.xml: two lines
  6. _ops/prepare-campaigns.mjs and _ops/check-browser.cjs: the region lists
  7. the join-count worker, so the page can show how many have joined
  8. a real test sign-up through the page, and the confirmation email arriving
`);
  }
}
