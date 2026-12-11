// 素材清單：讀 assets/manifest.json；清單讀不到、key 不在清單、或檔案載入失敗，都記進 missing，
// 用到時由 .art 的色塊替代畫面頂著，流程不會停。
// 這裡也管「什麼時候下載、什麼時候放掉」：背景預先下載的批次與順序、劇照的預先解碼、
// 離開畫面的插畫釋放、切到背景或記憶體吃緊時的清理（memory）。

import { h } from './dom.js?v=49a66a1c';
import { LANG } from './lang.js?v=49a66a1c';
import { ENGINE_MODULES, ENGINE_DATA } from './engine-preload.js?v=49a66a1c';

function toneOf(key) {
  let sum = 0;
  for (const ch of String(key)) sum = (sum * 31 + ch.charCodeAt(0)) % 9973;
  return sum % 5;
}

// 上次是不是在前景被瀏覽器收掉（crash-notice.js 的「進行中」標記還在、而且很近）。
// 要在模組載入時就讀：main.js 一執行 installCrashNotice()，標記就被改寫成這一次的。
const KILLED_LAST_TIME = (() => {
  try {
    const last = JSON.parse(localStorage.getItem('decision-city-alive-v1') || 'null');
    return !!last?.alive && Date.now() - last.t < 15 * 60 * 1000;
  } catch {
    return false;
  }
})();

/** 不急的事排到瀏覽器有空再做：scheduler.postTask（Chrome、Firefox）→ requestIdleCallback → setTimeout。 */
function later(fn, signal) {
  const run = () => { if (!signal?.aborted) fn(); };
  if (globalThis.scheduler?.postTask) scheduler.postTask(run, { priority: 'background', signal }).catch(() => {});
  else if (globalThis.requestIdleCallback) requestIdleCallback(run, { timeout: 2000 });
  else setTimeout(run, 0);
}

const PORTRAIT_PHONE = '(orientation: portrait) and (max-width: 900px)';
const VOICE_LANGS = LANG === 'zh' ? ['zh'] : ['zh', LANG];
const voiceIndexUrl = (lang) => `assets/voice.${lang}.json`;

