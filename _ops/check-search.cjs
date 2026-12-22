// Verify issue search, direct links, mobile width, and non-JavaScript fallback.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {chromium,webkit} = require('playwright');
const root = path.join(__dirname,'..');
const base = 'https://nzgrants.org/';
const live = process.argv.includes('--live');
const regions = Object.entries(require('./regions.json').regions).filter(([,r])=>r.live).map(([id])=>id);
async function run(engine) {
  const b = await engine.launch();
  try {
    const page = await b.newPage({viewport:{width:320,height:710},isMobile:true,hasTouch:true});
    const errors = [];
    page.on('pageerror', e=>errors.push(e.message));
    page.setDefaultTimeout(6000);
    let requests=0;
    await page.route('**/*',r=>{
      requests++;
      const url=r.request().url();
      assert(url.startsWith(base));
      if(live) return r.continue();
      const file=path.resolve(root,new URL(url).pathname.slice(1));
      if(!file.startsWith(root+path.sep)) return r.abort();
      return r.fulfill({path:file});
    });
    for (const id of regions) {
      const email = fs.readFileSync(path.join(root,'_qa-output',id+'.html'),'utf8');
      const urls = [...email.matchAll(/href="(https:\/\/nzgrants.org\/[a-z-]+\/issue-[^"]+)"/g)].map(m=>m[1]);
      assert(urls[0]?.endsWith('#find-grants'),id);
      for (const url of urls) assert(url.startsWith(base+id+'/issue-'),id);
      const sample = base+id+'/sample.html';
      await page.goto(sample);
      const q=page.locator('#grant-search');
      assert(await q.isVisible(),id);
      const all=await page.locator('.g').count();
      assert(all>0);
      const save=page.locator('.save-grant').first();
      assert.equal(await page.locator('.save-grant').count(),await page.locator('.g:has(a)').count());
      await save.click();
      assert.equal(await save.getAttribute('aria-pressed'),'true');
      const result=await page.goto(urls[0]);
      assert.equal(await save.getAttribute('aria-pressed'),'true',id+' picks follow dated links');
      const totals = [...email.matchAll(/<td align="right" style="border-bottom:[^"]+">(\d+)<\/td>/g)].map(m=>Number(m[1]));
      assert.deepEqual(totals,await page.locator('.s:has(h2)').evaluateAll(ss=>ss.map(s=>s.querySelectorAll('.g').length).filter(Boolean)));
      assert.equal(totals.reduce((a,b)=>a+b,0),all);
      assert(await page.evaluate(()=>[...document.querySelectorAll('.g')].every(el=>el.scrollWidth<=el.clientWidth+1)),id);
      assert(result.ok(),id);
      assert.equal(await page.locator('.g:visible').count(),all,id);
      for(const url of urls) assert.equal(await page.locator(new URL(url).hash).count(),1,url);
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),id);
      const pre=requests;
      await page.locator('#saved-only').click();
      assert.equal(await page.locator('.g:visible').count(),1);
      assert(await page.locator('#print-list').isVisible());
      assert.equal(await page.locator('.g:visible a').first().getAttribute('href'),await page.locator('.g a').first().getAttribute('href'));
      await page.locator('#compact').click();
      await page.evaluate(()=>{ window.print=()=>window.dispatchEvent(new Event('beforeprint')); });
      await page.locator('#print-list').click();
      assert(await page.locator('.g:visible a').first().isVisible(),id+' print includes links');
      await page.evaluate(()=>window.dispatchEvent(new Event('afterprint')));
      await save.click();
      assert.equal(await page.locator('.g:visible').count(),0);
      await page.locator('#reset-grants').click();
      await q.fill('zzzzzznothing');
      assert.equal(await page.locator('.g:visible').count(),0);
      assert.match(await page.locator('#grant-count').textContent(),/No matches/);
      await page.locator('#reset-grants').click();
      const term=await page.evaluate(()=>Array.from(document.querySelectorAll('.g'),e=>e.textContent).join(' ').match(/[a-zāēīōū]*[āēīōū][a-zāēīōū]*/i)?.[0]||'grant');
      await q.fill(term.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase());
      assert(await page.locator('.g:visible').count()>0,id);
      await q.fill('');
      let sum=0;
      const filters=page.locator('#grant-filters button');
      for(let i=1;i<await filters.count();i++) {
        await filters.nth(i).click();
        const n=await page.locator('.g:visible').count();
        assert(n>0,id);
        sum+=n;
      }
      assert.equal(sum,all,id);
      await page.locator('#reset-grants').click();
      await page.locator('#compact').click();
      const summary=page.locator('.g details summary').first();
      if (await summary.count()) {
        await summary.click();
        assert(await page.locator('details[open] p').first().isVisible());
      }
      await page.locator('#compact').click();
      assert.equal(await page.locator('details').count(),0);
      assert.equal(await page.locator('.g:visible').count(),all,id);
      assert.equal(requests,pre,'Search must stay local');
      await page.goto(urls[1]);
      assert(await page.locator(new URL(urls[1]).hash).isVisible());
    }
    await page.addInitScript(()=>Object.defineProperty(window,'localStorage',{get(){throw Error('unavailable');}}));
    await page.goto(base+'canterbury/sample.html');
    await page.locator('.save-grant').first().click();
    await page.locator('#saved-only').click();
    assert.match(await page.locator('#saved-help').textContent(),/Storage unavailable/);
    assert.equal(await page.locator('.g:visible').count(),1);
    const plain=await b.newPage({javaScriptEnabled:false});
    await plain.route('**/*', r=>r.abort());
    const html=fs.readFileSync(path.join(root,regions[0],'sample.html'),'utf8');
    await plain.setContent(html);
    assert(await plain.locator('#grant-jumps a').count()>1);
    assert(await plain.locator('.g:visible').count()>0);
    assert.deepEqual(errors,[]);
    console.log('PASS',engine.name(),live?'live':'local',regions.length,'searchable editions, dated links, filters, saved picks, printing, counts, blocked storage, short lists and script-free fallback');
  } finally {await b.close();}
}
(async()=>{ await run(chromium); if(!live) await run(webkit); })().catch(err=>{ console.error(err); process.exitCode=1; });
