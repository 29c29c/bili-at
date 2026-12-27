const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const ext = path.resolve('extension');
const origin = 'https://message.bilibili.com';
require('node:fs').mkdirSync('output/playwright', { recursive: true });
const css = `
  .message-header{height:42px;display:flex;justify-content:space-between;align-items:center;
    margin:0 10px;padding:0 16px;background:white;border-radius:4px;box-shadow:0 2px 4px #7992b98a;
    color:#61666d;font:15px system-ui}
  .message-header__actions{display:flex;align-items:center}
`;
const headers = { 'access-control-allow-origin':origin,'access-control-allow-credentials':'true' };
const scenario = `<!doctype html><meta charset="utf-8"><style>${css}
body{padding:100px 150px;background:#d6ebea;--bg1:white;--text2:#61666d}
.message-sidebar__item{list-style:none;cursor:pointer} .at{width:900px;margin:auto}
</style>
<li class="message-sidebar__item" onclick="location.hash='/at';this.remove();show()">@ 我的<span class="message-sidebar__item-num">34</span></li>
<main></main>
<script>
function show(){document.querySelector('main').innerHTML='<div class="at"><div class="message-header"><div class="message-header__leading">@ 我的</div><div class="message-header__actions"></div></div></div>'}
if(location.hash==='#/at'){document.querySelector('li').remove();show()}
</script>`;
(async()=>{
  const ctx = await chromium.launchPersistentContext('',{
    ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : { channel: 'chromium' }),
    args:[`--disable-extensions-except=${ext}`,`--load-extension=${ext}`],
    headless:true,viewport:{width:1280,height:630}
  });
  try {
    const page = ctx.pages()[0];
    const requests = [];
    const openedAt = [];
    ctx.on('page', () => openedAt.push(performance.now()));
    let unread = 0;
    page.on('pageerror', e=>console.error('pageerror', e));
    page.on('console',msg=>{if(msg.type()==='error') console.error(msg.text())});
    await ctx.route('**/*', async route=>{
      const u=new URL(route.request().url());
      if(u.origin===origin) return route.fulfill({contentType:'text/html',body:scenario});
      if(u.pathname.endsWith('/unread')) return route.fulfill({headers,json:{code:0,data:{at:unread}}});
      if(u.pathname.endsWith('/msgfeed/at')) {
        requests.push(u.search);
        const offset=u.searchParams.has('id') ? 20 : 0;
        const items=Array.from({length:20},(_,j)=>({id:offset+j+1,item:{uri:'//www.bilibili.com/video/BVtest',source_id:'900719925474099'+String(offset+j+1).padStart(2,'0')}}));
        const json=JSON.stringify({code:0,data:{items,cursor:{id:'990099009900990099',time:345,is_end:!!offset}}}).replace(/"(\d{16,})"/g,'$1');
        return route.fulfill({headers,contentType:'application/json',body:json});
      }
      return route.fulfill({contentType:'text/html',body:'OK'});
    });
    async function button(){
      const host=page.locator('.message-header__actions #bili-at-open');
      await host.waitFor({timeout:3000});
      const box=await host.boundingBox();
      return ()=>page.mouse.click(box.x+box.width-25,box.y+box.height/2);
    }
    async function shot(name){await page.screenshot({path:'output/playwright/'+name+'.png',clip:{x:160,y:70,width:960,height:140}})}
    await page.goto(origin+'/#/reply');
    await page.locator('li').click({timeout:3000});
    const start=await button();
    await shot('initial');
    const first=ctx.waitForEvent('page',{timeout:10000});
    await start();
    await first;
    await page.waitForTimeout(500);
    await shot('working');
    assert.equal(ctx.pages().length,2);
    assert.equal(requests.length,2);
    assert.match(requests[1],/id=990099009900990099&at_time=345/);
    const second=await ctx.waitForEvent('page',{timeout:22000});
    await second.waitForLoadState();
    const gap=openedAt[1]-openedAt[0];
    console.log('First two tabs, gap (ms)',gap);
    // Allow for a small difference in Playwright event delivery latency.
    assert.ok(gap>=14900);
    assert.deepEqual(ctx.pages().slice(1).map(p=>p.url().split('#')[1]),['reply90071992547409901','reply90071992547409902']);
    await (await button())();
    await page.waitForTimeout(16000);
    assert.equal(ctx.pages().length,3);
    console.log('No more tabs after stop');
    await shot('stop');
    await Promise.all(ctx.pages().slice(1).map(p=>p.close()));
    unread=1;
    await page.goto(origin+'/direct#/at');
    await page.waitForTimeout(300);
    await (await button())();
    await page.waitForTimeout(900);
    assert.equal(ctx.pages().length,2);
    await shot('done');
    console.log('direct visit OK');
    unread=0;
    await page.reload();
    await page.waitForTimeout(300);
    await (await button())();
    await page.waitForTimeout(300);
    assert.equal(ctx.pages().length,2);
    await page.keyboard.press('Tab');
    await page.keyboard.type('7');
    await page.keyboard.press('Tab');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(330);
    await (await button())();
    await page.waitForTimeout(900);
    console.log('manual + cancel',ctx.pages().length-2);
    assert.equal(ctx.pages().length,3);
  }finally{ await ctx.close(); }
})().catch(e=>{console.error(e);process.exitCode=1});
