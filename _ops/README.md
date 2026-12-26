# NZ Grants operations

Canonical website: https://github.com/Woodyhere1991/taranaki-funding, branch `main`.
GitHub Pages publishes `main:/` to https://nzgrants.org. Old Cursor branches are historical, not the deployment source. The local checkout is `C:\Users\nakiw\OneDrive\Desktop\Funding Newsletter`.

## What lives where

- Regional `index.html` files share the protected signup service. Every region has its own list, confirmation template and return page. The generator rejects direct signup URLs.
- `signup.js` loads a managed Turnstile check after the email address and reader consent are valid. Both the AJAX request and a single native fallback carry the same verification token and consent. Accept only an explicit success or a redirect to that region’s thank-you page. A failed check is retryable and cannot initiate a confirmation. When JavaScript is unavailable, the page offers email help.
- Regional `sample.html` files are dated public examples. The 19 register editions also use them as input for the weekly email. The four editor-written editions (Taranaki, Whanganui, Manawatū and Horowhenua) use Funder's separately reviewed Markdown issues and renderer. Their website samples can be older than their latest emails.
- `_ops/issue-layout.mjs` styles the register output and prepares inline email HTML. The inbox and web versions use each region’s decorative `mail-scene.jpg`. Titles, dates and grant details are live text. Keep two marked sample-only sections on the website. The email version removes both, restores the feedback line and uses the Brevo unsubscribe placeholder.
- `data/taste-<region>.json`: each item can carry `closes_iso` (YYYY-MM-DD). The signup page retires a card when its known NZ time passes, or at the end of its NZ date. Where an earlier action is required, use that date for expiry and label the action.
- `_ops/register/*.json` contains current regional and national funding records. `_ops/grant-register.json` preserves the October 2026 review. Recheck the current records before each issue.
- Brevo: subscriber consent/confirmation, regional lists, suppression, campaign drafts, sender authentication, sending and reporting. None of that is established by a GitHub Pages deployment.

## Signup protection

All 23 regions use `_ops/signup-worker`. Keep TURNSTILE_SECRET and BREVO_API_KEY in Cloudflare Worker secrets only. The public site key is restricted to nzgrants.org. Server-side validation requires an approved hostname and the action `join-<region>` before any double opt-in request. Use the public site key in the page template and live health test. No raw address, confirmation link or verification token belongs in diagnostics.

The Worker checks the trap, consent, request size and address shape. Per-location limits cover an individual visitor, the same address within a region, repeated requests across regions and total volume. Invalid verification attempts cannot spend a mailbox allowance. Cloudflare’s counters are approximate and do not impose a global daily cap. A verification service outage should offer an error and email help. Keep double opt-in and all existing suppressions.

For a list or template change, verify the assignment in Brevo. Run `node _ops/signup-worker/sync-regions.mjs`, `node _ops/signup-worker/test.mjs`, `node _ops/make-region.mjs --all`, `node _ops/make-region.mjs --check` and `node _ops/check-signup-protection.cjs`. Deploy the Worker to the NZ Grants account that owns nzgrants-signup.nakiwreckremoval.workers.dev and verify its health before considering the change live. Check a real owner-controlled test inbox, the return page and list membership. Remove the test signup only.

Use `node _ops/check-signup-widget.cjs` with Playwright for the actual Cloudflare client library on localhost with the provider’s pass and fail fixtures. It only accepts local test submissions. Use `node _ops/signup-worker/test-runtime.cjs` with Miniflare 5 on NODE_PATH to exercise the pinned Worker runtime with both outbound services simulated. The tests cover first load, failure, region mapping, repeat requests and redirect handling before live release.

The four historical Brevo forms for Manawatū, Whanganui, Taranaki and Horowhenua have their own managed Turnstile widget restricted to the Brevo account's form hostname. Keep its verification secret in Brevo. Share only the regional nzgrants.org addresses. If editing any form, preserve its one regional list, double confirmation, template and both regional return pages. Check the original link in addition to the website. Never discard a pending reader confirmation.

