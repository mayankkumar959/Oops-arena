/**
 * Browser check for the confirmed slide rules:
 * - any colour's pawn slides on a rival colour's arrow;
 * - a pawn's own arrow is a pass-through so it can continue toward home;
 * - landing on the arrow bottom visibly travels the whole strip and stops on
 *   the arrow owner's start dot, capturing rivals on the way.
 */
import { chromium } from 'playwright-core';

const base = process.argv[2] || 'http://localhost:3013';

async function api(path, body, session) {
  const response = await fetch(base + path, {
    method: body ? 'POST' : 'GET',
    headers: {
      'content-type': 'application/json',
      ...(session
        ? { 'x-player-id': session.playerId, 'x-player-token': session.token }
        : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json();
  if (!response.ok) throw new Error(`${response.status}: ${data.error}`);
  return data;
}

const host = await api('/api/rooms', { name: 'Slide host' });
const guest = await api(`/api/rooms/${host.code}/join`, { name: 'Rival' });
// A four-player board keeps the concrete cell indices (8/12 and 43/44) stable.
await api(`/api/rooms/${host.code}/join`, { name: 'Blue guest' });
await api(`/api/rooms/${host.code}/join`, { name: 'Green guest' });
await api(`/api/rooms/${host.code}/start`, {}, host);

let view = (await api(`/api/rooms/${host.code}`, null, host)).room;
const actor = host.playerId;
const rival = guest.playerId;

// Seat 0 (red) deliberately lands on seat 1's (yellow) arrow at cell 8.
const slidePath = [8, 9, 10, 11, 12].map((cell) => ({ zone: 'track', cell }));
view.version += 1;
view.game.phase = 'awaitingMove';
view.game.turnNumber = 1;
view.game.turnPlayerId = actor;
view.game.turnSeat = 0;
view.game.card = { id: 'slide-1', kind: 'move', value: 1 };
view.game.pawns[actor] = [
  { zone: 'track', cell: 7 },
  { zone: 'reserve' },
  { zone: 'reserve' },
];
view.game.pawns[rival] = [
  { zone: 'track', cell: 10 },
  { zone: 'track', cell: 20 },
  { zone: 'reserve' },
];
view.game.legalMoves = [
  {
    kind: 'number',
    pawnIndex: 0,
    to: { zone: 'track', cell: 12 },
    path: slidePath,
    captures: [{ playerId: rival, pawnIndex: 0 }],
    slide: { start: 8, end: 12, cells: slidePath.map((p) => p.cell), blocked: false },
    finishes: false,
  },
];
view.game.events = [
  { id: 1, at: Date.now() - 2000, type: 'start', text: 'start', playerId: actor },
  { id: 2, at: Date.now() - 2000, type: 'turn', text: 'turn', playerId: actor },
];

const browser = await chromium.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
});
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(() => {
    window.__sounds = [];
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      try {
        window.__sounds.push({
          duration: this.buffer ? this.buffer.duration : 0,
          at: performance.now(),
        });
      } catch { /* Buffer may be unavailable in a fake source. */ }
      return start.apply(this, args);
    };
  });
  await page.addInitScript(
    ({ code, session }) =>
      localStorage.setItem('oops.session.' + code, JSON.stringify(session)),
    { code: host.code, session: host },
  );
  await page.route(`**/api/rooms/${host.code}`, (route) =>
    route.fulfill({ json: { room: view } }),
  );
  await page.route(`**/api/rooms/${host.code}/live`, (route) =>
    route.fulfill({ status: 503, json: { error: 'Snapshot fixture' } }),
  );

  await page.goto(`${base}/room/${host.code}`);
  await page.getByRole('group', { name: 'Oops game board' }).waitFor();
  // Unlock Web Audio with a real gesture before publishing fresh events.
  await page.keyboard.press('Shift');
  await page.waitForTimeout(150);

  const pawn = page.locator('.flat-pawn').nth(0);
  const start = await pawn.boundingBox();
  if (!start) throw new Error('Moving pawn is not rendered');

  const cellCenter = (cell) =>
    page.evaluate((value) => {
      const element = document.querySelector(`[data-track-cell="${value}"]`);
      if (!element) return null;
      const rect = element.getBoundingClientRect();
      return {
        x: rect.x + rect.width / 2,
        y: rect.y + rect.height / 2,
        size: rect.width,
      };
    }, cell);

  const waitForPawnAtCell = async (cell, timeout = 6000) => {
    const target = await cellCenter(cell);
    if (!target) throw new Error(`Could not find track cell ${cell}`);
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      const box = await pawn.boundingBox();
      if (box) {
        const x = box.x + box.width / 2;
        const y = box.y + box.height / 2;
        if (Math.hypot(x - target.x, y - target.y) <= target.size * 0.6) return;
      }
      await page.waitForTimeout(50);
    }
    throw new Error(`Pawn did not settle on track cell ${cell}`);
  };

  const dot = await cellCenter(12);
  if (!dot) throw new Error('Could not find the rival start dot cell');

  // Publish the resolved move. The fallback poll picks it up within 2s.
  view = structuredClone(view);
  view.version += 1;
  view.game.pawns[actor][0] = { zone: 'track', cell: 12 };
  view.game.pawns[rival][0] = { zone: 'reserve' };
  view.game.events.push(
    { id: 3, at: Date.now(), type: 'move', text: 'move', playerId: actor, card: view.game.card },
    { id: 4, at: Date.now(), type: 'capture', text: 'capture', playerId: actor },
    { id: 5, at: Date.now(), type: 'slide', text: 'slide', playerId: actor },
  );

  // Sample the pawn inside the page so Playwright screenshot latency cannot
  // miss the fast frame-by-frame slide.
  await page.evaluate(() => {
    window.__slideSamples = [];
    const element = document.querySelectorAll('.flat-pawn')[0];
    const timer = setInterval(() => {
      const rect = element.getBoundingClientRect();
      window.__slideSamples.push({
        x: rect.x + rect.width / 2,
        y: rect.y + rect.height / 2,
        t: performance.now(),
      });
    }, 25);
    setTimeout(() => clearInterval(timer), 6000);
  });

  const deadline = Date.now() + 6500;
  let began = false;
  const startCenter = { x: start.x + start.width / 2, y: start.y + start.height / 2 };
  while (Date.now() < deadline) {
    const moved = await page.evaluate((origin) => {
      const samples = window.__slideSamples ?? [];
      return samples.some(
        (sample) => Math.hypot(sample.x - origin.x, sample.y - origin.y) > 3,
      );
    }, startCenter);
    if (moved) {
      began = true;
      await page.waitForTimeout(240);
      await page.screenshot({ path: 'screenshots/animation-slide.png' });
      break;
    }
    await page.waitForTimeout(40);
  }
  await page.waitForTimeout(900);

  const samples = await page.evaluate(() => window.__slideSamples ?? []);
  const distinct = new Set(samples.map((p) => `${Math.round(p.x)}:${Math.round(p.y)}`)).size;
  if (!began || distinct < 4) {
    throw new Error(`Slide was not visibly animated (distinct positions: ${distinct})`);
  }

  const final = await pawn.boundingBox();
  if (!final) throw new Error('Moving pawn disappeared');
  const finalCenter = { x: final.x + final.width / 2, y: final.y + final.height / 2 };
  const tolerance = dot.size * 0.6;
  if (Math.hypot(finalCenter.x - dot.x, finalCenter.y - dot.y) > tolerance) {
    throw new Error(
      `Pawn stopped before the dot: ${JSON.stringify({ finalCenter, dot, tolerance })}`,
    );
  }

  const captured = page.getByRole('button', { name: 'Rival, pawn 1 in reserve', exact: true });
  await captured.waitFor({ timeout: 5000 });
  console.log(`PASS cross-colour slide: pawn travelled ${distinct} distinct positions and stopped on the rival start dot`);
  console.log('PASS slide capture: rival pawn on the arrow returned to reserve');

  const slideSounds = await page.evaluate(() => window.__sounds ?? []);
  if (!slideSounds.some((sound) => sound.duration > 0.45 && sound.duration < 0.65)) {
    throw new Error(`Slide sound did not play: ${JSON.stringify(slideSounds)}`);
  }
  console.log('PASS slide sound: whoosh played alongside the arrow slip');

  // A pawn's own arrow must be a pass-through, not a trip back to its start.
  // Publish the starting state first so the animation has a one-cell path.
  view = structuredClone(view);
  view.version += 1;
  view.game.phase = 'awaitingMove';
  view.game.turnPlayerId = actor;
  view.game.turnSeat = 0;
  view.game.card = { id: 'own-arrow', kind: 'move', value: 1 };
  view.game.legalMoves = [{
    kind: 'number',
    pawnIndex: 0,
    to: { zone: 'track', cell: 44 },
    path: [{ zone: 'track', cell: 44 }],
    captures: [],
    finishes: false,
  }];
  view.game.pawns[actor] = [
    { zone: 'track', cell: 43 },
    { zone: 'reserve' },
    { zone: 'reserve' },
  ];
  view.game.pawns[rival] = [
    { zone: 'track', cell: 45 },
    { zone: 'reserve' },
    { zone: 'reserve' },
  ];
  await waitForPawnAtCell(43);

  view = structuredClone(view);
  view.version += 1;
  view.game.phase = 'awaitingDraw';
  view.game.card = null;
  view.game.legalMoves = [];
  view.game.pawns[actor][0] = { zone: 'track', cell: 44 };
  view.game.events.push({
    id: (view.game.events.at(-1)?.id ?? 0) + 1,
    at: Date.now(),
    type: 'move',
    text: 'own arrow move',
    playerId: actor,
  });
  await waitForPawnAtCell(44);
  // Let the one-cell animation fully settle before comparing positions.
  await page.waitForTimeout(400);

  const ownArrow = await cellCenter(44);
  const redStart = await cellCenter(0);
  const settled = await pawn.boundingBox();
  if (!ownArrow || !redStart || !settled) {
    throw new Error('Could not measure the own-arrow result');
  }
  const settledCenter = {
    x: settled.x + settled.width / 2,
    y: settled.y + settled.height / 2,
  };
  const ownTolerance = ownArrow.size * 0.6;
  if (Math.hypot(settledCenter.x - ownArrow.x, settledCenter.y - ownArrow.y) > ownTolerance) {
    await page.screenshot({ path: 'screenshots/animation-own-arrow.png' });
    throw new Error(
      `Pawn did not stop on its own arrow bottom: ${JSON.stringify({
        ownArrow,
        redStart,
        settledCenter,
        ownTolerance,
      })}`,
    );
  }
  if (Math.hypot(settledCenter.x - redStart.x, settledCenter.y - redStart.y) <= ownTolerance) {
    throw new Error('Pawn incorrectly slid back to its own start dot');
  }
  console.log('PASS own arrow: pawn stopped before home instead of sliding back');

  const publishSpecial = async (kind) => {
    await page.evaluate(() => { window.__sounds = []; });
    view = structuredClone(view);
    view.version += 1;
    view.game.phase = 'awaitingMove';
    view.game.turnPlayerId = actor;
    view.game.turnSeat = 0;
    view.game.card = kind === 'bomb'
      ? { id: 'bomb-card', kind: 'bomb' }
      : { id: 'swap-card', kind: 'swap' };
    view.game.legalMoves = [];
    view.game.pawns[actor] = [
      { zone: 'track', cell: 8 },
      { zone: 'reserve' },
      { zone: 'reserve' },
    ];
    view.game.pawns[rival] = [
      { zone: 'track', cell: 20 },
      { zone: 'reserve' },
      { zone: 'reserve' },
    ];
    view.game.pawns[actor][0] = { zone: 'track', cell: 20 };
    view.game.pawns[rival][0] = kind === 'swap'
      ? { zone: 'track', cell: 8 }
      : { zone: 'reserve' };
    view.game.events.push({
      id: (view.game.events.at(-1)?.id ?? 0) + 1,
      at: Date.now(),
      type: kind,
      text: kind,
      playerId: actor,
      card: view.game.card,
    });
    await page.locator(`.board-special--${kind}`).waitFor({ timeout: 6000 });
    await page.waitForTimeout(250);
    const sounds = await page.evaluate(() => window.__sounds ?? []);
    const played = kind === 'bomb'
      ? sounds.some((sound) => sound.duration > 0.6 && sound.duration < 0.8)
      : sounds.some((sound) => sound.duration > 0.35 && sound.duration < 0.5);
    if (!played) throw new Error(`${kind} sound did not play: ${JSON.stringify(sounds)}`);
    console.log(`PASS ${kind} sound: effect audio played`);
    await page.locator('.board-special').waitFor({ state: 'detached', timeout: 5000 });
  };

  await publishSpecial('bomb');
  await publishSpecial('swap');

  // Publish the pre-move state first so the client can animate the home path.
  view = structuredClone(view);
  view.version += 1;
  view.game.phase = 'awaitingMove';
  view.game.turnPlayerId = actor;
  view.game.turnSeat = 0;
  view.game.card = { id: 'home-card', kind: 'move', value: 2 };
  view.game.legalMoves = [{
    kind: 'number',
    pawnIndex: 0,
    to: { zone: 'home' },
    path: [{ zone: 'lane', step: 4 }],
    captures: [],
    finishes: true,
  }];
  view.game.pawns[actor] = [
    { zone: 'lane', step: 3 },
    { zone: 'reserve' },
    { zone: 'reserve' },
  ];
  view.game.pawns[rival] = [
    { zone: 'reserve' },
    { zone: 'reserve' },
    { zone: 'reserve' },
  ];
  await page.getByRole('button', { name: 'Slide host, pawn 1 in lane', exact: true })
    .waitFor({ timeout: 6000 });
  await page.evaluate(() => { window.__sounds = []; });

  view = structuredClone(view);
  view.version += 1;
  view.game.phase = 'awaitingDraw';
  view.game.card = null;
  view.game.legalMoves = [];
  view.game.turnPlayerId = rival;
  view.game.pawns[actor][0] = { zone: 'home' };
  const finishBase = (view.game.events.at(-1)?.id ?? 0) + 1;
  view.game.events.push(
    { id: finishBase, at: Date.now(), type: 'move', text: 'move', playerId: actor },
    { id: finishBase + 1, at: Date.now(), type: 'finish', text: 'home', playerId: actor },
  );
  await page.locator('.pawn-burst--home').waitFor({ state: 'attached', timeout: 6000 });
  await page.waitForTimeout(300);
  const homeSounds = await page.evaluate(() => window.__sounds ?? []);
  if (!homeSounds.some((sound) => sound.duration > 0.9 && sound.duration < 1.2)) {
    throw new Error(`Home sound did not play: ${JSON.stringify(homeSounds)}`);
  }
  console.log('PASS home sound: rising chime played when the pawn reached home');
  await page.locator('.pawn-burst--home').waitFor({ state: 'detached', timeout: 5000 });
  // Publish a clean number-move state and select a pawn on the board.
  view = structuredClone(view);
  view.version += 1;
  view.game.phase = 'awaitingMove';
  view.game.turnPlayerId = actor;
  view.game.turnSeat = 0;
  view.game.card = { id: 'select-card', kind: 'move', value: 1 };
  view.game.legalMoves = [{
    kind: 'number',
    pawnIndex: 0,
    to: { zone: 'track', cell: 9 },
    path: [{ zone: 'track', cell: 9 }],
    captures: [],
    finishes: false,
  }];
  view.game.pawns[actor] = [
    { zone: 'track', cell: 8 },
    { zone: 'reserve' },
    { zone: 'reserve' },
  ];
  view.game.pawns[rival] = [
    { zone: 'track', cell: 20 },
    { zone: 'reserve' },
    { zone: 'reserve' },
  ];
  const eligible = page.locator('.flat-pawn.is-eligible').first();
  await eligible.waitFor({ timeout: 6000 });
  await eligible.click();
  const selected = page.locator('.flat-pawn.is-selected');
  await selected.waitFor({ timeout: 3000 });
  await page.waitForTimeout(150);
  const selection = await selected.evaluate((element) => {
    const ring = getComputedStyle(element, '::before');
    const badge = getComputedStyle(element, '::after');
    return {
      pressed: element.getAttribute('aria-pressed'),
      ringWidth: ring.borderTopWidth,
      ringShadow: ring.boxShadow,
      badge: badge.content,
      transform: getComputedStyle(element).transform,
    };
  });
  if (selection.pressed !== 'true' || selection.badge.indexOf('✓') === -1 ||
      selection.ringWidth === '0px' || selection.ringShadow === 'none' ||
      selection.transform === 'none') {
    throw new Error(`Selected pawn is not visibly marked: ${JSON.stringify(selection)}`);
  }
  await page.screenshot({ path: 'screenshots/selected-pawn.png' });
  console.log(`PASS selected pawn: ${JSON.stringify(selection)}`);

  if (errors.length) throw new Error(errors.join('\n'));
} finally {
  await browser.close();
}
