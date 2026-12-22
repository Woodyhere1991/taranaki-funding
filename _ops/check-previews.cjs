// No live signup or mail. Exercise preview expiry in a different time zone.
const {chromium,webkit}=require('playwright');
const assert=require('node:assert/strict'),path=require('node:path');
const root=path.resolve(__dirname,'..');
const slugs=Object.keys(require('./regions.json').regions).filter(s=>require('./regions.json').regions[s].live);
const site='https://nzgrants.org/';
(async()=>{
 for(const engine of [chromium,webkit]){
  const b=await engine.launch();
  try{
   const p=await b.newPage({timezoneId:'America/Los_Angeles',viewport:{width:355,height:747}});
   p.setDefaultTimeout(8000);let items=[];
   await p.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(route.request().method()!=='GET'||!url.href.startsWith(site))return route.abort();
    if(url.pathname.startsWith('/data/taste-'))return route.fulfill({json:items});
    if(url.pathname==='/signup.js'||url.pathname==='/grants.css'||url.pathname.endsWith('.html')||url.pathname.endsWith('/')){
      const f=url.pathname.endsWith('/')?url.pathname+'index.html':url.pathname;
      return route.fulfill({path:path.join(root,f)});
    }
    return route.fulfill({json:{}});
   });
   for (const s of slugs){
    await p.goto(site+s+'/thank-you.html');
    const a=p.getByRole('link',{name:'check your address and retry'});
    assert.equal(await a.getAttribute('href'),'/'+s+'/');
    await a.click();assert.equal(p.url(),site+s+'/');assert(await p.locator('#email').isVisible(),s)
   }
   await p.clock.install({time:new Date('2026-12-31T03:58:00Z')});
   await p.clock.pauseAt(new Date('2026-12-31T03:59:40Z'));
   const row=(title,closes,iso='2026-12-31')=>({title,closes,closes_iso:iso,url:'https://example.org/'+title});
   items=[row('timed','5pm Thu 31 Dec'),row('late','11.59pm Thu 31 Dec'),row('day','Thu 31 Dec'),row('newyear','Fri 1 Jan','2027-01-01'),row('bad','Unknown','2026-13-58'),row('past','Sun 20 Dec','2026-12-20')];
   const jump=async()=>{await p.goto(site+'manawatu/');await p.waitForSelector('#taste[data-ready="1"]',{state:'attached'})};
   const titles=async expected=>assert.deepEqual(await p.locator('#taste-list a').allTextContents(),expected);
   await jump();await titles(['timed','late','day','newyear']);
   await p.clock.runFor(20500);await titles(['late','day','newyear']);
   await p.clock.fastForward(419*60000);await titles(['day','newyear']);
   await p.clock.runFor(60500);await titles(['newyear']);
   await p.clock.fastForward(86400000);await titles([]);
   assert(await p.locator('#taste').isHidden());assert(await p.locator('#email').isVisible());
   // Winter time. Re-check on a restored page even if a timer was frozen.
   items=[row('winter','5pm Wed 30 Jun','2027-06-30')];
   await p.clock.setSystemTime(new Date('2027-06-30T04:59:00Z'));await jump();await titles(['winter']);
   await p.clock.setSystemTime(new Date('2027-06-30T05:00:00Z'));await p.evaluate(()=>window.dispatchEvent(new Event('pageshow')));await titles([]);
   await p.addInitScript(()=>{Intl.DateTimeFormat.prototype.formatToParts=undefined});
   await jump();await titles([]);assert(await p.locator('#email').isVisible());
   console.log('PASS',engine.name(),slugs.length,'regional return links, NZ daylight and standard time, minute cutoff, midnight and year rollover, page restore, unavailable clock');
  }finally{await b.close()}
 }
})().catch(e=>{console.error(e);process.exitCode=1});
