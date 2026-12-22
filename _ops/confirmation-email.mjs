// Offline only. Keep the regional template ID, sender, subject, tag and redirect in Brevo.
import {readFileSync} from 'node:fs';
const read = file => JSON.parse(readFileSync(new URL(file,import.meta.url),'utf8'));
const {editions} = read('./register/districts.json');
const {regions} = read('./regions.json');
const esc = s => s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
export function confirmationEmail(slug) {
  if (!regions[slug]?.live || !editions[slug]) throw Error('Unknown region');
  const region = esc(editions[slug].name);
  const day = esc(editions[slug].day);
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Confirm your ${region} Funding subscription</title></head>
<body style="background:#edf3ee;margin:0;padding:0">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all">Confirm your email to receive the free ${region} Funding newsletter every ${day}.</div>
<table width="100%" role="presentation" cellpadding="0" cellspacing="0" border="0" bgcolor="#edf3ee"><tr><td align="center" style="padding:20px 3%">
<!--[if mso]><table role="presentation" width="560"><tr><td><![endif]-->
<table width="100%" role="presentation" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" style="max-width:560px;border-radius:16px;overflow:hidden">
<tr><td align="center" bgcolor="#0e453a" style="padding:15px 8px;color:#fff5d9;font:bold 24px/30px Georgia,serif">NZ Grants</td></tr>
<tr><td align="center" bgcolor="#fff5d9" style="padding:23px 5% 0;color:#103f35">
<p style="font:bold 13px/20px Arial,sans-serif;letter-spacing:1.2px;text-transform:uppercase;color:#93420d;margin:0 0 6px">Every ${day} &middot; Free</p>
<h1 style="font:bold 32px/37px Georgia,serif;letter-spacing:-.6px;margin:0 0 10px">${region} Funding</h1></td></tr>
<tr><td bgcolor="#fff5d9"><img src="https://nzgrants.org/${slug}/mail-scene.jpg" width="560" height="210" alt="" style="width:100%;max-width:560px;display:block;height:auto;border:0"></td></tr>
<tr><td align="center" style="padding:26px 6% 22px;color:#193e34;font:16px/24px Arial,sans-serif">
<h2 style="margin:0 0 10px;font:bold 25px/30px Georgia,serif;color:#103f35">One last step</h2>
<p style="max-width:385px;margin:0 auto 20px">Kia ora, thanks for signing up! Please confirm your email to get local grants, closing dates and links to apply.</p>
<table role="presentation" cellspacing="0" cellpadding="0" border="0" align="center" style="margin:auto"><tr><td align="center" bgcolor="#105541" style="border-radius:10px;mso-padding-alt:16px 22px">
<a href="{{ doubleoptin }}" target="_blank" style="display:inline-block;padding:16px 22px;font:bold 17px/22px Arial,sans-serif;text-decoration:none;color:#ffffff;border-radius:10px">Confirm my email &rarr;</a></td></tr></table>
<p style="margin:20px auto 0;font:14px/21px Arial,sans-serif;color:#476356">Add news@nzgrants.org to your contacts to help your weekly email reach your inbox.</p><p style="margin:12px 0 0;color:#103f35;font:italic 17px Georgia,serif">Ngā mihi, Woody</p>
</td></tr>
<tr><td align="center" bgcolor="#f4f8f1" style="border-top:1px solid #dce6d9;padding:15px 5%;color:#36584a;font:14px/21px Arial,sans-serif">If you didn’t sign up, just ignore this email. You won’t be added to the list.</td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table></body></html>`;
}
export const confirmationDrafts = Object.fromEntries(Object.keys(regions).filter(k=>regions[k].live).map(k=>[k,confirmationEmail(k)]));
