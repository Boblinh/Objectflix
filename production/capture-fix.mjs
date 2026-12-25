// Objectflix trailer — fix-up captures v2: browse search overlay + reviews + panel-over-watch.
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const BASE = 'https://boblinh.github.io/Objectflix';
const OUT = resolve('capture-dark');
mkdirSync(OUT, { recursive: true });
const SHOW_ID = '10000000-0000-4000-8000-000000000001';
const EP_ID = '30000000-0000-4000-8000-000000000001';
const log = (...a) => console.log('[fix]', ...a);

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const context = await browser.newContext({ viewport: { width: 2560, height: 1440 }, deviceScaleFactor: 1 });
await context.addInitScript(() => {
  try {
    localStorage.setItem('objectflix_theme_guest', 'dark');
    localStorage.setItem('objectflix_alpha_acknowledged', '1');
    localStorage.setItem('objectflix_b2_notice_seen', '1');
  } catch {}
});
const page = await context.newPage();
page.setDefaultTimeout(20000);
page.on('dialog', (d) => d.dismiss().catch(() => {}));
async function settle(ms = 2500) {
  try { await page.waitForLoadState('networkidle', { timeout: 8000 }); } catch {}
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(ms);
}
async function shot(name) {
  await page.screenshot({ path: resolve(OUT, `${name}.png`), type: 'png' });
  log('captured', name);
}

async function step(name, fn) {
  try { await fn(); } catch (err) { log('STEP FAILED', name, '-', err.message.split('\n')[0]); }
}

await step('browse-search', async () => {
  await page.goto(`${BASE}/browse.html`, { waitUntil: 'load', timeout: 45000 });
  await settle(3000);
  await page.click('#searchNavButton');
  await page.waitForTimeout(900);
  await page.keyboard.type('Battle', { delay: 70 });
  await page.waitForTimeout(2000);
  await shot('02-browse-search');
});

await step('reviews', async () => {
  await page.goto(`${BASE}/watch.html?id=${SHOW_ID}&ep=${EP_ID}`, { waitUntil: 'load', timeout: 45000 });
  await settle(4500);
  await page.click('#reviewsTab');
  await page.waitForTimeout(1800);
  await shot('03-watch-reviews');
});

await step('assistant-over-watch', async () => {
  const trigger = await page.$('#assistantTriggerBtn');
  if (!trigger) throw new Error('trigger missing');
  await trigger.click();
  await page.waitForTimeout(1500);
  await shot('10b-assistant-over-watch');
});

log('DONE');
await browser.close();
