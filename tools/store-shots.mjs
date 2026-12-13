// App Store 截圖（6.3 吋 1206×2622、6.9 吋 1290×2796），用真的畫面操作再加標題
// node tools/store-shots.mjs  → screenshots/<size>/zh-Hant/01-….png
// 原生端用 native-sim.mjs 同一套假橋接；房間是示範臥室（DEMO_ROOM），不是 iPhone 實掃
import { pathToFileURL } from 'url';
import fs from 'fs';
const { chromium } = await import(pathToFileURL('C:/Projects/wordfridge/node_modules/playwright/index.mjs').href);
const ROOT = 'C:/Projects/zhaosha/';
const SIZES = { '6.3': [402, 874], '6.9': [430, 932] };
const DEMO = '畫面為示範房間，實際效果依機型與房間而異';
const CAPTIONS = [
  ['01-scan-result', '把房間掃成立體投影', '標出煞點方位，拖曳就能旋轉看', DEMO],
  ['02-hunt', '跟著聲音逼近煞點', '越靠近，低鳴越大、脈衝越急', DEMO],
  ['03-ritual', '頌缽聲中鎮煞', '站定 30 秒，手一晃就重來'],
  ['04-bazi', '八字稱骨算命重', '命重夠的人，才壓得住陰氣'],
  ['05-success', '鎮住了，蓋上淨印', '把結果分享給家人朋友'],
  ['06-calendar', '陰日到了提醒你', '依農曆朔望與干支推算'],
];
// 走到離煞點約 1.7 公尺先停住，設 window.__release 才走完
const bridge = () => {
  const calls = window.__calls = [];
  window.Capacitor = { isNativePlatform: () => true, Plugins: {}, convertFileSrc: u => u, getPlatform: () => 'ios' };
  setInterval(() => { const e = new Event('deviceorientation'); e.webkitCompassHeading = 20; e.webkitCompassAccuracy = 10; window.dispatchEvent(e); }, 200);
  const reply = (id, ok, d) => window.__zsRoomScan('reply', ok ? { id, ok, data: d } : { id, ok, message: d, code: '' });
  const pose = (x, z, yaw) => window.__zsRoomScan('event', { name: 'pose', data: { x, y: 1.4, z, yaw, state: 'normal', relocalized: true } });
  let scanning = false, timer;
  const post = ({ id, method, args }) => {
    calls.push([method, args]);
    const needId = ['scan', 'meshUrl', 'startTracking'].includes(method);
    if (needId && typeof args.id !== 'string') return reply(id, false, 'missing id');
    if (method === 'info') return setTimeout(() => reply(id, true, { lidar: true, step: 'x', scanning }), 20);
    if (method === 'scan') { scanning = true; return setTimeout(() => { scanning = false; reply(id, true, { kind: 'mesh', mapSaved: true, start: { ...window.DEMO_ROOM.start, state: 'normal', relocalized: true } }); }, 8000); }
    if (method === 'meshUrl') {
      const m = window.DEMO_ROOM.mesh(), nv = m.pos.length / 3, idx = Uint32Array.from(m.idx), buf = new ArrayBuffer(12 + nv * 16 + idx.length * 4), dv = new DataView(buf);
      [90, 83, 77, 49].forEach((c, i) => dv.setUint8(i, c)); dv.setUint32(4, nv, true); dv.setUint32(8, idx.length, true);
      new Float32Array(buf, 12, nv * 3).set(m.pos); new Uint8Array(buf, 12 + nv * 12, nv * 4).set(m.rgba); new Uint32Array(buf, 12 + nv * 16, idx.length).set(idx);
      return reply(id, true, { url: URL.createObjectURL(new Blob([buf])), exists: true });
    }
    if (method === 'startTracking') {
      const s = window.DEMO_ROOM.start; let k = 0; clearInterval(timer);
      timer = setInterval(() => { const h = JSON.parse(localStorage.getItem('zhaosha.v2')).rooms[0].hot; if (!h) return; const far = Math.hypot(h.x - s.x, h.z - s.z); k = Math.min(window.__release ? 1 : Math.max(0, 1 - 1.7 / far), k + 0.02); pose(s.x + (h.x - s.x) * k, s.z + (h.z - s.z) * k, s.yaw); }, 70);
      return reply(id, true, { hasMap: true });
    }
    if (method === 'stopTracking') clearInterval(timer);
    reply(id, true, {});
  };
  window.webkit = { messageHandlers: { roomscan: { postMessage: m => setTimeout(() => post(structuredClone(m)), 5) } } };
};
const b = await chromium.launch({ channel: 'chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--allow-file-access-from-files'] });
for (const [size, [w, h]] of Object.entries(SIZES)) {
  const raw = `${ROOT}screenshots/raw/${size}/`, out = `${ROOT}screenshots/${size}/zh-Hant/`;
  for (const d of [raw, out]) { fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(d, { recursive: true }); }
  const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, locale: 'zh-TW' });
  const p = await ctx.newPage();
  p.on('pageerror', e => { console.log('頁面錯誤', e.stack); process.exitCode = 1; });
  await p.addInitScript(bridge);
  await p.goto(`file:///${ROOT}www/index.html`);
  await p.addStyleTag({ content: '*:focus{outline:none!important}' });
  const keep = async (n, wait = 900) => { await p.waitForTimeout(wait); await p.screenshot({ path: raw + n + '.png' }); };
  await p.click('#ok');
  await p.click('#addRoom'); await p.fill('#rn', '主臥室'); await p.click('#ok');
  await p.click('#scan'); await p.click('#go');
  await p.waitForSelector('#next', { timeout: 40000 }); await keep('01-scan-result', 8000);
  await p.click('#next'); await p.fill('#nm', '阿明'); await p.fill('#bd', '1985-03-15'); await p.selectOption('#bh', '13');
  await p.click('#calc'); await p.waitForTimeout(400);
  await p.evaluate(() => document.querySelector('main').scrollTo(0, 230)); await keep('04-bazi');
  await p.click('#use');
  await p.waitForSelector('#word', { timeout: 40000 }); await keep('02-hunt', 9000);
  await p.evaluate(() => { window.__release = true; });
  await p.waitForSelector('#altar', { timeout: 40000 }); await keep('03-ritual', 13500);
  await p.evaluate(() => { Math.random = () => 0.01; });   // 這一次鎮煞成功
  await p.waitForSelector('#share', { timeout: 60000 }); await keep('05-success', 1500);
  await p.click('.tabs [data-tab=calendar]'); await keep('06-calendar');
  await ctx.close();

  // 加標題框
  const fctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 3 });
  const fp = await fctx.newPage();
  for (const [name, title, sub, note = ''] of CAPTIONS) {
    const img = fs.readFileSync(raw + name + '.png').toString('base64');
    await fp.setContent(`<body style="margin:0;width:${w}px;height:${h}px;overflow:hidden;background:radial-gradient(120% 70% at 50% 0%,#5a2a12,#1a0f08 55%,#0c0907);font-family:'Microsoft JhengHei UI','Microsoft JhengHei',serif;display:flex;flex-direction:column;align-items:center">
      <div style="padding-top:${h * 0.055}px;text-align:center">
        <div style="font-size:${w * 0.083}px;font-weight:800;color:#f3d98f;letter-spacing:.06em;text-shadow:0 0 18px #d9b25f66;white-space:nowrap">${title}</div>
        <div style="font-size:${w * 0.042}px;color:#e9d6a6;margin-top:8px;white-space:nowrap">${sub}</div>
        ${note && `<div style="font-size:${w * 0.032}px;color:#cdbb92;margin-top:6px;white-space:nowrap">${note}</div>`}</div>
      <img src="data:image/png;base64,${img}" style="margin-top:${h * (note ? 0.018 : 0.035)}px;width:${w * 0.8}px;border-radius:28px;border:3px solid #d9b25f88;box-shadow:0 20px 50px #000c"></body>`);
    await fp.waitForTimeout(200);
    await fp.screenshot({ path: out + name + '.png' });
  }
  await fctx.close();
}
await b.close();
console.log('done');
