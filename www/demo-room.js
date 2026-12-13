// 網頁試用版專用：一間示範臥室的掃描網格（iPhone App 不載入這個檔，會用光達掃你真正的房間）
// 產生的資料格式與 iPhone 掃描結果相同：{ pos: 座標, rgba: 顏色, idx: 三角形 }
window.DEMO_ROOM = (() => {
  const RES = 0.06;
  const hash = (a, b, c = 0) => { const s = Math.sin(a * 127.1 + b * 311.7 + c * 74.7) * 43758.5453; return s - Math.floor(s); };
  const clamp = v => Math.max(0, Math.min(255, v));
  function build() {
    const pos = [], rgba = [], idx = [];
    // 一個面：o 起點，u、v 兩邊（u×v 朝外），col(p) 回傳 [r,g,b]
    function face(o, u, v, col, shade = 1) {
      const lu = Math.hypot(...u), lv = Math.hypot(...v), nu = Math.max(1, Math.round(lu / RES)), nv = Math.max(1, Math.round(lv / RES));
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], nl = Math.hypot(...n) || 1;
      const base = pos.length / 3;
      for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
        const s = i / nu, t = j / nv, jit = (hash(i, j, base) - 0.5) * 0.012;
        const p = [0, 1, 2].map(k => o[k] + u[k] * s + v[k] * t + n[k] / nl * jit);
        pos.push(...p);
        const c = col(p), ao = 0.72 + 0.28 * Math.min(1, p[1] / 0.5), nz = (hash(p[0] * 50, p[1] * 50, p[2] * 50) - 0.5) * 18;
        rgba.push(clamp(c[0] * shade * ao + nz), clamp(c[1] * shade * ao + nz), clamp(c[2] * shade * ao + nz), 255);
      }
      for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
        const p = [o[0] + u[0] * i / nu + v[0] * j / nv, o[1] + u[1] * i / nu + v[1] * j / nv, o[2] + u[2] * i / nu + v[2] * j / nv];
        if (hash(Math.floor(p[0] / 0.35), Math.floor(p[1] / 0.35), Math.floor(p[2] / 0.35)) < 0.025) continue;   // 掃描的小破洞
        const a = base + j * (nu + 1) + i, b = a + 1, c = a + nu + 2, d = a + nu + 1;
        idx.push(a, b, c, a, c, d);
      }
    }
    // 方塊（五面，不含底面），法線朝外
    function box(cx, cy, cz, sx, sy, sz, col, top = col) {
      const x0 = cx - sx / 2, x1 = cx + sx / 2, y0 = cy - sy / 2, y1 = cy + sy / 2, z0 = cz - sz / 2, z1 = cz + sz / 2;
      face([x0, y1, z0], [0, 0, sz], [sx, 0, 0], top, 1.08);
      face([x0, y0, z1], [sx, 0, 0], [0, sy, 0], col, 0.95);
      face([x0, y0, z0], [0, sy, 0], [sx, 0, 0], col, 0.8);
      face([x0, y0, z0], [0, 0, sz], [0, sy, 0], col, 0.86);
      face([x1, y0, z0], [0, sy, 0], [0, 0, sz], col, 0.9);
    }
    const solid = c => () => c;
    const X0 = -2.1, X1 = 2.1, Z0 = -3.8, Z1 = 0, H = 2.6;
    // 木地板＋地毯
    face([X0, 0, Z0], [0, 0, Z1 - Z0], [X1 - X0, 0, 0], ([x, , z]) => {
      if (x > -0.4 && x < 0.9 && z > -2.6 && z < -1.2) return [196, 176, 146];
      const k = Math.floor((x + 10) / 0.16), h = hash(k, 3), g = Math.sin(z * 30 + h * 20) * 6;
      return [142 + h * 30 + g, 100 + h * 22 + g, 62 + h * 14 + g];
    });
    const wall = [214, 206, 192];
    // 後牆：窗戶＋窗簾
    face([X0, 0, Z0], [X1 - X0, 0, 0], [0, H, 0], ([x, y]) => {
      if (x > -1.2 && x < 0.2 && y > 0.9 && y < 2.1) {
        const edge = x < -1.15 || x > 0.15 || y < 0.95 || y > 2.05 || Math.abs(x + 0.5) < 0.03;
        return edge ? [236, 236, 232] : [196 + y * 14, 216 + y * 10, 236];
      }
      if (((x > -1.48 && x < -1.2) || (x > 0.2 && x < 0.48)) && y > 0.45 && y < 2.35) return [150 + Math.sin(x * 60) * 14, 62, 58];
      return wall;
    }, 0.98);
    // 前牆：門
    face([X0, 0, Z1], [0, H, 0], [X1 - X0, 0, 0], ([x, y]) => {
      if (x > 0.75 && x < 1.65 && y < 2.05) return (x > 1.52 && x < 1.58 && Math.abs(y - 1.0) < 0.05) ? [200, 190, 160] : [128, 88, 58];
      return wall;
    }, 0.9);
    // 左牆
    face([X0, 0, Z0], [0, H, 0], [0, 0, Z1 - Z0], () => wall, 0.92);
    // 右牆：掛畫
    face([X1, 0, Z0], [0, 0, Z1 - Z0], [0, H, 0], ([, y, z]) => {
      if (z > -1.95 && z < -1.05 && y > 1.3 && y < 1.85) {
        if (z < -1.9 || z > -1.1 || y < 1.35 || y > 1.8) return [40, 34, 30];
        return [70 + y * 40, 100 + Math.sin(z * 9) * 30, 130 - y * 20];
      }
      return wall;
    }, 0.88);
    // 床：床架、床頭板、床墊（枕頭＋被子）
    const wood = [104, 74, 52], light = [188, 158, 118];
    box(-1.2, 0.18, -2.7, 1.6, 0.36, 2.05, solid(wood));
    box(-1.2, 0.75, -3.74, 1.6, 1.5, 0.08, solid(wood));
    const bed = ([, , z]) => z < -3.25 ? [236, 236, 232] : z < -2.9 ? [230, 228, 222] : [62 + Math.sin(z * 18) * 8, 82, 124];
    box(-1.2, 0.47, -2.72, 1.5, 0.22, 1.98, bed, ([x, , z]) => (z < -3.25 && Math.abs(Math.abs(x + 1.2) - 0.36) < 0.3) ? [246, 246, 242] : bed([0, 0, z]));
    // 床頭櫃＋檯燈
    box(-0.15, 0.27, -3.55, 0.45, 0.55, 0.4, solid(light));
    box(-0.15, 0.7, -3.55, 0.2, 0.3, 0.2, solid([242, 226, 186]));
    // 衣櫃
    box(1.45, 1.0, -3.45, 1.2, 2.0, 0.6, ([x, y]) => (Math.abs(x - 1.45) < 0.012 || (Math.abs(Math.abs(x - 1.45) - 0.07) < 0.015 && Math.abs(y - 1.0) < 0.12)) ? [70, 52, 38] : light);
    // 書桌、桌腳、筆電、椅子
    box(1.78, 0.73, -1.5, 0.6, 0.04, 1.2, solid([176, 140, 100]));
    [[1.52, -2.06], [2.04, -2.06], [1.52, -0.94], [2.04, -0.94]].forEach(([x, z]) => box(x, 0.355, z, 0.04, 0.71, 0.04, solid([60, 60, 62])));
    box(1.8, 0.76, -1.45, 0.32, 0.02, 0.42, solid([72, 74, 80]));
    box(1.25, 0.45, -1.5, 0.46, 0.07, 0.46, solid([44, 44, 50]));
    box(1.02, 0.8, -1.5, 0.05, 0.6, 0.46, solid([40, 40, 46]));
    // 盆栽
    box(-1.82, 0.17, -0.35, 0.3, 0.34, 0.3, solid([168, 92, 60]));
    box(-1.82, 0.7, -0.35, 0.55, 0.7, 0.55, ([x, y, z]) => { const h = hash(x * 20, y * 20, z * 20); return [40 + h * 40, 90 + h * 60, 40 + h * 30]; });
    // 天花板（顯示時會切掉，跟真的掃描一樣）
    face([X0, H, Z0], [X1 - X0, 0, 0], [0, 0, Z1 - Z0], () => [226, 224, 218], 0.95);
    return { pos: new Float32Array(pos), rgba: new Uint8Array(rgba), idx: new Uint32Array(idx) };
  }
  let cache = null;
  return {
    mesh: () => (cache || (cache = build())),
    start: { x: 1.2, y: 1.4, z: -0.5, yaw: Math.PI },
  };
})();

