// 指南針方位與靜止偵測。iPhone 上的位置由 ARKit 追蹤（native.js／RoomScanPlugin）；這裡的步數推算只給網頁試用
// 沒有感測器（電腦）時改用畫面上的方向鍵模擬走動
const Motion = (() => {
  const STEP = 0.65;
  let pos = { x: 0, y: 0 }, heading = 0, headingOffset = 0, live = false, sim = true, compass = null;
  let lastStep = 0, lp = 9.8, above = false, accelBuf = [], lastSimMove = 0;
  const listeners = new Set();
  const emit = () => listeners.forEach(f => f());

  async function enable() {
    try {
      if (typeof DeviceMotionEvent !== 'undefined' && DeviceMotionEvent.requestPermission) {
        if (await DeviceMotionEvent.requestPermission() !== 'granted') return false;
        if (DeviceOrientationEvent.requestPermission) await DeviceOrientationEvent.requestPermission();
      }
    } catch { return false; }
    if (live) return true;
    window.addEventListener('deviceorientation', e => {
      // 只信真正的指南針讀數：alpha 的零點不是北方，accuracy 為負代表還沒校正好
      if (!Number.isFinite(e.webkitCompassHeading) || e.webkitCompassAccuracy < 0) return;
      heading = compass = e.webkitCompassHeading; sim = false;
    });
    window.addEventListener('devicemotion', e => {
      const a = e.accelerationIncludingGravity; if (!a || a.x == null) return;
      sim = false;
      const mag = Math.hypot(a.x, a.y, a.z);
      accelBuf.push({ t: performance.now(), mag }); if (accelBuf.length > 90) accelBuf.shift();
      lp = lp * 0.8 + mag * 0.2;
      const now = performance.now();
      if (!above && lp > 11.2 && now - lastStep > 320) { above = true; lastStep = now; step(); }
      if (above && lp < 10.2) above = false;
    });
    live = true;
    return true;
  }
  // 開啟感測器後要過一下才有第一筆指南針讀數：最多等 ms 毫秒，沒有就回 null
  async function waitCompass(ms) {
    const end = performance.now() + ms;
    while (compass == null && live && performance.now() < end) await new Promise(r => setTimeout(r, 50));
    return compass;
  }
  function step(dir) {
    const rad = ((dir ?? (heading - headingOffset)) * Math.PI) / 180;
    pos = { x: pos.x + Math.sin(rad) * STEP, y: pos.y + Math.cos(rad) * STEP };
    emit();
  }
  // 模擬模式：方向 0=前（入門方向）90=右
  function simMove(dir) { lastSimMove = performance.now(); step(dir); }
  // 是否靜止：最近 1.5 秒加速度變化很小
  function isStill() {
    if (sim) return performance.now() - lastSimMove > 600;
    const now = performance.now(), w = accelBuf.filter(s => now - s.t < 1500);
    if (w.length < 10) return true;
    const m = w.reduce((s, x) => s + x.mag, 0) / w.length;
    const v = w.reduce((s, x) => s + (x.mag - m) ** 2, 0) / w.length;
    return v < 0.35;
  }
  // 站在房門口、面向房內時歸零：之後「前方」就是房內
  function reset() { pos = { x: 0, y: 0 }; headingOffset = heading; emit(); }
  return {
    enable, reset, simMove, isStill, waitCompass,
    get pos() { return pos; }, get sim() { return sim; },
    get heading() { return heading - headingOffset; },
    get doorHeading() { return headingOffset; },
    get compass() { return compass; },
    on(f) { listeners.add(f); return () => listeners.delete(f); },
  };
})();

// 房間內的位置（與 3D 房間模型同一個座標系）
// iPhone：RoomScan 外掛用 ARKit 對位後送出位置；網頁試用：方向鍵模擬走動
const Tracker = (() => {
  const RS = () => (typeof RoomScanNative !== 'undefined' ? RoomScanNative : null);
  let pose = { x: 0, y: 1.4, z: 0, yaw: Math.PI }, state = 'normal', reloc = true, native = false, handle = null, errHandle = null, error = null, hist = [], lastSim = 0;
  const L = new Set();
  const emit = () => [...L].forEach(f => f());
  // align：沒有對位資料時，使用者站回掃描起點、面向同方向，把新座標換算回掃描時的座標
  let off = null;
  async function start(roomId, { useMap = true, simStart, align } = {}) {
    await stop();
    error = null;
    const rs = RS();
    if (rs) {
      native = true; reloc = false; state = 'initializing'; hist = [];
      off = null;
      handle = await rs.addListener('pose', raw => {
        const p = off ? (() => { const c = Math.cos(off.r), sn = Math.sin(off.r);
          return { ...raw, x: off.x + c * raw.x + sn * raw.z, z: off.z - sn * raw.x + c * raw.z, yaw: raw.yaw + off.r }; })() : raw;
        pose = p; state = p.state; reloc = !!p.relocalized;
        const now = performance.now(); hist.push({ t: now, x: p.x, z: p.z, yaw: p.yaw });
        while (hist.length && now - hist[0].t > 2000) hist.shift();
        emit();
      });
      // 相機沒權限或中斷：原生端會送 trackError
      errHandle = await rs.addListener('trackError', e => { error = e || {}; emit(); });
      const res = await rs.startTracking({ id: roomId, useMap });
      if (!res.hasMap && align) off = { x: align.x, z: align.z, r: align.yaw - Math.PI };
      return res;
    }
    native = false; reloc = true; state = 'normal';
    pose = { ...(simStart || { x: 0, y: 1.4, z: 0, yaw: Math.PI }) };
    return { hasMap: false, sim: true };
  }
  async function stop() {
    if (handle) { try { await handle.remove(); } catch {} handle = null; }
    if (errHandle) { try { await errHandle.remove(); } catch {} errHandle = null; }
    if (native && RS()) { try { await RS().stopTracking(); } catch {} }
  }
  // 模擬：u 前進、d 後退、l 左轉、r 右轉
  function simMove(cmd) {
    if (native) return;
    if (cmd === 'l') pose = { ...pose, yaw: pose.yaw + 0.35 };
    if (cmd === 'r') pose = { ...pose, yaw: pose.yaw - 0.35 };
    if (cmd === 'u' || cmd === 'd') { const s = cmd === 'u' ? 0.35 : -0.35; pose = { ...pose, x: pose.x + Math.sin(pose.yaw) * s, z: pose.z + Math.cos(pose.yaw) * s }; }
    lastSim = performance.now(); emit();
  }
  // 靜止：最近 1.5 秒移動不到 6 公分、轉動不到 7 度
  function isStill() {
    if (!native) return performance.now() - lastSim > 600;
    const now = performance.now(), w = hist.filter(h => now - h.t < 1500);
    if (w.length < 5) return false;
    const a = w[0];
    return w.every(h => Math.hypot(h.x - a.x, h.z - a.z) < 0.06 && Math.abs(Math.atan2(Math.sin(h.yaw - a.yaw), Math.cos(h.yaw - a.yaw))) < 0.12);
  }
  return {
    start, stop, simMove, isStill,
    get pose() { return pose; }, get state() { return state; }, get ready() { return !error && reloc && state === 'normal'; }, get error() { return error; }, get native() { return native; },
    on(f) { L.add(f); return () => L.delete(f); },
  };
})();
