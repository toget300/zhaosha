// 找煞
const $ = s => document.querySelector(s);
const view = $('#view');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const KEY = 'zhaosha.v2';
const PLANS = {
  free: { name: '免費',     rooms: 1,        hunts: 3 },        // hunts：每月可做幾場除靈
  full: { name: '無限方案', rooms: Infinity, hunts: Infinity },
};
const BAGUA = [['坎', '北'], ['艮', '東北'], ['震', '東'], ['巽', '東南'], ['離', '南'], ['坤', '西南'], ['兌', '西'], ['乾', '西北']];
const TRIGRAM = ['☵', '☶', '☳', '☴', '☲', '☷', '☱', '☰'];
const MIN_QIAN = 38;           // 三兩八錢以上才夠重
const ARRIVE = 0.8, OMEN_SEC = 90, STILL_SEC = 30, SCAN_SEC = 30;

let S;
function load() {
  const d = { rooms: [], people: [], active: null, remind: true, seenIntro: false, remindAsked: false, quota: null };
  try {
    const s = JSON.parse(localStorage.getItem(KEY));
    if (!s || typeof s !== 'object' || Array.isArray(s)) return d;
    const rooms = Array.isArray(s.rooms) ? s.rooms.filter(r => r && typeof r === 'object' && typeof r.id === 'string') : [];
    rooms.forEach(r => {
      r.name = String(r.name || '房間'); r.charged = r.charged === true;
      const okRoom = r.scanned && Array.isArray(r.free) && r.free.length && r.start && Number.isFinite(r.start.x);
      if (!okRoom) { r.scanned = false; r.hot = null; if (r.status !== 'clean') r.status = 'new'; }
      if (r.hot && !(Number.isFinite(r.hot.x) && Number.isFinite(r.hot.z))) { r.hot = null; r.status = 'new'; }
      if (r.hot && !r.hotGua) { r.hotGua = '坎'; r.hotDir = '北'; }
    });
    const people = Array.isArray(s.people) ? s.people.filter(x => x && typeof x === 'object' && Number.isFinite(x.qian) && x.id) : [];
    const quota = s.quota && typeof s.quota.m === 'string' && Number.isInteger(s.quota.n) && s.quota.n >= 0 ? { m: s.quota.m, n: s.quota.n } : null;
    return { ...d, ...s, quota, rooms, people, active: people.some(x => x.id === s.active) ? s.active : null, remind: s.remind !== false };
  } catch { return d; }
}
const save = () => localStorage.setItem(KEY, JSON.stringify(S));
const plan = () => PLANS[Billing.plan()];
const person = () => S.people.find(p => p.id === S.active);
const uid = () => Math.random().toString(36).slice(2, 9);
const fmtDate = d => `${d.getMonth() + 1}/${d.getDate()}`;
const WEEK = '日一二三四五六';

// ───────── 免費版每月除靈次數 ─────────
// 對位成功、真正開始尋煞才算一場；同一場失敗再追、中斷後回來、重新掃描都不重複算，鎮煞成功才結束這一場
const month = () => ymd(new Date()).slice(0, 7);
const huntsLeft = () => Math.max(0, plan().hunts - (S.quota && S.quota.m === month() ? S.quota.n : 0));
const canHunt = r => r.charged || huntsLeft() > 0;
function charge(r) {
  if (r.charged || plan().hunts === Infinity) return;
  S.quota = { m: month(), n: (S.quota && S.quota.m === month() ? S.quota.n : 0) + 1 };
  r.charged = true; save();
}
const outOfHunts = () => `本月 ${PLANS.free.hunts} 場免費除靈已用完，下個月 1 日重新計算；訂閱後不限次數`;
const leftText = () => huntsLeft() ? `本月還可除靈 ${huntsLeft()} 場` : '本月免費除靈已用完';

// 八卦方位：從 from 看 to 的方向，以掃描起點的朝向＋當時指北換算
function guaOf(r, from, to) {
  const a = Math.atan2(to.x - from.x, to.z - from.z), rel = ((r.start && r.start.yaw) ?? Math.PI) - a;
  const deg = ((((r.north ?? 0) + rel * 180 / Math.PI) % 360) + 360) % 360;
  return BAGUA[Math.round(deg / 45) % 8];
}

S = load();
let cleanup = [];
const HUNT_FLOW = new Set();
function go(render, ...args) {
  cleanup.forEach(f => f()); cleanup = [];
  if (!HUNT_FLOW.has(render)) Tracker.stop();
  Sound.stopDrone();
  view.innerHTML = ''; view.scrollTop = 0;
  render(...args);
}
document.querySelectorAll('.tabs button').forEach(b => b.onclick = () => {
  document.querySelectorAll('.tabs button').forEach(x => x.classList.toggle('on', x === b));
  go({ rooms: Rooms, calendar: Calendar, exorcist: Exorcist, plans: Plans }[b.dataset.tab]);
});
function setTab(t) { document.querySelectorAll('.tabs button').forEach(x => x.classList.toggle('on', x.dataset.tab === t)); }
function html(s) { const d = document.createElement('div'); d.className = 'fade-in'; d.innerHTML = s; view.appendChild(d); return d; }
function modal(inner, onMount) {
  $('#modalCard').innerHTML = inner; $('#modal').classList.remove('hidden');
  onMount && onMount($('#modalCard'));
}
const closeModal = () => $('#modal').classList.add('hidden');

