// 走一遍主要流程（網頁試用版）並截圖：node tools/shots.mjs
import { pathToFileURL } from 'url';
const { chromium } = await import(pathToFileURL('C:/Projects/wordfridge/node_modules/playwright/index.mjs').href);
const out = 'C:/Projects/zhaosha/shots/';
const b = await chromium.launch({ channel: 'chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const p = await b.newPage({ viewport: { width: 390, height: 844 } });
const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && errs.push(m.text()));
await p.goto('file:///C:/Projects/zhaosha/www/index.html');
const shot = async n => { await p.waitForTimeout(800); await p.screenshot({ path: out + n + '.png' }); };
await p.click('#ok');
await p.click('#addRoom'); await p.fill('#rn', '主臥室'); await p.click('#ok');
await p.click('#scan'); await shot('03-scan-intro');
await p.click('#go'); await p.waitForTimeout(3500); await shot('04-scanning');
await p.waitForSelector('#done:not([disabled])', { timeout: 15000 }); await p.click('#done'); await p.waitForTimeout(1200); await shot('05-scan-result');
await p.click('#next'); await p.fill('#nm', '阿明'); await p.fill('#bd', '1985-03-15'); await p.selectOption('#bh', '13');
await p.click('#calc'); await p.click('#use'); await p.waitForTimeout(800); await shot('08-hunt-far');
const st = () => p.evaluate(() => { const r = JSON.parse(localStorage.getItem('zhaosha.v2')).rooms[0]; return { hot: r.hot, me: Tracker.pose, title: document.querySelector('#word')?.textContent, ritual: !!document.querySelector('#altar') }; });
// 轉向煞點再前進
for (let i = 0; i < 80; i++) {
  const s = await st(); if (s.ritual || !s.hot) break;
  const want = Math.atan2(s.hot.x - s.me.x, s.hot.z - s.me.z), diff = Math.atan2(Math.sin(want - s.me.yaw), Math.cos(want - s.me.yaw));
  if (i === 6) await shot('09-hunt-mid');
  await p.keyboard.press(Math.abs(diff) > 0.3 ? (diff > 0 ? 'ArrowLeft' : 'ArrowRight') : 'ArrowUp');
  await p.waitForTimeout(80);
}
await shot('10-arrived');
await p.waitForTimeout(13000); await shot('11-ritual');
await p.waitForTimeout(20000); await shot('12-result');
await p.evaluate(() => document.querySelector('#modal').classList.add('hidden'));
await p.click('.tabs [data-tab=rooms]'); await p.waitForTimeout(300);
await p.click('.room'); await shot('13-room');
console.log('errors', errs);
await b.close();
