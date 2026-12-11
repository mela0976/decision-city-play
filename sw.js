// 決策之城的 Service Worker：讓再次造訪不必重新驗證或重新下載，離線也開得了。
// GitHub Pages 每個檔案只給 max-age=600，十分鐘後回來，兩百多個檔案要一個一個問伺服器「有沒有變」；
// 手機瀏覽器的 HTTP 快取又小，常常整個檔案重抓。這裡把檔案另存一份在 Cache Storage。
//
// 策略（手寫，不用 Workbox；專案刻意零相依）：
//   · 頁面（navigate）：先問網路，離線或 4 秒沒回應才用快取 → 永遠拿得到新版的 index.html。
//     4 秒到了先給快取裡的舊頁面時，晚到的回應若是新版，這一次不換版（舊頁面正在載它那一版的檔案，
//     中途清快取會變成一半舊一半新）；記下「有新版」，下一次開頁面就一定等網路，不會一直停在舊版。
//   · 帶 ?v=<版本> 的 JS／CSS：那個網址的內容不會再變，快取有就直接用，完全不碰網路。
//   · 其他素材與資料（圖片、貼圖、模型、地圖與內容 JSON、清單）：先用快取，同時在背景更新快取
//     （stale-while-revalidate）；快取裡那份還在伺服器給的 max-age 之內就不問，過了才帶 ETag 去問（沒變只回 304）。
//     剛換版的十分鐘內，快取沒有的檔案要向伺服器確認過才存（HTTP 快取裡有就只是一次 304）：
//     不然瀏覽器 HTTP 快取裡還沒過期的上一版檔案會被當成新版存起來，比沒有 Service Worker 時多錯一次。
//   · 聲音與影片、Range 請求、跨來源、非 GET：完全不處理（不呼叫 respondWith），照瀏覽器原本的方式走。
//     語音有四千八百多段共 123 MB，不該塞進快取；Range 回應（206）也不能放進 Cache Storage。
//
// 版本：快取名稱帶「網站版本」——頁面上 JS／CSS 網址的 ?v=（tools/version_modules.py 發布時加上，等於 js/game/version.js 的 VERSION）。
//   · 版本是從伺服器回來的 index.html 讀出來的，不是寫死在這個檔裡：發布新版後，玩家下一次開頁面，
//     這裡一看到 HTML 換了版本，就先刪掉所有舊版快取、之後的檔案都存進新版的快取。
//     不必等「新的 Service Worker 裝好並接手」（實測 Chrome 在頁面還在載東西時，接手可能拖很久），所以不會卡在舊版，
//     也不會出現新程式配到舊資料。
//   · 這個檔本身有改動時（瀏覽器每次開頁面都會比對），新版一裝好就接手（skipWaiting＋clients.claim），不等舊分頁關掉。
//     新舊兩版的快取命名規則相同，交接期間誰處理都一樣。
//   · 還開著的舊分頁：之後抓的檔案會是伺服器上的新版，和沒有 Service Worker 時一樣。
//   · 容量：每個快取有項目數上限，超過就刪最舊的；單一檔案超過 4 MB 不存；整個網站用量超過 150 MB 時把素材快取清掉一半。

const PREFIX = 'decision-city-';
const META = `${PREFIX}meta`;
const VERSION_KEY = new URL('__version', self.registration.scope).href;
const PENDING_KEY = new URL('__pending', self.registration.scope).href;
const LIMIT = { code: 500, data: 120, media: 450 };
const MAX_ENTRY_BYTES = 4 * 1024 * 1024;
const MAX_SITE_BYTES = 150 * 1024 * 1024;
const NAV_TIMEOUT_MS = 4000;
const FRESH_MS = 10 * 60 * 1000; // GitHub Pages 的 max-age
const SCOPE = new URL(self.registration.scope);

let version = null; // 目前快取的是哪一版網站；還不知道（剛裝好、頁面還沒告訴我們）時不讀不寫
let pending = null; // 伺服器上已經有的新版（上一次開頁面時網路太慢、先給了舊頁面）；下一次開頁面要等網路
let switchedAt = 0; // 什麼時候從上一版換過來的（第一次安裝是 0）
let puts = 0;
const cacheName = (kind) => `${PREFIX}${version}-${kind}`;