// ───────── 房間 ─────────
function Rooms() {
  setTab('rooms');
  const next = upcoming(1)[0];
  html(`
    <div class="card paper">
      <div class="row"><div><b>下一個陰氣最重時</b><br>
      <span style="font-size:22px">${fmtDate(next.date)}（${WEEK[next.date.getDay()]}）${next.hour.name}</span><br>
      <span style="font-size:13px">${next.why.join('・')}｜農曆${Lunar.lunarText(next.lunar)}</span></div>
      <div style="flex:none;font-size:40px;color:#a01d12">☾</div></div>
    </div>
    <h2>房間</h2>
    <div id="roomList"></div>
    <button class="btn ghost" id="addRoom">＋ 新增房間</button>
    ${Billing.plan() === 'free' ? `<p class="dim">免費版：一間房間（綁定這支手機，不能刪除更換）、每月 ${PLANS.free.hunts} 場除靈，${leftText()}。訂閱後房間和次數都不限。</p>` : ''}
  `);
  const list = $('#roomList');
  if (!S.rooms.length) list.innerHTML = `<div class="card"><p>尚未設定房間。<br>先新增一間，用雷達掃過整個房間，找出陰氣最重的地方。</p></div>`;
  S.rooms.forEach((r, i) => {
    const locked = i >= plan().rooms;
    const st = r.status === 'clean' ? ['ok', '淨', `已淨化 ${r.cleanAt ? fmtDate(new Date(r.cleanAt)) : ''}`]
      : r.hot ? ['bad', '煞', `陰氣聚於${r.hotDir}方，待除靈`] : ['', '？', '尚未掃描'];
    const el = document.createElement('div');
    el.className = 'card room';
    el.innerHTML = `<div class="rune ${st[0]}">${st[1]}</div><div class="meta"><b>${esc(r.name)}</b><div class="dim">${st[2]}</div></div>${locked ? '<span class="lock">需訂閱</span>' : '<span style="color:var(--gold)">›</span>'}`;
    el.onclick = () => locked ? go(Plans, '免費版只能使用第一間房間；訂閱後房間不限') : go(Room, r.id);
    list.appendChild(el);
  });
  $('#addRoom').onclick = () => {
    if (S.rooms.length >= plan().rooms) return go(Plans, '免費版只有一間房間；訂閱後房間不限');
    modal(`<h2>新增房間</h2><label class="f">房間名稱</label><input id="rn" placeholder="例如：主臥室" maxlength="10">
      <button class="btn" id="ok">設立</button><button class="btn ghost" id="cc">取消</button>`, m => {
      m.querySelector('#cc').onclick = closeModal;
      m.querySelector('#ok').onclick = () => {
        const name = m.querySelector('#rn').value.trim() || `房間${S.rooms.length + 1}`;
        const r = { id: uid(), name, status: 'new' }; S.rooms.push(r); save(); closeModal(); go(Room, r.id);
      };
    });
  };
}

function Room(id) {
  setTab('rooms');
  const r = S.rooms.find(x => x.id === id);
  const p = person();
  html(`
    <h2>${esc(r.name)}</h2>
    ${r.scanned ? `<div class="view3d" id="v3"><div class="tag">${r.hot ? `陰氣聚於 ${r.hotGua}位・${r.hotDir}方` : '此室已淨'}</div><div class="tag2">拖曳可旋轉</div></div>`
      : '<div class="radar-wrap"><canvas class="radar" id="cv"></canvas><div class="radar-label">尚未掃描</div></div>'}
    <div id="act"></div>
    <button class="btn ghost" id="back">‹ 返回房間列表</button>
  `);
  if (r.scanned) show3d(r);
  else { const rd = Radar($('#cv')); cleanup.push(rd.stop); rd.set({ mode: 'idle' }); }
  const act = $('#act');
  if (!r.hot) {
    act.innerHTML = `<p class="dim">${r.status === 'clean' ? '陰氣會隨時節回聚，陰氣曆提醒的日子再來巡一次。' : '第一步：用 3D 雷達掃過整個房間，找出陰氣最重的位置。'}</p>
      <button class="btn" id="scan">${r.status === 'clean' ? '重新巡查' : '開始雷達掃描'}</button>`;
    $('#scan').onclick = () => go(ScanIntro, r.id);
  } else if (!p || p.qian < MIN_QIAN) {
    act.innerHTML = `<p>需要一位命格夠重的除靈者，才能壓得住這裡的陰氣。</p><button class="btn" id="ex">設定除靈者</button>`;
    $('#ex').onclick = () => go(Exorcist, r.id);
  } else {
    act.innerHTML = `<div class="card"><div class="row"><div>除靈者　<b>${esc(p.name)}</b><div class="dim">命重 ${Lunar.weightText(p.qian)}</div></div><div style="flex:none;color:var(--gold2);font-size:26px">☯</div></div></div>
      ${plan().hunts === Infinity ? '' : `<p class="dim">${r.charged ? '這一場還沒結束，繼續不會多算次數' : leftText()}</p>`}
      <button class="btn red" id="hunt">${r.charged ? '繼續除靈' : '開始除靈'}</button><button class="btn ghost" id="rescan">重新掃描</button>`;
    $('#hunt').onclick = () => go(Attune, r.id);
    $('#rescan').onclick = () => go(ScanIntro, r.id);
  }
  $('#back').onclick = () => go(Rooms);
  // 免費版的那一間房不能刪（避免刪了再建來換房間），但可以清掉掃描資料重來
  const bound = Billing.plan() === 'free' && S.rooms[0].id === r.id;
  if (!bound || r.scanned) {
    const del = document.createElement('button'); del.className = 'btn ghost'; del.id = 'del'; del.textContent = bound ? '清除掃描資料' : '刪除這間房間';
    const note = bound ? '房間的 3D 掃描、煞點和淨化紀錄會從手機刪除，房間名稱會保留。' : '房間的 3D 掃描和除靈紀錄會從手機刪除，無法復原。';
    del.onclick = () => modal(`<h2>${bound ? `清除「${esc(r.name)}」的掃描資料？` : `刪除「${esc(r.name)}」？`}</h2><p>${note}</p><button class="btn red" id="y">${bound ? '清除' : '刪除'}</button><button class="btn ghost" id="n">取消</button>`, m => {
      m.querySelector('#n').onclick = closeModal;
      m.querySelector('#y').onclick = () => {
        const i = S.rooms.indexOf(r);
        if (bound) S.rooms[i] = { id: r.id, name: r.name, status: 'new', charged: r.charged }; else S.rooms.splice(i, 1);
        save(); try { RS()?.deleteRoom({ id: r.id }); } catch {} MeshStore.drop(r.id); closeModal();
        bound ? go(Room, r.id) : go(Rooms);
      };
    });
    view.appendChild(del);
  }
}

