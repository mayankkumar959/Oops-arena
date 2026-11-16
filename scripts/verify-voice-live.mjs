/**
 * Real two-browser voice check against a local LiveKit server.
 *
 * Start a dev server with:
 *   LIVEKIT_URL=ws://127.0.0.1:7880
 *   LIVEKIT_API_KEY=devkey
 *   LIVEKIT_API_SECRET=secret
 * and run LiveKit in dev mode:
 *   livekit-server --dev --bind 127.0.0.1
 *
 * Usage: node scripts/verify-voice-live.mjs [baseUrl]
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

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: [
    '--use-fake-device-for-media-stream',
    '--use-fake-ui-for-media-stream',
    '--autoplay-policy=no-user-gesture-required',
  ],
});
const errors = [];
try {
  async function openPage(session) {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      permissions: ['microphone'],
    });
    const page = await context.newPage();
    page.on('pageerror', (error) => errors.push(error.message));
    await page.addInitScript(
      ({ code, session }) =>
        localStorage.setItem('oops.session.' + code, JSON.stringify(session)),
      { code: host.code, session },
    );
    await page.goto(`${base}/room/${host.code}`);
    await page.getByRole('heading', { name: 'Room for your friends.' }).waitFor();
    return page;
  }

  const hostPage = await openPage(host);
  const guestPage = await openPage(guest);

  async function joinVoice(page) {
    await page.locator('.voice-trigger').click();
    const panel = page.getByRole('dialog', { name: 'Voice chat' });
    await panel.waitFor();
    await page.getByRole('button', { name: 'Join voice chat' }).click();
    await page.getByText(/in voice/).waitFor({ timeout: 30000 });
    return panel;
  }

  const hostPanel = await joinVoice(hostPage);
  const guestPanel = await joinVoice(guestPage);

  await hostPage.getByText('2 in voice').waitFor({ timeout: 30000 });
  await guestPage.getByText('2 in voice').waitFor({ timeout: 30000 });
  await hostPanel.getByText('Voice guest').waitFor();
  await guestPanel.getByText('Voice host').waitFor();
  await hostPage.screenshot({ path: 'screenshots/voice-connected.png' });
  console.log('PASS: both browsers joined the same LiveKit room');

  // Participant/mute events only prove signaling. Require actual media playback
  // in both directions so a missing track.attach() cannot pass this check.
  for (const page of [hostPage, guestPage]) {
    await page.waitForFunction(() => {
      const audio = document.querySelector('audio[data-voice-audio]');
      return audio && audio.srcObject?.getAudioTracks().some(t => t.readyState === 'live')
        && !audio.paused && audio.readyState >= 2 && audio.currentTime > 0;
    }, undefined, { timeout: 30000 });
    const signal = await page.evaluate(async () => {
      const audio = document.querySelector('audio[data-voice-audio]');
      const context = new AudioContext();
      await context.resume();
      const source = context.createMediaStreamSource(audio.srcObject);
      const analyser = context.createAnalyser();
      source.connect(analyser);
      const samples = new Float32Array(analyser.fftSize);
      let peak = 0;
      const deadline = performance.now() + 5000;
      while (performance.now() < deadline) {
        analyser.getFloatTimeDomainData(samples);
        peak = Math.max(peak, ...samples.map(Math.abs));
        if (peak > 0.001) break;
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      source.disconnect();
      await context.close();
      return peak;
    });
    if (signal <= 0.001) throw new Error(`Received audio is silent: peak=${signal}`);
    console.log(`PASS: received non-silent microphone audio (peak=${signal.toFixed(4)})`);
  }
  console.log('PASS: remote audio is attached and playing in both browsers');

  await hostPanel.getByRole('button', { name: 'Mute' }).waitFor();
  await hostPanel.getByRole('button', { name: 'Mute' }).click();
  await hostPanel.getByRole('button', { name: 'Turn mic on' }).waitFor();
  const hostRowOnGuest = guestPanel.locator('.voice-person', { hasText: 'Voice host' });
  await hostRowOnGuest.getByText('Muted').waitFor({ timeout: 15000 });
  console.log('PASS: mute propagates to the other browser');

  await hostPanel.getByRole('button', { name: 'Turn mic on' }).click();
  await hostRowOnGuest.getByText(/Mic on|Speaking/).waitFor({ timeout: 15000 });
  console.log('PASS: unmute propagates to the other browser');

  await api(`/api/rooms/${host.code}/start`, {}, host);
  await hostPage.getByRole('group', { name: 'Oops game board' }).waitFor();
  await guestPage.getByRole('group', { name: 'Oops game board' }).waitFor();

  await hostPage.locator('.game-screen .voice-trigger').click();
  await guestPage.locator('.game-screen .voice-trigger').click();
  await hostPage.getByText('2 in voice').waitFor();
  await guestPage.getByText('2 in voice').waitFor();
  console.log('PASS: voice survives the lobby-to-game transition');

  await hostPage.getByRole('button', { name: 'Leave voice' }).click();
  await guestPage.getByText('1 in voice').waitFor({ timeout: 15000 });
  await hostPage.locator('audio[data-voice-audio]').waitFor({ state: 'detached' });
  await guestPage.locator('audio[data-voice-audio]').waitFor({ state: 'detached' });
  console.log('PASS: leaving voice updates the other browser');

  if (errors.length) {
    throw new Error(`Page errors: ${errors.join(' | ')}`);
  }
  console.log('PASS: real LiveKit voice verification complete');
} finally {
  await browser.close();
}
