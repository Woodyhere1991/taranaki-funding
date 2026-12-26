// A public, dated copy keeps email links stable when sample.html rolls over.
const months = 'January February March April May June July August September October November December'.split(' ');
export const FULLWD = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z')) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;
export const nzDate = (now = new Date()) => now.toLocaleDateString('en-CA', { timeZone:'Pacific/Auckland' });

// Work in whole calendar days. An edition due today stays on today's date.
export function nextSendDay(baseDate, dayName) {
  if (!isDate(baseDate)) throw Error('Invalid issue date');
  const target = FULLWD.indexOf(dayName);
  if (target < 0) throw Error('Invalid send day: '+dayName);
  const date = new Date(baseDate+'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() + (target - date.getUTCDay() + 7) % 7);
  return date.toISOString().slice(0,10);
}
export function issueFile(html) {
  const title = html.split('</h1>')[1]?.match(/^\s*<p[^>]*>(\w+) (\d{1,2}) (\w+) (\d{4})<\/p>/);
  if (!title || !months.includes(title[3])) throw Error('Check the issue date before publishing');
  const [,weekday,day,month,year] = title;
  const iso = [year,String(months.indexOf(month)+1).padStart(2,'0'),day.padStart(2,'0')].join('-');
  if (!isDate(iso)) throw Error('Invalid issue date');
  if (FULLWD[new Date(iso).getUTCDay()] !== weekday) throw Error('Issue weekday does not match '+iso);
  return 'issue-' + iso + '.html';
}
const anchor = '<img src="https://nzgrants.org/grant-hills.png"';
function localScene(html) {
  const region = html.match(/href="https:\/\/nzgrants\.org\/([a-z-]+)\/"/)?.[1];
  return region ? html.replace(anchor, '<img src="https://nzgrants.org/'+region+'/mail-scene.jpg"') : html;
}
export function searchable(html) {
  return localScene(addFinder(html));
}
function addFinder(html) {
  if (html.includes('id="find-grants"')) return html.replace(/(issue-search\.(?:js|css)\?v=)[1234]"/g, (_,prefix) => prefix+'5"');
  if (!html.includes(anchor)) throw Error('Missing issue artwork');
  const finder = `<!--finder--><nav id="find-grants" aria-label="Find grants in this issue" tabindex="-1">
<div class="finder-heading"><strong>Find a grant</strong><button type="button" id="reset-grants" hidden>Clear all</button></div>
<div id="grant-tools" hidden>
<label class="grant-query"><svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg>
<input id="grant-search" aria-label="Search grants in this issue" type="search" autocomplete="off" placeholder="Try sport, Māori, a town or funder"></label>
<div id="grant-filters" role="group" aria-label="Filter by section"></div>
<div class="finder-meta"><span id="grant-count" role="status"></span><button type="button" id="compact" aria-pressed="false">Short list</button></div>
</div>
<div id="grant-jumps"></div>
</nav>
<a id="back-find" href="#find-grants" hidden>↑ Find a grant</a><!--/finder-->`;
  let jumps = '';
  const out = html.replace('</head>', '<!--finder--><link rel="stylesheet" href="/issue-search.css?v=5"><script src="/issue-search.js?v=5" defer></script><!--/finder--></head>')
    .replace(/<h2 style="([^"]+)">([^<]+)<\/h2>/g, (_,style,name) => {
      const id = name.toLowerCase().replace(/[^a-z0-9]+/g,'-');
      jumps += '<a href="#'+id+'">'+name+'</a> ';
      return '<h2 id="'+id+'" style="'+style+'">'+name+'</h2>';
    });
  if (!jumps) throw Error('No issue headings');
  return out.replace(/<img src="https:\/\/nzgrants\.org\/grant-hills.png"[^>]*>/, tag => tag+'\n'+finder.replace('id="grant-jumps">','id="grant-jumps">'+jumps));
}
export function datedCopy(html) {
  return searchable(html).replace('</head>', '<meta name="robots" content="noindex"></head>')
    .replace('<b>Sample issue</b>', '<b>Dated edition</b>').replace('Dates may have passed.', 'Check dates before applying.');
}
export function forInbox(html, region) {
  const base = 'https://nzgrants.org/'+region+'/'+issueFile(html);
  const headings = [...html.matchAll(/<h2 id="([^"]+)" style="[^"]+">([^<]+)<\/h2>/g)];
  if (!headings.length || !html.includes('id="find-grants"')) throw Error('Search navigation missing');
  const links = headings.map(([tag,id,name],i) => {
    const section = html.slice(headings[i].index+tag.length,headings[i+1]?.index);
    const count = (section.match(/<div class="g"/g) || []).length;
    const title = name.replace(', anywhere in New Zealand',' (NZ-wide)');
    return '<tr><td style="border-bottom:1px solid #d2e2d2"><a style="display:block;padding:10px 3px;color:#13533f;font:bold 15px/20px Arial,sans-serif" href="'+base+'#'+id+'">'+title+'</a></td><td align="right" style="border-bottom:1px solid #d2e2d2;color:#13533f;font:bold 15px Arial,sans-serif">'+(count || '&rarr;')+'</td></tr>';
  });
  const nav = '<div style="text-align:center;background:#f0f6ec;padding:15px 5%"><a href="'+base+'#find-grants" style="display:block;border-radius:8px;color:#fff;background:#12533e;font:bold 17px/22px Arial,sans-serif;text-decoration:none;padding:13px">Search this issue online &rarr;</a><p style="margin:10px 0 12px;font:14px/20px Arial,sans-serif;color:#345b4b">Save grants, set calendar reminders or print a list.</p><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;text-align:left"><tr><td style="font:bold 14px Arial,sans-serif;color:#345b4b">Open a section online</td><td align="right" style="font:14px Arial,sans-serif;color:#345b4b">Entries</td></tr>'+links.join('')+'</table></div>';
  return html.replace('font-size:40px;letter-spacing:-1px','font-size:32px;letter-spacing:-1px')
    .replace('padding:28px 5% 0','padding:17px 5% 0')
    .replace(/<!--finder-->[\s\S]*?<!--\/finder-->/g, part => part.includes('id="find-grants"') ? nav : '');
}