// 網頁試用：示範房間逐步顯現（iPhone App 一律用相機掃真正的房間）
function DemoScan(id) {
  setTab('rooms');
  const r = S.rooms.find(x => x.id === id), demo = window.DEMO_ROOM;
  html(`
    <div class="step-dots"><i class="on"></i><i></i><i></i></div>
    <div class="view3d" id="v3"><div class="scanline"></div><div class="tag">三維雷達掃描中</div><div class="tag2" id="lbl"></div></div>
    <div class="meter"><i id="bar"></i></div>
    <p class="hint" id="hint">網頁試用：顯示一間示範臥室。iPhone 會用相機掃你真正的房間。</p>
    <button class="btn" id="done" disabled>完成掃描</button>
  `);
  const v = RoomView($('#v3')); cleanup.push(v.stop);
  v.setMesh(MeshGeo.prepare(demo.mesh(), demo.start), { reveal: 7000 }); v.setMe(demo.start);
  const t0 = Date.now();
  const tick = setInterval(() => {
    const k = Math.min(1, (Date.now() - t0) / 7500);
    $('#bar').style.width = k * 100 + '%';
    $('#lbl').textContent = `光達網格 ${Math.round(k * 74)}K 面`;
    if (Math.random() < 0.3) Sound.woodfish();
    if (k >= 1) { $('#done').disabled = false; $('#hint').textContent = '煞氣讀數已足夠，可以完成掃描'; clearInterval(tick); }
  }, 500);
  cleanup.push(() => clearInterval(tick));
  $('#done').onclick = async () => {
    $('#done').disabled = true;
    await buildRoom(r, { kind: 'demo', start: demo.start }, 0); save();
    Sound.bowl(174, 0.4); buzz([200, 100, 200]);
    go(ScanResult, id);
  };
}

