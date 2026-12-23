// Writes src/regions.json for the sign-up helper from the one list of region facts.
//
//   node _ops/signup-worker/sync-regions.mjs
//
// A region is switched on in the helper when _ops/regions.json gives it
//   "brevo": { "listId": 12, "templateId": 50 }
// (its own Brevo list and its own confirmation template). Run this, then deploy the helper.

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const read = (file) => JSON.parse(readFileSync(file, 'utf8').replace(/^﻿/, ''));
const editions = read(join(here, '..', 'register', 'districts.json')).editions;
const pages = read(join(here, '..', 'regions.json')).regions;

const out = {};
const lists = new Map();
const templates = new Map();
for (const [slug, page] of Object.entries(pages)) {
  if (!page.live) continue;
  if (page.formAction || !page.brevo || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug) || slug.length > 27) {
    throw new Error(`"${slug}" needs a safe Turnstile action and a unique list and template. Direct forms are disabled.`);
  }
  if (!editions[slug]) throw new Error(`"${slug}" is not an edition in districts.json`);
  const { listId, templateId } = page.brevo;
  if (!Number.isInteger(listId) || listId < 1 || !Number.isInteger(templateId) || templateId < 1) throw new Error(`"${slug}" needs whole numbers for brevo.listId and brevo.templateId`);
  if (lists.has(listId)) throw new Error(`"${slug}" and "${lists.get(listId)}" share Brevo list ${listId}. Each region needs its own list`);
  if (templates.has(templateId)) throw new Error(`"${slug}" and "${templates.get(templateId)}" share Brevo template ${templateId}. Each region needs its own confirmation email`);
  lists.set(listId, slug);
  templates.set(templateId, slug);
  out[slug] = { name: `${editions[slug].name} Funding`, listId, templateId };
}
writeFileSync(join(here, 'src', 'regions.json'), JSON.stringify(out, null, 2) + '\n');
console.log(`Sign-up helper regions: ${Object.keys(out).join(', ') || '(none yet)'}`);
