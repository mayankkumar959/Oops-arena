import { chromium } from 'playwright-core';
const base='http://localhost:3013';
async function api(path,body,session){const r=await fetch(base+path,{method:body?'POST':'GET',headers:{'content-type':'application/json',...(session?{'x-player-id':session.playerId,'x-player-token':session.token}:{})},body:body?JSON.stringify(body):undefined});const d=await r.json();if(!r.ok)throw Error(d.error);return d;}
const host=await api('/api/rooms',{name:'Animation check'});
const guest=await api(`/api/rooms/${host.code}/join`,{name:'Rival'});
await api(`/api/rooms/${host.code}/start`,{},host);
let view=(await api(`/api/rooms/${host.code}`,null,host)).room;
const actor=host.playerId,rival=guest.playerId;
view.game.pawns[actor][0]={zone:'track',cell:8};
view.game.pawns[rival][0]={zone:'track',cell:20};
const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
try{
 const page=await browser.newPage({viewport:{width:390,height:844}});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(({code,s})=>localStorage.setItem('oops.session.'+code,JSON.stringify(s)),{code:host.code,s:host});
 await page.route(`**/api/rooms/${host.code}`,route=>route.fulfill({json:{room:view}}));
 await page.route(`**/api/rooms/${host.code}/live`,route=>route.fulfill({status:503,json:{error:'Snapshot fixture'}}));
 await page.goto(`${base}/room/${host.code}`);
 await page.getByRole('group',{name:'Oops game board'}).waitFor();
 for(const kind of ['swap','bomb']){
  view=structuredClone(view);view.version++;
  const a=view.game.pawns[actor][0],b=view.game.pawns[rival][0];
  view.game.pawns[actor][0]=b;
  view.game.pawns[rival][0]=kind==='swap'?a:{zone:'reserve'};
  view.game.events.push({id:(view.game.events.at(-1)?.id??0)+1,type:kind,at:Date.now(),text:kind,playerId:actor});
  await page.locator(`.board-special--${kind}`).waitFor({timeout:5000});
  await page.waitForTimeout(400);
  await page.screenshot({path:`screenshots/animation-${kind}.png`});
  await page.locator('.board-special').waitFor({state:'detached',timeout:4000});
  if(await page.locator('.flat-pawn').count()!==6)throw Error('Pawn disappeared after effect');
  console.log(`PASS ${kind}: effect appears, completes, six pawn buttons remain`);
 }
 // A captured pawn stays on the destination until the mover reaches it.
 view=structuredClone(view);view.version++;view.game.startedAt=Date.now();
 view.game.phase='awaitingMove';view.game.turnPlayerId=actor;view.game.turnSeat=0;
 view.game.card={id:'capture-test',kind:'move',value:5};
 view.game.pawns[actor][0]={zone:'track',cell:0};
 view.game.pawns[rival][0]={zone:'track',cell:3};
 view.game.pawns[rival][1]={zone:'track',cell:5};
 view.game.legalMoves=[{kind:'number',pawnIndex:0,to:{zone:'track',cell:5},path:[1,2,3,4,5].map(cell=>({zone:'track',cell})),captures:[{playerId:rival,pawnIndex:1}],finishes:false}];
 await page.reload();
 const victim=page.getByRole('button',{name:`Rival, pawn 2 in track`,exact:true});
 await victim.waitFor();
 await page.waitForTimeout(750);
 const before=await victim.boundingBox();
 view=structuredClone(view);view.version++;
 view.game.pawns[actor][0]={zone:'track',cell:5};
 view.game.pawns[rival][1]={zone:'reserve'};
 view.game.events.push({id:(view.game.events.at(-1)?.id??0)+1,type:'move',at:Date.now(),text:'Move',playerId:actor,card:view.game.card});
 const captured=page.getByRole('button',{name:'Rival, pawn 2 in reserve',exact:true});
 await captured.waitFor();
 await page.waitForTimeout(150);
 const during=await captured.boundingBox();
 if(Math.abs(during.x-before.x)>2||Math.abs(during.y-before.y)>2)throw Error(`Victim moved before collision: ${JSON.stringify({before,during})}`);
 await page.waitForTimeout(900);
 const after=await captured.boundingBox();
 if(Math.hypot(after.x-before.x,after.y-before.y)<10)throw Error('Victim did not return to reserve');
 await page.getByRole('button',{name:'Rival, pawn 1 in track',exact:true}).waitFor();
 console.log('PASS capture: passed pawn remains; victim waits for collision before returning to reserve');
 if(errors.length)throw Error(errors.join('\n'));
}finally{await browser.close();}