// 網頁試用的方向鍵：▲ 前進、▼ 後退、◀▶ 轉身
function simPad(where, still) {
  if (still) { const n = document.createElement('p'); n.className = 'sim-note'; n.textContent = '網頁試用：不按方向鍵就算靜止；按了就算晃動'; where.replaceChildren(n); }
  const d = document.createElement('div');
  d.innerHTML = `<div class="dpad"><button class="u" data-d="u" aria-label="前進">▲</button><button class="l" data-d="l" aria-label="左轉">↺</button><button class="d" data-d="d" aria-label="後退">▼</button><button class="r" data-d="r" aria-label="右轉">↻</button></div>
    <div class="sim-note">網頁試用：用方向鍵走動。iPhone 上直接拿著手機在房間裡走。</div>`;
  where.appendChild(d);
  let hold;
  d.querySelectorAll('button').forEach(b => {
    const start = e => { e.preventDefault(); Tracker.simMove(b.dataset.d); clearInterval(hold); hold = setInterval(() => Tracker.simMove(b.dataset.d), 220); };
    const end = () => clearInterval(hold);
    b.addEventListener('pointerdown', start); b.addEventListener('pointerup', end); b.addEventListener('pointerleave', end);
  });
  const keys = { ArrowUp: 'u', ArrowDown: 'd', ArrowLeft: 'l', ArrowRight: 'r' };
  const kd = e => { if (e.key in keys) { e.preventDefault(); Tracker.simMove(keys[e.key]); } };
  addEventListener('keydown', kd); cleanup.push(() => { removeEventListener('keydown', kd); clearInterval(hold); });
}

window.WEB_TRIAL = { scan: DemoScan, pad: simPad, mesh: () => DEMO_ROOM.mesh() };
