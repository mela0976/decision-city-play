// 註冊 Service Worker（根目錄的 sw.js）：再次造訪時程式與素材直接從 Cache Storage 拿，離線也開得了標題。
// 用法（js/main.js）：import { registerServiceWorker } from './game/sw-register.js?v=13a65466'; registerServiceWorker();
//
//   · 只在發布版註冊（js/game/version.js 的 VERSION 不是 dev）。本機開發預設不註冊，免得改了檔案卻被快取騙；
//     要在本機試：網址加 ?sw=1。
//   · 任何環境網址加 ?sw=0：解除註冊並清掉這個網站的快取（出問題時的開關）。
//   · sw.js 的網址固定、不帶版本：網站換版本是 sw.js 自己從 index.html 看出來的（看到新版就清掉舊快取），
//     不靠「換一個 Service Worker」。sw.js 本身有改動時，瀏覽器開頁面會自動比對並換新。
//   · 等頁面載完、瀏覽器有空才註冊，不跟開機搶網路與 CPU。
//   · 第一次造訪時頁面先載、Service Worker 後到，已經載過的檔案沒經過它；註冊好之後把載過的網址交給它補存。

import { VERSION } from './version.js?v=13a65466';

const CACHE_PREFIX = 'decision-city-';
/** 和 tools/version_modules.py 加在模組網址上的 ?v= 同一個寫法（只留英數字）；sw.js 用它當快取的版本。 */
const TAG = String(VERSION).replace(/[^0-9A-Za-z]/g, '') || 'dev';

/** 解除註冊並清掉快取。先請還在執行的 Service Worker 停手（這個分頁關掉之前請求仍歸它管），不然快取會被它寫回來。 */
async function unregisterAll() {
  try {
    const registrations = await navigator.serviceWorker.getRegistrations();
    const workers = registrations.flatMap((r) => [r.active, r.waiting, r.installing]).filter(Boolean);
    if (workers.length) {
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 1500);
        navigator.serviceWorker.addEventListener('message', (event) => {
          if (event.data?.type !== 'retired') return;
          clearTimeout(timer);
          resolve();
        });
        for (const worker of workers) worker.postMessage({ type: 'retire' });
      });
    }
    for (const registration of registrations) await registration.unregister();
    for (const name of await caches.keys()) if (name.startsWith(CACHE_PREFIX)) await caches.delete(name);
  } catch {
    /* 清不掉就算了 */
  }
}

/** 瀏覽器有空再做；最多等 5 秒（城市在建的時候主執行緒很忙，背景工作可能一直排不到）。 */
const idle = () => new Promise((resolve) => {
  const timer = setTimeout(resolve, 5000);
  const done = () => { clearTimeout(timer); resolve(); };
  if (globalThis.scheduler?.postTask) scheduler.postTask(done, { priority: 'background' }).catch(() => {});
  else if (globalThis.requestIdleCallback) requestIdleCallback(done, { timeout: 4000 });
});

/** 把頁面已經載過的同源檔案交給 Service Worker 補存（聲音、影片它自己會略過）。 */
function adopt() {
  const worker = navigator.serviceWorker.controller;
  if (!worker) return;
  const urls = [...new Set(performance.getEntriesByType('resource').map((entry) => entry.name).filter((name) => name.startsWith(location.origin)))];
  worker.postMessage({ type: 'adopt', version: TAG, page: location.href, urls });
}

/**
 * 回傳 'registered'、'skipped'（本機開發、瀏覽器不支援、不是安全來源）或 'removed'（?sw=0）。
 * force：測試用，等同網址加 ?sw=1。
 */
export async function registerServiceWorker({ force = false } = {}) {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return 'skipped';
  const flag = new URLSearchParams(location.search).get('sw');
  if (flag === '0') {
    await unregisterAll();
    return 'removed';
  }
  if (TAG === 'dev' && flag !== '1' && !force) return 'skipped';
  if (document.readyState !== 'complete') await new Promise((resolve) => window.addEventListener('load', resolve, { once: true }));
  await idle();
  try {
    // 網站根目錄（GitHub Pages 上是 /decision-city-play/）；這個模組在 js/game/ 底下
    const root = new URL('../../', import.meta.url);
    // updateViaCache: 'none'：檢查 sw.js 有沒有更新時不走 HTTP 快取
    await navigator.serviceWorker.register(new URL('sw.js', root), { scope: root.pathname, updateViaCache: 'none' });
    await navigator.serviceWorker.ready;
    // 補存：現在一次、Service Worker 接手時一次、進城之後（貼圖、模型載完）再一次
    adopt();
    navigator.serviceWorker.addEventListener('controllerchange', adopt);
    setTimeout(() => idle().then(adopt), 30000);
    return 'registered';
  } catch (err) {
    console.warn('[決策之城] Service Worker 註冊失敗（不影響遊戲）', err);
    return 'skipped';
  }
}