// ───────── 雷達 ─────────
function Radar(cv) {
  const ctx = cv.getContext('2d');
  let st = { mode: 'idle' }, raf, t0 = performance.now();
  function size() { const r = cv.getBoundingClientRect(), d = devicePixelRatio || 1; cv.width = r.width * d; cv.height = r.height * d; }
  size();
  function draw(now) {
    const W = cv.width, H = cv.height, cx = W / 2, cy = H / 2, R = W * 0.44, t = (now - t0) / 1000;
    ctx.clearRect(0, 0, W, H);
    // 底盤
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, R);
    g.addColorStop(0, '#1d2a1e'); g.addColorStop(1, '#0b0d08');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, R, 0, 7); ctx.fill();
    ctx.strokeStyle = '#d9b25f55'; ctx.lineWidth = W / 300;
    for (let i = 1; i <= 4; i++) { ctx.beginPath(); ctx.arc(cx, cy, (R * i) / 4, 0, 7); ctx.stroke(); }
    for (let i = 0; i < 8; i++) { const a = (i * Math.PI) / 4; ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.sin(a) * R, cy - Math.cos(a) * R); ctx.stroke(); }
    // 八卦環
    ctx.lineWidth = W / 120; ctx.strokeStyle = '#d9b25f'; ctx.beginPath(); ctx.arc(cx, cy, R + W * 0.02, 0, 7); ctx.stroke();
    ctx.fillStyle = '#f3d98f'; ctx.font = `${W * 0.045}px serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const rot = ((st.doorHeading || 0) * Math.PI) / 180;
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4 - rot;
      ctx.fillText(TRIGRAM[i], cx + Math.sin(a) * (R + W * 0.045), cy - Math.cos(a) * (R + W * 0.045));
    }
    // 世界座標 → 畫面（門口在下方，往房內為上）
    const span = st.span || 6, sc = (R * 1.7) / span;
    const ox = st.origin ? st.origin.x : 0, oy = st.origin ? st.origin.y : 0;
    const P = p => [cx + (p.x - ox) * sc, cy - (p.y - oy) * sc];
    ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, R, 0, 7); ctx.clip();
    if (st.mode === 'scan' || st.mode === 'map') {
      const room = st.room;
      if (room && room.blobs) room.blobs.forEach(b => {
        const [x, y] = P(b), rr = b.r * sc * (st.mode === 'map' ? 1 : Math.min(1, t / 3));
        const hg = ctx.createRadialGradient(x, y, 0, x, y, rr);
        hg.addColorStop(0, `rgba(192,57,43,${0.25 + b.s * 0.5})`); hg.addColorStop(1, 'rgba(192,57,43,0)');
        ctx.fillStyle = hg; ctx.beginPath(); ctx.arc(x, y, rr, 0, 7); ctx.fill();
      });
      const path = st.path || (room && room.path) || [];
      ctx.strokeStyle = '#5fa38aaa'; ctx.lineWidth = W / 200; ctx.setLineDash([W / 100, W / 120]); ctx.beginPath();
      path.forEach((p, i) => { const [x, y] = P(p); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }); ctx.stroke(); ctx.setLineDash([]);
      // 門
      const [dx, dy] = P({ x: 0, y: 0 }); ctx.fillStyle = '#d9b25f'; ctx.fillRect(dx - W * 0.03, dy - 2, W * 0.06, W * 0.012);
      ctx.font = `${W * 0.032}px serif`; ctx.fillText('門', dx, dy + W * 0.03);
      if (st.mode === 'map' && room && room.hot) {
        const [hx, hy] = P(room.hot), pulse = (Math.sin(t * 3) + 1) / 2;
        ctx.strokeStyle = `rgba(255,120,100,${0.5 + pulse * 0.5})`; ctx.lineWidth = W / 150;
        ctx.beginPath(); ctx.arc(hx, hy, W * (0.03 + pulse * 0.02), 0, 7); ctx.stroke();
        ctx.fillStyle = '#ff8a7a'; ctx.font = `bold ${W * 0.05}px serif`; ctx.fillText('煞', hx, hy);
      }
      if (st.me) { const [mx, my] = P(st.me); ctx.fillStyle = '#9fe0c6'; ctx.beginPath(); ctx.arc(mx, my, W * 0.018, 0, 7); ctx.fill(); }
    }
    if (st.mode === 'hunt') {
      const lv = st.level || 0, pulse = (Math.sin(t * (2 + lv * 10)) + 1) / 2;
      const hg = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * (0.2 + lv * 0.8));
      hg.addColorStop(0, `rgba(192,57,43,${0.15 + lv * 0.7 * (0.6 + pulse * 0.4)})`); hg.addColorStop(1, 'rgba(192,57,43,0)');
      ctx.fillStyle = hg; ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = `rgba(243,217,143,${0.4 + lv * 0.6})`; ctx.font = `bold ${W * (0.12 + lv * 0.08)}px serif`; ctx.fillText('氣', cx, cy);
      if (st.omen != null) {
        const a = st.omen * Math.PI / 180, L = R * 0.92;
        ctx.save(); ctx.translate(cx, cy); ctx.rotate(a);
        ctx.shadowColor = '#ff5a46'; ctx.shadowBlur = W * 0.04; ctx.fillStyle = `rgba(255,110,90,${0.6 + pulse * 0.4})`;
        ctx.beginPath(); ctx.moveTo(0, -L); ctx.lineTo(W * 0.035, -L + W * 0.09); ctx.lineTo(W * 0.01, -L + W * 0.08); ctx.lineTo(W * 0.01, -W * 0.12);
        ctx.lineTo(-W * 0.01, -W * 0.12); ctx.lineTo(-W * 0.01, -L + W * 0.08); ctx.lineTo(-W * 0.035, -L + W * 0.09); ctx.closePath(); ctx.fill();
        ctx.restore();
      }
    }
    ctx.restore();
    // 掃描線
    {
      const a = (t * (st.mode === 'scan' ? 2.4 : 1.2)) % (Math.PI * 2);
      const sg = ctx.createConicGradient ? ctx.createConicGradient(a - Math.PI / 2 - 0.9, cx, cy) : null;
      if (sg) { sg.addColorStop(0, 'rgba(95,163,138,0)'); sg.addColorStop(0.14, 'rgba(95,163,138,.35)'); sg.addColorStop(0.145, 'rgba(95,163,138,0)');
        ctx.fillStyle = sg; ctx.beginPath(); ctx.arc(cx, cy, R, 0, 7); ctx.fill(); }
      ctx.strokeStyle = '#9fe0c6'; ctx.lineWidth = W / 250; ctx.beginPath(); ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.sin(a) * R, cy - Math.cos(a) * R); ctx.stroke();
    }
    raf = requestAnimationFrame(draw);
  }
  raf = requestAnimationFrame(draw);
  return { set(o) { st = { ...st, ...o }; }, stop() { cancelAnimationFrame(raf); } };
}

// ───────── 掃描 ─────────
const RS = () => RoomScanNative;
function toast(t) { const h = $('#hint'); if (h) h.textContent = t; }
function ScanIntro(id) {
  setTab('rooms');
  const r = S.rooms.find(x => x.id === id);
  html(`
    <div class="step-dots"><i class="on"></i><i></i><i></i></div>
    <h2>開壇掃描</h2>
    <div class="card paper"><p>一、站在「${esc(r.name)}」裡，手機直立、鏡頭朝前。<br>二、按下開始，慢慢轉身環視：地板、每面牆、床櫃桌椅都要掃到，掃過的地方會長出金色網格。<br>三、掃好按「完成掃描」，3D 雷達會把整個房間連同顏色立體重現。</p></div>
    <p class="dim">有光達的 iPhone（Pro 系列）會掃出完整的立體房間；其他 iPhone 會掃成彩色點雲。相機影像只在手機上處理，不錄影、不上傳。</p>
    <p class="hint" id="hint"></p>
    <p class="hint" id="scanStep" style="text-align:center;min-height:1.2em"></p>
    <button class="btn" id="go">開始 3D 雷達掃描</button>
    <button class="btn ghost" id="back">‹ 返回</button>
  `);
  $('#back').onclick = () => go(Room, id);
  $('#go').onclick = async () => {
    const st = $('#scanStep'), step = t => { if (st) st.textContent = t; };
    const within = (p, ms) => Promise.race([p, new Promise(r => setTimeout(() => r('__timeout'), ms))]);
    Sound.init();
    step('準備感測器…');
    await within(Motion.enable(), 3000);
    const north = Motion.compass;
    const rs = RS();
    if (!rs) { if (Billing.native) return toast('掃描功能沒有啟動，請關掉 App 再打開一次'); return go(DemoScan, id); }
    $('#go').disabled = true;
    step('正在開啟相機…');
    // 相機畫面 5 秒內沒出來：問原生端卡在哪一步，顯示出來並讓按鈕可以再按
    const watch = setTimeout(async () => {
      let info = null; try { info = await within(rs.info(), 2000); } catch {}
      if (info?.scanning) return step('');   // 相機有開、正在掃描，不是卡住
      step('相機沒有打開，請再按一次。還是不行的話，到 iPhone「設定 › 找煞」確認相機已開啟');
      $('#go').disabled = false;
    }, 5000);
    try {
      const res = await rs.scan({ id });
      clearTimeout(watch); step('');
      toast('正在建立 3D 房間…');
      await buildRoom(r, res, north); save();
      Sound.bowl(174, 0.4); buzz([200, 100, 200]);
      go(ScanResult, id);
    } catch (e) {
      clearTimeout(watch);
      $('#go').disabled = false;
      const m = String((e && (e.code || e.message)) || e);
      step('');
      if (!/cancel/i.test(m)) toast(/相機權限/.test(m) ? '沒有相機權限，請到 iPhone「設定 › 找煞」打開相機' : '掃描沒有完成，請再試一次。還是不行的話，關掉 App 再打開');
    }
  };
}

// 網頁試用：示範房間逐步顯現（iPhone App 一律用相機掃真正的房間）
function DemoScan(id) {
  setTab('rooms');
  const r = S.rooms.find(x => x.id === id), demo = window.DEMO_ROOM;
  if (!demo) return go(Room, id);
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
    await buildRoom(r, { kind: 'demo', start: demo.start }, null); save();
    Sound.bowl(174, 0.4); buzz([200, 100, 200]);
    go(ScanResult, id);
  };
}

// 掃描檔（iPhone：App 資料夾裡的 .mesh；網頁試用：示範房間），整理好的結果放記憶體
const MeshStore = (() => {
  const cache = new Map();
  async function raw(r) {
    if (r.demo) return window.DEMO_ROOM.mesh();
    const rs = RS(); if (!rs) throw new Error('no scanner');
    const { url, exists } = await rs.meshUrl({ id: r.id });
    if (!exists) throw new Error('missing');
    const buf = await (await fetch(window.Capacitor.convertFileSrc(url))).arrayBuffer();
    return MeshGeo.parse(buf);
  }
  return {
    get(r) {
      if (!cache.has(r.id)) cache.set(r.id, raw(r).then(m => MeshGeo.prepare(m, r.start)).catch(e => { cache.delete(r.id); throw e; }));
      return cache.get(r.id);
    },
    drop(id) { cache.delete(id); },
  };
})();

// 掃描結果 → 找出房內走得到的空地，放陰氣團，最強的一團就是煞點
async function buildRoom(r, res, north) {
  r.start = res.start || { x: 0, y: 1.4, z: 0, yaw: Math.PI };
  r.kind = res.kind || 'mesh'; r.demo = res.kind === 'demo'; r.north = north ?? null; r.mapSaved = !!res.mapSaved;
  MeshStore.drop(r.id);
  const g = await MeshStore.get(r);
  r.free = MeshGeo.analyse(g, r.start);
  const blobs = [];
  for (let i = 0; i < 4; i++) blobs.push({ ...MeshGeo.freePoint(r.free, r.start, 1.2), r: 0.8 + Math.random() * 1.2, s: Math.random() });
  blobs.sort((a, c) => c.s - a.s); blobs[0].s = 1;
  r.blobs = blobs; setHot(r, blobs[0], r.start);
  r.scanned = true; r.status = 'haunted'; r.fails = 0; r.reading = 80 + Math.floor(Math.random() * 19);
}
// 顯示房間：hidden 時煞點隱形（尋煞用）
function show3d(r, { hidden = false, reveal = 0 } = {}) {
  const v = RoomView($('#v3')); let alive = true;
  cleanup.push(() => { alive = false; v.stop(); });
  if (r.hot) { v.setHot(r.hot, !hidden); if (!hidden) v.setBlobs(r.blobs); }
  MeshStore.get(r).then(g => { if (alive) v.setMesh(g, { reveal }); })
    .catch(() => { const t = $('#v3 .tag'); if (alive && t) t.textContent = '找不到這間房的掃描資料，請重新掃描'; });
  return v;
}
function setHot(r, p, from) {
  r.hot = { x: p.x, z: p.z };
  const [gua, dir] = guaOf(r, from || r.start || { x: 0, z: 0 }, r.hot);
  r.hotGua = gua; r.hotDir = dir;
}

function ScanResult(id) {
  setTab('rooms');
  const r = S.rooms.find(x => x.id === id);
  const dist = Math.hypot(r.hot.x - r.start.x, r.hot.z - r.start.z).toFixed(1);
  html(`
    <div class="step-dots"><i class="on"></i><i class="on"></i><i></i></div>
    <h2>掃描完成</h2>
    <div class="view3d" id="v3"><div class="tag">房間立體投影</div><div class="tag2">拖曳可旋轉</div></div>
    <div class="card paper"><b style="font-size:18px">陰氣最重處：${r.hotGua}位・${r.hotDir}方</b><br>距離起點約 ${dist} 公尺，煞氣值 ${r.reading}。<br>
    <span style="font-size:13px">記住大概的位置——除靈時煞點會隱去，要靠聲音找。</span></div>
    <button class="btn red" id="next">${person() && person().qian >= MIN_QIAN ? '開始除靈' : '下一步：設定除靈者'}</button>
    <button class="btn ghost" id="later">稍後再除</button>
  `);
  const v = show3d(r, { reveal: r.demo ? 0 : 5000 }); v.setMe(r.start);
  if (!S.remindAsked) { S.remindAsked = true; save(); setTimeout(() => Notify.sync(S.remind, upcoming(40)), 1500); }
  $('#next').onclick = () => person() && person().qian >= MIN_QIAN ? go(Attune, id) : go(Exorcist, id);
  $('#later').onclick = () => go(Rooms);
}

// ───────── 除靈者 ─────────
function Exorcist(roomId) {
  setTab('exorcist');
  const p = person();
  html(`
    ${roomId ? '<div class="step-dots"><i class="on"></i><i class="on"></i><i></i></div>' : ''}
    <h2>設定除靈者</h2>
    <p class="dim">以生辰換算八字與「稱骨」命重。命重${Lunar.weightText(MIN_QIAN)}以上，才壓得住陰氣。</p>
    <div class="card">
      <label class="f">姓名</label><input id="nm" maxlength="8" value="${p ? esc(p.name) : ''}" placeholder="除靈者姓名">
      <label class="f">出生日期（國曆）</label><input id="bd" type="date" value="${p ? p.bd : '1990-06-15'}" min="1901-01-01" max="${ymd(new Date())}">
      <label class="f">出生時辰</label><select id="bh">${Lunar.ZHI.split('').map((z, i) =>
        `<option value="${(i * 2 + 23) % 24}" ${p && p.bh == (i * 2 + 23) % 24 ? 'selected' : ''}>${z}時（${String((i * 2 + 23) % 24).padStart(2, '0')}:00–${String((i * 2 + 1) % 24).padStart(2, '0')}:00）</option>`).join('')}</select>
      <button class="btn" id="calc">推算命重</button>
    </div>
    <div id="out"></div>
    ${S.people.length > 1 ? '<h2>其他除靈者</h2><div id="others"></div>' : ''}
  `);
  if (!p) $('#bh').value = '11';
  const show = (pp, fresh) => {
    const d = new Date(pp.bd + 'T00:00'); d.setHours(+pp.bh, 30);
    const bz = Lunar.bazi(d), w = Lunar.boneWeight(d);
    const ok = w.qian >= MIN_QIAN;
    $('#out').innerHTML = `<div class="card paper fade-in">
      <div style="text-align:center;font-size:13px">農曆 ${w.lunar.year} 年 ${Lunar.lunarText(w.lunar)}</div>
      <div class="pillars">${['時柱', '日柱', '月柱', '年柱'].map((n, i) => `<div class="pillar"><div class="c">${bz[3 - i]}</div><div class="n">${n}</div></div>`).join('')}</div>
      <div class="weight">${w.text}</div>
      <div class="meter" style="margin:8px 0"><i style="width:${((w.qian - 21) / (72 - 21)) * 100}%"></i></div>
      <div class="scale"><span>二兩一（最輕）</span><span>門檻 ${Lunar.weightText(MIN_QIAN)}</span><span>七兩二（最重）</span></div>
      <p style="text-align:center;margin-top:10px;font-weight:700;color:${ok ? '#2f6b4f' : '#a01d12'}">${ok
        ? (w.qian >= 50 ? '命格極重，百邪不侵，可任主法' : '命格夠重，可擔任除靈者')
        : '命格偏輕，易招陰，不宜親自除靈。<br>請改由家中命格較重的人擔任。'}</p>
    </div>
    ${ok && fresh ? `<button class="btn red" id="use">由${esc(pp.name) || '此人'}主法</button>` : ''}
    ${!ok && fresh ? `<button class="btn ghost" id="other">換一個人推算</button>` : ''}`;
    if (fresh) {
      $('#use') && ($('#use').onclick = () => {
        pp.qian = w.qian; pp.id = pp.id || uid();
        S.people = S.people.filter(x => x.id !== pp.id).concat(pp); S.active = pp.id; save();
        buzz(100); Sound.bowl(220, 0.35);
        roomId ? go(Attune, roomId) : go(Rooms);
      });
      $('#other') && ($('#other').onclick = () => { $('#nm').value = ''; $('#out').innerHTML = ''; $('#nm').focus(); });
    }
  };
  $('#calc').onclick = () => {
    const bd = $('#bd').value;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(bd) || bd < '1901-01-01' || bd > ymd(new Date())) {
      $('#out').innerHTML = '<div class="card"><p>請選擇正確的出生日期（1901 年到今天）。</p></div>'; return;
    }
    Sound.init(); Sound.woodfish();
    show({ name: $('#nm').value.trim() || '除靈者', bd: $('#bd').value, bh: $('#bh').value, id: p && p.name === $('#nm').value.trim() ? p.id : null }, true);
  };
  if (p) show(p, false);
  const drop = x => modal(`<h2>刪除「${esc(x.name)}」？</h2><p>姓名與生辰會從手機刪除，無法復原。</p><button class="btn red" id="y">刪除</button><button class="btn ghost" id="n">取消</button>`, m => {
    m.querySelector('#n').onclick = closeModal;
    m.querySelector('#y').onclick = () => {
      S.people = S.people.filter(o => o.id !== x.id);
      if (S.active === x.id) S.active = S.people.length ? S.people[0].id : null;
      save(); closeModal(); go(Exorcist, roomId);
    };
  });
  if (p) {
    const b = document.createElement('button'); b.className = 'btn ghost'; b.id = 'delMe'; b.textContent = `刪除${p.name}的資料`;
    b.onclick = () => drop(p); view.appendChild(b);
  }
  if ($('#others')) S.people.filter(x => x.id !== S.active).forEach(x => {
    const c = document.createElement('div'); c.className = 'card row';
    c.innerHTML = `<div><b>${esc(x.name)}</b><div class="dim">命重 ${Lunar.weightText(x.qian)}</div></div><button class="btn ghost use" style="flex:none;width:auto;margin:0">改由此人主法</button><button class="btn ghost del" style="flex:none;width:auto;margin:0" aria-label="刪除${esc(x.name)}">刪除</button>`;
    c.querySelector('.del').onclick = () => drop(x);
    c.querySelector('.use').onclick = () => { S.active = x.id; save(); go(Exorcist, roomId); };
    $('#others').appendChild(c);
  });
}

// ───────── 對位與尋煞（在 3D 房間裡找） ─────────
function Attune(id) {
  const r = S.rooms.find(x => x.id === id);
  if (!canHunt(r)) return go(Plans, outOfHunts());
  setTab('rooms');
  html(`
    <div class="step-dots"><i class="on"></i><i class="on"></i><i class="on"></i></div>
    <h2>法器對位</h2>
    <div class="view3d" id="v3"><div class="tag" id="tag">對位中…</div></div>
    <div class="card paper"><p id="msg">拿起手機、鏡頭朝前，在房裡慢慢環視，讓法器認出這個房間。</p></div>
    <p class="dim">建議戴上耳機或把音量開大：越靠近煞點，聲音越大、越急。沒聽到聲音時，請關掉靜音模式並調高音量。</p>
    <button class="btn ghost hidden" id="align">對不上？站回起點（綠點）重新對位</button>
    <button class="btn ghost" id="back">‹ 返回</button>
  `);
  const v = show3d(r, { hidden: true }); v.setMe(r.start);
  $('#back').onclick = () => go(Room, id);
  Sound.init();
  let done = false, gone = false;
  cleanup.push(() => { gone = true; });
  // 相機停了（沒權限、被其他 App 佔用）：說明原因，給重試
  const failed = () => {
    if (done || gone) return;
    $('#tag').textContent = '相機沒有啟動';
    $('#msg').textContent = Tracker.error && Tracker.error.denied
      ? '沒有相機權限，法器看不到房間。請到 iPhone「設定 › 找煞」打開相機，再回來按「再試一次」。'
      : '相機停止了，可能被其他 App 佔用。關掉其他使用相機的 App，再按「再試一次」。';
    const b = $('#align'); b.textContent = '再試一次'; b.disabled = false; b.classList.remove('hidden');
    b.onclick = () => go(Attune, id);
  };
  const ready = () => { if (done) return; done = true; charge(r); Sound.bowl(196, 0.3); buzz(100); go(Hunt, id); };
  const watch = Tracker.on(() => {
    if (Tracker.error) return failed();
    v.setMe(Tracker.pose);
    if (Tracker.ready) ready();
    else $('#tag').textContent = Tracker.state === 'relocalizing' ? '對位中：慢慢環視房間…' : '法器啟動中…';
  });
  cleanup.push(watch);
  const atStart = () => {
    if (done || gone) return;
    if (Tracker.error) return failed();
    $('#msg').textContent = '站回綠點（掃描起點），面向當時的方向，按下「我已站定」。';
    $('#align').textContent = '我已站定・從起點對位';
    $('#align').classList.remove('hidden');
    $('#align').onclick = async () => {
      const b = $('#align'); b.disabled = true; $('#tag').textContent = '法器啟動中…';
      try { await Tracker.start(r.id, { useMap: false, align: r.start }); } catch { return failed(); }
      if (gone && !done) return Tracker.stop();
      const t = setTimeout(() => { if (!done && !gone) b.disabled = false; }, 8000);
      cleanup.push(() => clearTimeout(t));
    };
  };
  Tracker.start(r.id, { useMap: true, simStart: r.start }).then(res => {
    if (gone && !done) return Tracker.stop();
    if (!Tracker.native) return ready();
    if (!res.hasMap) return atStart();
    const t = setTimeout(() => { if (!done) atStart(); }, 25000);
    cleanup.push(() => clearTimeout(t));
  }).catch(() => atStart());
}
HUNT_FLOW.add(Attune);

const CAM_MODES = [['chase', '跟隨'], ['first', '第一人稱'], ['orbit', '俯瞰']];
function Hunt(id, moved) {
  setTab('rooms');
  const r = S.rooms.find(x => x.id === id);
  html(`
    <div class="view3d hunt" id="v3"><div class="tag" id="tag">尋煞中</div><div class="tag2" id="lbl"></div><button class="viewbtn" id="cam">視角：跟隨</button></div>
    <div class="meter"><i id="bar"></i></div>
    <div class="big" id="word">氣場微弱</div>
    <p class="hint" id="hint">${moved || '拿著手機在房內慢慢走，跟著聲音找'}</p>
    <div id="pad"></div>
    <button class="btn ghost" id="quit">中止</button>
  `);
  const v = show3d(r, { hidden: true }); v.setMode('chase');
  let ci = 0;
  $('#cam').onclick = () => { ci = (ci + 1) % CAM_MODES.length; v.setMode(CAM_MODES[ci][0]); $('#cam').textContent = '視角：' + CAM_MODES[ci][1]; };
  Sound.startDrone();
  let arrived = false;
  const update = () => {
    if (Tracker.native && Tracker.error) return go(Attune, id);
    const p = Tracker.pose;
    v.setMe(p);
    const d = Math.hypot(p.x - r.hot.x, p.z - r.hot.z);
    const lv = Math.max(0, 1 - d / 5);
    v.setProximity(lv); Sound.setProximity(lv);
    $('#bar').style.width = lv * 100 + '%';
    $('#word').textContent = lv < 0.25 ? '氣場微弱' : lv < 0.5 ? '陰氣漸濃' : lv < 0.75 ? '寒意逼近' : lv < 0.86 ? '就在附近' : '就在此處';
    $('#lbl').textContent = `煞氣值 ${Math.round(20 + lv * 79)}`;
    $('#tag').textContent = Tracker.native && !Tracker.ready ? '追蹤不穩：放慢動作、鏡頭別對著白牆' : '尋煞中';
    if (!arrived && d <= ARRIVE) {
      arrived = true; buzz([400, 120, 400, 120, 800]); Sound.bowl(174, 0.6);
      v.setHot(r.hot, true);
      $('#hint').textContent = '找到煞點了！站定，準備鎮煞';
      setTimeout(() => go(Ritual, id), 1500);
    }
  };
  cleanup.push(Tracker.on(update)); update();
  if (!Tracker.native) simPad($('#pad'));
  // 羅盤顯靈：找了 90 秒還沒到，地上出現指向煞點的紅色指針 6 秒，之後每 60 秒一次
  const omen = () => {
    if (arrived) return;
    v.omen(6000); Sound.bowl(262, 0.25); buzz(60);
    $('#hint').textContent = '羅盤顯靈：地上的指針指向煞點';
  };
  const t1 = setTimeout(() => { omen(); const t2 = setInterval(omen, 60000); cleanup.push(() => clearInterval(t2)); }, OMEN_SEC * 1000);
  cleanup.push(() => clearTimeout(t1));
  $('#quit').onclick = () => go(Room, id);
}
HUNT_FLOW.add(Hunt);

// 網頁試用的方向鍵：▲ 前進、▼ 後退、◀▶ 轉身
function simPad(where) {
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

// ───────── 定點儀式 ─────────
const CHANTS = ['天清地靈', '敕令在此', '邪祟退散', '陰陽歸位', '此地清明', '萬穢消除'];
function Ritual(id) {
  setTab('rooms');
  const r = S.rooms.find(x => x.id === id);
  html(`
    <h2>定點鎮煞</h2>
    <p class="dim" style="text-align:center">保持不動 ${STILL_SEC} 秒。手一晃，就要重新凝神。</p>
    <div class="altar" id="altar">
      <svg viewBox="0 0 260 260"><circle cx="130" cy="130" r="120" fill="none" stroke="#4a3520" stroke-width="8"/>
      <circle id="ring" cx="130" cy="130" r="120" fill="none" stroke="#d9b25f" stroke-width="8" stroke-linecap="round"
        stroke-dasharray="754" stroke-dashoffset="754" transform="rotate(-90 130 130)"/></svg>
      <div class="talisman"><div class="t1">敕令</div><div class="t2">鎮</div><div class="t3">${esc(r.name)}安宅</div></div>
    </div>
    <div class="count" id="cnt">${STILL_SEC}</div>
    <div class="chant" id="chant">凝神靜氣</div>
    <div id="pad"></div>
  `);
  if (!Tracker.native) {
    const n = document.createElement('p'); n.className = 'sim-note';
    n.textContent = '網頁試用：不按方向鍵就算靜止；按了就算晃動'; $('#pad').appendChild(n); simPad($('#pad'));
  } else {
    const n = document.createElement('p'); n.className = 'sim-note'; n.textContent = '手機拿穩、站著別動'; $('#pad').appendChild(n);
  }
  let held = 0, lastBowl = -1, ci = 0, lastStillWarn = 0;
  Sound.bowl(196, 0.5);
  const tick = setInterval(() => {
    if (Tracker.native && Tracker.error) return go(Attune, id);
    if (!Tracker.isStill()) {
      if (held > 0 && Date.now() - lastStillWarn > 1500) {
        lastStillWarn = Date.now();
        $('#altar').classList.remove('shake'); void $('#altar').offsetWidth; $('#altar').classList.add('shake');
        $('#chant').textContent = '心神不定，重新凝神'; buzz(80);
      }
      held = 0; lastBowl = -1;
    } else {
      held += 0.25;
      if (held % 1 === 0) Sound.woodfish();
      const sec = Math.floor(held);
      if (sec % 10 === 0 && sec !== lastBowl) { lastBowl = sec; Sound.bowl(196, 0.5); buzz(60); }
      if (held % 5 === 0) { $('#chant').textContent = CHANTS[ci++ % CHANTS.length]; }
    }
    $('#ring').setAttribute('stroke-dashoffset', 754 * (1 - held / STILL_SEC));
    $('#cnt').textContent = Math.max(0, Math.ceil(STILL_SEC - held));
    if (held >= STILL_SEC) { clearInterval(tick); judge(r); }
  }, 250);
  cleanup.push(() => clearInterval(tick));
}

function judge(r) {
  const p = person(), today = Lunar.yinScore(new Date());
  r.fails = r.fails || 0;
  let chance = 0.3 + Math.min(0.3, Math.max(0, (p.qian - MIN_QIAN) * 0.025)) + (today.score >= 4 ? 0.15 : 0);
  const ok = r.fails >= 2 || Math.random() < chance;     // 第三次必成
  if (ok) {
    r.status = 'clean'; r.cleanAt = Date.now(); r.hot = null; r.blobs = null; r.fails = 0; r.charged = false;
    save(); Sound.bowl(147, 0.7); setTimeout(() => Sound.bowl(220, 0.4), 1800); buzz([600]);
    go(Success, r.id);
  } else {
    r.fails++;
    // 煞氣遁走：換到範圍內另一處，至少離目前位置 1.5 公尺
    setHot(r, MeshGeo.freePoint(r.free, Tracker.pose, 1.5), Tracker.pose); save();
    Sound.whoosh(); buzz([100, 60, 100, 60, 100]);
    go(Fail, r.id);
  }
}

function resultAd() { let here = true; cleanup.push(() => { here = false; }); Ads.interstitial(() => here); }
function Fail(id) {
  setTab('rooms');
  const r = S.rooms.find(x => x.id === id);
  const [gua, dir] = [r.hotGua, r.hotDir];
  html(`
    <div style="overflow:hidden"><div class="flee">👻</div></div>
    <h2>邪氣遁走</h2>
    <div class="card paper"><b style="font-size:18px">磁場移位：煞點往${gua}位・${dir}方去了</b>
    <p>此煞道行不淺，鎮壓之際脫逃。趁氣息未散，追上去再鎮一次。</p>
    <p style="font-size:13px">已交手 ${r.fails} 次。連敗兩次之後，下一次必定鎮住。</p></div>
    <button class="btn red" id="again">追蹤・重新尋靈</button>
    <button class="btn ghost" id="stop">今日到此</button>
  `);
  $('#again').onclick = () => { Sound.init(); go(Hunt, id, `煞氣往${dir}方逃了，跟著聲音追`); };
  $('#stop').onclick = () => go(Room, id);
  resultAd();
}

function Success(id) {
  setTab('rooms');
  const r = S.rooms.find(x => x.id === id), p = person(), now = new Date();
  const next = upcoming(1)[0];
  html(`
    <div class="stamp">淨</div>
    <h2 style="justify-content:center">除靈完成</h2>
    <div class="card paper" style="text-align:center">
      <b style="font-size:20px">${esc(r.name)}・已淨化</b>
      <p>主法　${esc(p.name)}（命重 ${Lunar.weightText(p.qian)}）<br>
      ${now.getFullYear()}/${now.getMonth() + 1}/${now.getDate()}　農曆${Lunar.lunarText(Lunar.toLunar(now))}・${Lunar.yinScore(now).gz}日</p>
      <p style="font-size:13px">陰氣隨時節回聚。下次巡查：${fmtDate(next.date)}（${WEEK[next.date.getDay()]}）${next.hour.name}</p>
    </div>
    <button class="btn" id="share">分享淨化結果</button>
    <button class="btn ghost" id="home">回到房間</button>
  `);
  $('#home').onclick = () => go(Rooms);
  $('#share').onclick = async () => {
    const r2 = await shareText(`我用「找煞」幫${r.name}找到煞點並完成淨化（${p.name}主法，命重${Lunar.weightText(p.qian)}）。下次陰日：${fmtDate(next.date)} ${next.hour.name}。`);
    if (r2 === 'copied') $('#share').textContent = '已複製';
  };
  resultAd();
}

// ───────── 陰氣曆 ─────────
function upcoming(n) {
  const out = [], now = new Date();
  for (let k = 0; k < 6 && out.length < n; k++) {
    const y = now.getFullYear(), m = now.getMonth() + k;
    Lunar.monthReminders(new Date(y, m, 1).getFullYear(), new Date(y, m, 1).getMonth()).forEach(d => {
      const at = new Date(d.date); at.setHours(d.hour.at + 2);
      if (d.remind && at > now) out.push(d);
    });
  }
  return out.slice(0, n);
}
function Calendar(offset = 0) {
  setTab('calendar');
  const base = new Date(); base.setDate(1); base.setMonth(base.getMonth() + offset);
  const days = Lunar.monthReminders(base.getFullYear(), base.getMonth());
  const today = new Date().toDateString();
  const first = (days[0].date.getDay() + 6) % 7;
  const rem = days.filter(d => d.remind);
  html(`
    <div class="row" style="margin-top:8px"><button class="btn ghost" id="prev" style="flex:none;width:44px">‹</button>
    <h2 style="justify-content:center;margin:0">${base.getFullYear()} 年 ${base.getMonth() + 1} 月</h2>
    <button class="btn ghost" id="nextm" style="flex:none;width:44px">›</button></div>
    <p class="dim" style="text-align:center">依農曆朔望、日干支與鬼月推算，每週挑陰氣最重的 2～3 天</p>
    <div class="cal">${'一二三四五六日'.split('').map(w => `<div class="h">${w}</div>`).join('')}
    ${'<div class="d empty"></div>'.repeat(first)}
    ${days.map(d => `<div class="d ${d.remind ? 'remind' : ''} ${d.date.toDateString() === today ? 'today' : ''}">
      <span>${d.date.getDate()}</span><small>${d.lunar.day === 1 ? Lunar.lunarText(d.lunar).slice(0, -2) : Lunar.lunarText(d.lunar).slice(-2)}</small>
      <div class="yin"><i style="width:${Math.min(100, d.score * 9)}%"></i></div></div>`).join('')}
    </div>
    <div class="card toggle" style="margin-top:14px"><div><b>除靈提醒</b><div class="dim">陰日當晚準時通知（本月 ${rem.length} 次）</div></div>
      <button class="sw ${S.remind ? 'on' : ''}" id="sw" aria-label="提醒開關"></button></div>
    <h2>本月除靈時辰</h2>
    <div class="rem-list">${rem.map(d => `<div class="card"><div class="dd">${d.date.getDate()}</div>
      <div><b>週${WEEK[d.date.getDay()]}・${d.hour.name}（${d.hour.at}:00–${d.hour.at + 2}:00）</b>
      <div class="dim">農曆${Lunar.lunarText(d.lunar)}｜${d.why.join('・')}</div></div></div>`).join('')}</div>
  `);
  $('#prev').onclick = () => go(Calendar, offset - 1);
  $('#nextm').onclick = () => go(Calendar, offset + 1);
  $('#sw').onclick = () => { S.remind = !S.remind; S.remindAsked = true; save(); $('#sw').classList.toggle('on', S.remind); Notify.sync(S.remind, upcoming(40)); };
}

// ───────── 方案 ─────────
const PRIVACY = 'https://toget300.github.io/zhaosha-docs/privacy.html';
const TERMS = 'https://www.apple.com/legal/internet-services/itunes/dev/stdeula/';
function Plans(reason) {
  setTab('plans');
  const cur = Billing.plan();
  // 價格只顯示 App Store 回傳的當地價格
  const price = k => Billing.price(k) ? Billing.price(k) + '／月' : '每月訂閱';
  html(`
    ${typeof reason === 'string' ? `<div class="card" style="border-color:var(--cinnabar)">${reason}</div>` : ''}
    <h2>方案</h2>
    ${TEST_UNLOCK ? '<div class="card" style="border-color:var(--jade)">手機測試版：全部功能已解鎖、沒有廣告，不需要購買。正式版會恢復訂閱與廣告。</div>' : ''}
    ${Object.entries(PLANS).map(([k, p]) => `
      <div class="card plan ${cur === k ? 'cur' : ''}">
        ${cur === k ? '<span class="badge">目前方案</span>' : ''}
        <b style="font-size:18px">${p.name}</b> <span class="price">${k === 'free' ? 'NT$0' : price(k)}</span>
        <ul>${k === 'free' ? `<li>一間房間（綁定這支手機）</li><li>每月 ${p.hunts} 場除靈${cur === 'free' ? `（${leftText()}）` : ''}</li><li>陰氣曆與陰日提醒</li><li>有廣告</li>`
          : '<li>房間不限間數</li><li>除靈不限次數</li><li>完全沒有廣告</li><li>陰氣曆與陰日提醒</li>'}</ul>
        ${cur !== k && k !== 'free' ? `<button class="btn" data-k="${k}">訂閱${p.name}</button>` : ''}
      </div>`).join('')}
    <p class="hint" id="msg"></p>
    <div class="row"><button class="btn ghost" id="restore">恢復購買</button><button class="btn ghost" id="manage">管理訂閱</button></div>
    <p class="dim">每月自動續訂，價格以 App Store 付款畫面為準，費用從 Apple 帳號扣款；到期前 24 小時內沒有取消就會自動續訂。可隨時在 iPhone「設定 › Apple 帳號 › 訂閱」取消。</p>
    <p class="dim"><a href="${TERMS}" style="color:var(--gold)">使用條款（EULA）</a>　<a href="${PRIVACY}" style="color:var(--gold)">隱私權政策</a></p>
  `);
  const msg = t => { $('#msg').textContent = t; };
  view.querySelectorAll('[data-k]').forEach(b => b.onclick = async () => {
    b.disabled = true; msg('連線 App Store…');
    const r = await Billing.buy(b.dataset.k);
    b.disabled = false;
    if (r.ok) { buzz(80); Sound.bowl(220, 0.35); go(Plans); }
    else msg(r.cancel ? '' : r.pending ? '付款處理中，完成後會自動開通' : r.error);
  });
  $('#restore').onclick = async () => { msg('恢復中…'); const r = await Billing.restore(); if (!r.ok) return msg(r.error); if (Billing.plan() === 'free') return msg('沒有可恢復的訂閱'); go(Plans); };
  $('#manage').onclick = () => Billing.manage();
}

function About() {
  modal(`<h2>關於找煞</h2>
    <p>以民俗信仰為題的互動儀式體驗：3D 房間投影、八字稱骨、跟著聲音尋找煞點、頌缽鎮煞、陰氣曆提醒。</p>
    <p class="dim">本 App 僅供娛樂，不具任何科學偵測或宗教效力。雷達、磁場、煞氣值都是遊戲裡的法器設定，由隨機數與農曆推算產生，再放進你掃描的房間裡，不代表真實存在的物理量或靈體。</p>
    <p class="dim">生辰、房間與掃描資料只存在這支手機，不會上傳給我們；相機影像不錄影、不儲存。</p>
    <p class="dim"><a href="privacy.html" style="color:var(--gold)">隱私權政策</a>　聯絡：toget300@gmail.com</p>
    <button class="btn" id="ok">知道了</button>`, m => m.querySelector('#ok').onclick = () => { closeModal(); S.seenIntro = true; save(); });
}
$('#btnAbout').onclick = About;
$('#modal').onclick = e => { if (e.target.id === 'modal') closeModal(); };

HUNT_FLOW.add(Ritual); HUNT_FLOW.add(Fail);
go(Rooms);

if (!S.seenIntro) About();
statusBar();
Ads.listen();
Billing.init(() => { Ads.sync(); if (document.querySelector('.tabs [data-tab=plans].on')) go(Plans); else if (document.querySelector('.tabs [data-tab=rooms].on') && view.querySelector('#roomList')) go(Rooms); });
Ads.sync();
if (S.remindAsked) Notify.sync(S.remind, upcoming(40));
