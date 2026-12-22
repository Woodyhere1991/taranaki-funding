// The weekly run, start to finish, in one command. It prepares everything and sends nothing.
//
//   node _ops/weekly.mjs                 the full run (about 25 minutes: it re-reads every funder's page, slowly, so no site is flooded)
//   node _ops/weekly.mjs --fresh         first move to a new branch (weekly-YYYY-MM-DD) level with the live site
//   node _ops/weekly.mjs --no-recheck    skip step 1 (only when it already ran today)
//   node _ops/weekly.mjs --no-gemini     step 1 without the second read
//
// Steps:
//   1. Re-check   read every fund's official page again; renew the ones the page still backs up,
//                 send the unsure ones to a second AI model, leave the rest to go stale
//   2. Build      check the register, write a draft for every region, and publish the sample email
//                 for each region whose issue is "register" (verified funds checked in the last 7 days only)
//   3. Pages      prove every sign-up page, the front page, the sitemap and the share page match the templates
//   4. Emails     turn each region's sample page into the email body (_campaign-build/, not in git)
//   5. Live site  read the real website: every region's pages load, each sign-up form posts to the right place,
//                 and the sign-up helper is healthy (this looks at what is live now, before this week's changes)
//   6. Summary    _ops/register/_build/weekly-summary.md: what changed, what was held back, what needs a person
//
// It never sends an email, posts anything, or pushes to GitHub. A person reads the summary and says yes first.

import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ops = dirname(fileURLToPath(import.meta.url));
const root = join(ops, '..');
const args = process.argv.slice(2);
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Pacific/Auckland' });
const env = {
  ...process.env,
  // The re-check opens stubborn pages in a real browser. These are where that browser and its driver live on this computer.
  NODE_PATH: process.env.NODE_PATH || 'C:\\Users\\nakiw\\Hermes\\hermes-agent\\node_modules',
  PLAYWRIGHT_CHROME: process.env.PLAYWRIGHT_CHROME || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
};

const results = [];
function step(name, script, scriptArgs, { mustPass = true } = {}) {
  console.log(`\n===== ${name} =====`);
  const run = spawnSync(process.execPath, [join(ops, script), ...scriptArgs], { cwd: root, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const output = ((run.stdout || '') + (run.stderr || '')).trim();
  const tail = output.split(/\r?\n/).slice(-14).join('\n');
  console.log(tail);
  const ok = run.status === 0;
  results.push({ name, ok, tail });
  if (!ok && mustPass) {
    finish(`Stopped at "${name}". Nothing after it ran. Fix that first, then run again.`);
    process.exit(1);
  }
  return ok;
}

function finish(headline) {
  const out = join(ops, 'register', '_build');
  mkdirSync(out, { recursive: true });
  const read = (file) => (existsSync(join(out, file)) ? readFileSync(join(out, file), 'utf8') : '');
  const lines = [`# Weekly run, ${today}`, '', headline, ''];
  for (const r of results) lines.push(`## ${r.ok ? 'OK' : 'NEEDS A LOOK'}: ${r.name}`, '', '```', r.tail, '```', '');
  const coverage = read('coverage.md');
  if (coverage) lines.push('## Every region at a glance', '', coverage.split('\n').slice(2).join('\n'), '');
  lines.push('## Before anything is sent', '',
    '- Read the regions marked NOT published above, if any. They keep last week\'s sample until a person fixes them.',
    '- Check awaiting-rounds.md for unpublished dates and confirm the dated issue links before scheduling.',
    '- Open _ops/register/_build/recheck.md for the funds held back and why.',
    '- Nothing has been sent, posted or pushed. That needs a yes from the owner first.', '');
  writeFileSync(join(out, 'weekly-summary.md'), lines.join('\n'));
  // Every region's draft Facebook post in one file, in send-day order, so nobody has to open 23 files. Drafts only: nothing is posted.
  try {
    const { regions } = JSON.parse(readFileSync(join(ops, 'regions.json'), 'utf8'));
    const { editions } = JSON.parse(readFileSync(join(ops, 'register', 'districts.json'), 'utf8'));
    const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];
    const posts = Object.keys(regions).filter((slug) => regions[slug].live && editions[slug])
      .sort((a, b) => days.indexOf(editions[a].day) - days.indexOf(editions[b].day))
      .map((slug) => ({ slug, text: read(`${slug}.facebook.txt`).trim() })).filter((p) => p.text)
      .map((p) => `## ${editions[p.slug].name} (${editions[p.slug].day})\n\n${p.text}\n`);
    writeFileSync(join(out, 'facebook-posts.md'), [`# Draft Facebook posts, week of ${today}`, '', 'Drafts only. Nothing is posted without the owner\'s yes. Check each date on the funder\'s page on the day you post.', '', ...posts].join('\n'));
  } catch (err) {
    console.log('Could not gather the Facebook drafts: ' + err.message);
  }
  console.log(`\n${headline}\nSummary: ${join(out, 'weekly-summary.md')}`);
}

// --fresh: start from what is live on GitHub, on a new branch named for today. Refuses if there is unsaved work here.
if (args.includes('--fresh')) {
  const git = (...a) => spawnSync('git', a, { cwd: root, encoding: 'utf8' });
  const dirty = git('status', '--porcelain').stdout.trim();
  if (dirty) {
    console.log('Stopped: this folder has changes that are not committed yet. Nothing was run.\n' + dirty.split('\n').slice(0, 10).join('\n'));
    process.exit(1);
  }
  const fetched = git('fetch', 'origin', 'main');
  const moved = fetched.status === 0 ? git('checkout', '-B', `weekly-${today}`, 'origin/main') : fetched;
  if (moved.status !== 0) {
    console.log('Stopped: could not start a fresh branch from GitHub.\n' + (moved.stderr || '').trim());
    process.exit(1);
  }
  console.log(`On a fresh branch weekly-${today}, level with the live site.`);
}

if (!args.includes('--no-recheck')) step('1. Re-check every fund against its official page', 'register/recheck.mjs', ['--write', ...(args.includes('--no-gemini') ? [] : ['--gemini'])]);
const built = step('2. Check the register and build this week\'s issues', 'register/build.mjs', ['--publish'], { mustPass: false });
step('3. Sign-up pages match the templates', 'make-region.mjs', ['--check']);
step('4. Email bodies', 'prepare-campaigns.mjs', []);
step('5. The live website and sign-up helper are healthy', 'check-live.mjs', [], { mustPass: false });
const allOk = results.every((r) => r.ok);
finish(allOk ? 'Every step passed. Ready for a person to read and say yes.' : built ? 'Finished, but one step needs a look.' : 'Finished, but some regions were too thin to publish. They keep last week\'s sample.');
process.exitCode = allOk ? 0 : 1;
