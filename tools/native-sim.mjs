// 假裝自己是 iPhone 原生端，走一遍「掃描 → 建模 → 對位 → 尋煞 → 到點」：node tools/native-sim.mjs
// 只驗網頁與直通管道的約定；ARKit 本身只能在真機驗
import { pathToFileURL } from 'url';
const { chromium } = await import(pathToFileURL('C:/Projects/wordfridge/node_modules/playwright/index.mjs').href);
const b = await chromium.launch({ channel: 'chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--allow-file-access-from-files'] });
const p = await b.newPage({ viewport: { width: 390, height: 844 } });
const errs = []; p.on('pageerror', e => errs.push(e.message));
await p.addInitScript(() => {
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
      timer = setInterval(() => { const h = JSON.parse(localStorage.getItem('zhaosha.v2')).rooms[0].hot; if (!h) return; k = Math.min(1, k + 0.02); pose(s.x + (h.x - s.x) * k, s.z + (h.z - s.z) * k, s.yaw); }, 70);
      return reply(id, true, { hasMap: true });
    }
    if (method === 'stopTracking') clearInterval(timer);
    reply(id, true, {});
  };
  window.webkit = { messageHandlers: { roomscan: { postMessage: m => setTimeout(() => post(structuredClone(m)), 5) } } };
});
await p.goto('file:///C:/Projects/zhaosha/www/index.html');
await p.click('#ok'); await p.click('#addRoom'); await p.fill('#rn', '主臥室'); await p.click('#ok'); await p.click('#scan');
await p.click('#go'); await p.waitForTimeout(6500);
console.log('掃描中 6.5 秒，提示行應為空：', JSON.stringify(await p.textContent('#scanStep')), '按鈕鎖住：', await p.isDisabled('#go'));
await p.waitForSelector('#next', { timeout: 20000 }); await p.waitForTimeout(6000);
await p.screenshot({ path: 'shots/n1-result.png' });
await p.click('#next'); await p.fill('#nm', '阿明'); await p.fill('#bd', '1985-03-15'); await p.selectOption('#bh', '13'); await p.click('#calc'); await p.click('#use');
await p.waitForTimeout(1500); await p.screenshot({ path: 'shots/n2-hunt.png' });
await p.waitForSelector('#altar', { timeout: 20000 }); console.log('到達煞點，進入鎮煞');
console.log('呼叫', JSON.stringify(await p.evaluate(() => window.__calls)).slice(0, 700)); console.log('errors', errs);
await b.close();
