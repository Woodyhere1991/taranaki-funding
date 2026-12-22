# National funder register

One record per fund, for every part of New Zealand. Each regional email is built from the records whose `areas` include that region's districts, so a fund is researched and re-checked once, not once per newsletter.

This folder is in a public repository. It holds facts about public funds only. No subscriber details, no staff names or personal emails, no business plans.

## Files

- `gaming-societies.json` and `gaming-societies-by-district.json`: the gaming trusts, and which ones have venues in each district (from the Department of Internal Affairs venue list).
- `national-and-regional.json`: Lottery, COGS, community trusts, energy trusts, regional sports trusts and other funders that cover more than one district.
- `councils-<cluster>.json`: council funds and local trusts, grouped by cluster of districts.

## Record shape

```json
{
  "id": "short-unique-kebab-case",
  "funder": "Who gives the money",
  "fund": "Name of the fund or round",
  "type": "gaming-trust | council | community-trust | government | energy-trust | sports-trust | foundation | other",
  "areas": ["Territorial authority names exactly as in districts.json, or NZ for the whole country"],
  "area_note": "Plain words on where a group must be, for example near one of its venues",
  "edge_only": { "Optional. A district from areas that the fund only reaches a corner of": "Plain words on who is inside, for example: groups at the Mōkau end of Waitomo District" },
  "who_can_apply": "Plain words. Say if individuals or schools are excluded",
  "leave_out": "Optional. A short reason this fund never goes in an email, for example: by invitation only, or: a loan, not a grant. The record is still kept and re-checked",
  "amounts": "Typical or maximum grant if the page states it, else null",
  "schedule": {
    "kind": "fixed-dates | monthly | open-all-year | closed | unknown",
    "pattern": "For example: closes on the 20th of each month. Else null",
    "next_closes": [{ "date": "YYYY-MM-DD", "time": "5pm or null", "label": "round 3 or null" }]
  },
  "apply_url": "The most direct official page for applying",
  "source_url": "The official page where the date or pattern is stated",
  "source_quote": "Up to 15 words copied from that page that state the date or pattern",
  "checked_on": "YYYY-MM-DD",
  "confidence": "verified | partly | unverified",
  "notes": "Anything a volunteer should know, or why something could not be verified",
  "dispute": "Optional. Set to a short reason when two checks disagree. The fund is held out of every draft until this is removed"
}
```

## Rules

1. Official sources only: the funder's own website, its application portal, or a government page. Never a news story, a blog or another directory.
2. Never guess. If a date, amount or area is not stated on an official page you read yourself, leave it null and say so in `notes`. A missing fact is fine. A wrong one is not.
3. `confidence` is `verified` only when you loaded the official page and read the date or pattern on it. `partly` when the fund is real but the date could not be read. `unverified` when the page would not load.
4. Dates are New Zealand dates. Check the weekday if the page gives one.
5. No named staff and no personal email addresses. A generic address such as grants@ is fine in `notes` only if the page publishes it.
6. No en or em dashes in any text. Māori place names carry their macrons (Whangārei, Ōpōtiki, Taupō, Kāpiti, Manawatū).
7. A record is only used in a draft if `checked_on` is within 7 days of the build date. Older records are held back, so re-reading the page and updating `checked_on` is the weekly job.
8. Closed funds still get a record (`kind: closed`) with when they are expected to reopen if the page says.
9. A closing time needs direct evidence from the funder. Keep the closing date in `source_quote`. Where the timetable and clock are separate, add up to 15 words to `time_quote` and, if on a different official page, set `time_source_url` to that HTTPS URL. Weekly verification checks both. If there is no time evidence, use null.
10. Gaming trusts are described by the districts where they have venues, with "check its venue list". Venue counts are not printed.

## Required steps before a closing date

Keep `schedule.next_closes` on the funder's listed dates for verification. When a funder explicitly requires a complete submission or a request for the form one week earlier, add `schedule.early_action` with `kind` set to `submit` or `form`, `days` set to 7 and a short `quote` from the same official timetable. The builder checks that the quote supports the required step. A changed rule is held for review. A recommendation to allow extra preparation time does not qualify.

Sort issues, reminders and previews by the date the reader must act. The build exports this as `closes_iso` for existing consumers and also includes `listed_close_iso` and `action` when the dates differ. Show “Submit by” or “Request form by” and leave off the separate cutoff's time. Include the actual closing date in the explanation.

## Waiting for new dates

A round with no confirmed next date stays out of deadline listings. Use closed for an expired round or unknown where a window is uncertain. Give a reason in notes and set the boolean awaiting_round. The build lists these in _build/awaiting-rounds.md. A change on the official page triggers another review. A conflict stays in dispute until someone confirms a resolution. When a new round is verified, clear awaiting_round, update the schedule, evidence, checked date and confidence, then run the build checks.

## Building the drafts

```
node _ops/register/build.mjs --check              check every record against the rules above
node _ops/register/build.mjs --date 2026-12-07    build drafts for that send date
```

The build writes to `_ops/register/_build/` (not kept in git): a draft issue, three taste cards and a draft Facebook post for each edition, plus `coverage.md` (which editions have enough checked funds) and `problems.md`.

Always build for the send date, not the day you run it, so nothing that closes before the email goes out is listed.

Drafts are drafts. Nothing here sends an email or posts anywhere. An editor reads each draft, writes the tip, and the owner says yes before anything goes out.

## Publishing a region's weekly issue

`node _ops/register/build.mjs --publish` writes `<region>/sample.html` and `data/taste-<region>.json` for every live region whose issue is `"register"` in `_ops/regions.json`. Each issue is dated its next send day. Only verified funds checked in the last 7 days go in, so nothing is left for an editor to fix; a partly verified, stale or disputed fund is simply left out. A region with fewer than 8 funds, or nothing closing soon, is not published and keeps its last issue.

The tip of the week rotates by week. The first tip in the rotation is made from the gaming venue list; the rest are in `tips.json`. `--tip venues` or `--tip 3` picks one, and `--only kapiti,otago` publishes just those regions.
