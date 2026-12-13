// 音效全部即時合成：低鳴、尋靈脈衝、頌缽、木魚
const Sound = (() => {
  let ctx, master, drone, droneGain, pulseTimer, level = 0;
  function init() {
    if (ctx) { ctx.resume(); return; }
    // iOS 16.4 以上：尋煞靠聲音，所以靜音模式下也要播得出來
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch {}
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    master = ctx.createGain(); master.gain.value = 0.9; master.connect(ctx.destination);
  }
  function startDrone() {
    init(); if (drone) return;
    droneGain = ctx.createGain(); droneGain.gain.value = 0;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 400;
    drone = [55, 55.6, 82.4].map(f => {
      const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; o.connect(lp); o.start(); return o;
    });
    lp.connect(droneGain); droneGain.connect(master);
  }
  function stopDrone() {
    if (!drone) return;
    droneGain.gain.setTargetAtTime(0, ctx.currentTime, 0.2);
    const d = drone; drone = null; setTimeout(() => d.forEach(o => o.stop()), 800);
    clearTimeout(pulseTimer); pulseTimer = null;
  }
  // level 0..1：越靠近越大聲、脈衝越密
  function setProximity(v) {
    level = Math.max(0, Math.min(1, v));
    if (droneGain) droneGain.gain.setTargetAtTime(0.02 + level * level * 0.16, ctx.currentTime, 0.15);
    if (!pulseTimer && drone) loopPulse();
  }
  function loopPulse() {
    if (!drone) return;
    if (level > 0.03) ping(660 + level * 520, 0.05 + level * 0.35);
    const gap = 1300 - level * 1150;
    pulseTimer = setTimeout(loopPulse, gap);
  }
  function ping(freq, vol) {
    const t = ctx.currentTime, o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'sine'; o.frequency.value = freq;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
    o.connect(g); g.connect(master); o.start(t); o.stop(t + 0.4);
  }
  // 頌缽：不諧和泛音＋成對微失諧產生拍頻，長尾音
  function bowl(base = 196, vol = 0.5) {
    init();
    const t = ctx.currentTime;
    [[1, 1], [2.71, 0.55], [5.15, 0.3], [8.43, 0.15], [12.2, 0.06]].forEach(([r, a], i) => {
      [-0.6, 0.6].forEach(det => {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.type = 'sine'; o.frequency.value = base * r + det * (i + 1);
        const dur = 9 - i * 1.4;
        g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol * a * 0.5, t + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        o.connect(g); g.connect(master); o.start(t); o.stop(t + dur + 0.1);
      });
    });
  }
  function woodfish() {
    init();
    const t = ctx.currentTime, o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'triangle'; o.frequency.setValueAtTime(520, t); o.frequency.exponentialRampToValueAtTime(300, t + 0.08);
    g.gain.setValueAtTime(0.5, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.15);
    o.connect(g); g.connect(master); o.start(t); o.stop(t + 0.2);
  }
  function whoosh() {           // 邪氣遁走
    init();
    const t = ctx.currentTime, len = ctx.sampleRate * 1.6;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const s = ctx.createBufferSource(); s.buffer = buf;
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 3;
    bp.frequency.setValueAtTime(300, t); bp.frequency.exponentialRampToValueAtTime(2400, t + 1.4);
    const g = ctx.createGain(); g.gain.value = 0.5;
    s.connect(bp); bp.connect(g); g.connect(master); s.start(t);
  }
  return { init, startDrone, stopDrone, setProximity, bowl, woodfish, whoosh };
})();

// 震動：App 版改用 Capacitor Haptics；網頁版用 navigator.vibrate（iPhone Safari 不支援）
function buzz(pattern) {
  const H = window.Capacitor?.Plugins?.Haptics;
  if (H) { H.vibrate({ duration: Array.isArray(pattern) ? pattern[0] : pattern }); return; }
  if (navigator.vibrate) navigator.vibrate(pattern);
}
