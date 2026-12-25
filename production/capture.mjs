// Objectflix trailer — genuine interface capture via system Chrome.
// Viewport 2560x1440 gives zoompan/camera-move headroom for 1080p60 output.
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const BASE = 'https://boblinh.github.io/Objectflix';
const OUT = resolve('capture');
mkdirSync(OUT, { recursive: true });

const SHOW_ID = '10000000-0000-4000-8000-000000000001'; // BFDI
const EP_ID = '30000000-0000-4000-8000-000000000001';   // BFDI 1a: Take the Plunge

const log = (...a) => console.log('[capture]', ...a);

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
const page = await context.newPage();
page.setDefaultTimeout(30000);

async function settle(ms = 2500) {
  try { await page.waitForLoadState('networkidle', { timeout: 8000 }); } catch { /* long-polling ok */ }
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

// ---- SVG brand assets rendered large and transparent ----
async function renderSvg(file, name, width) {
  await page.setViewportSize({ width, height: Math.round(width * 1.15) });
  await page.setContent(
    `<body style="margin:0;background:transparent;display:grid;place-items:center;height:100vh">
       <img src="file:///${resolve('../assets/ui', file).replace(/\\/g, '/')}" style="width:${Math.round(width * 0.8)}px">
     </body>`
  );
  await page.waitForTimeout(800);
  const el = await page.$('img');
  const box = await el.boundingBox();
  await page.screenshot({ path: resolve(OUT, `${name}.png`), omitBackground: true, clip: box });
  log('rendered', name);
}

try {
  await renderSvg('objectflix-mark.svg', 'brand-mark', 1024);
  await renderSvg('clubhouse.svg', 'clubhouse', 1600);
  await page.setViewportSize({ width: 2560, height: 1440 });

  // ---- ACT III pages ----
  await visit('index.html', '01-home', 3500);
  // scrolled variant of home (poster rows)
  await page.evaluate(() => window.scrollTo({ top: 900, behavior: 'instant' }));
  await page.waitForTimeout(1200);
  await shot('01-home-scrolled');

  await visit('browse.html', '02-browse', 3500);
  await visit(`watch.html?id=${SHOW_ID}&ep=${EP_ID}`, '03-watch', 6000); // let player+subs initialize

  // TV Edition
  await visit('tv.html', '04-tv', 3500);

  // Movie Night + Membership + Community
  await visit('movie-nights.html', '05-movie-night', 3000);
  await visit('membership.html', '06-membership', 3000);
  await visit('auth.html', '07-auth', 2500);

  // Admin console (capture genuine gate/landed state)
  await visit('admin.html', '08-admin', 3000);

  // ---- ACT IV: assistants ----
  await visit('index.html', '09-home-for-assistant', 2500);
  const trigger = await page.$('#assistantTriggerBtn');
  if (trigger) {
    await trigger.click();
    await page.waitForTimeout(1500);
    await shot('10-assistant-panel');
    // Click through assistant tabs by their labels
    const tabs = await page.$$('.assistant-tab');
    log('assistant tabs found:', tabs.length);
    const wanted = ['Book', 'Four', 'One'];
    for (const label of wanted) {
      for (const t of await page.$$('.assistant-tab')) {
        const txt = (await t.textContent()) || '';
        if (txt.trim().toLowerCase() === label.toLowerCase()) {
          await t.click();
          await page.waitForTimeout(1200);
          await shot(`11-assistant-${label.toLowerCase()}`);
          break;
        }
      }
    }
    // Voice mode attempt (fake mic granted)
    const voiceBtn = await page.$('#assistantVoiceBtn');
    if (voiceBtn) {
      await voiceBtn.click();
      await page.waitForTimeout(3000);
      await shot('12-voice-mode');
    } else {
      log('voice button not found');
    }
  } else {
    log('assistant trigger not found on home');
  }

  log('DONE');
} catch (err) {
  log('ERROR:', err.message);
  await shot('99-error-state').catch(() => {});
} finally {
  await browser.close();
}
