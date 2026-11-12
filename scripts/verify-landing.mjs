import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const base = process.argv[2] || 'http://localhost:3013';
const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
try {
  for (const width of [320, 390, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: width > 760 ? 900 : 844 } });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(base);
    await page.getByRole('button', { name: 'Create a room' }).waitFor();
    await page.waitForTimeout(900);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width}: horizontal overflow`);
    await page.screenshot({ path: `screenshots/landing-refresh-${width}.png`, fullPage: true });
    await page.getByText('How to play', { exact: false }).click();
    assert(await page.locator('.home__rules').getAttribute('open') !== null);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    assert.equal(await page.locator('.home__wildcard').evaluate(el => getComputedStyle(el).animationName), 'none');
    if (width === 390) {
      await page.getByLabel('Your name').fill('Landing check');
      await page.getByRole('button', { name: 'Create a room' }).click();
      await page.waitForURL('**/room/**');
      await page.getByText('Landing check', { exact: true }).first().waitFor();
    }
    assert.deepEqual(errors, []);
    console.log(`PASS landing ${width}px: layout, rules, reduced motion${width === 390 ? ', create room' : ''}`);
    await page.close();
  }
} finally { await browser.close(); }
