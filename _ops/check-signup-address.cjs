// Offline Wairarapa regression. The spelling suggestion, Turnstile stand-in
// and pretend mail endpoints run locally. No address is sent to any server.
const { chromium, webkit } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const root = path.resolve(__dirname, '..');
const regions = require('./signup-worker/src/regions.json');
const http = require('node:http');
const challenge = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
const origin = 'https://nzgrants-signup.nakiwreckremoval.workers.dev';
const example = 'Fictional+committee@Gmail.ORG';
const suggestion = 'Fictional+committee@gmail.com';
const worker = fs.readFileSync(path.join(__dirname, 'signup-worker/src/index.js'), 'utf8');
const listed = s => Array.from(s.matchAll(/'([a-z.]+)': '((?:gmail|hotmail|outlook|yahoo)\.com)'/g), x => x[1]+' '+x[2]);
const domains = listed(worker);
assert(domains.length >= 12);
assert.deepEqual(listed(fs.readFileSync(path.join(root, 'signup.js'), 'utf8')), domains);

async function run(engine) {
  const browser=await engine.launch();
  // WebKit needs a real 303 in the fallback iframe. Both destinations are
  // loopback. Serve only the static region and confirmation pages here so
  // the browser knows both sides of this test are actual loopback sites.
  const region='wairarapa';
  const receipt=http.createServer((req,res)=>{
    const match=/^\/([a-z-]+)\/(thank-you\.html)?$/.exec(req.url);
    if(req.method!=='GET'||!match||!Object.hasOwn(regions,match[1]))return res.writeHead(404).end();
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
    res.end(fs.readFileSync(path.join(root,match[1],match[2]||'index.html')));
  });
  const bind=async server=>{
    await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
    return 'http://127.0.0.1:'+server.address().port;
  };
  const site=await bind(receipt);
  const redirect=http.createServer((req,res)=>{
    req.resume();
    if(req.method!=='POST'||req.url!=='/'+region)return res.writeHead(404).end();
    res.writeHead(303,{location:site+'/'+region+'/thank-you.html'}).end();
  });
  const localPost=await bind(redirect);
  try {
    const ctx=await browser.newContext({viewport:{width:320,height:690},isMobile:true,hasTouch:true,serviceWorkers:'block'});
    let slug='wairarapa', mode='ok', challenges=0;
    const attempts=[],errors=[];
    await ctx.route('**/*',async route=>{
      const req=route.request(), u=new URL(req.url());
      if(req.url()===challenge) {
        challenges++;
        return route.fulfill({contentType:'application/javascript',body:
          "window.turnstile={render:(el,o)=>{window.finish=o.callback;return 'offline'},remove:()=>{}};"});
      }
      if(req.method()==='POST') {
        assert.equal(u.origin,mode==='native'?localPost:origin);
        assert.equal(u.pathname,'/'+slug);
        const params=new URLSearchParams(req.postData());
        assert.deepEqual(params.getAll('cf-turnstile-response'),['test-only']);
        assert.deepEqual(params.getAll('consent'),['yes']);
        assert(!req.url().includes('@')&&!req.url().includes('Fictional'));
        attempts.push({email:params.get('EMAIL'),checked:params.getAll('checked_domain'),native:!u.search});
        if(mode==='native') {
          return u.search ? route.abort() : route.continue();
        }
        assert(u.searchParams.has('isAjax'));
        return route.fulfill({json:{success:true},headers:{'Access-Control-Allow-Origin':site}});
      }
      if(u.origin!==site)return route.abort();
      if(req.resourceType()==='document')return route.continue();
      const name=path.resolve(root,'.'+u.pathname+(u.pathname.endsWith('/')?'index.html':''));
      if(!name.startsWith(root+path.sep)||!fs.existsSync(name))return route.abort();
      return route.fulfill({path:name});
    });
    const p=await ctx.newPage();
    p.setDefaultTimeout(5500);
    const diagnostic=[];
    p.on('pageerror',e=>errors.push(e.message));
    p.on('response',r=>{if(mode==='native'&&(r.url().includes('thank-you')||r.request().method()==='POST'))diagnostic.push([r.url(),r.status()])});
    p.on('requestfailed',r=>{if(mode==='native'&&(r.url().includes('thank-you')||r.method()==='POST'))diagnostic.push([r.url(),r.failure()?.errorText])});
    p.on('framenavigated',f=>{if(mode==='native')diagnostic.push(['frame',f.url()])});
    const email=p.locator('#email'), agree=p.locator('.cb input'), submit=p.locator('button[type=submit]');
    const panel=p.locator('#email-review'), correct=p.locator('#email-correct'), keep=p.locator('#email-keep');
    const open=async()=>{await p.goto(site+'/'+slug+'/');await agree.check()};
    const finish=async()=>{
      await submit.click();
      await p.waitForFunction(()=>typeof window.finish==='function');
      await p.evaluate(()=>window.finish('test-only'));
      try { await p.waitForURL(site+'/'+slug+'/thank-you.html',{timeout:10500}); }
      catch (error) {
        console.error(engine.name(),mode,slug,attempts.map(x=>[x.native,x.checked]),errors,diagnostic,
          await p.locator('#form-error').allTextContents?.(),p.frames().map(x=>x.url().split('/').slice(3)));
        throw error;
      }
      assert.match(await p.locator('main').innerText(),/tap the confirmation link/);
      assert.equal(await p.getByText('check your address and try again').getAttribute('href'),'/'+slug+'/#signup');
      assert(!p.url().includes('Fictional'));
    };
    await open();
    for(const pair of domains){
      const [entered,right]=pair.split(' ');
      await email.fill('fictional+'+slug+'@'+entered.toUpperCase());
      assert(await panel.isVisible());
      assert.equal(await correct.innerText(),'Use @'+right);
      assert(!((await panel.innerText()).includes('fictional')));
    }
    for(const domain of ['gmail.com','sub.gmail.org','example.org.nz','school.nz','gmx.com','yahoo.co.nz']){
      await email.fill('test@'+domain);assert(!await panel.isVisible());
    }
    await email.fill(example);
    await email.press('Enter');
    assert(await panel.isVisible());
    assert.equal(await email.inputValue(),example);
    assert.equal(await p.evaluate(()=>document.activeElement.id),'email-correct');
    assert.equal(challenges,0);assert.equal(attempts.length,0);
    assert(await p.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
    for(const btn of [correct,keep])assert((await btn.boundingBox()).height>=44);
    if(process.env.NZG_QA_SHOT==='yes')
      await p.locator('section.paper').screenshot({path:path.join(root,'_qa-output','typo-'+engine.name()+'.png')});
    await correct.tap();
    assert.equal(await email.inputValue(),suggestion);
    assert(!await panel.isVisible());assert(await agree.isChecked());
    assert(!challenges&&!attempts.length);
    await finish();
    assert.deepEqual(attempts.pop(),{email:suggestion,checked:[],native:false});
    await open();await email.fill(example);await keep.click();
    assert(!await panel.isVisible());
    await email.fill('other@gmail.org');
    assert(await panel.isVisible());
    await email.fill(example);await keep.click();
    mode='native';
    assert.equal(await p.locator('#signup').getAttribute('action'),origin+'/'+slug);
    await p.locator('#signup').evaluate((el,action)=>{el.action=action},localPost+'/'+slug);
    await finish();
    assert.deepEqual(attempts.splice(0),[false,true].map(native=>({email:example,checked:['gmail.org'],native})));
    await open();mode='ok';
    // An autofill tool may set the value without an input event.
    await email.fill('first@example.invalid');
    await email.evaluate((el,value)=>el.value=value,example);
    const before=challenges;
    await submit.click();
    assert(await panel.isVisible());assert.equal(challenges,before);
    await correct.click();await submit.click();
    await p.waitForFunction(()=>typeof window.finish==='function');
    await p.evaluate(()=>{document.querySelector('#email').value='changed@gmail.org';window.finish('test-only')});
    await p.waitForSelector('#signup-help:visible');
    assert(await email.isEditable());assert.equal(attempts.length,0);
    for(const key of Object.keys(regions)) {
      slug=key;
      await open();await email.fill(example);await submit.click();
      assert(await panel.isVisible(),key);
      assert.equal(await correct.innerText(),'Use @gmail.com');
      assert.equal(await keep.innerText(),'Keep @Gmail.ORG');
      await correct.click();
      assert.equal(await email.inputValue(),suggestion);
      await email.fill('edited@example.invalid');
      assert(!await panel.isVisible());assert.equal(attempts.length,0);
    }
    assert.equal(challenges,before+1);assert.deepEqual(errors,[]);
    console.log('PASS',engine.name(),Object.keys(regions).length,'regions, wording, keyboard, phone, autofill, exact choice, correction, consent, both delivery paths. No live mail.');
  } finally { await browser.close(); redirect.close(); receipt.close() }
}
(async()=>{await run(chromium);await run(webkit)})().catch(e=>{console.error(e);process.exitCode=1});