- [Turnstile server checks](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/)
- [Cloudflare rate limit scope](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/)
- [Brevo hosted form protection](https://help.brevo.com/hc/en-us/articles/360019551939-Add-a-CAPTCHA-to-a-sign-up-form-created-in-Brevo)

## Public reader counts

`_ops/counts-worker` contains the source for the independent `nzgrants-counts` Worker. It shares the signup list map. Every live region has one response field. A null value keeps a tally under 20 or an unavailable total hidden. Do not add the regional counts to estimate the number of distinct readers. Funder can deduplicate confirmed, eligible addresses privately across lists.

The Worker checks [list sizes](https://developers.brevo.com/reference/get-lists) and then [list membership](https://developers.brevo.com/reference/get-contacts-from-list) only where the tally could appear. It skips tests, blocked contacts and list-specific opt-outs. Only aggregate counts are cached for up to ten minutes. Keep `BREVO_API_KEY` in the counts Worker's existing secret binding.

Run `node _ops/counts-worker/test.mjs` and `node _ops/check-browser.cjs` from the repository root. To release, verify the current Worker version and account, then run `wrangler deploy --keep-vars` inside `_ops/counts-worker`. Verify `node _ops/check-live.mjs` and compare displayed tallies to the same-time eligible list counts. Changes to the list map require rebuilding both Workers.

## Searchable issues

The public sample includes local search, section filters and an expandable short list. No search term leaves the page. With JavaScript off, readers can still jump to sections. The inbox HTML uses absolute web links and contains no search script or form.

When publishing, include both sample.html and the matching issue-YYYY-MM-DD.html for each edition. Keep previously linked dates in place. The register build writes the pair together. The email preparation step checks they match. For a reviewed editor-written web version use formatIssue() in issue-layout.mjs and datedCopy() with issueFile() in issue-finder.mjs. Never link a new email to an older sample. Verify the dated URL and section anchors on the live site before scheduling. Run node _ops/check-search.cjs after preparing into _qa-output and add --live after publication.

## Weekly process

1. Work from current `main`; recheck the funders in the register once per issue, recording changes and contradictions. Ask the funder when dates conflict; do not invent a resolution.
2. Run `node _ops/prepare-campaigns.mjs` after the register build and check the issue dates. Run `node _ops/check-issues.cjs` with Playwright to compare the website and email versions at phone width, including blocked images. Both commands accept an optional output directory as their first argument. For the four editor-written regions, the sample-derived HTML is for layout checks only. Always use Funder's current approved issue for sending.
3. For register editions, import the generated HTML into the intended Brevo draft after confirming the account and campaign. It contains Brevo's documented `{{ unsubscribe }}` hyperlink. Public samples instead have a working mailto unsubscribe request, clearly described as manually handled. Never paste the public sample directly into a campaign.
4. Review the complete final draft and intended regional audience with the owner; obtain explicit send/schedule approval. Do not send, schedule, replace an already scheduled campaign or resume Grok routines as part of a website release.
5. Check Brevo's saved campaign ID, status, final content, confirmed regional recipient count (exclude suppressed/unconfirmed contacts), sender authentication, working rendered unsubscribe URL and exact Auckland send time. For this first issue, Monday is 19 October 2026 (NZDT, UTC+13). Record the actual saved receipt; a prepared draft is not a scheduled campaign.
6. After sending, record aggregate delivered/bounced/unsubscribed/click counts. Provider acceptance is not delivery; open counts alone are not reliable readership. Keep subscriber emails and account receipts out of this public repository.

Keep Grok's paused routines paused. Use a single weekly verification/drafting pass instead of repeated background reviews. No new tracking or recurring jobs were enabled by these repairs.

## Brevo verification (17 October 2026)

The owner signed in to the newsletter account `nzfundinglist@gmail.com` in Chrome. The separate default Google sign-in account does not contain these newsletter forms or campaigns; confirm the account identity before editing. No credentials are stored in this checkout.

All three existing forms use double confirmation and their matching regional lists: Taranaki list #4, Whanganui #5, Manawatu #6. Confirmation templates #5/#6/#7 contain the correct regional names, sender, subject and `{{ doubleoptin }}` link even though #6/#7 have old internal copy names. Submission redirects use each region's `thank-you.html` (check your inbox); validation redirects must use `confirmed.html` (subscription confirmed). Deploy the confirmed pages before changing the validation destinations in Brevo. `nzgrants.org` is authenticated; the three `news@nzgrants.org` senders are verified and show configured DMARC. Account time zone is Auckland.

The account had no newsletter campaigns before this repair. Prepared and saved three **unsent, unscheduled owner-review drafts** from the corrected source: [Taranaki #8](https://app.brevo.com/marketing-campaign/edit/8), [Whanganui #9](https://app.brevo.com/marketing-campaign/edit/9) and [Manawatu #10](https://app.brevo.com/marketing-campaign/edit/10). The saved regional audiences were 7, 3 and 1 recipients respectively; recheck at scheduling time. Each uses its own regional sender and list, a `{{ unsubscribe }}` hyperlink, and `nzfundinglist@gmail.com` as the Reply-to address for manual unsubscribe requests. Do not create duplicates if these draft IDs already exist.

The original Manawatu issue was referenced in Grok's remote workspace but its text was not present in GitHub, Brevo or the locally saved chat. The replacement `manawatu/sample.html` was rebuilt from current primary funder sources, with venue and council boundaries checked. It is not a recovered copy of Grok's original.

The owner explicitly approved Monday-morning scheduling on 17 October. Final saved content, regional senders, recipient totals and unsubscribe placeholders were checked. Brevo now confirms all three campaigns as **Scheduled for Monday 19 October 2026 at 09:00 Pacific/Auckland (NZDT, UTC+13)**, equivalent to 18 October at 20:00 UTC: Taranaki #8 (7 recipients), Whanganui #9 (3), Manawatu #10 (1). These are one-off issue schedules, not recurring weekly campaigns. Do not create duplicates or edit a scheduled campaign without a new reason.

Still pending: actual delivery/bounce results after sending, and verification of the unsubscribe URL in a received email. The documented placeholder is present in every saved campaign; no test email was sent and no real contact was unsubscribed to exercise it. No test-signup, contact modification, confirmation-email trigger, authentication change or Grok routine restart was performed. Website tests mock every signup request. Aggregate local scheduling evidence is retained in the ignored `_qa-output` folder; subscriber details and account receipts stay out of the public site.

## Offline deadline checks

Run `node _ops/check-issue-dates.mjs` to check NZ send days and dated links for all 23 regions. The builder rejects invalid dates and unknown send days. Offline preparation also checks that the issue heading's weekday matches its date.

With Playwright available, run `node _ops/check-deadline-rollover.cjs` to check previews, saved grants and searches across NZ midnight. The public issue keeps its printed dates and drops TODAY outside the applicable day or once the printed time passes. Both checks use synthetic grants without preparing campaigns or changing any issue files.

## Saved grants and issue corrections

Keep the dated issue for every published example. The Saved view links to other dated issues in that region if this browser has saved entries. Search, saves and calendar downloads stay on the device. A correction in the same edition keeps the saved choice if the name and link match exactly one entry. Published closing times appear in the signup preview, the web edition and the calendar description. Times come from the verified register. The calendar event itself uses the reminder time chosen by the reader. An imported calendar event must be replaced manually.

Run `node _ops/prepare-campaigns.mjs _qa-output`, then `node _ops/check-issues.cjs _qa-output`, `node _ops/check-search.cjs`, `node _ops/check-reminders.cjs`, `node _ops/check-issue-history.cjs` and `node _ops/check-issue-times.cjs`. Keep the four editor-written samples separate from the send workflow. An editor must verify the date, headings, grant links, counts and content against the approved issue before using a dated web copy in an email.

## Reader support and community ideas

The homepage and all 23 regional signup footers link to `/support/`. No payment prompt belongs in the confirmation steps. Keep the free newsletter, grants and correction process independent of tips and advertising. The share action sends only the national signup URL to the reader’s own share sheet or clipboard. A site visitor can also suggest a grant, flag an error or propose a useful research lead. These are email drafts the reader controls. Do not pass subscriber information to advertisers, research partners or Stripe.

Before introducing a payment link, verify the existing recipient, its public checkout identity, currency and whether a link already exists. A one-off tip should be for the free newsletter readers have used. No charitable status, tax credit or third-party fundraising is implied. Keep the enquiry option if anything is unverified. The reviewed production link must be a plain Stripe-hosted `buy.stripe.com` URL directly in `support/index.html`. Keep test links, keys, forms, tracking parameters and checkout data off this website. Use Stripe's own confirmation. A return to the site is never evidence of payment.

Check with `node _ops/check-support.cjs` (Chromium and WebKit), `node _ops/make-region.mjs --check`, and the regular browser and recovery checks below. After publishing, use `node _ops/check-live.mjs` to spot missing support links or a mismatched support page. Review the Stripe-hosted page separately if a production link is active.

## Verification and publishing

With Node.js and Playwright available, run `node _ops/check-browser.cjs` and `node _ops/check-recovery.cjs`. The recovery suite checks district search and mobile retries on every edition with both Chromium and WebKit. If Playwright is bundled outside the checkout, set `NODE_PATH` to its `node_modules` directory. Tests start a loopback-only server, block external traffic and use mocked Brevo responses. They cover all regions, success/error contracts, duplicate submits, timeout/late responses, retry context, consent validation, redirects, sharing and narrow screen overflow. These are browser tests, not a physical-phone or delivered-email certification.

Before pushing, run `node --check signup.js` and `git diff --check`. Review and commit only intended files. Check the remote branch has not advanced before a normal, non-force push. Then verify the Pages build commit and the live changed files. `_ops`, `_campaign-build` and `_qa-output` are excluded from the Pages site; generated files are git-ignored. No secrets or subscriber data belong in any of these public source files.

References: [Brevo signup configuration](https://help.brevo.com/hc/en-us/articles/208771869-Create-a-sign-up-form-in-Brevo), [Brevo unsubscribe placeholder](https://help.brevo.com/hc/en-us/articles/209553645-Insert-a-custom-unsubscribe-link-in-your-emails).

## All of New Zealand (from 4 December 2026)

There are 23 regional editions covering every district. The front page (nzgrants.org) lists them all.

- All 23 editions use the signup helper. Taranaki, Whanganui, Manawatū and Horowhenua have editor-written issues. The other 19 use the register (`"issue": "register"` in `_ops/regions.json`).
- Send days are spread across the week because the email provider caps how many emails go out in a day: Monday for the first three, Tuesday for the lower North Island, Wednesday for the central and eastern North Island, Thursday for Northland, Auckland and the top of the South, Friday for the rest of the South Island. The day is in `_ops/register/districts.json`.

## Region pages come from one template

Every region's sign-up, thank-you and confirmed pages, plus the front page, the sitemap and the share page's list of regions, are made by `node _ops/make-region.mjs --all` from `_ops/templates/` and the facts in `_ops/regions.json` and `_ops/register/districts.json`. Change the template or the facts, then run it again. Do not edit those pages by hand: `node _ops/make-region.mjs --check` fails if a file on disk differs from what the templates make.

To add a region: give it a send day in `districts.json`; in `regions.json` give it a covers line, its neighbours (`near`), a place in `homeOrder`, its own Brevo list and confirmation template (`brevo`), `"issue": "register"` and `"live": true`. Then run `node _ops/make-region.mjs --all`, `node _ops/register/build.mjs --publish --only <region>`, `node _ops/signup-worker/sync-regions.mjs`, deploy the helper, and run the tests. `signup.js`, the share page, the sitemap, the campaign script and the browser test all read the region list, so nothing else needs editing.

## The weekly run

`node _ops/weekly.mjs` does the whole preparation in one go and sends nothing:

1. Re-check: reads every fund's official page again. A fund is renewed only when the page still backs it up. Unsure ones get a second read by a different AI model. The rest go stale.
2. Build: checks the register, writes a draft for every region, and publishes the sample email for each register-built region, dated its next send day. Only verified funds checked in the last 7 days go in.
3. Pages: proves the made pages still match the templates.
4. Emails: turns each sample page into the email body in `_campaign-build/`.
5. Live site: `node _ops/check-live.mjs` reads the real website. Every region's pages load, each sign-up form posts to the right place, the private `_ops` folder is not public, and the sign-up helper is healthy and still has its key.
6. Summary: `_ops/register/_build/weekly-summary.md`, plus every region's draft Facebook post in one file, `facebook-posts.md`, beside it (drafts only).

How the re-check reads a source (`_ops/register/recheck.mjs`):

- An ordinary web page is fetched the plain way.
- A page that comes back almost empty, because it fills itself in with JavaScript, is opened in a real browser (headless Chrome through Playwright, the same pair `check-browser.cjs` uses). `weekly.mjs` sets `NODE_PATH` and `PLAYWRIGHT_CHROME` for it. If you run `recheck.mjs` by itself, set `NODE_PATH` to a folder that has Playwright, or the report will say those pages were not tried.
- A PDF has its words pulled out with `pdftotext`, which comes with Git for Windows (set `PDFTOTEXT` if it lives somewhere else). No new package was added for this.
- A site that asks "are you human?" (a CAPTCHA or a firewall check) is never pushed past. Those funds stay under "Page would not load" for a person to look at.
- Many councils share one web host, and that host starts asking "are you human?" when it gets a burst of requests. That is what emptied 51 council pages on 6 December 2026. So sites on the same host are now read one page at a time with a pause between pages (12 seconds for a host with more than 20 pages, 3 seconds otherwise). If a site still asks, the re-check waits 90 seconds, tries that page once more, and after two such pages leaves that site alone for the week.

The rule for renewing a fund has not changed: the words that were read, from a page or a PDF, must still contain the fund's quoted words and its near closing dates.

To try a few funds again without redoing everything: `node _ops/register/recheck.mjs --failed-last-run` (the funds whose page would not load in the last full run) or `--ids id1,id2`. Add `--write` to renew the ones that are confirmed. A run on a chosen set writes `recheck-partial.md`, so the full week's `recheck.md` is kept.

The build also writes `<region>.deadlines.json` for each region: every verified, freshly checked closing date with the districts it suits. Invite emails quote their deadlines from that file, so an invite never cites a gaming trust with no venue in the group's district.

Run it once a week, before the first send day. Then run `node _ops/check-browser.cjs`, and only after the owner's yes: publish the changed pages and load the emails into Brevo. A region the build calls too thin keeps last week's sample until a person looks at it.

The national funder register and the builder are in `_ops/register/` (see its README).
