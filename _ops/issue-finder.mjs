// A public, dated copy keeps email links stable when sample.html rolls over.
const months = 'January February March April May June July August September October November December'.split(' ');
export function issueFile(html) {
  const title = html.split('</h1>')[1]?.match(/^\s*<p[^>]*>\w+ (\d{1,2}) (\w+) (\d{4})<\/p>/);
  if (!title || !months.includes(title[2])) throw Error('Check the issue date before publishing');
  const iso = [title[3],String(months.indexOf(title[2])+1).padStart(2,'0'),title[1].padStart(2,'0')].join('-');
  if (new Date(iso).toISOString().slice(0,10) !== iso) throw Error('Invalid issue date');
  return 'issue-' + iso + '.html';
}
const anchor = '<img src="https://nzgrants.org/grant-hills.png"';
export function searchable(html) {
  if (html.includes('id="find-grants"')) return html;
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
  const out = html.replace('</head>', '<!--finder--><link rel="stylesheet" href="/issue-search.css?v=1"><script src="/issue-search.js?v=1" defer></script><!--/finder--></head>')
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
  const links = [...html.matchAll(/<h2 id="([^"]+)" style="[^"]+">([^<]+)<\/h2>/g)].map(([,id,name]) =>
    '<a style="display:inline-block;padding:7px 8px;color:#13533f;font:bold 14px/20px Arial,sans-serif" href="'+base+'#'+id+'">'+name+'</a>');
  if (!links.length || !html.includes('id="find-grants"')) throw Error('Search navigation missing');
  const nav = '<div style="text-align:center;background:#f0f6ec;padding:15px 4%"><a href="'+base+'#find-grants" style="display:block;border-radius:8px;color:#fff;background:#12533e;font:bold 17px/22px Arial,sans-serif;text-decoration:none;padding:13px">Search this issue online &rarr;</a><p style="margin:12px 0 0;font:14px Arial,sans-serif;color:#345b4b">Jump to a section online</p>'+links.join(' ')+'</div>';
  return html.replace(/<!--finder-->[\s\S]*?<!--\/finder-->/g, part => part.includes('id="find-grants"') ? nav : '');
}
