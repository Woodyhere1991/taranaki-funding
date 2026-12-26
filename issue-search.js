(function () {
  'use strict';
  const get = id => document.getElementById(id);
  const bar = get('find-grants');
  if (!bar) return;
  const query = get('grant-search'), reset = get('reset-grants'), compact = get('compact');
  const buttons = get('grant-filters'), count = get('grant-count'), back = get('back-find');
  const simplify = value => value.normalize('NFD').replace(/[\u0300-\u036f'’]/g,'').toLowerCase()
    .replace(/[^a-z0-9]+/g,' ').trim();
  const sections = Array.from(document.querySelectorAll('.s')).map(section => {
    const heading = section.querySelector('h2');
    if (!heading) return null;
    const key = heading.id.split('-anywhere')[0].replace('open-all-year','open-now').replace('check-this-week','closing-this-week');
    const rows = Array.from(section.querySelectorAll('.g')).map(el => {
      const content = el.textContent.replace(/Grant details\s*→/g, '');
      const row = { el, text:simplify(content), sectionKey:key };
      // Preserve the original badge for saved keys. Only its displayed relative
      // wording and search text depend on the reader's current NZ date.
      const badge = el.querySelector('.d');
      if (badge && !badge.childElementCount) {
        const printed = badge.textContent;
        const dated = printed.replace(/^(\s*(?:closes|submit by|request form by)\s+)TODAY,\s*/i,'$1');
        if (dated !== printed) row.relative = {
          badge, printed, dated, originalText:row.text, datedText:simplify(content.replace(printed,dated))
        };
      }
      return row;
    });
    return {section,heading,key,rows};
  }).filter(Boolean);
  const allRows = sections.flatMap(s => s.rows);
  const date = document.querySelector('.h h1 + p').textContent.trim();
  const edition = date.replace(/^[a-z]+ /i,'');
  const issueDay = Date.parse(edition+' UTC');
  const note = document.createElement('div');
  note.className = 'old-edition';
  note.textContent = 'Dates in this issue are as of '+edition+'. Check current dates with the funder.';
  note.hidden = true;
  bar.before(note);
  function button(id,label,parent) {
    const el = document.createElement('button');
    el.type = 'button';
    if (id) el.id = id;
    el.textContent = label;
    parent.appendChild(el);
    return el;
  }
  const meta = count.parentNode;
  const saved = button('saved-only','Saved',meta);
  meta.insertBefore(saved,compact);
  const help = document.createElement('div');
  help.id = 'saved-help';
  const explanation = document.createElement('span');
  help.appendChild(explanation);
  const print = button('print-list','Print / PDF',help);
  let folds = [];
  window.addEventListener('beforeprint', () => {
    folds = [...document.querySelectorAll('.g details:not([open])')];
    for (const item of folds) item.open = true;
  });
  window.addEventListener('afterprint', () => {
    for (const item of folds) item.open = false;
    folds = [];
  });
  print.addEventListener('click', () => window.print());
  meta.after(help);
  // An event marks the reader's check-in, never an inferred closing time.
  const dayMs = 86400000;
  const nz = new Intl.DateTimeFormat('en-GB',{timeZone:'Pacific/Auckland',year:'numeric',
    month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  const pad = n => String(n).padStart(2,'0');
  const stamp = ms => new Date(ms).toISOString().slice(0,10);
  const dayName = ms => new Date(ms).toLocaleDateString('en-NZ',
    {timeZone:'UTC',weekday:'short',day:'numeric',month:'short',year:'numeric'});
  function localTime(ms) {
    const fields = Object.fromEntries(nz.formatToParts(ms).map(p => [p.type,p.value]));
    return fields.year+'-'+fields.month+'-'+fields.day+'T'+fields.hour+':'+fields.minute;
  }
  function toUTC(iso,hour) {
    const wall = iso+'T'+pad(hour)+':00';
    for (const offset of [12,13]) {
      const ms = Date.parse(wall+'Z')-offset*3600000;
      if (Number.isFinite(ms) && localTime(ms) === wall) return ms;
    }
    return NaN;
  }
  function deadline(row) {
    const badge = row.el.querySelector('.d')?.textContent.trim();
    const line = row.el.querySelector('p')?.textContent || '';
    // Never use the next round, a meeting, or a narrative date as a deadline.
    const deadlineWord = /\b(?:closes|submit by|request form by)\b/i;
    if (!badge && (row.sectionKey !== 'coming-up' || (line.match(/\b(?:closes|submit by|request form by)\b/gi)||[]).length !== 1)) return null;
    const phrase = badge || line.slice(line.search(deadlineWord));
    row.action = /^submit by\s/i.test(phrase) ? 'Submit by ' : /^request form by\s/i.test(phrase) ? 'Request form by ' : '';
    const text = phrase.replace(/^(?:submit by|request form by)\s/i,'Closes ');
    const match = text.match(/^closes\s+(?:TODAY,\s*)?(?:(?:midnight|midday|\d{1,2}(?:[.:]\d\d)?[ap]m)\s+)?(?:(Sun|Mon|Tue|Wed|Thu|Fri|Sat)\s+)?(\d{1,2})\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)(?:\s+(\d{4}))?(?=[., (]|$)/i);
    if (!match || (!match[1] && !match[4]) || /\b(?:TBC|tentative|unconfirmed|provisional|estimated|or|approximate)\b/i.test(text.split('.')[0])) return null;
    const year = Number(match[4] || edition.slice(-4));
    const month = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ').indexOf(match[3].toLowerCase());
    const d = new Date(Date.UTC(year,month,Number(match[2])));
    if (d.getUTCMonth() !== month || year < 2000 || year > 2100) return null;
    if (match[1] && d.getUTCDay() !== 'sun mon tue wed thu fri sat'.split(' ').indexOf(match[1].toLowerCase())) return null;
    // Only use a time printed next to the stated closing date. A required
    // earlier step never inherits a time from a later meeting or cut-off.
    const before = match[0].match(/^closes\s+(?:TODAY,\s*)?(midnight|midday|\d{1,2}(?:[.:]\d\d)?[ap]m)\s/i);
    const after = text.slice(match[0].length).match(/^,\s*(midnight(?: \(end of day\))?|midday|end of day|\d{1,2}(?:[.:]\d\d)?[ap]m)(?=[.,\s]|$)/i);
    row.clock = row.action ? '' : (before || after)?.[1] || '';
    if (after && row.clock) {
      const dated = match[0].replace(/^closes\s+/i,'');
      row.beforeClock = row.id.replace(dated+after[0],dated);
    }
    return d.getTime();
  }
  function dueName(row) {
    return dayName(row.due)+(row.clock ? ', '+row.clock+' NZ time' : '');
  }
  function cutoff(clock) {
    if (clock === 'midday') return '12:00';
    const match = clock.match(/^(\d{1,2})(?:[.:](\d\d))?([ap])m$/i);
    if (!match || +match[1]<1 || +match[1]>12 || +match[2]>59) return '';
    return pad(+match[1]%12 + (match[3].toLowerCase()==='p'?12:0))+':'+(match[2] || '00');
  }
  const calStamp = ms => new Date(ms).toISOString().replace(/[-:]/g,'').replace(/\.\d{3}/,'');
  const escapeCal = s => s.replace(/\\/g,'\\\\').replace(/\r\n?|\n/g,'\\n').replace(/[;,]/g,'\\$&');
  function foldLine(s) {
    let bytes = 0, out = '';
    for (const c of s) {
      const size = c.length === 2 ? 4 : c.charCodeAt(0) > 2047 ? 3 : c.charCodeAt(0) > 127 ? 2 : 1;
      if (bytes+size > 75) { out += '\r\n '; bytes = 1; }
      out += c;
      bytes += size;
    }
    return out;
  }
  function calendar(items) {
    const now = calStamp(Date.now());
    const lines = ['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//NZ Grants//Saved grants//EN','CALSCALE:GREGORIAN'];
    for (const {row,ms,closing} of items) {
      const info = closing ? (row.action || 'Closing date in this issue is ')+dueName(row)+'.' : 'Personal follow-up. Check the current round.';
      const title = 'Check '+row.title;
      const body = [info,'Confirm the deadline, time and eligibility with the funder.',row.url,
        document.querySelector('h1').textContent+' · '+edition].join('\n');
      const uid = encodeURIComponent([row.title,row.url,ms].join('|'))+'@nzgrants.org';
      lines.push('BEGIN:VEVENT','UID:'+uid,'DTSTAMP:'+now,'DTSTART:'+calStamp(ms),'DTEND:'+calStamp(ms+900000),
        'SUMMARY:'+escapeCal(title),'DESCRIPTION:'+escapeCal(body),'URL:'+row.url,'TRANSP:TRANSPARENT',
        'BEGIN:VALARM','ACTION:DISPLAY','TRIGGER:PT0S','DESCRIPTION:'+escapeCal(title),'END:VALARM','END:VEVENT');
    }
    lines.push('END:VCALENDAR');
    return lines.map(foldLine).join('\r\n')+'\r\n';
  }
  function rememberState(key,value) {
    try { localStorage.setItem('nzgrants:reminder:'+key,value); } catch { /* Optional preferences */ }
  }
  function preference(key,fallback) {
    try { return localStorage.getItem('nzgrants:reminder:'+key) || fallback; } catch { return fallback; }
  }
  const bulk = button('remind-all','Set reminders',help);
  const panel = document.createElement('div');
  panel.className = 'calendar-panel';
  panel.hidden = true;
  panel.id = 'grant-calendar';
  panel.innerHTML = '<strong id="calendar-title"></strong><p id="calendar-why"></p>'+
    '<div class="calendar-fields"><label id="lead-label">Remind me<select id="calendar-lead"></select></label>'+
    '<label id="day-label">Check-in date<input id="calendar-day" type="date"></label>'+
    '<label>NZ time<select id="calendar-hour"><option value="9">9 am</option><option value="12">Noon</option><option value="18">6 pm</option></select></label></div>'+
    '<p id="calendar-preview" role="status"></p><ul hidden></ul><div class="calendar-actions"><button type="button" id="calendar-download">Add to calendar</button>'+
    '<button type="button" id="calendar-cancel">Close</button></div>'+
    '<p id="calendar-instructions">Open the .ics file in your calendar, save the event and check alerts are on. Calendar entries won’t update if a deadline changes or you unsave a grant.</p>';
  help.after(panel);
  const lead = get('calendar-lead'), custom = get('calendar-day'), hour = get('calendar-hour');
  const action = get('calendar-download'), preview = get('calendar-preview');
  let opener = null, target = null;
  function hidePanel() {
    panel.hidden = true;
    if (opener) opener.setAttribute('aria-expanded','false');
    opener = target = null;
  }
  function closePanel() {
    const focus = opener;
    hidePanel();
    focus?.focus();
  }
  get('calendar-cancel').addEventListener('click',closePanel);
  panel.addEventListener('keydown',e => { if (e.key === 'Escape') closePanel(); });
  function plan() {
    const manual = lead.value === 'custom';
    get('day-label').hidden = !manual;
    const rows = target ? [target] : allRows.filter(row=>picks.has(row.id) && !row.el.hidden);
    const items = new Map();
    const now = Date.now();
    const todayNZ = localTime(now).slice(0,10);
    custom.min = todayNZ;
    const validDue = target?.due && toUTC(stamp(target.due-dayMs),18)>now;
    if (validDue) custom.max = stamp(target.due-dayMs);
    else custom.removeAttribute('max');
    for (const row of rows) {
      if (!manual && !row.due) continue;
      const iso = manual ? custom.value : stamp(row.due-Number(lead.value)*dayMs);
      if (!iso || (validDue && iso > custom.max)) continue;
      const ms = toUTC(iso,Number(hour.value));
      if (!(ms>now)) continue;
      items.set(row.title+'|'+row.url+'|'+ms,{row,ms,closing:row.due && ms<toUTC(stamp(row.due),0)});
    }
    const result = [...items.values()].sort((a,b)=>a.ms-b.ms);
    action.disabled = !result.length;
    const first = result[0];
    const skip = rows.length-result.length;
    const when = first ? dayName(Date.parse(localTime(first.ms).slice(0,10)+'T00:00Z')) : '';
    preview.textContent = target ? first ? when+' at '+hour.selectedOptions[0].textContent+' NZ time' :
      'Choose a future time'+(validDue?' before the closing date.':'.') :
      result.length+(result.length===1?' reminder':' reminders')+(first?' from '+when:'')+'.'+(skip?' '+skip+' skipped (no clear date, too soon or duplicate).':'');
    const list = panel.querySelector('ul');
    list.replaceChildren();
    list.hidden = !!target || !first;
    if (!target) for (const {ms,row} of result) {
      const item = document.createElement('li');
      item.textContent = dayName(Date.parse(localTime(ms).slice(0,10)+'T00:00Z'))+' · '+row.title;
      list.appendChild(item);
    }
    return result;
  }
  function showPanel(trigger,row) {
    const same = trigger === opener;
    hidePanel();
    if (same) return;
    target = row;
    opener = trigger;
    opener.setAttribute('aria-expanded','true');
    const now = Date.now();
    const clear = row?.due && toUTC(stamp(row.due-dayMs),18)>now;
    get('calendar-title').textContent = row ? clear ? 'Deadline reminder' : 'Personal follow-up' : 'Reminders for visible saved grants';
    get('calendar-why').textContent = row ? clear ? (row.action || 'Closes ')+dueName(row)+'. Check the time with the funder.' :
      row.due ? 'No reminder time left before '+dayName(row.due)+'. Check the current round with the funder.' :
      'No single upcoming deadline here. Choose when to check with the funder.' :
      'One event per upcoming deadline. For other grants, use Remind me beside the listing.';
    hour.value = preference('hour','9');
    if (!hour.value) hour.value = '9';
    lead.replaceChildren();
    custom.value = '';
    if (!row || clear) for (const n of [1,3,7,14,30]) {
      if (!row || toUTC(stamp(row.due-n*dayMs),18)>now) lead.add(new Option(n+(n===1?' day':' days')+' before',String(n)));
    }
    if (row) lead.add(new Option('Pick a date','custom'));
    const pref = preference('days','7');
    const options = Array.from(lead.options,o=>o.value);
    lead.value = options.includes(pref) ? pref : options.filter(v=>Number(v)<=7).pop() || options[0];
    if (!row) {
      // A seven-day default used to silently skip imminent saved deadlines.
      // Use the nearest eligible grant to choose a workable initial interval.
      const nextDue = Math.min(...allRows.filter(r=>picks.has(r.id) && !r.el.hidden &&
        r.due && toUTC(stamp(r.due-dayMs),18)>now).map(r=>r.due));
      if (Number.isFinite(nextDue)) {
        const days = options.filter(v=>Number(v)<=Number(lead.value) && toUTC(stamp(nextDue-Number(v)*dayMs),18)>now);
        lead.value = days.at(-1) || '1';
        if (toUTC(stamp(nextDue-Number(lead.value)*dayMs),Number(hour.value))<=now) hour.value = '18';
      }
    }
    if (row && clear && lead.value !== 'custom' && toUTC(stamp(row.due-Number(lead.value)*dayMs),Number(hour.value))<=now) hour.value = '18';
    get('lead-label').hidden = options.length === 1;
    if (row) row.el.appendChild(panel);
    else help.after(panel);
    panel.hidden = false;
    plan();
    (lead.value === 'custom' ? custom : lead).focus({preventScroll:true});
    panel.scrollIntoView({block:'nearest'});
  }
  for (const input of [lead,hour,custom]) input.addEventListener('change',plan);
  custom.addEventListener('input',plan);
  bulk.addEventListener('click',()=>showPanel(bulk,null));
  action.addEventListener('click',()=>{
    const items = plan();
    if (!items.length) return;
    if (lead.value !== 'custom') rememberState('days',lead.value);
    rememberState('hour',hour.value);
    const file = URL.createObjectURL(new Blob([calendar(items)],{type:'text/calendar;charset=utf-8'}));
    const link = document.createElement('a');
    link.href = file;
    link.download = 'NZ-Grants-'+localTime(items[0].ms).slice(0,10)+'-'+items.length+'.ics';
    panel.appendChild(link);
    link.click();
    link.remove();
    setTimeout(()=>URL.revokeObjectURL(file),60000);
    preview.textContent = 'Next, open the calendar file and save '+(items.length===1?'the event.':items.length+' events.')+' Import only once to avoid duplicates.';
  });

  const keyPrefix = 'nzgrants:picks:'+location.pathname.split('/')[1]+':';
  const keyName = keyPrefix+date;
  const historyLinks = document.createElement('nav');
  historyLinks.id = 'saved-issues';
  historyLinks.setAttribute('aria-label','Saved grants in other issues');
  historyLinks.hidden = true;
  help.after(historyLinks);
  function savedIssues(showing) {
    historyLinks.hidden = true;
    if (!showing || temporary) return;
    const links = [];
    try {
      for (let i=0; i<localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k?.startsWith(keyPrefix) || k===keyName) continue;
        const d = k.slice(keyPrefix.length);
        if (!/^[A-Za-z]+ \d{1,2} [A-Za-z]+ 20\d\d$/.test(d)) continue;
        const ms = Date.parse(d.slice(d.indexOf(' ')+1)+' UTC');
        if (!Number.isFinite(ms) || new Intl.DateTimeFormat('en-GB',{dateStyle:'full',timeZone:'UTC'}).format(ms).replace(/,/g,'')!==d) continue;
        let entries;
        try { entries = JSON.parse(localStorage.getItem(k)); } catch { continue; }
        if (Array.isArray(entries) && entries.some(e=>typeof e==='string')) links.push(ms);
      }
    } catch { return; }
    if (!links.length) return;
    historyLinks.replaceChildren('Also saved in this region');
    for (const ms of links.sort((a,b)=>b-a)) {
      const a = document.createElement('a');
      a.href = 'issue-'+stamp(ms)+'.html#saved';
      a.textContent = dayName(ms);
      historyLinks.appendChild(a);
    }
    historyLinks.hidden = false;
  }
  function readPicks() {
    try {
      const data = JSON.parse(localStorage.getItem(keyName) || '[]');
      const result = new Set(Array.isArray(data) ? data : []);
      // Retain a saved grant if its date was corrected within this same edition.
      // A shared link by itself cannot identify an individual grant.
      for (const id of [...result]) {
        if (typeof id!=='string' || allRows.some(r=>r.id===id)) continue;
        // A published time can be added to a saved date. For a compact
        // listing the date is part of the title. Match the complete old key.
        const timed = allRows.filter(r=>r.beforeClock===id);
        if (timed.length===1) {
          result.delete(id);
          result.add(timed[0].id);
          continue;
        }
        const prefix = id.slice(0,id.lastIndexOf('|')+1);
        if (!prefix || !prefix.startsWith('https://')) continue;
        const matching = allRows.filter(r=>r.id && r.id.slice(0,r.id.lastIndexOf('|')+1)===prefix);
        if (matching.length===1) {
          const row = matching[0];
          result.delete(id);
          result.add(row.id);
          if (!row.changeNote) {
            row.changeNote = document.createElement('p');
            row.changeNote.className = 'date-correction';
            row.changeNote.textContent = 'Date updated. If you imported a reminder, replace the old event in your calendar.';
            row.el.appendChild(row.changeNote);
          }
        }
      }
      return result;
    } catch { return null; }
  }
  let picks, temporary;
  for (const row of allRows) {
    const link = row.el.querySelector('a[href]');
    if (!link) continue;
    const name = row.el.querySelector('b')?.textContent.trim() || row.el.textContent.split('Grant details')[0].trim();
    row.id = [link.href, name, row.el.querySelector('.d')?.textContent || ''].join('|');
    row.url = link.href;
    row.title = name.split(/\s+(?:opens|closes|submit by|request form by)\s+/i)[0].replace(/ and$/,'').slice(0,155);
    row.due = deadline(row);
    if (row.due) {
      const flag = document.createElement('span');
      flag.className = 'past-deadline';
      flag.hidden = true;
      (row.el.querySelector('.d') || row.el.querySelector('p'))?.after(flag);
      row.dateFlag = flag;
    }
    row.remind = button(null,'Remind me',row.el);
    row.remind.className = 'remind-grant';
    row.remind.setAttribute('aria-controls',panel.id);
    row.remind.setAttribute('aria-expanded','false');
    row.remind.setAttribute('aria-label','Remind me about '+row.title);
    row.remind.addEventListener('click',()=>showPanel(row.remind,row));
    row.save = button(null,'Save',row.el);
    row.save.className = 'save-grant';
    row.save.setAttribute('aria-label','Save '+name);
    const actions = document.createElement('div');
    actions.className = 'grant-actions';
    actions.append(row.save,row.remind);
    row.el.prepend(actions,' ');
    row.save.addEventListener('click', () => {
      if (!temporary) picks = readPicks() || picks;
      if (picks.has(row.id)) picks.delete(row.id);
      else picks.add(row.id);
      if (!temporary) {
        try {
          if (picks.size) localStorage.setItem(keyName,JSON.stringify([...picks]));
          else localStorage.removeItem(keyName);
        } catch { temporary = true; }
      }
      apply();
      if (row.el.hidden) saved.focus();
    });
  }
  picks = readPicks();
  temporary = picks === null;
  picks ||= new Set();
  saved.addEventListener('click', () => {
    selected = selected === 'saved' ? 'all' : 'saved';
    query.value = '';
    apply();
  });
  let flagTimer;
  function updateFlags() {
    clearTimeout(flagTimer);
    const local = localTime(Date.now()), day = local.slice(0,10);
    note.hidden = !(issueDay < Date.parse(day+'T00:00Z'));
    let searchChanged = false;
    for (const row of allRows) if (row.dateFlag) {
      const date = stamp(row.due), time = cutoff(row.clock);
      const passed = date===day && time && time<=local.slice(11);
      if (row.relative) {
        const {badge, printed, dated, originalText, datedText} = row.relative;
        const today = date === day && !passed;
        const wording = today ? printed : dated;
        if (badge.textContent !== wording) {
          badge.textContent = wording;
          row.text = today ? originalText : datedText;
          searchChanged = true;
        }
      }
      row.dateFlag.hidden = date>=day && !passed;
      const label = passed ? 'Time passed' : 'Date passed';
      if (row.dateFlag.textContent!==label) row.dateFlag.textContent = label;
    }
    if (searchChanged && query.value) filterRows();
    if (!document.hidden) flagTimer = setTimeout(updateFlags,60000-Date.now()%60000+40);
  }
  document.addEventListener('visibilitychange',updateFlags);
  function refreshPicks() {
    if (!temporary) picks = readPicks() || picks;
    updateFlags();
    apply();
  }
  window.addEventListener('storage',e => { if (!e.key || e.key.startsWith(keyPrefix)) refreshPicks(); });
  const groups = new Map([['all','All'],['closing-this-week','This week'],['closing-soon','Closing soon'],['open-now','Open now'],['coming-up','Coming up']]);
  let selected = 'all';
  function apply() {
    if (opener) hidePanel();
    filterRows();
  }
  function filterRows() {
    const terms = simplify(query.value).split(' ').filter(Boolean);
    let total = 0, marked = 0;
    const filtering = terms.length || selected !== 'all';
    for (const { section,rows,key } of sections) {
      let hits = 0;
      for (const row of rows) {
        const chosen = picks.has(row.id);
        if (row.save) {
          row.remind.hidden = !chosen;
          if (row.changeNote) row.changeNote.hidden = !chosen;
          marked += Number(chosen);
          row.save.setAttribute('aria-pressed',String(chosen));
          row.save.textContent = chosen ? '✓ Saved' : '☆ Save';
        }
        row.el.hidden = (selected === 'saved' ? !chosen : selected !== 'all' && key !== selected) || !terms.every(t => row.text.includes(t));
        if (!row.el.hidden) hits++;
      }
      section.hidden = rows.length ? !hits : Boolean(filtering);
      total += hits;
    }
    for (const button of buttons.children) button.setAttribute('aria-pressed',String(selected === button.value));
    reset.hidden = !query.value && selected === 'all' && compact.getAttribute('aria-pressed') === 'false';
    count.textContent = total ? total + (total === 1 ? ' entry' : ' entries') : 'No matches. Try a shorter word or clear all.';
    const showing = selected === 'saved';
    saved.textContent = 'Saved ('+marked+')';
    saved.setAttribute('aria-label','Show saved entries in this issue ('+marked+')');
    saved.setAttribute('aria-pressed',String(showing));
    help.hidden = !showing && !(marked && temporary);
    bulk.hidden = !showing || total < 2;
    print.hidden = !showing || !total;
    if (showing && !marked) count.textContent = 'None saved';
    savedIssues(showing);
    explanation.textContent = !marked ? 'Tap Save beside a grant to keep it here. Tap All to browse.' :
      temporary ? 'Storage unavailable. Picks last until you leave this page.' : 'Saved for this issue in this browser only.';
    compact.hidden = !total;
    document.body.classList.toggle('filtered',Boolean(filtering));
  }
  for (const [value,label] of groups) {
    if (value !== 'all' && !sections.some(s => s.key === value && s.rows.length)) continue;
    const b = document.createElement('button');
    b.type = 'button';
    b.value = value;
    b.textContent = label;
    b.addEventListener('click', () => { selected = value; apply(); });
    buttons.appendChild(b);
  }
  function short(on) {
    document.body.classList.toggle('short-list',on);
    for (const section of sections) for (const {el} of section.rows) {
      const details = el.querySelector('details');
      if (!on) {
        if (details) details.replaceWith(details.querySelector('p'));
        continue;
      }
      const paragraph = el.querySelector(':scope > p');
      if (details || !paragraph || !el.querySelector(':scope > b')) continue;
      const fold = document.createElement('details');
      const summary = document.createElement('summary');
      summary.textContent = 'Read more';
      paragraph.replaceWith(fold);
      fold.append(summary,paragraph);
      fold.addEventListener('toggle', () => { summary.textContent = fold.open ? 'Show less' : 'Read more'; });
    }
    compact.setAttribute('aria-pressed',String(on));
    compact.textContent = on ? 'Full details' : 'Short list';
  }
  function clear() {
    selected = 'all';
    query.value = '';
    short(false);
    apply();
  }
  query.addEventListener('input',apply);
  query.addEventListener('search',apply);
  compact.addEventListener('click', () => { short(compact.getAttribute('aria-pressed') !== 'true'); apply(); });
  reset.addEventListener('click', () => { clear(); query.focus(); });
  function jump() {
    if (location.hash === '#saved') {
      selected = 'saved';
      query.value = '';
      apply();
      bar.scrollIntoView();
      return;
    }
    const target = sections.find(s => '#'+s.heading.id === location.hash);
    if (target) {
      clear();
      target.heading.scrollIntoView();
    }
    if (location.hash === '#find-grants') bar.scrollIntoView();
  }
  const intro = back.nextElementSibling;
  const coverage = document.querySelector('.h h1 + p + p');
  if (intro && !intro.querySelector('h2') && intro.querySelector('b')?.textContent === 'Kia ora!' && coverage) {
    const more = button('about-issue','About this issue',coverage.parentNode);
    more.setAttribute('aria-expanded','false');
    intro.hidden = coverage.hidden = true;
    more.addEventListener('click', () => {
      coverage.hidden = intro.hidden = !coverage.hidden;
      more.setAttribute('aria-expanded',String(!coverage.hidden));
      more.textContent = coverage.hidden ? 'About this issue' : 'Hide introduction';
    });
  }
  get('grant-jumps').hidden = true;
  get('grant-tools').hidden = false;
  function showBack() { back.hidden = bar.getBoundingClientRect().bottom > 0; }
  window.addEventListener('scroll',showBack,{passive:true});
  window.addEventListener('hashchange',jump);
  window.addEventListener('pageshow', () => { refreshPicks(); showBack(); });
  updateFlags();
  apply();
  jump();
  showBack();
})();
