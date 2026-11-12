import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
const base = process.argv[2] || 'http://localhost:3013';
async function api(path, body, session) {
  const r = await fetch(base + path, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(session ? { 'x-player-id': session.playerId, 'x-player-token': session.token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  assert(r.ok, await r.clone().text());
  return r.json();
}
const host = await api('/api/rooms', { name: 'Seamless host' });
assert.equal(host.room.me.id, host.playerId);
const guest = await api(`/api/rooms/${host.code}/join`, { name: 'Seamless guest' });
assert.equal(guest.room.players.length, 2);
await api(`/api/rooms/${host.code}/start`, {}, host);
const view = (await api(`/api/rooms/${host.code}`, null, host)).room;
const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(({ host, view }) => {
    localStorage.setItem('oops.session.' + host.code, JSON.stringify({ playerId: host.playerId, token: host.token }));
    sessionStorage.setItem('oops.view.v1.' + host.code, JSON.stringify({ at: Date.now(), room: view }));
  }, { host, view });
  let freshFinished = false;
  await page.route(`**/api/rooms/${host.code}/live`, route => route.fulfill({ status: 503, json: { error: 'Snapshot fixture' } }));
  await page.route(`**/api/rooms/${host.code}`, async route => {
    await new Promise(resolve => setTimeout(resolve, 1600));
    await route.continue();
    freshFinished = true;
  });
  await page.goto(`${base}/room/${host.code}`);
  await page.locator('.board').waitFor();
  assert.equal(freshFinished, false, 'Cached board should render before the slow room request');
  assert.equal(await page.locator('.spinner').count(), 0);
  await page.waitForTimeout(2000);
  await page.reload();
  await page.locator('.board').waitFor();
  assert.equal(await page.locator('.spinner').count(), 0);
  console.log('PASS: create/join include lobby; reload restores board while fresh state is delayed; no spinners');
  // A slow mutation must keep the game in place and reject duplicate taps.
  let reveals = 0;
  await page.route(`**/api/rooms/${host.code}/reveal`, async route => {
    reveals++;
    await new Promise(resolve => setTimeout(resolve, 1000));
    await route.continue();
  });
  await page.locator('.board-deck-btn').click();
  await page.waitForTimeout(200);
  assert(await page.locator('.board').isVisible());
  assert.equal(await page.locator('.spinner').count(), 0);
  assert(await page.locator('.board-deck-btn').isDisabled());
  await page.waitForResponse(r => r.url().endsWith('/reveal') && r.request().method() === 'POST');
  assert.equal(reveals, 1);
  assert.deepEqual(errors, []);
  console.log('PASS: delayed card action retains board, prevents duplicate requests and shows no loader');
  await page.screenshot({ path: 'screenshots/seamless-game.png' });
} finally { await browser.close(); }
