const {chromium,webkit}=require('playwright');
const path=require('node:path'),assert=require('node:assert/strict');
const {editions}=require('./register/districts.json');
(async()=>{
 const {confirmationDrafts}=await import('./confirmation-email.mjs');
 assert.equal(Object.keys(confirmationDrafts).length,23);
 for(const engine of [chromium,webkit]){
  const browser=await engine.launch();
  try{
   const p=await browser.newPage();
   let show,region;
   await p.route('**/*',r=>show&&r.request().url()==='https://nzgrants.org/'+region+'/mail-scene.jpg'?r.fulfill({path:path.join(__dirname,'..',region,'mail-scene.jpg')}):r.abort());
   for (const [slug,html] of Object.entries(confirmationDrafts)){
    region=slug;
    assert.equal(html.split('{{ doubleoptin }}').length,2);
    assert(!/<script|<form|[–—]/.test(html));
    assert(html.includes('Every '+editions[slug].day));
    assert(html.includes('If you didn’t sign up'));
    for(const width of [320,375,1080]){
     await p.setViewportSize({width,height:740});
     for(show of [false,true]){
      await p.setContent(html.replace('mail-scene.jpg','mail-scene.jpg'+(show?'':'?disabled')));
      assert.equal(await p.textContent('h1'),editions[slug].name+' Funding');
      assert.equal(await p.locator('a').count(),1);
      assert.equal(await p.locator('a').getAttribute('href'),'{{ doubleoptin }}');
      assert.equal(await p.evaluate(()=>document.images[0].naturalWidth>0),show);
      assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),slug);
      const a=await p.locator('a').boundingBox();
      assert(a.height>=44 && a.y+a.height<675,slug);
     }
    }
   }
   console.log('PASS',engine.name(),23,'confirmation templates, 3 widths, images on/off, one opt-in link each');
  }finally{await browser.close();}
 }
})().catch(e=>{console.error(e);process.exitCode=1;});
