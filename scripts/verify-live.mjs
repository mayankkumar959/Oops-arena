import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
const base = process.argv[2] || 'http://localhost:3013';
async function api(path, body, s) {
  const r = await fetch(base + path, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(s ? { 'x-player-id': s.playerId, 'x-player-token': s.token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  assert(r.ok, await r.clone().text()); return r.json();
}
const streams = [];
async function open(s) {
  const controller = new AbortController();
  const response = await fetch(`${base}/api/rooms/${s.code}/live`, { method: 'POST', headers: { 'x-player-id': s.playerId, 'x-player-token': s.token }, signal: controller.signal });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /text\/event-stream/);
  const messages = [];
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const consume = (async () => {
    let buffer = '';
    try {
      while (true) {
        const chunk = await reader.read(); if (chunk.done) break;
        buffer += decoder.decode(chunk.value, { stream: true });
        let boundary;
        while ((boundary = buffer.indexOf('\n\n')) !== -1) {
          const lines = buffer.slice(0, boundary).split('\n'); buffer = buffer.slice(boundary + 2);
          messages.push({ type: lines.find(l => l.startsWith('event: '))?.slice(7), data: JSON.parse(lines.find(l => l.startsWith('data: '))?.slice(6) || '{}') });
        }
      }
    } catch (e) { if (!controller.signal.aborted) throw e; }
  })();
  const stream = { messages, close: async () => { controller.abort(); await consume; }, wait: async predicate => {
    const start = Date.now();
    while (Date.now() - start < 12000) {
      const found = messages.find(predicate); if (found) return found;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    throw Error('Live event timeout: ' + JSON.stringify(messages.map(m => ({ type: m.type, version: m.data.version }))));
  } };
  streams.push(stream); return stream;
}
let browser;
try {
  const host = await api('/api/rooms', { name: 'Live host' });
  const guest = await api(`/api/rooms/${host.code}/join`, { name: 'Live guest' });
  const a = await open(host), b = await open(guest);
  await Promise.all([a.wait(m => m.type === 'room'), b.wait(m => m.type === 'room')]);
  const joined = await api(`/api/rooms/${host.code}/join`, { name: 'Third player' });
  await Promise.all([a.wait(m => m.data.players?.length === 3), b.wait(m => m.data.players?.length === 3)]);
  await api(`/api/rooms/${host.code}/start`, {}, host);
  await Promise.all([a.wait(m => m.data.status === 'playing'), b.wait(m => m.data.status === 'playing')]);
  const fake = await fetch(`${base}/api/rooms/${host.code}/live`, { method: 'POST', headers: { 'x-player-id': host.playerId, 'x-player-token': 'invalid' } });
  assert.equal(fake.status, 401);
  const crossOrigin = await fetch(`${base}/api/rooms/${host.code}/live`, { method: 'POST', headers: { origin: 'https://example.com', 'x-player-id': host.playerId, 'x-player-token': host.token } });
  assert.equal(crossOrigin.status, 403);
  const count = a.messages.filter(m => m.type === 'room').length;
  for (let i = 0; i < 3; i++) assert.equal((await fetch(base + '/api/ping')).status, 204);
  await a.wait(m => m.type === 'heartbeat');
  assert.equal(a.messages.filter(m => m.type === 'room').length, count, 'heartbeats/ping should not refresh the room');
  await api(`/api/rooms/${host.code}/leave`, {}, guest);
  await b.wait(m => m.type === 'session-error' && m.data.status === 401);
  await a.wait(m => m.data.players?.length === 2);
  console.log('PASS live API: join/start/leave push, auth/origin checks, heartbeat and ping without room refresh');

  browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await context.addInitScript(s => localStorage.setItem('oops.session.' + s.code, JSON.stringify({ playerId: s.playerId, token: s.token })), host);
  const page = await context.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  let reads = 0;
  page.on('request', r => { if (r.url() === `${base}/api/rooms/${host.code}` && r.method() === 'GET') reads++; });
  await page.goto(`${base}/room/${host.code}`);
  await page.locator('.network-status[title^="Live updates"]').waitFor();
  await page.waitForTimeout(5500);
  assert.equal(reads, 0, 'healthy push connection must not use fast polling');
  assert.match(await page.locator('.network-status').innerText(), /\d+ ms/);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.getByRole('button', { name: 'Reconnect game' }).waitFor();
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.locator('.network-status[title^="Live updates"]').waitFor();
  assert.deepEqual(errors, []);
  await page.screenshot({ path: 'screenshots/live-ping-mobile.png' });
  await page.clock.install();
  await page.clock.fastForward(241_000);
  await page.getByRole('button', { name: 'Reconnect game' }).waitFor();
  const pausedReads = reads;
  await page.clock.fastForward(600_000);
  assert.equal(reads, pausedReads, 'idle pause must stop database polling');
  await page.getByRole('button', { name: 'Reconnect game' }).click();
  await page.locator('.network-status[title^="Live updates"]').waitFor();
  console.log('PASS live browser: measured ping, no fast polling, hidden-tab pause and immediate resume, no browser exceptions');
  console.log('PASS idle budget: four-minute pause, zero reads during ten idle minutes, tap resumes live updates');
} finally {
  await browser?.close();
  await Promise.all(streams.map(s => s.close()));
}