/** Service Worker 隨時會被瀏覽器停掉再重開，記憶體裡的東西留不住：版本記在 Cache Storage。 */
const restored = (async () => {
  try {
    const meta = await caches.open(META);
    const saved = await meta.match(VERSION_KEY);
    if (saved) {
      version = await saved.text();
      switchedAt = Number(saved.headers.get('x-switched')) || 0;
    }
    const next = await meta.match(PENDING_KEY);
    if (next) pending = await next.text();
  } catch {
    /* 讀不到就當作還不知道 */
  }
})();

/** 換到另一版網站：刪掉其他版本的快取。 */
async function useVersion(next) {
  if (!next || next === version) return;
  switchedAt = version ? Date.now() : 0;
  version = next;
  pending = null;
  const keep = new Set([META, ...Object.keys(LIMIT).map(cacheName)]);
  for (const name of await caches.keys()) if (name.startsWith(PREFIX) && !keep.has(name)) await caches.delete(name);
  const meta = await caches.open(META);
  await meta.put(VERSION_KEY, new Response(next, { headers: { 'x-switched': String(switchedAt) } }));
  await meta.delete(PENDING_KEY);
}

/** 記下「伺服器上有新版，但這一次不能換」。 */
async function notePending(next) {
  if (pending === next) return;
  pending = next;
  try {
    await (await caches.open(META)).put(PENDING_KEY, new Response(next));
  } catch {
    /* 記不下來：下一次開頁面網路夠快一樣會換 */
  }
}

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

/** 這個請求歸哪一類；回傳 null 表示不處理。 */
function classify(request, url) {
  if (request.method !== 'GET' || url.origin !== SCOPE.origin || !url.pathname.startsWith(SCOPE.pathname)) return null;
  if (request.headers.has('range')) return null;
  if (request.cache === 'only-if-cached' && request.mode !== 'same-origin') return null;
  if (request.mode === 'navigate') return 'page';
  const path = url.pathname;
  if (/\/sw\.js$/.test(path)) return null;
  if (request.destination === 'audio' || request.destination === 'video' || /\.(mp3|m4a|ogg|wav|mp4|webm)$/i.test(path)) return null;
  if (/\.(m?js|css)$/i.test(path)) return url.searchParams.has('v') ? 'code' : 'code-swr';
  if (/\.json$/i.test(path)) return 'data';
  if (/\.(webp|png|jpe?g|avif|svg|gif|glb|wasm|ktx2|woff2?)$/i.test(path)) return 'media';
  return null;
}

const cacheable = (response) => response && response.status === 200 && response.type === 'basic'
  && !(Number(response.headers.get('content-length')) > MAX_ENTRY_BYTES);

/** 放進快取；每放幾十個檢查一次容量。forVersion：發請求當時的版本，回來時已經換版就不存。 */
async function put(kind, key, response, forVersion = version) {
  if (!version || forVersion !== version || !cacheable(response)) return;
  try {
    await (await caches.open(cacheName(kind))).put(key, response);
    puts += 1;
    if (puts % 40 === 0) await trim();
  } catch {
    /* 配額滿了或被清掉：下次再說 */
  }
}

async function trim() {
  for (const kind of Object.keys(LIMIT)) {
    const cache = await caches.open(cacheName(kind));
    const keys = await cache.keys();
    for (const request of keys.slice(0, Math.max(0, keys.length - LIMIT[kind]))) await cache.delete(request); // keys() 照放入的先後排
  }
  const estimate = await self.navigator.storage?.estimate?.().catch(() => null);
  if (estimate?.usage > MAX_SITE_BYTES) {
    const cache = await caches.open(cacheName('media'));
    const keys = await cache.keys();
    for (const request of keys.slice(0, Math.ceil(keys.length / 2))) await cache.delete(request);
  }
}

/** 查快取；Cache Storage 用不了（無痕模式、配額被收回）就當作沒有，照常走網路。 */
const lookup = async (kind, key) => {
  if (!version) return undefined;
  try {
    return await (await caches.open(cacheName(kind))).match(key);
  } catch {
    return undefined;
  }
};

/** 同一個請求，但要向伺服器確認過、不直接拿 HTTP 快取裡的；瀏覽器不讓改就用原本的請求。 */
const confirmed = (request) => {
  try {
    return new Request(request, { cache: 'no-cache' });
  } catch {
    return request;
  }
};

/** 頁面的快取鍵：只看路徑，不分 ?lang= 等參數（離線時任何參數都開得了）。 */
const pageKey = (url) => new URL(url.pathname.endsWith('/') ? `${url.pathname}index.html` : url.pathname, url).href;