export async function loadAssets() {
  let manifest = { images: {}, videos: {}, audio: {}, models: {} };
  let manifestOk = false;
  // 語音清單（assets/voice.<語言>.json，tools/voice_index.py）：四千八百多段語音不再逐筆寫在 manifest 裡。
  // 只載中文和目前語言，和 manifest 同時發出、低優先，不擋標題；檔案路徑由 key 推得。假資料模式自帶清單，不載。
  const voices = new Map();
  let voicesAsked = 0;
  let voicesLoading = null;
  const loadVoices = () => {
    if (voicesLoading || voices.size === VOICE_LANGS.length || Date.now() - voicesAsked < 5000) return voicesLoading;
    voicesAsked = Date.now();
    voicesLoading = Promise.all(VOICE_LANGS.filter((lang) => !voices.has(lang)).map(async (lang) => {
      try {
        const response = await fetch(voiceIndexUrl(lang), { priority: 'low' });
        const table = response.ok ? await response.json() : null;
        if (table && typeof table === 'object') voices.set(lang, table);
      } catch {
        /* 讀不到：那個語言的語音先靜音，下次有人問再試一次 */
      }
    })).then(() => { voicesLoading = null; });
    return voicesLoading;
  };
  const fixtures = new URLSearchParams(location.search).get('fixtures') === '1';
  if (!fixtures) loadVoices();
  try {
    const response = await fetch('assets/manifest.json', { cache: 'no-cache' });
    if (response.ok) {
      const data = await response.json();
      if (data && typeof data === 'object') {
        manifest = { images: data.images || {}, videos: data.videos || {}, audio: data.audio || {}, models: data.models || {} };
        manifestOk = true;
      }
    }
  } catch {
    manifestOk = false;
  }

  const missing = new Set();
  const portraitPhone = () => matchMedia(PORTRAIT_PHONE).matches;

  // ── 記憶體 ───────────────────────────────────────────
  // tier 'low'：記憶體小的裝置（Android 的 deviceMemory ≤ 2 GB）或上次被瀏覽器收掉——少預載、不預先解碼。
  // onTrim(fn)：切到背景（'hidden'）或 JS heap 接近上限（'pressure'，只有 Chrome 給得出數字）時叫一次，
  // 讓各處把可以重建的快取放掉；引擎與介面也可以掛上來。
  const trimmers = new Set();
  const memory = {
    killedLastTime: KILLED_LAST_TIME,
    tier: KILLED_LAST_TIME || (navigator.deviceMemory || 8) <= 2 ? 'low' : 'normal',
    /** JS heap 用掉上限的幾成（0–1）；瀏覽器不給就回 null。 */
    heapRatio() {
      const m = performance.memory;
      return m?.jsHeapSizeLimit ? m.usedJSHeapSize / m.jsHeapSizeLimit : null;
    },
    onTrim(fn) {
      trimmers.add(fn);
      return () => trimmers.delete(fn);
    },
    trim(reason = 'manual') {
      for (const fn of [...trimmers]) {
        try { fn(reason); } catch { /* 清理失敗不影響遊戲 */ }
      }
    },
  };
  document.addEventListener('visibilitychange', () => { if (document.hidden) memory.trim('hidden'); });
  if (performance.memory) {
    let lastPressure = 0;
    setInterval(() => {
      if (document.hidden || memory.heapRatio() < 0.8 || Date.now() - lastPressure < 60000) return;
      lastPressure = Date.now();
      memory.trim('pressure');
    }, 15000);
  }

  const imageSrc = (key) => {
    if (!key || missing.has(`image:${key}`)) return null;
    const src = manifest.images[key]?.src;
    if (!src) {
      missing.add(`image:${key}`);
      return null;
    }
    return src;
  };
  /** 這張圖在目前螢幕方向實際會用的網址：直向手機有直式版就用直式版（和 art() 的 <picture> 同一個條件）。 */
  const shownSrc = (key) => {
    const src = imageSrc(key);
    const tall = src && manifest.images[key]?.portrait;
    return tall && portraitPhone() ? tall : src;
  };

  const video = (key) => {
    if (!key || missing.has(`video:${key}`)) return null;
    const info = manifest.videos[key];
    if (!info?.src) {
      missing.add(`video:${key}`);
      return null;
    }
    return { key, src: info.src, sec: Number(info.sec) || 5, poster: info.poster || null, w: Number(info.w) || 0, h: Number(info.h) || 0 };
  };

  // ── 插畫 ─────────────────────────────────────────────
  // 畫過的插畫離開畫面後，節點常常還被介面元件的閉包拿著（標題主視覺、六張職能立繪、剛關掉的面板），
  // 圖檔與解碼後的點陣圖（1080×1920 一張約 8 MB）就跟著留在記憶體。這裡記下每一塊 .art，
  // 離開畫面超過幾秒就把 <img> 的圖放掉；切到背景或記憶體吃緊時立刻放掉。
  // 所以：從畫面移除過的 .art 節點不要再放回去，要再顯示就重新呼叫 art()。
  const shown = [];
  // 第三輪記憶體：原本 4 秒，而且清理是每 4.5 秒看一次、第一次只記下「不在了」、下一次才放，實際要 4.5–9 秒。
  // 玩家一路按鍵跳過序幕時，職能立繪（六張各 4 MB）、序幕劇照（8 MB）在上街那一刻都還在，
  // 正好疊在引擎上傳街景貼圖與幾何的時候（renderer 與繪圖行程各一份）。改成 1 秒、每 1.5 秒看一次。
  const GONE_MS = 1000;
  const NEVER_SHOWN_MS = 10000;
  const released = new WeakSet();
  // 放掉一張圖＝把來源換成 1×1 的透明圖。不能用 removeAttribute('src')：實測 Chrome 會把拿掉 src 的 <img> 物件
  // 永遠留著不回收（tests/evidence/game/scripts/mem-game-imgprobe.body.js），換成小圖則會跟著閉包一起被回收。
  const BLANK = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';
  const dropImage = (box) => {
    for (const img of box.querySelectorAll('img')) {
      released.add(img);
      img.remove(); // 先離開 <picture>，免得又被 <source> 選回原圖
      img.src = BLANK;
    }
    for (const source of box.querySelectorAll('source')) source.remove();
    box.classList.remove('has-img');
  };
  const sweepArt = (force = false) => {
    const now = performance.now();
    for (let i = shown.length - 1; i >= 0; i -= 1) {
      const item = shown[i];
      const box = item.ref.deref();
      if (!box) shown.splice(i, 1);
      else if (box.isConnected) {
        item.seen = true;
        item.gone = 0;
      } else if (item.seen || now - item.born > NEVER_SHOWN_MS) {
        // 畫過又離開畫面的；或建了十秒都沒放上畫面的（一閃而過、沒被掃到的頭像也算在這裡）
        item.gone ||= now;
        if (force || now - item.gone > GONE_MS) {
          dropImage(box);
          shown.splice(i, 1);
        }
      }
    }
  };
  let sweepTimer = 0;
  const sweepSoon = () => {
    sweepArt();
    clearTimeout(sweepTimer);
    if (shown.length) sweepTimer = setTimeout(sweepSoon, GONE_MS + 500);
  };
  /** 介面元件收掉自己時可以直接呼叫：把 root 底下的插畫立刻釋放（不等幾秒後的自動清理）。 */
  const releaseArt = (root) => {
    if (!root?.querySelectorAll) return;
    for (const box of root.matches?.('.art') ? [root] : root.querySelectorAll('.art')) dropImage(box);
  };

  // 第五輪記憶體：畫面上比原圖小很多的插畫（電腦上的六張職能立繪：900×1200 的圖顯示成約 570×760），
  // 先在背景執行緒縮成實際顯示的大小再交給 <img>。原圖直接縮小顯示時，瀏覽器在繪圖行程裡留著原尺寸的點陣圖
  // （連同縮小用的 mipmap 與濾鏡圖層），選職能那一頁繪圖行程多約 200 MB，而且離開畫面後要再過五到十秒才還，
  // 正好疊在上街那幾秒（1920×1080 合計峰值少約 50 MB，見 tests/evidence/perf/r5-mem-*.json）。
  // 只在縮小超過兩成時做（手機、平板、MacBook 的立繪幾乎是原尺寸顯示，照舊）；縮圖失敗就用原圖。
  // 顯示大小依 object-fit: cover 算（與 .art img 的樣式相同）；之後視窗變大，圖最多稍微放大，不重做。
  const fitArt = (img, box, src, info) => {
    let frames = 0;
    const go = () => {
      if (released.has(img)) return;
      const w = box.clientWidth, h = box.clientHeight;
      if (!box.isConnected || !w || !h) {
        if ((frames += 1) < 90) requestAnimationFrame(go);
        else img.src = src;
        return;
      }
      const dpr = window.devicePixelRatio || 1;
      const scale = Math.max((w * dpr) / info.w, (h * dpr) / info.h);
      if (scale >= 0.8) { img.src = src; return; }
      const tw = Math.max(1, Math.round(info.w * scale)), th = Math.max(1, Math.round(info.h * scale));
      fetch(src)
        .then((response) => (response.ok ? response.blob() : Promise.reject(new Error(String(response.status)))))
        .then((blob) => createImageBitmap(blob, { resizeWidth: tw, resizeHeight: th, resizeQuality: 'high' }))
        .then((bitmap) => {
          const canvas = new OffscreenCanvas(tw, th);
          canvas.getContext('2d', { willReadFrequently: true }).drawImage(bitmap, 0, 0); // 軟體畫布：不在繪圖行程另留一份
          bitmap.close();
          return canvas.convertToBlob();
        })
        .then((blob) => {
          if (released.has(img)) return;
          const url = URL.createObjectURL(blob);
          const done = () => URL.revokeObjectURL(url);
          img.addEventListener('load', done, { once: true });
          img.addEventListener('error', done, { once: true });
          img.src = url;
        })
        .catch(() => { if (!released.has(img)) img.src = src; });
    };
    requestAnimationFrame(go);
  };
  const canFit = typeof createImageBitmap === 'function' && typeof OffscreenCanvas === 'function' && typeof OffscreenCanvas.prototype.convertToBlob === 'function';

  /**
   * 一塊插畫：永遠先有色塊，圖載入成功才蓋上去。kind：wide（16:9）、portrait（3:4）、square。
   * fit：顯示得比原圖小很多時先縮圖（見 fitArt）。只給沒有直式版的圖用。
   */
  const art = (key, { kind = 'wide', alt = '', className = '', fit = false } = {}) => {
    const info = manifest.images?.[key];
    const focus = info?.focus; // 裁切時保留的重點（例如人物的臉），手機直向畫面特別需要
    const box = h('div', { class: `art art--${kind} ${className}`.trim(), dataset: { tone: String(toneOf(key)), key: key || '' }, vars: focus ? { '--focus': focus } : undefined });
    const src = imageSrc(key);
    if (src) {
      const img = h('img', { alt, decoding: 'async', draggable: 'false' });
      img.addEventListener('load', () => { if (!released.has(img)) box.classList.add('has-img'); });
      img.addEventListener('error', () => {
        if (released.has(img)) return;
        missing.add(`image:${key}`);
        img.remove();
      });
      // 手機直向：有 9:16 直式版就換用（瀏覽器依方向自動挑，轉橫向時換回 16:9）。
      // 先把 img 放進 <picture> 再設 src：先設 src 的話，脫離 picture 的 img 會先把橫式圖整張抓下來，直向手機每張圖下載兩次
      const tall = info?.portrait;
      if (tall) {
        box.dataset.portrait = '';
        box.append(h('picture', {}, h('source', { media: PORTRAIT_PHONE, srcset: tall }), img));
      } else box.append(img);
      if (fit && !tall && canFit && info?.w > 0 && info?.h > 0) fitArt(img, box, src, info);
      else img.src = src;
      shown.push({ ref: new WeakRef(box), born: performance.now(), seen: false, gone: 0 });
      sweepSoon();
    } else if (alt) {
      box.setAttribute('role', 'img');
      box.setAttribute('aria-label', alt);
    }
    return box;
  };

  /** 給 canvas 合成用：載不到回傳 null。 */
  const loadImage = (key) =>
    new Promise((resolve) => {
      const src = imageSrc(key);
      if (!src) {
        resolve(null);
        return;
      }
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => {
        missing.add(`image:${key}`);
        resolve(null);
      };
      img.src = src;
    });

  const markMissing = (type, key) => missing.add(`${type}:${key}`);

  // ── 聲音 ─────────────────────────────────────────────
  let ownAudio = false; // 假資料模式換上自帶的清單
  const voiceEntry = (key) => {
    if (ownAudio || !manifestOk) return null;
    const parts = String(key).split('/');
    const [lang, speaker, hash] = parts.length === 3 ? parts : ['zh', parts[0], parts[1]];
    const table = voices.get(lang);
    if (!table) {
      if (VOICE_LANGS.includes(lang)) loadVoices(); // 還沒載到（或上次失敗）：這一句先只有字幕
      return null;
    }
    const sec = table[speaker]?.[hash];
    return sec == null ? null : { src: `assets/audio/voice/${key}.mp3`, sec };
  };

  /** 聲音檔：kind 是 music、voice 或 sfx。清單裡沒有、或先前載入失敗過，就回傳 null（靜音，不報錯）。 */
  const audio = (kind, key) => {
    if (!key || missing.has(`audio:${kind}:${key}`)) return null;
    const info = manifest.audio?.[kind]?.[key];
    if (info?.src) return info;
    return kind === 'voice' ? voiceEntry(key) : null;
  };

  /** 假資料模式用：換上一份自帶的聲音清單（極短的測試音）。 */
  const setAudio = (table) => {
    manifest.audio = table || {};
    ownAudio = true;
  };

  /** 語音清單載完（成功或失敗）。自動化驗收用；遊戲本身不必等。 */
  const voicesReady = () => (ownAudio || fixtures ? Promise.resolve() : loadVoices() || Promise.resolve());

  /** 清單裡有沒有這張圖（只問，不記成缺檔）。 */
  const hasImage = (key) => !!key && !missing.has(`image:${key}`) && !!manifest.images[key]?.src;

  // ── 預先下載 ─────────────────────────────────────────
  // 只把檔案抓進瀏覽器的 HTTP 快取（GitHub Pages 給 max-age=600），不解碼、不執行；
  // 之後真正的載入器（<img>、import、three.js 的 loader）直接命中快取。
  //   · 優先順序：標題主視覺 high；引擎一執行就要讀的地圖資料 high（實測設成 low 會被 Chrome 排到模組後面，城市晚一秒多才開始建）；
  //     其餘（貼圖、模型、立繪、開場影片）一律 low，玩家眼前要用的東西（內容檔、正在播的音樂）先走。
  //   · 分批：照「建城市要的 → 選完職能馬上要的」排成一列，一次最多同時抓幾個（prefetch-worker.js）。
  //     整列一次交給 worker：建城市時主執行緒忙，等主執行緒回頭再發下一批會空等好幾秒。
  //   · 省流量模式不預載；慢網路（2G／3G）或記憶體小的裝置只抓建城市非要不可的，開場影片等用到再載。
  //   · 切到背景就暫停，回到前景再接著抓。
  const connection = navigator.connection;
  const saveData = () => !!connection?.saveData;
  const slowNet = () => /(^|-)2g$|^3g$/.test(connection?.effectiveType || '');
  const lite = () => memory.tier === 'low' || slowNet();
  const drain = async (response) => {
    if (!response.ok) return;
    // 一塊一塊讀掉就丟，不把整個檔案留在記憶體
    const reader = response.body?.getReader?.();
    if (!reader) { await response.arrayBuffer(); return; }
    while (!(await reader.read()).done) { /* 丟掉 */ }
  };
  const warm = (url, priority = 'low') => fetch(url, { priority }).then(drain).catch(() => null);

  /** 標題主視覺：高優先，比其他檔案先到。 */
  const warmTitle = () => {
    // 跟 <picture> 一樣依方向挑：直向手機只抓直式版（index.html 已 preload），不再多抓一張橫式
    const url = shownSrc('title_key');
    if (url) warm(url, 'high');
  };

  /**
   * 城市：引擎程式用 modulepreload 下載（只下載與解析、不執行），地圖資料與 Draco 解碼器交給 worker 下載。
   * 回傳的 afterTitle() 在標題畫好之後呼叫：再依序下載街景貼圖、模型、職能立繪與開場（序幕插畫、開場影片）——
   * 城市建好之前網路是空著的，先抓好，選完職能就不用等。worker 讀回應，建城市的長任務不會讓下載停住。
   * 引擎程式等標題畫好（afterTitle）才開始抓，最多等 1.5 秒：標題要的內容檔先用頻寬，手機上標題出得快；
   * 地圖資料則一開始就用兩條連線慢慢抓（見下）。
   * 模擬 4G 實測（和改前交錯各三次的中位數）：標題 2.65 → 1.27 秒、標題前下載 2.09 → 0.80 MB；
   * 當時單獨量這條分支，「標題一出現就按開始」到可騎慢約一秒；四條分支合併後在空閒的量測機上重量，到可騎沒有差別
   *（12.08 對 12.06 秒）。要換回「引擎先」：把下面的 setTimeout(startEngine, 1500) 改成直接呼叫 startEngine()。
   * 試過「一開機就抓、但把引擎的請求標成低優先」：在不看優先順序的伺服器上標題完全沒有變快，所以用等的。
   */
  let warming = null;
  const warmEngine = () => {
    if (warming) return warming;
    const abs = (src) => new URL(src, document.baseURI).href;
    if (saveData()) return (warming = { afterTitle: () => Promise.resolve() });
    let worker = null;
    const waiting = new Map();
    let seq = 0;
    try {
      worker = new Worker(new URL('./prefetch-worker.js?v=49a66a1c', import.meta.url));
      worker.onmessage = ({ data }) => { waiting.get(data)?.(); waiting.delete(data); };
      worker.onerror = () => { for (const done of waiting.values()) done(); waiting.clear(); worker = null; };
    } catch {
      worker = null;
    }
    // 沒有 worker：主執行緒照順序下載，一批一批來
    let chain = Promise.resolve();
    const group = (urls, batch = 8, priority = 'low') => {
      if (!urls.length) return Promise.resolve();
      if (!worker) {
        for (let i = 0; i < urls.length; i += batch) chain = chain.then(() => (document.hidden ? null : Promise.all(urls.slice(i, i + batch).map((u) => warm(u, priority)))));
        return chain;
      }
      const id = (seq += 1);
      const done = new Promise((resolve) => { waiting.set(id, resolve); worker.postMessage({ id, priority, batch, urls }); });
      done.id = id;
      return done;
    };
    /** 已經排進去的一組改成同時抓比較多個（還沒發出去的那些才有差）。 */
    const hurry = (pending, batch, priority) => { if (pending?.id) worker?.postMessage({ id: pending.id, batch, priority }); };
    const onVisibility = () => worker?.postMessage({ pause: document.hidden });
    document.addEventListener('visibilitychange', onVisibility);

    // 地圖資料（0.9 MB，引擎一執行就要讀）現在就開始抓，但一次只抓兩個：標題要的檔案是一波一波發的，
    // 中間網路有空檔，兩條連線佔不了多少頻寬；標題畫好再放開。
    const engineData = group(ENGINE_DATA.map(abs), 2, 'low');
    let engineStarted = false;
    const startEngine = () => {
      if (engineStarted) return;
      engineStarted = true;
      for (const src of ENGINE_MODULES) {
        const link = document.createElement('link');
        link.rel = 'modulepreload';
        link.href = src;
        document.head.append(link);
      }
      hurry(engineData, 8, 'high');
    };
    const engineTimer = setTimeout(startEngine, 1500);

    const images = Object.entries(manifest.images);
    let rest = null;
    warming = {
      afterTitle: () => {
        clearTimeout(engineTimer);
        startEngine();
        if (rest) return rest;
        // 建城市要的：街景貼圖、模型。引擎馬上就要，現在就排進去
        // 玩家自己的車排最前：引擎現在 6 秒左右就能上街（開機運算改成讀烘焙資料之後比網路快），
        // 模型照清單順序排在貼圖後面的話，4G 上玩家的機車要到 12 秒才到，上街頭幾秒騎的是替代外形。
        // 人物（路人、具名角色）排在玩家的車後面、街景貼圖前面：上街第一眼看到的是人，
        // 貼圖晚到只是街面先用底色；人晚到則是一兩秒的程式替身（手機 4G 模擬實測路人上街後 1–2.4 秒才換成模型）。
        const people = Object.keys(manifest.models).filter((key) => /^(walker|npc)_/.test(key)).sort((a, b) => b.startsWith('npc_') - a.startsWith('npc_'));
        const mine = ['rider_scooter', 'grandma_scooter', ...people].map((key) => manifest.models[key]?.src).filter(Boolean);
        const city = [
          ...mine,
          ...images.map(([, i]) => i?.src).filter((src) => src?.startsWith('assets/tex/')),
          ...Object.values(manifest.models).map((m) => m?.src).filter((src) => !mine.includes(src)),
        ];
        const cityDone = group(city.filter(Boolean).map(abs));
        // 選完職能馬上要的：職能立繪、序幕第一張插畫（照螢幕方向挑一張）、開場影片與它的封面。
        // 可有可無（沒抓到用到時再載），等瀏覽器有空再排；排在城市那一批後面
        rest = new Promise((resolve) => later(() => {
          const opening = lite() ? [] : [
            ...images.filter(([key]) => key.startsWith('role_')).map(([, i]) => i?.src),
            shownSrc('loc_home'),
            manifest.videos.intro?.poster,
            manifest.videos.intro?.src,
          ];
          Promise.all([cityDone, group(opening.filter(Boolean).map(abs), 4)]).then(() => {
            document.removeEventListener('visibilitychange', onVisibility);
            worker?.terminate();
            worker = null;
            resolve();
          });
        }));
        return rest;
      },
    };
    return warming;
  };

  /**
   * 預先解碼劇照：設定下一個目的地時就把那張圖下載並解碼（img.decode() 在背景執行緒），
   * 抵達後 art() 顯示同一個網址時直接用解碼好的圖，不在主執行緒同步解碼大圖。
   * 只留下一個目的地的那一張（一張 1080×1920 解開約 8 MB）；切到背景或記憶體吃緊時放掉；
   * 省流量或記憶體小的裝置不預先解碼。
   * 第三輪記憶體：觸控裝置（手機、平板）也不預先解碼（第四輪起電腦預設畫質也不做）。img.decode() 不只解碼，還會把整張圖（1080×1920 是 8.3 MB）
   * 先送進繪圖行程；瀏覽器送這種大圖用的共用緩衝會長到 16 MB 而且不縮回去，renderer 與繪圖行程各算一次——
   * 實測手機模擬按下自動前往後十幾秒內兩個行程各多約 30 MB（r3-mem-spike.mjs --rideDump 的 transfer_buffer 6 → 38 MB），
   * 正好疊在沿路展開街區的時候。不預先解碼的話這筆要到抵達、任務畫面出現時才發生（那時引擎剛回收過一次）。
   * 圖本身用 decoding="async"，顯示時仍是背景解碼，不卡主執行緒；只是劇照可能晚一兩格出現。
   */
  let decodedStill = null;
  const coarsePointer = matchMedia('(pointer: coarse)').matches;
  // 第四輪記憶體：電腦沒有開「高畫質」（main.js 在 <html> 加 .lean）也不預先解碼，理由同上（電腦的劇照是 1920×1080，同樣 8 MB）。
  const leanQuality = () => document.documentElement.classList.contains('lean');
  const predecode = (key) => {
    const url = shownSrc(key);
    if (!url || saveData() || memory.tier === 'low' || coarsePointer || leanQuality()) return;
    if (decodedStill?.url === url) return;
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    img.decode().catch(() => {});
    decodedStill = { url, img }; // 上一張沒人拿著了，交給瀏覽器回收
  };
  memory.onTrim(() => {
    decodedStill = null;
    sweepArt(true);
  });

  return { manifestOk, missing, hasImage, imageSrc, shownSrc, video, art, releaseArt, loadImage, markMissing, toneOf, audio, setAudio, voicesReady, warmTitle, warmEngine, predecode, memory };
}
