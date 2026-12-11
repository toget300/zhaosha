// 3D 房間：顯示 iPhone 光達掃出來、帶真實顏色的房間網格（沒有光達時是彩色點雲），標出你和煞點
// 座標與 ARKit 相同：x 右、y 上、z 朝向掃描起點的後方
const MeshGeo = (() => {
  // ZSM1：'ZSM1' | 頂點數 u32 | 索引數 u32 | 座標 f32×3n | 顏色 rgba u8×4n | 索引 u32×m
  function parse(buf) {
    const dv = new DataView(buf);
    if (String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3)) !== 'ZSM1') throw new Error('bad mesh');
    const nv = dv.getUint32(4, true), ni = dv.getUint32(8, true);
    return { pos: new Float32Array(buf, 12, nv * 3), rgba: new Uint8Array(buf, 12 + nv * 12, nv * 4), idx: ni ? new Uint32Array(buf, 12 + nv * 16, ni) : null };
  }
  const pct = (a, q) => a[Math.min(a.length - 1, Math.max(0, Math.floor(a.length * q)))];
  // 整理：找地板高度、切掉天花板（變成娃娃屋視角）、統一三角形朝向、依離起點距離排序（雷達波顯現用）
  function prepare(m, origin) {
    const P = m.pos, nv = P.length / 3, step = Math.max(1, Math.floor(nv / 30000));
    const ys = [], xs = [], zs = [];
    for (let i = 0; i < nv; i += step) { ys.push(P[i * 3 + 1]); xs.push(P[i * 3]); zs.push(P[i * 3 + 2]); }
    [ys, xs, zs].forEach(a => a.sort((p, q) => p - q));
    const fy = pct(ys, 0.02), top = fy + 2.15;
    const bounds = { x0: pct(xs, 0.01), x1: pct(xs, 0.99), z0: pct(zs, 0.01), z1: pct(zs, 0.99) };
    const ox = origin ? origin.x : (bounds.x0 + bounds.x1) / 2, oz = origin ? origin.z : (bounds.z0 + bounds.z1) / 2;
    let pos = P, col, idx = null, maxD = 0;
    if (m.idx) {
      col = new Uint8Array(nv * 3);
      for (let i = 0; i < nv; i++) { col[i * 3] = m.rgba[i * 4]; col[i * 3 + 1] = m.rgba[i * 4 + 1]; col[i * 3 + 2] = m.rgba[i * 4 + 2]; }
      const I = m.idx, nt = I.length / 3, keep = new Uint32Array(nt), d = new Float32Array(nt);
      let k = 0, vote = 0;
      for (let t = 0; t < nt; t++) {
        const a = I[t * 3], b = I[t * 3 + 1], c = I[t * 3 + 2];
        const ya = P[a * 3 + 1], yb = P[b * 3 + 1], yc = P[c * 3 + 1];
        if (ya > top || yb > top || yc > top) continue;
        if (ya < fy + 0.1 && yb < fy + 0.1 && yc < fy + 0.1) {
          const ux = P[b * 3] - P[a * 3], uz = P[b * 3 + 2] - P[a * 3 + 2], vx = P[c * 3] - P[a * 3], vz = P[c * 3 + 2] - P[a * 3 + 2];
          vote += Math.sign(uz * vx - ux * vz);
        }
        const cx = (P[a * 3] + P[b * 3] + P[c * 3]) / 3, cz = (P[a * 3 + 2] + P[b * 3 + 2] + P[c * 3 + 2]) / 3;
        d[t] = Math.hypot(cx - ox, cz - oz); keep[k++] = t; if (d[t] > maxD) maxD = d[t];
      }
      const ids = keep.subarray(0, k).sort((p, q) => d[p] - d[q]);
      const flip = vote < 0;
      idx = new Uint32Array(k * 3);
      for (let j = 0; j < k; j++) {
        const t = ids[j];
        idx[j * 3] = I[t * 3]; idx[j * 3 + 1] = I[t * 3 + (flip ? 2 : 1)]; idx[j * 3 + 2] = I[t * 3 + (flip ? 1 : 2)];
      }
    } else {
      const ids = [], d = new Float32Array(nv);
      for (let i = 0; i < nv; i++) { if (P[i * 3 + 1] > top) continue; d[i] = Math.hypot(P[i * 3] - ox, P[i * 3 + 2] - oz); ids.push(i); if (d[i] > maxD) maxD = d[i]; }
      ids.sort((p, q) => d[p] - d[q]);
      pos = new Float32Array(ids.length * 3); col = new Uint8Array(ids.length * 3);
      ids.forEach((i, j) => { for (let c = 0; c < 3; c++) { pos[j * 3 + c] = P[i * 3 + c]; col[j * 3 + c] = m.rgba[i * 4 + c]; } });
    }
    return { pos, col, idx, fy, bounds, maxD, origin: { x: ox, z: oz }, points: !m.idx };
  }
  // 找出房內走得到的空地（20 公分一格）：有地板、0.25～1.9 公尺高之間沒有東西、從起點走得過去
  function analyse(g, start) {
    const C = 0.2, b = g.bounds, nx = Math.ceil((b.x1 - b.x0) / C) + 1, nz = Math.ceil((b.z1 - b.z0) / C) + 1;
    const floor = new Uint8Array(nx * nz), obst = new Uint16Array(nx * nz), P = g.pos, n = P.length / 3;
    for (let i = 0; i < n; i++) {
      const ix = Math.floor((P[i * 3] - b.x0) / C), iz = Math.floor((P[i * 3 + 2] - b.z0) / C);
      if (ix < 0 || iz < 0 || ix >= nx || iz >= nz) continue;
      const h = P[i * 3 + 1] - g.fy, c = iz * nx + ix;
      if (h < 0.12) floor[c] = 1; else if (h > 0.25 && h < 1.9 && obst[c] < 60000) obst[c]++;
    }
    const free = c => obst[c] < 2 && (floor[c] || g.points);
    const sx = Math.max(0, Math.min(nx - 1, Math.floor((start.x - b.x0) / C))), sz = Math.max(0, Math.min(nz - 1, Math.floor((start.z - b.z0) / C)));
    const reach = new Uint8Array(nx * nz), q = [];
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      const x = sx + dx, z = sz + dz; if (x >= 0 && z >= 0 && x < nx && z < nz) { reach[z * nx + x] = 1; q.push(z * nx + x); }
    }
    while (q.length) {
      const c = q.pop(), x = c % nx, z = (c / nx) | 0;
      [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([dx, dz]) => {
        const X = x + dx, Z = z + dz, k = Z * nx + X;
        if (X >= 0 && Z >= 0 && X < nx && Z < nz && !reach[k] && free(k)) { reach[k] = 1; q.push(k); }
      });
    }
    const cells = [], core = [];
    for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) {
      if (!reach[z * nx + x]) continue;
      const p = [+(b.x0 + (x + 0.5) * C).toFixed(2), +(b.z0 + (z + 0.5) * C).toFixed(2)];
      cells.push(p);
      let ok = true;
      for (let dz = -2; dz <= 2 && ok; dz++) for (let dx = -2; dx <= 2 && ok; dx++) {
        const X = x + dx, Z = z + dz; if (X < 0 || Z < 0 || X >= nx || Z >= nz || !reach[Z * nx + X]) ok = false;
      }
      if (ok) core.push(p);
    }
    return core.length >= 8 ? core : cells;
  }
  // 空地上隨機一點，離 avoid 至少 minD；不夠遠就挑最遠的
  function freePoint(free, avoid, minD = 1.5) {
    if (!free || !free.length) return { x: avoid.x + 1.5, z: avoid.z };
    const ok = free.filter(([x, z]) => Math.hypot(x - avoid.x, z - avoid.z) >= minD);
    const pick = ok.length ? ok[Math.floor(Math.random() * ok.length)]
      : free.reduce((a, p) => Math.hypot(p[0] - avoid.x, p[1] - avoid.z) > Math.hypot(a[0] - avoid.x, a[1] - avoid.z) ? p : a);
    return { x: pick[0], z: pick[1] };
  }
  return { parse, prepare, analyse, freePoint };
})();

