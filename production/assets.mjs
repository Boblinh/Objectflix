// Objectflix trailer — renders real repo SVG assets to transparent PNGs by
// INLINING the SVG markup (no file:// img loads, which Chromium blocks in setContent).
// Outputs: capture/brand-mark.png, capture/clubhouse.png, icons/<symbol>.png
import { chromium } from 'playwright';
import { readFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const outCapture = resolve('capture');
const outIcons = resolve('icons');
mkdirSync(outCapture, { recursive: true });
mkdirSync(outIcons, { recursive: true });

const browser = await chromium.launch({ channel: 'chrome', headless: true });

async function shootSvg(svgText, width, height, path) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  await page.setContent(`<body style="margin:0;background:transparent;overflow:hidden">${svgText}</body>`);
  await page.waitForTimeout(250);
  await page.screenshot({ path, omitBackground: true, clip: { x: 0, y: 0, width, height } });
  await page.close();
  console.log('rendered', path);
}

// --- brand assets (full SVG files) ---
const mark = readFileSync(resolve('../assets/ui/objectflix-mark.svg'), 'utf8')
  .replace('<svg ', '<svg width="1024" height="1024" ');
await shootSvg(mark, 1024, 1024, resolve(outCapture, 'brand-mark.png'));

const club = readFileSync(resolve('../assets/ui/clubhouse.svg'), 'utf8')
  .replace('<svg ', '<svg width="1600" height="1269" ');
await shootSvg(club, 1600, 1269, resolve(outCapture, 'clubhouse.png'));

// --- assistant / UI sprite icons ---
const src = readFileSync(resolve('../assets/ui/icons.svg'), 'utf8');
const wanted = ['flame', 'leaf', 'book', 'four', 'x', 'two', 'one', 'mic', 'volume', 'stop', 'sparkles', 'search', 'tv', 'user', 'heart'];
const symbols = {};
for (const m of src.matchAll(/<symbol\s+id="([^"]+)"\s+viewBox="([^"]+)"\s*>([\s\S]*?)<\/symbol>/g)) {
  symbols[m[1]] = m[3];
}
for (const id of wanted) {
  if (!symbols[id]) { console.log('MISSING symbol', id); continue; }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="512" height="512" fill="none" stroke="#ffffff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${symbols[id]}</svg>`;
  await shootSvg(svg, 512, 512, resolve(outIcons, `${id}.png`));
}
await browser.close();
