// Objectflix trailer — dark-theme re-shoot + voice-mode overlay capture.
// Voice mode is sign-in gated; we stub a client-side dev session ONLY to render the
// real overlay UI for the trailer. No AI turns are sent (no fake server claims).
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const BASE = 'https://boblinh.github.io/Objectflix';
const OUT = resolve('capture-dark');
mkdirSync(OUT, { recursive: true });
const SHOW_ID = '10000000-0000-4000-8000-000000000001';
const EP_ID = '30000000-0000-4000-8000-000000000001';
const log = (...a) => console.log('[dark]', ...a);

const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'],
});
const context = await browser.newContext({
  viewport: { width: 2560, height: 1440 },
  deviceScaleFactor: 1,
  permissions: ['microphone'],
});
await context.addInitScript(() => {
  try {
    localStorage.setItem('objectflix_theme_guest', 'dark');
  } catch {}
});
const page = await context.newPage();
page.setDefaultTimeout(30000);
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
async function visit(path, name, waitMs = 2500) {
  await page.goto(`${BASE}/${path}`, { waitUntil: 'load', timeout: 45000 });
  await settle(waitMs);
  await shot(name);
}

try {
  await visit('index.html', '01-home', 3500);
  await page.evaluate(() => window.scrollTo({ top: 900, behavior: 'instant' }));
  await page.waitForTimeout(1200);
  await shot('01-home-scrolled');
  await visit('browse.html', '02-browse', 3500);
  await visit(`watch.html?id=${SHOW_ID}&ep=${EP_ID}`, '03-watch', 6000);
  await visit('tv.html', '04-tv', 3500);
  await visit('movie-nights.html', '05-movie-night', 3000);
  await visit('membership.html', '06-membership', 3000);
  await visit('auth.html', '07-auth', 2500);
  await visit('admin.html', '08-admin', 3000);

  // Assistants (dark)
  await visit('index.html', '09-home-for-assistant', 2500);
  await (await page.$('#assistantTriggerBtn')).click();
  await page.waitForTimeout(1500);
  await shot('10-assistant-panel');
  for (const label of ['Book', 'Four', 'One']) {
    for (const t of await page.$$('.assistant-tab')) {
      const txt = ((await t.textContent()) || '').trim();
      if (txt.toLowerCase() === label.toLowerCase()) {
        await t.click();
        await page.waitForTimeout(1200);
        await shot(`11-assistant-${label.toLowerCase()}`);
        break;
      }
    }
  }

  // Voice mode overlay: stub a client-side session ONLY for this step so the real UI renders.
  await page.evaluate(() => {
    localStorage.setItem('objectflix_guest', 'false');
    localStorage.setItem('objectflix_current_user', JSON.stringify({ provider: 'discord', id: '874633313309048862', displayName: 'Trailer Demo' }));
    window.OBJECTFLIX_MEMBERSHIP = { session: () => ({ accessToken: 'trailer-dev-session', user: { id: '874633313309048862' } }) };
  });
  await page.waitForTimeout(300);

  async function selectAssistant(label) {
    for (const t of await page.$$('.assistant-tab')) {
      if ((((await t.textContent()) || '').trim()).toLowerCase() === label.toLowerCase()) {
        await t.click();
        await page.waitForTimeout(600);
        return true;
      }
    }
    return false;
  }

  for (const [label, file] of [['Firey', '12-voice-mode-firey'], ['Leafy', '12-voice-mode-leafy'], ['One', '12-voice-mode']]) {
    await selectAssistant(label);
    const voiceBtn = await page.$('#assistantVoiceBtn');
    if (!voiceBtn) { log('voice button missing'); break; }
    await voiceBtn.click();
    await page.waitForTimeout(2200);
    const overlay = await page.$('.assistant-voice-mode');
    log(`voice overlay (${label}) present:`, !!overlay);
    await shot(file);
    if (label === 'One') {
      const ptt = await page.$('#avmPtt');
      if (ptt) { await ptt.click(); await page.waitForTimeout(1500); await shot('13-voice-listening'); }
    }
    // close overlay: End session button
    for (const b of await page.$$('#avmEnd, .avm-end')) { await b.click().catch(() => {}); break; }
    await page.waitForTimeout(900);
  }

  log('DONE');

  log('DONE');
} catch (err) {
  log('ERROR:', err.message);
  await shot('99-error-state').catch(() => {});
} finally {
  await browser.close();
}
