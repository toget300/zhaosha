// 原生功能：訂閱（App Store）、廣告（AdMob）、陰日提醒（本機通知）、分享、狀態列
// 網頁版沒有這些外掛：訂閱只顯示說明、沒有廣告、提醒只存開關
const CAP = window.Capacitor;
const NATIVE = !!CAP?.isNativePlatform?.();
const plug = n => (NATIVE ? CAP.Plugins?.[n] : null);
// 自己寫在 App 裡的掃描外掛（RoomScanPlugin.swift）。
// 優先走 AppViewController 開的直通管道 webkit.messageHandlers.roomscan（不經 Capacitor 外掛佇列）；
// 沒有的話才走 Capacitor.Plugins.RoomScan／原生橋。
const RoomScanNative = (() => {
  if (!NATIVE) return null;
  const direct = () => window.webkit?.messageHandlers?.roomscan || null;
  let seq = 0;
  const pending = new Map(), listeners = {};
  window.__zsRoomScan = (kind, p) => {
    if (kind === 'reply') {
      const h = pending.get(p.id); if (!h) return; pending.delete(p.id);
      if (p.ok) h.res(p.data || {}); else h.rej(Object.assign(new Error(p.message || 'error'), { code: p.code }));
    } else if (kind === 'event') (listeners[p.name] || []).forEach(f => { try { f(p.data); } catch {} });
  };
  const call = m => (o = {}) => {
    const d = direct();
    if (d) return new Promise((res, rej) => { const id = ++seq; pending.set(id, { res, rej }); d.postMessage({ id, method: m, args: o }); });
    return CAP.Plugins?.RoomScan?.[m] ? CAP.Plugins.RoomScan[m](o) : CAP.nativePromise('RoomScan', m, o);
  };
  return {
    info: call('info'), scan: call('scan'), meshUrl: call('meshUrl'),
    startTracking: call('startTracking'), stopTracking: call('stopTracking'), deleteRoom: call('deleteRoom'),
    async addListener(ev, fn) {
      if (direct()) {
        (listeners[ev] = listeners[ev] || []).push(fn);
        return { remove: async () => { listeners[ev] = (listeners[ev] || []).filter(f => f !== fn); } };
      }
      return CAP.Plugins?.RoomScan?.addListener ? CAP.Plugins.RoomScan.addListener(ev, fn) : CAP.addListener('RoomScan', ev, fn);
    },
  };
})();
// 手機測試版：訂閱全開、不載廣告。送審前一定改回 false（Codemagic 送審流程會檢查）
const TEST_UNLOCK = false;

// ───────── 訂閱 ─────────
const Billing = (() => {
  const KEY = 'zs.ent';
  const IDS = { full: 'tw.zhaosha.app.full' };
  const ORDER = ['full'];
  const prices = {};
  let ready = false, loading = false, onChange = () => {};
  const NP = () => plug('NativePurchases');
  const keyOf = id => ORDER.find(k => IDS[k] === id);
  function plan() {
    if (TEST_UNLOCK) return 'full';
    if (!NATIVE) return 'free';
    try {
      const e = JSON.parse(localStorage.getItem(KEY)) || {};
      if (!IDS[e.plan]) return 'free';
      if (e.exp && Date.parse(e.exp) < Date.now()) return 'free';
      return e.plan;
    } catch { return 'free'; }
  }
  const save = e => { try { localStorage.setItem(KEY, JSON.stringify(e)); } catch {} };
  let known = plan();   // 畫面目前依據的方案；到期時 plan() 會自己變，所以另外記
  async function refresh() {
    const { purchases = [] } = await NP().getPurchases({ productType: 'subs' });
    let best = null;
    for (const p of purchases) {
      const k = keyOf(p.productIdentifier); if (!k) continue;
      const active = p.isActive === true || (p.expirationDate && Date.parse(p.expirationDate) > Date.now());
      if (!active || p.revocationDate) continue;
      if (!best || ORDER.indexOf(k) > ORDER.indexOf(best.plan)) best = { plan: k, exp: p.expirationDate || null };
    }
    save(best || { plan: 'free' });
    if (plan() !== known) { known = plan(); onChange(); }
  }
  async function finish(tx) { try { if (tx?.transactionId) await NP().finishTransaction({ transactionId: String(tx.transactionId) }); } catch {} }
  async function init(changed) {
    if (changed) onChange = changed;
    const np = NP(); if (!np) return;
    try { await np.configure({ autoFinishTransactions: false }); } catch {}
    try { await np.addListener('transactionUpdated', async tx => { await finish(tx); await refresh().catch(() => {}); }); } catch {}
    await reload();
    onChange();
    // 回到前景再確認一次：續訂後更新到期日，退訂後恢復免費版
    document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh().catch(() => {}); });
  }
  // 連 App Store 拿價格與目前訂閱；失敗可以再呼叫一次
  async function reload() {
    const np = NP(); if (!np) return;
    loading = true;
    try {
      ready = !!(await np.isBillingSupported()).isBillingSupported;
      if (ready) {
        const { products = [] } = await np.getProducts({ productIdentifiers: ORDER.map(k => IDS[k]), productType: 'subs' });
        products.forEach(p => { const k = keyOf(p.identifier); if (k && p.priceString) prices[k] = p.priceString; });
      }
    } catch {}
    loading = false;
    if (ready) await refresh().catch(() => {});
  }
  async function buy(k) {
    if (!NATIVE) return { error: '請在 iPhone 的「找煞」App 裡訂閱' };
    if (!ready) return { error: '現在連不上 App Store，請稍後再試' };
    try {
      const tx = await NP().purchaseProduct({ productIdentifier: IDS[k], productType: 'subs' });
      await finish(tx);
      try { await refresh(); } catch { return { pending: true }; }
      return plan() !== 'free' ? { ok: true } : { pending: true };
    } catch (e) {
      const c = String(e?.code || e?.message || e);
      if (/cancel/i.test(c)) return { cancel: true };
      if (/pending/i.test(c)) return { pending: true };
      return { error: '購買沒有完成，請稍後再試' };
    }
  }
  async function restore() {
    if (!NATIVE) return { error: '請在 iPhone 的「找煞」App 裡恢復購買' };
    if (!ready) return { error: '現在連不上 App Store，請稍後再試' };
    try { await NP().restorePurchases(); await refresh(); return { ok: true }; }
    catch { return { error: '恢復購買沒有完成，請稍後再試' }; }
  }
  async function manage() {
    try { if (NP()) return await NP().manageSubscriptions(); } catch {}
    window.open('https://apps.apple.com/account/subscriptions', '_blank');
  }
  return { plan, init, reload, buy, restore, manage, get loading() { return loading; }, price: k => prices[k], native: NATIVE };
})();

