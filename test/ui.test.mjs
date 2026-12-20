// Arayüz testi: sahte Open-Meteo yanıtlarıyla uygulamayı gerçek bir tarayıcıda açar.
import { chromium } from 'playwright-core';
import chromiumBin from '@sparticuz/chromium';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { forecastJSON, ensembleJSON, historyJSON, archiveJSON, currentJSON, geoJSON } from './mock.mjs';

const root = path.resolve(process.argv[2] || 'www');
const outDir = path.resolve(process.argv[3] || 'test/out');
fs.mkdirSync(outDir, { recursive: true });
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const srv = http.createServer((q, s) => { const f = path.join(root, decodeURIComponent(q.url.split('?')[0]).replace(/\/$/, '/index.html')); fs.readFile(f, (e, b) => { if (e) { s.writeHead(404); s.end(); } else { s.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }); s.end(b); } }); });
await new Promise((r) => srv.listen(8123, r));

const today = new Date().toISOString().slice(0, 10);
const browser = await chromium.launch({ executablePath: await chromiumBin.executablePath(), args: chromiumBin.args, headless: true });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: 'tr-TR', timezoneId: 'Europe/Istanbul' });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
const calls = [];
await ctx.route(/open-meteo\.com/, (route) => {
  const u = new URL(route.request().url());
  calls.push(u.host + u.pathname + ' models=' + (u.searchParams.get('models') || '-'));
  let body;
  if (u.host.startsWith('ensemble')) body = ensembleJSON(today);
  else if (u.host.startsWith('historical')) body = historyJSON(u.searchParams.get('start_date'));
  else if (u.host.startsWith('archive')) body = archiveJSON(u.searchParams.get('start_date'));
  else if (u.host.startsWith('geocoding')) body = geoJSON;
  else if (u.searchParams.get('current')) body = currentJSON(today);
  else body = forecastJSON(today);
  route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
});

await page.goto('http://localhost:8123/');
await page.waitForSelector('.day[data-i="14"]');
await page.waitForFunction(() => document.querySelector('#acc table'));
await page.waitForTimeout(400);
const rows = await page.$$eval('.day[data-i]', (els) => els.length);
const sel = await page.$eval('#model', (s) => s.value);
console.log('satır', rows, 'model', sel);
await page.screenshot({ path: `${outDir}/1-ana.png`, fullPage: true });

await page.click('.day[data-i="0"] .row');
await page.waitForSelector('.detail');
await page.screenshot({ path: `${outDir}/2-ayrinti.png`, fullPage: false });

await page.selectOption('#model', 'icon_seamless');
const empty = await page.$$eval('.day.empty', (e) => e.length);
console.log('ICON boş gün', empty);
await page.selectOption('#model', 'ecmwf_ens');
await page.screenshot({ path: `${outDir}/3-topluluk.png`, fullPage: true });

await page.click('#placeBtn');
await page.fill('#q', 'izmir');
await page.waitForSelector('[data-res="0"]');
await page.click('[data-star="0"]');
await page.screenshot({ path: `${outDir}/4-arama.png` });
await page.click('[data-res="0"]');
await page.waitForFunction(() => document.getElementById('place').textContent === 'İzmir');
await page.waitForSelector('.day[data-i="14"]');

await page.emulateMedia({ colorScheme: 'dark' });
await page.waitForTimeout(200);
await page.screenshot({ path: `${outDir}/5-karanlik.png`, fullPage: true });

const narrow = await ctx.newPage();
await narrow.setViewportSize({ width: 340, height: 700 });
await narrow.goto('http://localhost:8123/');
await narrow.waitForSelector('.day[data-i="14"]');
const overflow = await narrow.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
console.log('taşma', overflow);

console.log('çağrılar', [...new Set(calls)].join('\n  '));
console.log('hatalar', errors.length ? errors : 'yok');
await browser.close();
srv.close();
if (errors.length || rows !== 15 || overflow || empty !== 8) process.exit(1);