/**
 * 收下一份剛從伺服器拿到的頁面：讀出它是哪一版（換版就清掉舊快取），存起來給離線時用。
 * nav：這一次開頁面的狀態。nav.stale＝已經先把快取裡的舊頁面給出去了，這時不能換版，也不能把新頁面存進舊版的快取。
 */
async function keepPage(key, response, nav = {}) {
  if (response.status !== 200 || response.type !== 'basic') return;
  const text = await response.clone().text();
  // 頁面上第一個本站的 JS／CSS 網址帶的版本（本機開發沒有 ?v=，算 dev）；頁面沒有引用本站的 JS／CSS 就不判斷
  const ref = /(?:src|href)="(?:js|css)\/[^"?#]+\.(?:js|css)(?:\?v=([0-9A-Za-z]+))?"/.exec(text);
  const next = ref ? ref[1] || 'dev' : null;
  if (next && next !== version) {
    if (nav.stale) {
      await notePending(next);
      return;
    }
    nav.switching = true; // 和上一行之間沒有 await：要嘛先給了舊頁面，要嘛決定換版，不會兩個都發生
    await useVersion(next);
  }
  await put('code', key, response.clone());
}

/** 頁面：先問網路，離線或太慢才用快取。 */
async function page(event, url) {
  await restored;
  const key = pageKey(url);
  const nav = { stale: false, switching: false };
  const network = (async () => {
    // no-cache：頁面本身每次都向伺服器確認（沒變只回 304），發布後不必等 HTTP 快取的十分鐘過期才看得到新版
    const response = await fetch(confirmed(event.request));
    try {
      await keepPage(key, response, nav);
    } catch {
      /* 快取出問題不能擋住頁面 */
    }
    return response;
  })();
  network.catch(() => {});
  event.waitUntil(network.catch(() => {})); // 先給了快取的話，晚到的回應還是要處理完
  let timer = 0;
  // 已經知道伺服器上有新版：不設時限，等網路（真的連不上才用快取）
  const slow = pending ? new Promise(() => {}) : new Promise((resolve) => { timer = setTimeout(resolve, NAV_TIMEOUT_MS, null); });
  try {
    const first = await Promise.race([network, slow]);
    if (first) return first;
    // 網路太慢：有快取先給快取——除非晚到的回應已經開始換版
    const hit = nav.switching ? null : await lookup('code', key);
    if (hit && !nav.switching) {
      nav.stale = true;
      return hit;
    }
    return await network;
  } catch {
    return (await lookup('code', key)) || Response.error();
  } finally {
    clearTimeout(timer);
  }
}

/** 內容不會變的網址：快取有就用。 */
async function cacheFirst(event, kind) {
  await restored;
  const hit = await lookup(kind, event.request.url);
  if (hit) return hit;
  const asked = version;
  const response = await fetch(event.request);
  event.waitUntil(put(kind, event.request.url, response.clone(), asked));
  return response;
}

/** 先用快取，背景更新；沒有快取才等網路。 */
async function staleWhileRevalidate(event, kind) {
  await restored;
  const hit = await lookup(kind, event.request.url);
  const asked = version;
  if (!hit) {
    // 剛換版：向伺服器確認過才存，HTTP 快取裡還沒過期的上一版檔案不能當成新版存下來
    const verify = Date.now() - switchedAt < FRESH_MS && event.request.cache === 'default';
    const response = await fetch(verify ? confirmed(event.request) : event.request);
    event.waitUntil(put(kind, event.request.url, response.clone(), asked));
    return response;
  }
  event.waitUntil(revalidate(kind, event.request.url, hit, asked));
  return hit;
}

/**
 * 背景更新一個已經在快取裡的檔案：
 *   · 快取裡那份還在伺服器給的 max-age 之內（GitHub Pages 是十分鐘）就不問。
 *   · 帶著那份的 ETag／Last-Modified 去問，沒變伺服器只回 304、不傳內容。
 *     不這樣做的話，瀏覽器的 HTTP 快取一被清掉（手機上很常見），每次造訪都會在背景把十幾 MB 整個重抓一遍。
 *   · 低優先，不跟畫面上正要用的請求搶頻寬。
 */
