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
    const key = heading.id.split('-anywhere')[0].replace('open-all-year','open-now');
    const rows = Array.from(section.querySelectorAll('.g')).map(el => {
      const text = simplify(el.textContent.replace(/Grant details\s*→/g, ''));
      return { el, text };
    });
    return {section,heading,key,rows};
  }).filter(Boolean);
  const allRows = sections.flatMap(s => s.rows);
  const date = document.querySelector('.h h1 + p').textContent.trim();
  const edition = date.replace(/^[a-z]+ /i,'');
  const today = new Intl.DateTimeFormat('en-GB',{timeZone:'Pacific/Auckland',day:'numeric',month:'long',year:'numeric'}).format(new Date());
  if (Date.parse(edition+' UTC') < Date.parse(today+' UTC')) {
    const note = document.createElement('div');
    note.className = 'old-edition';
    note.textContent = 'Dates in this issue are as of '+edition+'. Check current dates with the funder.';
    bar.before(note);
  }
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
  const keyName = 'nzgrants:picks:'+location.pathname.split('/')[1]+':'+date;
  function readPicks() {
    try {
      const data = JSON.parse(localStorage.getItem(keyName) || '[]');
      return new Set(Array.isArray(data) ? data : []);
    } catch { return null; }
  }
  let picks = readPicks();
  let temporary = picks === null;
  picks ||= new Set();
  for (const row of allRows) {
    const link = row.el.querySelector('a[href]');
    if (!link) continue;
    const name = row.el.querySelector('b')?.textContent.trim() || row.el.textContent.split('Grant details')[0].trim();
    row.id = [link.href, name, row.el.querySelector('.d')?.textContent || ''].join('|');
    row.save = button(null,'Save',row.el);
    row.save.className = 'save-grant';
    row.save.setAttribute('aria-label','Save '+name);
    row.el.prepend(row.save,' ');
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
  saved.addEventListener('click', () => {
    selected = selected === 'saved' ? 'all' : 'saved';
    query.value = '';
    apply();
  });
  function refreshPicks() {
    if (!temporary) picks = readPicks() || picks;
    apply();
  }
  window.addEventListener('storage',e => { if (e.key === keyName || !e.key) refreshPicks(); });
  const groups = new Map([['all','All'],['closing-this-week','This week'],['closing-soon','Closing soon'],['open-now','Open now'],['coming-up','Coming up']]);
  let selected = 'all';
  function apply() {
    const terms = simplify(query.value).split(' ').filter(Boolean);
    let total = 0, marked = 0;
    const filtering = terms.length || selected !== 'all';
    for (const { section,rows,key } of sections) {
      let hits = 0;
      for (const row of rows) {
        const chosen = picks.has(row.id);
        if (row.save) {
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
    print.hidden = !showing || !total;
    if (showing && !marked) count.textContent = 'None saved';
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
  apply();
  jump();
  showBack();
})();
