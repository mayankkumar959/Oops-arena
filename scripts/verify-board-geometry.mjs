import { chromium } from 'playwright-core';
const base=process.argv[2]||'http://localhost:3013';
async function api(path,body,s){const r=await fetch(base+path,{method:'POST',headers:{'content-type':'application/json',...(s?{'x-player-id':s.playerId,'x-player-token':s.token}:{})},body:JSON.stringify(body)});if(!r.ok)throw Error(await r.text());return r.json();}
const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
try {
 for(const count of [4,5,6]) {
  const host=await api('/api/rooms',{name:'Geometry'});
  for(let i=1;i<count;i++)await api(`/api/rooms/${host.code}/join`,{name:`Friend ${i}`});
  await api(`/api/rooms/${host.code}/start`,{},host);
  const context=await browser.newContext({viewport:{width:384,height:850}});
  await context.addInitScript(s=>localStorage.setItem('oops.session.'+s.code,JSON.stringify(s)),host);
  const page=await context.newPage();
  await page.goto(`${base}/room/${host.code}`);
  await page.locator('[data-track-cell]').first().waitFor();
  const result=await page.evaluate(()=>{
    const parse=s=>s.trim().split(/\s+/).map(p=>p.split(',').map(Number));
    const area=p=>Math.abs(p.reduce((sum,a,i)=>{const b=p[(i+1)%p.length];return sum+a[0]*b[1]-a[1]*b[0];},0))/2;
    const cells=[...document.querySelectorAll('[data-track-cell]')];
    const backing=document.querySelector('.board__svg > polygon');
    const outline=parse(backing.getAttribute('points'));
    const perimeter=outline.reduce((sum,a,i)=>{const b=outline[(i+1)%outline.length];return sum+Math.hypot(a[0]-b[0],a[1]-b[1]);},0);
    const expected=perimeter*Number(backing.getAttribute('stroke-width'));
    const actual=cells.reduce((sum,c)=>sum+area(parse(c.getAttribute('points'))),0);
    return {cells:cells.length,relativeAreaError:Math.abs(expected-actual)/expected};
  });
  if(result.relativeAreaError>1e-6)throw Error(`Corner tiling area mismatch: ${JSON.stringify(result)}`);
  await page.screenshot({path:`screenshots/corrected-board-${count}.png`});
  console.log(`PASS ${count} players: ${JSON.stringify(result)}`);
  await context.close();
 }
} finally {await browser.close();}