const checked = new Map(); // 網址 → 上次確認的時間（Service Worker 被停掉就忘了，沒關係）
async function revalidate(kind, url, hit, asked) {
  const now = Date.now();
  const stored = Date.parse(hit.headers.get('date') || '') || 0;
  const maxAge = /max-age=(\d+)/.exec(hit.headers.get('cache-control') || '');
  if (now - Math.max(stored, checked.get(url) || 0) < (maxAge ? Number(maxAge[1]) * 1000 : FRESH_MS)) return;
  const etag = hit.headers.get('etag');
  const modified = hit.headers.get('last-modified');
  const headers = etag ? { 'If-None-Match': etag } : modified ? { 'If-Modified-Since': modified } : {};
  try {
    const response = await fetch(url, { headers, priority: 'low', credentials: 'same-origin' });
    checked.set(url, now);
    if (response.status === 200) await put(kind, url, response, asked);
  } catch {
    /* 離線：照用快取 */
  }
}

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  const kind = classify(event.request, url);
  if (!kind) return;
  if (kind === 'page') event.respondWith(page(event, url));
  else if (kind === 'code') event.respondWith(cacheFirst(event, 'code'));
  else event.respondWith(staleWhileRevalidate(event, kind === 'code-swr' ? 'code' : kind));
});

// 頁面傳來的訊息：
//   { type: 'adopt', version, page, urls }：頁面第一次載入時 Service Worker 還沒接手，那些檔案沒經過這裡。
//       頁面把自己的版本和已經載過的網址傳過來，這裡補存一份（剛載過，瀏覽器的 HTTP 快取還是新的，不會真的再下載一次）。
//   { type: 'status' }：回報目前的版本、等著換的新版與每個快取的項目數（驗收用）。
//   { type: 'retire' }：網址加了 ?sw=0。清掉全部快取、忘掉版本（之後不讀不寫），回覆 { type: 'retired' }；
//       頁面接著會解除註冊，但還開著的分頁在關掉之前仍由這裡處理請求，所以要先停手，不然快取又被寫回來。
self.addEventListener('message', (event) => {
  const { type, urls, version: pageVersion, page: pageUrl } = event.data || {};
  if (type === 'status') {
    event.waitUntil((async () => {
      await restored;
      const counts = {};
      for (const name of await caches.keys()) if (name.startsWith(PREFIX)) counts[name] = (await (await caches.open(name)).keys()).length;
      event.source?.postMessage({ type: 'status', version, pending, caches: counts });
    })());
    return;
  }
  if (type === 'retire') {
    event.waitUntil((async () => {
      await restored;
      version = null;
      pending = null;
      for (const name of await caches.keys()) if (name.startsWith(PREFIX)) await caches.delete(name);
      event.source?.postMessage({ type: 'retired' });
    })());
    return;
  }
  if (type !== 'adopt' || !Array.isArray(urls) || !pageVersion) return;
  event.waitUntil((async () => {
    await restored;
    // 還不知道版本（剛裝好）就用這個頁面的；已經知道、而這個頁面是另一版（舊分頁）時不理它
    if (!version) await useVersion(String(pageVersion));
    if (version !== String(pageVersion)) return;
    // 頁面本身（第一次造訪時它比 Service Worker 早到）：存一份，離線時才開得了
    try {
      const url = new URL(pageUrl);
      const key = pageKey(url);
      if (url.origin === SCOPE.origin && url.pathname.startsWith(SCOPE.pathname) && !(await lookup('code', key))) await keepPage(key, await fetch(key, { cache: 'no-cache' }));
    } catch {
      /* 離線或沒給網址 */
    }
    if (version !== String(pageVersion)) return;
    const todo = [];
    for (const href of urls.slice(0, 600)) {
      try {
        const url = new URL(href);
        const kind = classify(new Request(url.href), url);
        if (!kind || kind === 'page') continue;
        const store = kind === 'code-swr' ? 'code' : kind;
        if (!(await lookup(store, url.href))) todo.push([store, url.href]);
      } catch {
        /* 不是網址 */
      }
    }
    const asked = version;
    const worker = async () => {
      for (let job = todo.shift(); job; job = todo.shift()) {
        try {
          await put(job[0], job[1], await fetch(job[1], { priority: 'low', cache: Date.now() - switchedAt < FRESH_MS ? 'no-cache' : 'default' }), asked);
        } catch {
          /* 離線：下次再補 */
        }
      }
    };
    await Promise.all(Array.from({ length: 4 }, worker));
  })());
});
