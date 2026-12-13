# 除靈儀（原型）

民俗娛樂主題 App：雷達掃描房間 → 八字稱骨選除靈者 → 跟著聲音尋找煞位 → 定點靜止 30 秒鎮煞（有機率失敗、煞位移動再追）。

- `www/`：網頁原型（Capacitor 前的 web 層）
  - `lunar.js`：農曆（Intl 中國曆）、八字、袁天罡稱骨、陰氣指數與每月提醒日
  - `audio.js`：Web Audio 即時合成低鳴、尋靈脈衝、頌缽、木魚
  - `sensors.js`：加速度計步＋指北推算室內位置、靜止偵測；沒感測器時方向鍵模擬
  - `app.js`：畫面與流程、方案（免費 1 間、每月 3 場除靈、有廣告／無限方案每月 NT$60，全部不限、無廣告）、廣告位置
- `tools/shots.mjs`：自動走完整流程並截圖到 `shots/`

預計 slug `chuling`、Bundle ID `tw.chuling.app`（尚未建立）。
App 版要接：@capacitor/motion、@capacitor/haptics、@capacitor/local-notifications（陰日提醒）、App Store 訂閱、AdMob。
