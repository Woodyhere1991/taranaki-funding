import { searchable } from './issue-finder.mjs';
// One layout for the website sample and the inlined email. Keep all funding
// copy and links from the editor or register. No scripts, remote fonts or trackers.
const button = 'display:inline-block;background:#fff;color:#176247;font:bold 14px/20px Arial,sans-serif;text-decoration:none;padding:9px 16px;border:2px solid #1a7353;border-radius:7px;margin-top:9px';
const title = 'font-family:Georgia,serif;font-weight:bold;line-height:1.12;color:#103f35';
const rule = 'border-top:1px solid #dbe4dd';
const box = 'padding:20px 5%';
const band = 'text-align:center;font-size:15px;line-height:1.5;padding:20px 6%';
const link = 'color:#185f47;text-decoration:underline';
const image = 'https://nzgrants.org/grant-hills.png';
const feedback = '<!--email-only <div style="' + band + ';' + rule + '">Know a fund we missed, or spotted something wrong? Just hit reply and tell us. Thank you!</div> -->';

export function formatIssue(raw) {
  if (raw.includes('<!--nz-grants-layout-->')) return searchable(raw);
  const mast = raw.match(/<div class="h"><h1>(.*?)<\/h1><p>(.*?) &middot; (.*?)<\/p><\/div>/);
  if (!mast) throw Error('Missing regional title or issue date');
  const [, name, date, description] = mast;
  const day = date.split(' ')[0];
  const head = raw.split(/<style>|<\/head>/)[0].trim();
  const body = raw.slice(raw.indexOf(mast[0]) + mast[0].length).trim();
  const share = body.match(/<div class="s"[^>]*><b>Know a club treasurer or secretary\?<\/b>.*?<a href="(https:\/\/nzgrants\.org\/[a-z-]+\/)">/);
  if (!share || !body.includes('<div class="f">')) throw Error(name + ' missing share link or footer');
  const footer = body.slice(body.indexOf('<div class="f">'))
    .replace('<div class="f">', '<div class="f" style="background:#f0f4ee;color:#40564f;font-size:13px;line-height:1.55;' + box + '">')
    .replace(/<p>/g, '<p style="margin:0 0 12px">');
  // Source entries are single paragraphs or a name, optional deadline and paragraph.
  const content = body.slice(0, share.index).replace(/<!--email-only [\s\S]*? -->/g, '').trim()
    .replace(/<div class="s"><p style="[^"]*">Kia ora!/g, '<div class="s" style="' + box + '"><p style="margin:0"><b>Kia ora!</b>')
    .replace(/<div class="s"><h2>([^<]+)<\/h2>/g, (_, heading) => {
      const bg = heading === 'Closing this week' ? '#fff3da' : heading === 'Tip of the week' ? '#e8f3e8' : '#fff';
      return '<div class="s" style="background:' + bg + ';padding:24px 5% 8px;' + rule + '"><h2 style="' + title + ';font-size:26px;margin:0 0 15px">' + heading + '</h2>';
    })
    .replace(/<div class="g">([\s\S]*?)<\/div>/g, (_, item) => {
      const entry = item.replace(/^<b>/, '<b style="display:block;font-size:18px;line-height:1.35;color:#143e35">')
        .replace('<span class="d">', '<span class="d" style="display:inline-block;margin-top:6px;font-size:15px;font-weight:bold;color:#963e18;background:#fff0d4;padding:3px 8px;border-radius:4px">')
        .replace('<p>', '<p style="margin:7px 0 0">')
        .replace(/ <a href="(https:[^"]+)">Details<\/a>/g, '<br><a href="$1" style="' + button + '">Grant details &rarr;</a>');
      return '<div class="g" style="margin:0 0 16px;padding:0 0 16px;border-bottom:1px solid #e3eae4">' + entry + '</div>';
    })
    .replace('<div class="tip">', '<div class="tip" style="padding-bottom:16px">')
    .replace(/<a href="(https:[^"]+)">/g, '<a href="$1" style="' + button + '">');
  const html = `${head}
<style>body{margin:0;background:#edf2eb}a{color:#185f47}a:hover{filter:brightness(.86)}a:focus-visible{outline:3px solid #b14c20;outline-offset:2px}.g:last-child{border-bottom:none!important;margin-bottom:0!important}@media(max-width:480px){.h h1{font-size:32px!important}}</style></head>
<body style="margin:0;background:#edf2eb"><!--nz-grants-layout-->
<!--[if mso]><table role="presentation" align="center" width="600"><tr><td><![endif]-->
<div class="w" style="font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:1.5;color:#243c35;max-width:600px;margin:0 auto;background:#fff;overflow-wrap:anywhere">
<!--sample-only--><div class="sp" style="background:#103f35;color:#fff;text-align:center;font-size:14px;padding:13px 5%"><b>Sample issue</b> &middot; Dates may have passed. <a href="./" style="color:#fff3bf;font-weight:bold">Sign up free</a></div><!--/sample-only-->
<div class="h" style="background:#fff5d9;text-align:center;padding:28px 5% 0">
<p style="font:bold 13px/1.5 Arial,sans-serif;letter-spacing:2px;color:#1b634b;margin:0 0 10px">NZ GRANTS</p>
<h1 style="${title};font-size:40px;letter-spacing:-1px;margin:0">${name}</h1>
<p style="font:bold 15px/1.4 Arial,sans-serif;color:#8b3d1b;margin:12px 0">${date}</p>
<p style="font-size:14px;line-height:1.45;margin:0 auto;max-width:450px;padding-bottom:10px">${description}</p></div>
<img src="${image}" width="600" alt="" style="display:block;width:100%;max-width:600px;height:auto;border:0">
${content}
${feedback}
<div style="${band};${rule}"><b>Know a group that could use this?</b><br><a style="${button}" href="${share[1]}">Share the signup page</a></div>
<!--sample-only--><div class="cta" style="${band}"><a href="./" style="display:inline-block;background:#13563f;color:#fff;font-weight:bold;text-decoration:none;padding:14px 18px;border-radius:8px">Sign up for the free ${day} email</a></div><!--/sample-only-->
${footer.replace('</body>', '<!--[if mso]></td></tr></table><![endif]--></body>')}`;
  const grants = s => [...s.matchAll(/href="(https:\/\/(?!nzgrants\.org)[^"]+)"/g)].map(m => m[1]);
  if (JSON.stringify(grants(html)) !== JSON.stringify(grants(raw))) throw Error(name + ' grant links changed');
  return searchable(html);
}

export function inboxLayout(html) {
  return html.replace(/<style>[\s\S]*?<\/style>/g, '').replace(/<link [^>]*>/g, '')
    .replace(/ class="[^"]+"/g, '').replace('<!--nz-grants-layout-->', '')
    .replace(/<a href="(https:\/\/nzgrants\.org\/[a-z-]+\/)">\1<\/a>/g, '<a href="$1">NZ Grants</a>')
    .replace(/<a href="([^"]+)">/g, '<a href="$1" style="' + link + '">').trim();
}
