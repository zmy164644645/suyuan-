import puppeteer from 'puppeteer-core';
import fs from 'node:fs';

const BROWSER = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = 'http://127.0.0.1:8080';
const OUT = '.screenshots';
fs.mkdirSync(OUT, { recursive: true });

const PAGES = [
  ['overview', '#/overview'],
  ['trace', '#/trace'],
  ['evidence', '#/evidence'],
  ['explorer', '#/explorer'],
  ['tamper', '#/tamper'],
  ['console', '#/console'],
  ['warehouse', '#/warehouse'],
];

const browser = await puppeteer.launch({
  executablePath: BROWSER,
  headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--force-device-scale-factor=1'],
});

const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
const errors = [];
page.on('console', (msg) => {
  if (msg.type() === 'error') errors.push(msg.text());
});
page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));

for (const [name, hash] of PAGES) {
  await page.goto(`${BASE}/${hash}`, { waitUntil: 'networkidle2' });
  await new Promise((r) => setTimeout(r, 1200));
  await page.screenshot({ path: `${OUT}/${name}.png` });
  console.log(`shot ${name}`);
}

await browser.close();
console.log('errors:', errors.length ? errors.join(' | ') : 'none');
