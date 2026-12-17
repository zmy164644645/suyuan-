/**
 * 交互自检脚本（仅开发时用）：逐页打开 React 前端，收集控制台报错，
 * 并真实点击关键控件（节点卡、抽屉、样本核验、表单提交）确认没有回归。
 * 用法：node scripts/ui-check.mjs [baseUrl]
 */

import puppeteer from 'puppeteer-core';

const BASE = process.argv[2] ?? 'http://127.0.0.1:5173';
const CHROME = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';

const ROUTES = ['overview', 'trace', 'evidence', 'explorer', 'tamper', 'console', 'warehouse'];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: 'new',
  args: ['--no-sandbox', '--disable-gpu', '--window-size=1440,900'],
});

const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900 });

const errors = [];
page.on('console', (message) => {
  if (message.type() === 'error') errors.push(`[console] ${message.text()}`);
});
page.on('pageerror', (error) => errors.push(`[pageerror] ${error.message}`));

const report = [];

for (const route of ROUTES) {
  errors.length = 0;
  await page.goto(`${BASE}/#/${route}`, { waitUntil: 'networkidle2' });
  await sleep(1200);
  const title = await page.$eval('.page-heading h1', (node) => node.textContent.trim());
  const panelCount = await page.$$eval('.panel', (nodes) => nodes.length);
  report.push({ route, title, panelCount, errors: [...errors] });
}

/* 1. 总览：点第一个节点卡，抽屉应出现 */
errors.length = 0;
await page.goto(`${BASE}/#/overview`, { waitUntil: 'networkidle2' });
await sleep(1500);
await page.click('.topo-node');
await sleep(900);
const drawerTitle = await page.$eval('.drawer-heading h3', (node) => node.textContent.trim()).catch(() => null);
const drawerRows = await page.$$eval('.drawer .kv dt', (nodes) => nodes.length).catch(() => 0);
report.push({ action: '拓扑节点抽屉', drawerTitle, drawerRows, errors: [...errors] });
await page.keyboard.press('Escape');
await sleep(300);

/* 2. 存证核验：点样本第一行的「核验」按钮 */
errors.length = 0;
await page.goto(`${BASE}/#/evidence`, { waitUntil: 'networkidle2' });
await sleep(1200);
const verifyButton = await page.$('.table tbody tr .row.is-tight .btn');
await verifyButton.click();
await sleep(2000);
const verdict = await page.$eval('.panel .result-head', (node) => node.textContent.trim()).catch(() => null);
const resultTag = await page.$$eval('.panel-actions .tag', (nodes) => nodes.map((node) => node.textContent.trim()));
report.push({ action: '样本单证核验', verdict, resultTag, errors: [...errors] });

/* 3. 操作台：切到「环节上链」，填编号后提交一次越权交易 */
errors.length = 0;
await page.goto(`${BASE}/#/console?type=STAGE_RECORD`, { waitUntil: 'networkidle2' });
await sleep(1200);
const segs = await page.$$('.segment');
await segs[1].click();
await sleep(400);
await page.type('.form-grid .field-input', 'FTZ-MY-2026-0001').catch(() => {});
const submitBtn = await page.$$('.panel .row.mt12 .btn');
await submitBtn[0].click();
await sleep(2500);
const resultTitle = await page.$eval('.result-head', (node) => node.textContent.trim()).catch(() => null);
report.push({ action: '操作台提交交易', resultTitle, errors: [...errors] });

console.log(JSON.stringify(report, null, 2));

await browser.close();
