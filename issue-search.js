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
  const groups = new Map([['all','All'],['closing-this-week','This week'],['closing-soon','Closing soon'],['open-now','Open now'],['coming-up','Coming up']]);
  let selected = 'all';
  function apply() {
    const terms = simplify(query.value).split(' ').filter(Boolean);
    let total = 0;
    const filtering = terms.length || selected !== 'all';
    for (const { section,rows,key } of sections) {
      let hits = 0;
      for (const row of rows) {
        row.el.hidden = (selected !== 'all' && key !== selected) || !terms.every(t => row.text.includes(t));
        if (!row.el.hidden) hits++;
      }
      section.hidden = rows.length ? !hits : Boolean(filtering);
      total += hits;
    }
    for (const button of buttons.children) button.setAttribute('aria-pressed',String(selected === button.value));
    reset.hidden = !query.value && selected === 'all' && compact.getAttribute('aria-pressed') === 'false';
    count.textContent = total ? total + (total === 1 ? ' entry' : ' entries') : 'No matches. Try a shorter word or clear all.';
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
  get('grant-jumps').hidden = true;
  get('grant-tools').hidden = false;
  function showBack() { back.hidden = bar.getBoundingClientRect().bottom > 0; }
  window.addEventListener('scroll',showBack,{passive:true});
  window.addEventListener('hashchange',jump);
  window.addEventListener('pageshow', () => { apply(); showBack(); });
  apply();
  jump();
  showBack();
})();
