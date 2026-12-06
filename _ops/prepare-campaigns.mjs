// Offline preparation only: no account access, sending or scheduling.
// Optional first argument: a different output folder (handy for a dry run that leaves _campaign-build alone).
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve, dirname } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const output = process.argv[2] ? resolve(process.argv[2]) : resolve(root, '_campaign-build');
await mkdir(output, { recursive: true });
const pages = JSON.parse((await readFile(resolve(root, '_ops', 'regions.json'), 'utf8')).replace(/^\uFEFF/, '')).regions;
const only = process.argv[3] ? process.argv[3].split(',') : null;
for (const region of Object.keys(pages).filter((slug) => pages[slug].live && (!only || only.includes(slug)))) {
  const sample = await readFile(resolve(root, region, 'sample.html'), 'utf8');
  const request = /This is a public sample\. To stop receiving emails, <a data-unsubscribe-request href="[^"]+">email an unsubscribe request<\/a> from your subscribed address, or reply UNSUBSCRIBE to a newsletter\. Requests are handled by us\./g;
  if ([...sample.matchAll(request)].length !== 1) throw new Error(`${region}: expected one sample unsubscribe request`);
  // The website sample has a "this is a sample" banner and a sign-up button. Subscribers must never get those.
  const sampleOnly = /<!--sample-only-->[\s\S]*?<!--\/sample-only-->\r?\n?/g;
  if ([...sample.matchAll(sampleOnly)].length !== 2) throw new Error(`${region}: expected two sample-only blocks (banner and sign-up button)`);
  const email = sample.replace(sampleOnly, '').replace(request, '<a href="{{ unsubscribe }}">Unsubscribe</a> at any time, or reply UNSUBSCRIBE to this newsletter.')
    // A line that only makes sense in an inbox ("just hit reply") waits inside a comment on the website sample.
    .replace(/<!--email-only ([\s\S]*?) -->/g, '$1')
    // The email is sent from news@nzgrants.org, so that is the address it shows.
    .replace(/(Sent by [^<]*?&middot; )<a href="mailto:nzfundinglist@gmail\.com">nzfundinglist@gmail\.com<\/a>/, '$1<a href="mailto:news@nzgrants.org">news@nzgrants.org</a>')
    // Brevo drops the last line break when it stores the HTML. Leave it off here, so the stored copy and this file match exactly.
    .replace(/\s+$/, '');
  if (/sample-only|email-only|This is a sample of the weekly email|class="cta"|class="sp"/.test(email)) throw new Error(`${region}: sample-only content is still in the email`);
  if (!/Sent by [^<]*?&middot; <a href="mailto:news@nzgrants\.org">/.test(email)) throw new Error(`${region}: the "Sent by" line does not show news@nzgrants.org`);
  // A link that only works on the website (anything not https, mailto or a Brevo placeholder) would be dead in an inbox.
  const body = email.slice(email.indexOf('<body'));
  if (/(href|src)="(?!https:\/\/|mailto:|\{\{)/.test(body)) throw new Error(`${region}: website-only link in the email body`);
  await writeFile(resolve(output, `${region}.html`), email, 'utf8');
  console.log(`Prepared ${region} HTML with Brevo unsubscribe placeholder; not uploaded or sent.`);
}