// ───────── 廣告（只有免費版；訂閱後全部移除）─────────
// 不問追蹤權限（ATT），一律非個人化廣告。ID 在 AdMob 建好 App 後填入；空白就不載入廣告
const Ads = (() => {
  const TESTING = false;
  const BANNER = TESTING ? 'ca-app-pub-3940256099942544/2934735716' : 'ca-app-pub-4525005739426311/3968482709';
  const INTER = TESTING ? 'ca-app-pub-3940256099942544/4411468910' : 'ca-app-pub-4525005739426311/1108329736';
  const A = () => plug('AdMob');
  let started = null, shown = false, created = false;
  const on = () => !TEST_UNLOCK && !!(A() && BANNER);
  const start = () => started || (started = (async () => {
    await A().initialize({ initializeForTesting: TESTING });
    try { const i = await A().requestConsentInfo(); if (i.isConsentFormAvailable && i.status === 'REQUIRED') await A().showConsentForm(); } catch {}
  })().catch(() => {}));
  const free = () => Billing.plan() === 'free';
  // 排隊執行：啟動廣告要等幾秒，這段時間可能剛好完成訂閱，所以等完要再看一次方案
  let queue = Promise.resolve();
  const sync = () => (queue = queue.then(apply));
  async function apply() {
    if (!on()) return;
    const want = free();
    try {
      if (want && !shown) {
        await start();
        if (!free()) return;
        if (created) await A().resumeBanner();
        else { await A().showBanner({ adId: BANNER, adSize: 'ADAPTIVE_BANNER', position: 'BOTTOM_CENTER', margin: 0, isTesting: TESTING, npa: true }); created = true; }
        shown = true;
      } else if (!want && created) { await A().removeBanner(); created = shown = false; document.documentElement.style.setProperty('--ad-h', '0px'); }
    } catch {}
  }
  // 每次儀式結束後（成功或失敗）一則插頁廣告，至少間隔 3 分鐘
  // still()：廣告載入要幾秒，玩家若已離開結果頁（例如又開始尋煞）就不跳出來打斷
  let last = 0, busy = false;
  async function interstitial(still = () => true) {
    if (busy || !on() || !INTER || !free() || Date.now() - last < 180e3) return;
    busy = true;
    try {
      await start(); await A().prepareInterstitial({ adId: INTER, isTesting: TESTING, npa: true });
      if (free() && still()) { last = Date.now(); await A().showInterstitial(); }
    } catch {}
    busy = false;
  }
  function listen() {
    if (!on()) return;
    A().addListener('bannerAdSizeChanged', s => document.documentElement.style.setProperty('--ad-h', (s?.height || 0) + 'px'));
  }
  return { sync, interstitial, listen, enabled: on };
})();

// ───────── 陰日提醒 ─────────
const Notify = (() => {
  const LN = () => plug('LocalNotifications');
  async function permit() {
    const ln = LN(); if (!ln) return false;
    try {
      let p = await ln.checkPermissions();
      if (p.display === 'prompt' || p.display === 'prompt-with-rationale') p = await ln.requestPermissions();
      return p.display === 'granted';
    } catch { return false; }
  }
  // 排未來的提醒（iOS 最多 64 則，排 40 則約四個月）
  // 回傳 'ok'／'off'／'denied'（通知沒開）／'error'；連按開關時照順序一個一個做
  let queue = Promise.resolve();
  const sync = (on, list) => (queue = queue.then(() => run(on, list)));
  async function run(on, list) {
    const ln = LN(); if (!ln) return;
    try {
      const { notifications = [] } = await ln.getPending();
      if (notifications.length) await ln.cancel({ notifications: notifications.map(n => ({ id: n.id })) });
      if (!on) return 'off';
      if (!(await permit())) return 'denied';
      await ln.schedule({ notifications: list.slice(0, 40).map((d, i) => {
        const at = new Date(d.date); at.setHours(d.hour.at, 0, 0, 0);
        return { id: 1000 + i, title: `今晚${d.hour.name}陰氣最重`, body: `${d.why.join('・')}。帶著手機巡房，找出煞點。`, schedule: { at } };
      }) });
      return 'ok';
    } catch { return 'error'; }
  }
  return { sync, permit };
})();

async function shareText(text) {
  const sh = plug('Share');
  try {
    if (sh) return await sh.share({ text, dialogTitle: '分享' });
    if (navigator.share) return await navigator.share({ text });
    await navigator.clipboard.writeText(text); return 'copied';
  } catch {}
}

function statusBar() { const sb = plug('StatusBar'); if (sb) sb.setStyle({ style: 'DARK' }).catch(() => {}); }
