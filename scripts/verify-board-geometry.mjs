import { chromium } from 'playwright-core';
const base=process.argv[2]||'http://localhost:3013';
async function api(path,body,s){const r=await fetch(base+path,{method:'POST',headers:{'content-type':'application/json',...(s?{'x-player-id':s.playerId,'x-player-token':s.token}:{})},body:JSON.stringify(body)});if(!r.ok)throw Error(await r.text());return r.json();}
const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
try {
 for(const count of [2,3,4,5,6]) {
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
  if (count === 3) {
    const alignment = await page.evaluate(() => {
      const center = element => {
        const m = element.transform.baseVal.consolidate().matrix;
        return { x: m.e, y: m.f };
      };
      const gate = center(document.querySelector('[data-track-cell="27"]').parentElement);
      const arrow = center(document.querySelector('[data-track-cell="24"]').parentElement);
      const home = center(document.querySelectorAll('.board__svg circle[r="60"]')[2].parentElement);
      return { gate, arrow, home };
    });
    if (Math.abs(alignment.gate.y - 40) > .01 || Math.abs(alignment.arrow.y - 40) > .01
      || Math.abs(alignment.home.x - alignment.gate.x) > .01 || alignment.home.y < 300
      || alignment.gate.x > 800) {
      throw Error(`Three-player blue house/arrow is misplaced: ${JSON.stringify(alignment)}`);
    }
    console.log(`PASS 3-player blue house and arrow alignment: ${JSON.stringify(alignment)}`);
  }
  const overlaps = await page.evaluate(() => {
    const card = document.querySelector('.board__center').getBoundingClientRect();
    return [...document.querySelectorAll('.board__svg circle[r="60"]')].filter(circle => {
      const matrix = circle.getScreenCTM();
      const center = new DOMPoint(0, 0).matrixTransform(matrix);
      const radius = 60 * Math.hypot(matrix.a, matrix.b);
      const x = Math.max(card.left, Math.min(center.x, card.right));
      const y = Math.max(card.top, Math.min(center.y, card.bottom));
      return Math.hypot(x - center.x, y - center.y) < radius + 2;
    }).length;
  });
  if(overlaps)throw Error(`${count}-player centre card overlaps ${overlaps} home circles`);
  await page.screenshot({path:`screenshots/corrected-board-${count}.png`});
  console.log(`PASS ${count} players: ${JSON.stringify(result)}, no card/home overlap`);
  await context.close();
 }
} finally {await browser.close();}