function RoomView(host) {
  const T = THREE;
  const W = () => host.clientWidth, Hh = () => host.clientHeight;
  const renderer = new T.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(2, devicePixelRatio || 1));
  renderer.setSize(W(), Hh());
  host.appendChild(renderer.domElement);
  const scene = new T.Scene();
  scene.fog = new T.FogExp2(0x0c0907, 0.02);
  const cam = new T.PerspectiveCamera(50, W() / Hh(), 0.05, 100);
  const GOLD = 0xd9b25f, JADE = 0x5fa38a, RED = 0xc0392b;
  const roomG = new T.Group(); scene.add(roomG);
  let fy = 0, center = new T.Vector3(0, 1, -2), radius = 7, yaw = 0.6, pitch = 0.8, dragging = null, auto = true, mode = 'orbit', raf;
  let me = null, hot = null, hotVis = 0, omenUntil = 0, revealStart = 0, revealDur = 0;

  const tex = draw => { const cv = document.createElement('canvas'); cv.width = cv.height = 128; draw(cv.getContext('2d')); return new T.CanvasTexture(cv); };
  const radial = c => tex(g => { const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64); gr.addColorStop(0, c); gr.addColorStop(0.3, c + '88'); gr.addColorStop(1, c + '00'); g.fillStyle = gr; g.fillRect(0, 0, 128, 128); });
  const label = (s, color = '#f3d98f', size = 44) => {
    const cv = document.createElement('canvas'); cv.width = 256; cv.height = 96; const g = cv.getContext('2d');
    g.font = `bold ${size}px "PingFang TC","Microsoft JhengHei",serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.shadowColor = '#000'; g.shadowBlur = 8; g.fillStyle = color; g.fillText(s, 128, 50);
    const sp = new T.Sprite(new T.SpriteMaterial({ map: new T.CanvasTexture(cv), transparent: true, depthTest: false }));
    sp.scale.set(0.8, 0.3, 1); return sp;
  };

  // 煞
  const hotG = new T.Group(); hotG.visible = false; scene.add(hotG);
  const glow = new T.Sprite(new T.SpriteMaterial({ map: radial('#ff5a46'), transparent: true, depthWrite: false, blending: T.AdditiveBlending }));
  glow.scale.set(1.4, 1.4, 1); glow.position.y = 1.0; hotG.add(glow);
  const pillar = new T.Mesh(new T.CylinderGeometry(0.22, 0.35, 2.4, 24, 1, true),
    new T.MeshBasicMaterial({ color: RED, transparent: true, opacity: 0.25, side: T.DoubleSide, depthWrite: false, blending: T.AdditiveBlending }));
  pillar.position.y = 1.2; hotG.add(pillar);
  const ring = new T.Mesh(new T.RingGeometry(0.4, 0.5, 48), new T.MeshBasicMaterial({ color: 0xff8a7a, transparent: true, side: T.DoubleSide }));
  ring.rotation.x = -Math.PI / 2; ring.position.y = 0.02; hotG.add(ring);
  const hotLabel = label('煞', '#ffd6cf', 72); hotLabel.scale.set(0.9, 0.34, 1); hotLabel.position.y = 2.7; hotG.add(hotLabel);
  const blobG = new T.Group(); scene.add(blobG);
  // 自己（綠色光點＋朝向箭頭）
  const meG = new T.Group(); meG.visible = false; scene.add(meG);
  const cone = new T.Mesh(new T.ConeGeometry(0.13, 0.4, 16), new T.MeshBasicMaterial({ color: 0x9fe0c6 }));
  cone.rotation.x = Math.PI / 2; cone.position.y = 1.1; meG.add(cone);
  const meRing = new T.Mesh(new T.RingGeometry(0.22, 0.28, 40), new T.MeshBasicMaterial({ color: JADE, transparent: true, opacity: 0.8, side: T.DoubleSide }));
  meRing.rotation.x = -Math.PI / 2; meRing.position.y = 0.02; meG.add(meRing);
  const meLight = new T.Sprite(new T.SpriteMaterial({ map: radial('#9fe0c6'), transparent: true, depthWrite: false, blending: T.AdditiveBlending }));
  meLight.scale.set(0.9, 0.9, 1); meLight.position.y = 1.1; meG.add(meLight);
  // 羅盤指針
  const arrow = new T.ArrowHelper(new T.Vector3(0, 0, -1), new T.Vector3(), 1.5, 0xff6e5a, 0.4, 0.25); arrow.visible = false; scene.add(arrow);
  let grid = null;

  let roomObj = null, revealN = 0, sweep = null, sweepMax = 0;
  function setMesh(g, opt = {}) {
    if (roomObj) { roomG.remove(roomObj); roomObj.geometry.dispose(); }
    fy = g.fy;
    const geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.BufferAttribute(g.pos, 3));
    geo.setAttribute('color', new T.BufferAttribute(g.col, 3, true));
    if (g.idx) {
      geo.setIndex(new T.BufferAttribute(g.idx, 1));
      roomObj = new T.Mesh(geo, new T.MeshBasicMaterial({ vertexColors: true, side: T.FrontSide }));
      revealN = g.idx.length;
    } else {
      roomObj = new T.Points(geo, new T.PointsMaterial({ vertexColors: true, size: 0.03 }));
      revealN = g.pos.length / 3;
    }
    roomG.add(roomObj);
    const b = g.bounds, size = Math.ceil(Math.max(b.x1 - b.x0, b.z1 - b.z0) + 2);
    if (grid) scene.remove(grid);
    grid = new T.GridHelper(size, size * 2, 0x4a3520, 0x2a1f14); grid.position.set((b.x0 + b.x1) / 2, fy - 0.01, (b.z0 + b.z1) / 2); scene.add(grid);
    center.set((b.x0 + b.x1) / 2, fy + 0.6, (b.z0 + b.z1) / 2);
    radius = Math.max(4.5, Math.max(b.x1 - b.x0, b.z1 - b.z0) * 1.45);
    meG.position.y = fy;
    if (hot) hotG.position.set(hot.x, fy, hot.z);
    if (opt.reveal) {
      revealStart = performance.now(); revealDur = opt.reveal; geo.setDrawRange(0, 0);
      if (!sweep) {
        sweep = new T.Mesh(new T.RingGeometry(0.95, 1, 96), new T.MeshBasicMaterial({ color: 0xffd27a, transparent: true, side: T.DoubleSide, depthWrite: false, blending: T.AdditiveBlending }));
        sweep.rotation.x = -Math.PI / 2; scene.add(sweep);
      }
      sweep.visible = true; sweep.position.set(g.origin.x, fy + 0.02, g.origin.z); sweepMax = g.maxD;
    }
  }
  // show=true 一直看得到；false 時越靠近越顯形（由 setProximity 控制）
  function setHot(p, show = true) {
    hot = p; hotG.visible = !!p; hotVis = show ? 1 : 0;
    if (p) hotG.position.set(p.x, fy, p.z);
  }
  function setBlobs(list) {
    blobG.clear();
    (list || []).forEach(b => {
      const s = new T.Sprite(new T.SpriteMaterial({ map: radial('#c0392b'), transparent: true, opacity: 0.3 + b.s * 0.4, depthWrite: false, blending: T.AdditiveBlending }));
      s.position.set(b.x, fy + 1, b.z); s.scale.set(b.r * 1.6, b.r * 1.6, 1); blobG.add(s);
    });
  }
  function setMe(p) {
    me = p; meG.visible = !!p;
    if (p) { meG.position.set(p.x, fy, p.z); meG.rotation.y = p.yaw; }
  }
  function setProximity(lv) { hotVis = Math.max(0, (lv - 0.55) / 0.45); scene.fog.color.setRGB(0.05 + lv * 0.25, 0.035, 0.03); }
  function omen(ms) { omenUntil = performance.now() + ms; }
  function setMode(m) { mode = m; auto = m === 'orbit'; }

  const el = renderer.domElement; el.style.touchAction = 'none';
  el.addEventListener('pointerdown', e => { if (mode !== 'orbit') return; dragging = [e.clientX, e.clientY, yaw, pitch]; auto = false; });
  const up = () => { dragging = null; }; addEventListener('pointerup', up);
  el.addEventListener('pointermove', e => {
    if (!dragging) return;
    yaw = dragging[2] - (e.clientX - dragging[0]) * 0.01;
    pitch = Math.max(0.15, Math.min(1.4, dragging[3] + (e.clientY - dragging[1]) * 0.01));
  });
  const t0 = performance.now(), camPos = new T.Vector3(), camLook = new T.Vector3();
  let first = true;
  function frame(now) {
    const t = (now - t0) / 1000;
    if (revealDur && roomObj) {
      const k = Math.min(1, (now - revealStart) / revealDur), e = 1 - Math.pow(1 - k, 2);
      let n = Math.floor(revealN * e); if (roomObj.isMesh) n -= n % 3;
      roomObj.geometry.setDrawRange(0, n);
      const r = Math.max(0.01, sweepMax * Math.sqrt(e)); sweep.scale.set(r, r, 1); sweep.material.opacity = 1 - k * 0.6;
      if (k >= 1) { revealDur = 0; roomObj.geometry.setDrawRange(0, Infinity); sweep.visible = false; }
    }
    let tp, tl;
    if (mode === 'orbit' || !me) {
      if (auto) yaw += 0.003;
      tp = new T.Vector3(center.x + Math.sin(yaw) * Math.cos(pitch) * radius, center.y + Math.sin(pitch) * radius, center.z + Math.cos(yaw) * Math.cos(pitch) * radius);
      tl = center.clone();
    } else {
      const fx = Math.sin(me.yaw), fz = Math.cos(me.yaw);
      if (mode === 'chase') { tp = new T.Vector3(me.x - fx * 2.6, fy + 2.6, me.z - fz * 2.6); tl = new T.Vector3(me.x + fx * 1.2, fy + 0.6, me.z + fz * 1.2); }
      else { tp = new T.Vector3(me.x, fy + 1.45, me.z); tl = new T.Vector3(me.x + fx, fy + 1.25, me.z + fz); }
    }
    if (mode === 'orbit' || first) { camPos.copy(tp); camLook.copy(tl); first = false; } else { camPos.lerp(tp, 0.15); camLook.lerp(tl, 0.15); }
    cam.position.copy(camPos); cam.lookAt(camLook);
    cone.visible = mode !== 'first';
    const pl = (Math.sin(t * 3) + 1) / 2;
    if (hot) {
      const v = Math.max(hotVis, 0);
      glow.material.opacity = v; pillar.material.opacity = (0.12 + pl * 0.15) * v; ring.material.opacity = v; hotLabel.material.opacity = v;
      glow.scale.set(1.2 + pl * 0.6, 1.2 + pl * 0.6, 1); ring.scale.set(1 + pl * 0.4, 1 + pl * 0.4, 1);
      hotLabel.position.y = 2.7 + Math.sin(t * 2) * 0.08;
    }
    meRing.scale.set(1 + pl * 0.3, 1 + pl * 0.3, 1);
    if (me && hot && now < omenUntil) {
      const dir = new T.Vector3(hot.x - me.x, 0, hot.z - me.z), d = dir.length();
      arrow.visible = d > 0.3; arrow.position.set(me.x, fy + 0.15, me.z); arrow.setDirection(dir.normalize()); arrow.setLength(Math.min(2, d), 0.4, 0.25);
    } else arrow.visible = false;
    if (renderer.domElement.width !== Math.floor(W() * renderer.getPixelRatio())) { renderer.setSize(W(), Hh()); cam.aspect = W() / Hh(); cam.updateProjectionMatrix(); }
    renderer.render(scene, cam);
    raf = requestAnimationFrame(frame);
  }
  raf = requestAnimationFrame(frame);
  return {
    setMesh, setHot, setBlobs, setMe, setProximity, omen, setMode,
    get floorY() { return fy; },
    stop() { cancelAnimationFrame(raf); removeEventListener('pointerup', up); renderer.dispose(); renderer.domElement.remove(); },
  };
}
