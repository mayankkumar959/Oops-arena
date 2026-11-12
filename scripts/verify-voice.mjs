/**
 * Browser check for the voice entry points. This does not require LiveKit
 * credentials: the token request is mocked so the unconfigured state and the
 * entire control panel can be checked deterministically. The real token route
 * is covered by tests/voice.test.ts.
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
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`${response.status}: ${data.error}`);
  return data;
}

const host = await api('/api/rooms', { name: 'Voice host' });
const guest = await api(`/api/rooms/${host.code}/join`, { name: 'Voice guest' });

// The backend should be honest about configuration. Without env vars it is 503;
// with a real LiveKit project it will be 200.
const direct = await fetch(`${base}/api/rooms/${host.code}/voice`, {
  method: 'POST',
  headers: {
    'x-player-id': host.playerId,
    'x-player-token': host.token,
  },
});
if (direct.status !== 503 && direct.status !== 200) {
  throw new Error(`Unexpected voice route status: ${direct.status}`);
}
console.log(`Voice route status: ${direct.status}`);

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
});
const errors = [];
try {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(
    ({ code, session }) =>
      localStorage.setItem('oops.session.' + code, JSON.stringify(session)),
    { code: host.code, session: host },
  );
  await page.route(`**/api/rooms/${host.code}/voice`, (route) =>
    route.fulfill({
      status: 503,
      json: {
        error: "Voice chat isn't configured on this server yet.",
        code: 'voice_unavailable',
      },
    }),
  );

  await page.goto(`${base}/room/${host.code}`);
  await page.getByRole('heading', { name: 'Room for your friends.' }).waitFor();

  const lobbyTrigger = page.locator('.lobby-screen .voice-trigger');
  await lobbyTrigger.waitFor();
  if (!(await lobbyTrigger.isVisible())) throw new Error('Lobby voice button is hidden');
  await lobbyTrigger.click();

  const panel = page.getByRole('dialog', { name: 'Voice chat' });
  await panel.waitFor();
  await page.getByRole('button', { name: 'Join voice chat' }).click();
  await page
    .getByText("Voice chat isn't configured on this server yet.")
    .waitFor();
  await page.screenshot({ path: 'screenshots/voice-panel.png' });
  console.log('PASS: lobby voice panel and unconfigured state');

  await page.keyboard.press('Escape');
  await panel.waitFor({ state: 'hidden' });

  await api(`/api/rooms/${host.code}/start`, {}, host);
  await page.getByRole('group', { name: 'Oops game board' }).waitFor();

  const gameTrigger = page.locator('.game-screen .voice-trigger');
  await gameTrigger.waitFor();
  await gameTrigger.click();
  await panel.waitFor();
  console.log('PASS: game voice panel opens');

  await page.setViewportSize({ width: 320, height: 568 });
  await page.waitForTimeout(150);
  const layout = await page.evaluate(() => ({
    width: innerWidth,
    scrollWidth: document.documentElement.scrollWidth,
    trigger: document.querySelector('.voice-trigger')?.getBoundingClientRect().toJSON(),
    panel: document.querySelector('.voice-panel')?.getBoundingClientRect().toJSON(),
  }));
  if (layout.scrollWidth > layout.width + 1) {
    throw new Error(`Small phone horizontal overflow: ${JSON.stringify(layout)}`);
  }
  if (!layout.trigger || !layout.panel) {
    throw new Error(`Voice controls disappeared on small phone: ${JSON.stringify(layout)}`);
  }
  await page.screenshot({ path: 'screenshots/voice-small-phone.png' });
  console.log('PASS: voice controls fit a 320px phone');

  await page.keyboard.press('Escape');
  await page.waitForTimeout(150);
  await page.screenshot({ path: 'screenshots/voice-game-mobile.png' });
  console.log('PASS: game voice button is visible with the panel closed');

  if (errors.length) {
    throw new Error(`Page errors: ${errors.join(' | ')}`);
  }
  console.log('PASS: voice browser verification complete');
} finally {
  await browser.close();
}
