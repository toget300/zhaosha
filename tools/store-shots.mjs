// App Store 截圖（6.3 吋 1206×2622、6.9 吋 1290×2796），用真的畫面操作再加標題
// node tools/store-shots.mjs  → screenshots/<size>/zh-Hant/01-….png
import { pathToFileURL } from 'url';
import fs from 'fs';
const { chromium } = await import(pathToFileURL('C:/Projects/wordfridge/node_modules/playwright/index.mjs').href);
const ROOT = 'C:/Projects/zhaosha/';
const SIZES = { '6.3': [402, 874], '6.9': [430, 932] };
const CAPTIONS = [
  ['01-scan-result', '3D 雷達找出煞點', '走一圈，標出家裡陰氣最重的地方'],
  ['02-scanning', '繞房間一圈立體成形', '牆面浮現點雲，畫出房間投影'],
  ['03-bazi', '八字稱骨算命重', '命重夠的人，才壓得住陰氣'],
  ['04-hunt', '跟著聲音逼近煞點', '越靠近，低鳴越大、脈衝越急'],
  ['05-ritual', '頌缽聲中鎮煞', '定點靜止 30 秒，手一晃就重來'],
  ['06-calendar', '陰氣最重的夜晚提醒你', '依農曆朔望與干支，每週 2～3 次'],
];
const b = await chromium.launch({ channel: 'chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
for (const [size, [w, h]] of Object.entries(SIZES)) {
  const raw = `${ROOT}screenshots/raw/${size}/`, out = `${ROOT}screenshots/${size}/zh-Hant/`;
  fs.mkdirSync(raw, { recursive: true }); fs.mkdirSync(out, { recursive: true });
  const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, locale: 'zh-TW' });
  const p = await ctx.newPage();
  await p.goto(`file:///${ROOT}www/index.html`);
  // 真機有感測器時不會出現方向鍵；截圖時把手動移動區藏起來
  await p.addStyleTag({ content: '.dpad,.sim-note{display:none!important} *:focus{outline:none!important}' });
  const keep = async n => { await p.waitForTimeout(900); await p.screenshot({ path: raw + n + '.png' }); };
  await p.click('#ok');
  await p.click('#addRoom'); await p.fill('#rn', '主臥室'); await p.click('#ok');
  await p.click('#scan'); await p.click('#go');
  const walk = ['ArrowUp', 'ArrowUp', 'ArrowUp', 'ArrowUp', 'ArrowUp', 'ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowUp', 'ArrowUp', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowRight', 'ArrowRight', 'ArrowDown'];
  for (const k of walk) { await p.keyboard.press(k); await p.waitForTimeout(90); }
  await keep('02-scanning');
  await p.evaluate(() => { document.querySelector('#done').disabled = false; });
  await p.click('#done'); await p.waitForTimeout(1500); await keep('01-scan-result');
  await p.click('#next'); await p.fill('#nm', '阿明'); await p.fill('#bd', '1985-03-15'); await p.selectOption('#bh', '13');
  await p.click('#calc'); await p.waitForTimeout(400);
  await p.evaluate(() => document.querySelector('main').scrollTo(0, 230)); await keep('03-bazi');
  await p.click('#use'); await p.click('#go');
  const hot = await p.evaluate(() => JSON.parse(localStorage.getItem('zhaosha.v1')).rooms[0].hot);
  for (let i = 0; i < 40; i++) {
    const c = await p.evaluate(() => Motion.pos), dx = hot.x - c.x, dy = hot.y - c.y;
    if (Math.hypot(dx, dy) < 1.4) break;
    await p.keyboard.press(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'ArrowRight' : 'ArrowLeft') : (dy > 0 ? 'ArrowUp' : 'ArrowDown'));
    await p.waitForTimeout(60);
  }
  await keep('04-hunt');
  for (let i = 0; i < 20; i++) {
    const c = await p.evaluate(() => Motion.pos), dx = hot.x - c.x, dy = hot.y - c.y;
    if (Math.hypot(dx, dy) < 0.7) break;
    await p.keyboard.press(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'ArrowRight' : 'ArrowLeft') : (dy > 0 ? 'ArrowUp' : 'ArrowDown'));
    await p.waitForTimeout(60);
  }
  await p.waitForTimeout(13500); await keep('05-ritual');
  await p.waitForTimeout(20000);
  await p.click('.tabs [data-tab=calendar]'); await keep('06-calendar');
  await ctx.close();

  // 加標題框
  const fctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 3 });
  const fp = await fctx.newPage();
  for (const [name, title, sub] of CAPTIONS) {
    const img = fs.readFileSync(raw + name + '.png').toString('base64');
    await fp.setContent(`<body style="margin:0;width:${w}px;height:${h}px;overflow:hidden;background:radial-gradient(120% 70% at 50% 0%,#5a2a12,#1a0f08 55%,#0c0907);font-family:'Microsoft JhengHei UI','Microsoft JhengHei',serif;display:flex;flex-direction:column;align-items:center">
      <div style="padding-top:${h * 0.055}px;text-align:center">
        <div style="font-size:${w * 0.083}px;font-weight:800;color:#f3d98f;letter-spacing:.06em;text-shadow:0 0 18px #d9b25f66;white-space:nowrap">${title}</div>
        <div style="font-size:${w * 0.042}px;color:#e9d6a6;margin-top:8px;white-space:nowrap">${sub}</div></div>
      <img src="data:image/png;base64,${img}" style="margin-top:${h * 0.035}px;width:${w * 0.8}px;border-radius:28px;border:3px solid #d9b25f88;box-shadow:0 20px 50px #000c"></body>`);
    await fp.waitForTimeout(200);
    await fp.screenshot({ path: out + name + '.png' });
  }
  await fctx.close();
}
await b.close();
console.log('done');
