// No register records, campaign files or network. Exercise the real issue and link formatters.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { nzDate, nextSendDay, issueFile, datedCopy, forInbox } from './issue-finder.mjs';
import { formatIssue } from './issue-layout.mjs';

const read = file => JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8').replace(/^\uFEFF/, ''));
const { regions } = read('regions.json');
const { editions } = read('register/districts.json');
const slugs = Object.keys(regions).filter(s => regions[s].live);
assert.equal(slugs.length, 23);
assert.equal(slugs.filter(s => regions[s].issue === 'register').length, 19);
assert.equal(nzDate(new Date('2026-12-31T10:59:59Z')), '2026-12-31');
assert.equal(nzDate(new Date('2026-12-31T11:00:00Z')), '2027-01-01');
assert.equal(nzDate(new Date('2027-06-30T11:59:59Z')), '2027-06-30');
assert.equal(nzDate(new Date('2027-06-30T12:00:00Z')), '2027-07-01');

const week = {
  Monday:    ['2026-12-28','2027-01-04'],
  Tuesday:   ['2026-12-29','2027-01-05'],
  Wednesday: ['2026-12-30','2027-01-06'],
  Thursday:  ['2026-12-31','2027-01-07'],
  Friday:    ['2027-01-01','2027-01-08'],
};
for (const slug of slugs) {
  const { day } = editions[slug];
  const [first, second] = week[day];
  for (const weekend of ['2026-12-26','2026-12-27']) assert.equal(nextSendDay(weekend, day), first, slug);
  for (const weekend of ['2027-01-02','2027-01-03']) assert.equal(nextSendDay(weekend, day), second, slug);
  assert.equal(nextSendDay(first, day), first, slug);
  const heading = new Date(first).toLocaleDateString('en-GB', { dateStyle:'full', timeZone:'UTC' }).replace(/,/g,'');
  const sample = formatIssue('<html><head></head><body><div class="w">'+
    '<div class="h"><h1>Test issue</h1><p>'+heading+' &middot; Example area</p></div>'+
    '<div class="s"><h2>Closing this week</h2><div class="g"><b>Example</b>'+
    '<span class="d">Closes Sun 3 Jan 2027</span><p><a href="https://example.invalid/">Details</a></p></div></div>'+
    '<div class="s"><b>Know a club treasurer or secretary?</b> <a href="https://nzgrants.org/'+slug+'/">Test</a></div>'+
    '<div class="f"><p>Test footer</p></div></div></body></html>');
  const file = 'issue-'+first+'.html';
  assert.equal(issueFile(sample), file, slug);
  assert.equal(issueFile(datedCopy(sample)), file, slug);
  const links = forInbox(sample, slug);
  for (const id of ['find-grants','closing-this-week']) {
    assert.ok(links.includes('href="https://nzgrants.org/'+slug+'/'+file+'#'+id+'"'), slug);
  }
  assert.ok(!links.includes('/sample.html') && !links.includes('<script'), slug);
}
const header = day => '<h1>Test</h1><p>'+day+'</p>';
assert.throws(() => issueFile(header('Friday 31 December 2026')), /weekday/);
assert.throws(() => issueFile(header('Monday 29 February 2027')), /Invalid issue date/);
assert.throws(() => nextSendDay('2027-02-29', 'Monday'), /Invalid issue date/);
assert.throws(() => nextSendDay('2026-12-26', 'Notaday'), /Invalid send day/);
assert.equal(nextSendDay('2028-02-26','Tuesday'), '2028-02-29');
console.log('PASS', slugs.length, 'regional schedules and dated links, NZ summer and winter, weekends, leap day and year rollover');
