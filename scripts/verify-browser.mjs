import { chromium } from 'playwright-core';
import fs from 'node:fs/promises';

const base = process.argv[2] || 'http://localhost:3013';
const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
await fs.mkdir('screenshots', { recursive: true });
const errors = [];
const contexts = [];
async function pageAt(width = 390, height = 844) {
  const c = await browser.newContext({ viewport: { width, height }, isMobile: width < 700, hasTouch: true });
  contexts.push(c);
  await c.addInitScript(() => {
    window.__pawnSoundStarts = 0;
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      window.__pawnSoundStarts++;
      return start.apply(this, args);
    };
  });
  const p = await c.newPage();
  p.on('pageerror', e => errors.push(e.message));
  return p;
}
async function request(path, method = 'GET', body, session) {
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(session ? { 'x-player-id': session.playerId, 'x-player-token': session.token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const data = await r.json();
  if (!r.ok) throw new Error(`${r.status}: ${data.error}`);
  return data;
}
async function sessionFor(p, code) {
  return p.evaluate(code => JSON.parse(localStorage.getItem('oops.session.' + code)), code);
}
async function screenshot(p, name) {
  await p.screenshot({ path: `screenshots/redesign-${name}.png`, fullPage: true });
}
async function assertLayout(p, label) {
  const result = await p.evaluate(() => ({ w: innerWidth, scroll: document.documentElement.scrollWidth, buttons: [...document.querySelectorAll('.flat-pawn')].length }));
  if (result.scroll > result.w + 1) throw new Error(`${label}: horizontal overflow ${JSON.stringify(result)}`);
  console.log(label, JSON.stringify(result));
}
try {
  const host = await pageAt();
  await host.goto(base);
  await host.getByRole('button', { name: 'Create a room' }).waitFor();
  await screenshot(host, 'home-mobile');
  await assertLayout(host, 'Home');
  await host.getByLabel('Your name').fill('Aarav');
  await host.getByRole('button', { name: 'Create a room' }).click();
  await host.waitForURL('**/room/*');
  const code = host.url().split('/').pop();
  await host.getByRole('heading', { name: 'Room for your friends.' }).waitFor();
  await screenshot(host, 'lobby-mobile');
  const guest = await pageAt();
  await guest.goto(`${base}/room/${code}`);
  await guest.getByRole('button', { name: /Join/ }).waitFor();
  await screenshot(guest, 'join-mobile');
  await guest.locator('input[name="name"], #join-name, #guest-name').first().fill('Meera');
  await guest.getByRole('button', { name: /Join/ }).click();
  await guest.getByRole('heading', { name: 'Room for your friends.' }).waitFor();
  await host.getByRole('button', { name: 'Start match' }).click();
  await host.getByRole('group', { name: 'Oops game board' }).waitFor();
  await guest.getByRole('group', { name: 'Oops game board' }).waitFor();
  const sessions = [await sessionFor(host, code), await sessionFor(guest, code)];
  const pages = [host, guest];
  let moved = 0;
  for (let step = 0; step < 20 && moved < 3; step++) {
    const view = (await request(`/api/rooms/${code}`, 'GET', undefined, sessions[0])).room;
    if (view.game.phase === 'awaitingPass') { await host.waitForTimeout(3100); continue; }
    const index = sessions.findIndex(s => s.playerId === view.game.turnPlayerId);
    const p = pages[index];
    console.log('Turn', view.game.turnNumber, view.game.phase, index);
    if (view.game.phase === 'awaitingDraw') {
      const soundBefore = await p.evaluate(() => window.__pawnSoundStarts);
      await Promise.all([p.waitForResponse(r=>r.url().endsWith('/reveal') && r.request().method()==='POST'),p.locator('.board-deck-btn').click({timeout:12000})]);
      if(moved===0 && await p.evaluate(() => window.__pawnSoundStarts)!==soundBefore)throw new Error('Card draw emitted a sound');
    }
    const next = (await request(`/api/rooms/${code}`, 'GET', undefined, sessions[0])).room;
    if (next.game.phase !== 'awaitingMove') continue;
    if (next.game.card.kind !== 'move') {
      // Keep the random deck moving; dedicated effect checks cover these cards.
      const special = next.game.legalMoves[0];
      if (special?.target) await request(`/api/rooms/${code}/action`, 'POST', { type: special.kind, pawnIndex: special.pawnIndex, targetPlayerId: special.target.playerId, targetPawnIndex: special.target.pawnIndex }, sessions[index]);
      continue;
    }
    const pawn = p.locator('.flat-pawn.is-eligible').first();
    await pawn.waitFor();
    await pawn.tap();
    await p.getByRole('button', { name: 'Move pawn', exact: true }).waitFor();
    if (moved === 0) await screenshot(p, 'selected-mobile');
    await Promise.all([p.waitForResponse(r=>r.url().endsWith('/action') && r.request().method()==='POST'),p.getByRole('button', { name: 'Move pawn', exact: true }).tap()]);
    moved++;
  }
  if (moved < 3) throw new Error('Could not complete three pawn moves from browser');
  await host.waitForTimeout(250);
  const soundCount = (await host.evaluate(() => window.__pawnSoundStarts)) + (await guest.evaluate(() => window.__pawnSoundStarts));
  if (soundCount < 1) throw new Error('Pawn movement emitted no audio');
  console.log('PASS: pawn-movement audio plays; initial card draw is silent');
  const after = (await request(`/api/rooms/${code}`, 'GET', undefined, sessions[0])).room;
  if (!Object.values(after.game.pawns).flat().some(p => p.zone !== 'reserve')) throw new Error('Reserve pawns never left');
  await screenshot(host, 'game-mobile');
  await assertLayout(host, '2-player game');
  await host.reload();
  await host.getByRole('group', { name: 'Oops game board' }).waitFor();
  console.log('PASS: create, invite join, start, reserve tap, move, turn sync, reload reconnect');

  const h = await request('/api/rooms', 'POST', { name: 'Six host' });
  const all = [h];
  for (let i=1;i<6;i++) all.push(await request(`/api/rooms/${h.code}/join`, 'POST', { name: `Friend ${i}` }));
  await request(`/api/rooms/${h.code}/start`, 'POST', undefined, h);
  const six = await pageAt();
  await six.context().addInitScript(({code,s})=>localStorage.setItem('oops.session.'+code,JSON.stringify(s)),{code:h.code,s:h});
  await six.goto(`${base}/room/${h.code}`);
  await six.getByRole('group', { name: 'Oops game board' }).waitFor();
  await screenshot(six, 'six-mobile');
  await assertLayout(six, '6-player game');
  // A middle seat leaving must not crash colour/geometry lookup.
  await request(`/api/rooms/${h.code}/leave`, 'POST', undefined, all[2]);
  await six.waitForFunction(() => document.querySelectorAll('.flat-pawn').length === 15, { }, { timeout: 12000 });
  await six.getByRole('group', { name: 'Oops game board' }).waitFor();
  if (await six.locator('.flat-pawn').count() !== 15) throw new Error('Leave did not update board');
  await six.setViewportSize({width:844,height:390});
  await screenshot(six, 'six-landscape');
  await assertLayout(six, 'Landscape');
  await host.setViewportSize({width:320,height:568});
  await screenshot(host, 'small-phone');
  await assertLayout(host, 'Small phone');
  await host.setViewportSize({width:1440,height:900});
  await screenshot(host, 'desktop');
  for (const count of [3,4,5]) {
    const lead=await request('/api/rooms','POST',{name:`Host ${count}`});
    for(let i=1;i<count;i++)await request(`/api/rooms/${lead.code}/join`,'POST',{name:`Player ${i}`});
    await request(`/api/rooms/${lead.code}/start`,'POST',undefined,lead);
    const p=await pageAt();
    await p.context().addInitScript(({code,s})=>localStorage.setItem('oops.session.'+code,JSON.stringify(s)),{code:lead.code,s:lead});
    await p.goto(`${base}/room/${lead.code}`);
    await p.getByRole('group',{name:'Oops game board'}).waitFor();
    if(await p.locator('.flat-pawn').count()!==count*3)throw new Error('Missing pawn buttons');
    await screenshot(p,`${count}-players`);
    await assertLayout(p,`${count}-player board`);
  }
  if (errors.length) throw new Error(errors.join('\n'));
  console.log('PASS: 6 players, middle-seat leave, mobile/landscape/desktop, no browser exceptions');
} catch(e) {
  for(let i=0;i<contexts.length;i++)for(const p of contexts[i].pages()) {
    console.log('Page',p.url(),await p.locator('.action-panel').innerText().catch(()=>''));
    await screenshot(p,`error-${i}`);
  }
  throw e;
} finally {
  await browser.close();
}
