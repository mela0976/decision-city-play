// 小工具：建 DOM、可中止的等待。內容文字一律走 textContent，不用 innerHTML。

export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  if (props) {
    for (const [key, value] of Object.entries(props)) {
      if (value == null || value === false) continue;
      if (key === 'class') el.className = value;
      else if (key === 'text') el.textContent = value;
      else if (key === 'dataset') Object.assign(el.dataset, value);
      else if (key === 'vars') for (const [k, v] of Object.entries(value)) el.style.setProperty(k, v);
      else if (key.startsWith('on') && typeof value === 'function') el.addEventListener(key.slice(2).toLowerCase(), value);
      else if (value === true) el.setAttribute(key, '');
      else el.setAttribute(key, value);
    }
  }
  append(el, kids);
  return el;
}

function append(el, kids) {
  for (const kid of kids) {
    if (kid == null || kid === false) continue;
    if (Array.isArray(kid)) append(el, kid);
    else el.append(kid);
  }
}

/**
 * 清單裡的插畫（選角的立繪、年度選擇的封面、長輩圖的底圖縮圖）：捲到附近才下載與解碼。
 * 傳入 assets.art() 剛做好的那一塊，同一輪就要呼叫——Chrome 與 Firefox 在這一輪結束才送出圖的請求，來得及改；
 * Safari 設 src 當下就送，這裡等於沒做事（照常載入，不會壞）。
 */
export function lazyArt(box) {
  const img = box?.querySelector?.('img');
  if (img) img.loading = 'lazy';
  return box;
}

/**
 * 畫面收掉之後放掉裡面插畫解碼好的畫素（一張滿版圖解開約 6–8 MB，手機記憶體有限）。
 * assets.releaseArt 是素材模組提供的；還沒有那個介面的版本就什麼都不做，交給瀏覽器自己回收。
 * 規則：放掉過的 .art 節點不再放回畫面，要顯示就重新呼叫 assets.art()。
 */
export function releaseArt(assets, root) {
  if (root) assets?.releaseArt?.(root);
}

/** 換掉 el 的內容；null 與 false 會略過（原生 replaceChildren 會把 null 變成文字）。 */
export function fill(el, ...kids) {
  el.replaceChildren();
  append(el, kids);
  return el;
}

/**
 * 方向鍵在一組按鈕之間移動焦點（抉擇、問答用）：右／下到下一個，左／上到上一個。
 * 焦點到了哪一顆，空白鍵或 Enter 就按哪一顆（瀏覽器原生行為）。
 */
export function arrowFocus(panel, getButtons) {
  panel.addEventListener('keydown', (e) => {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!step || e.ctrlKey || e.metaKey || e.altKey) return;
    const buttons = getButtons().filter((b) => !b.disabled && b.offsetParent !== null);
    if (!buttons.length) return;
    e.preventDefault();
    const at = buttons.indexOf(document.activeElement);
    const next = at < 0 ? (step > 0 ? 0 : buttons.length - 1) : (at + step + buttons.length) % buttons.length;
    buttons[next].focus({ preventScroll: false });
  });
}

/**
 * 內容比畫面高時整層可以捲的畫面（抉擇、問答、單據、結局）：還有內容的那一邊標在 data-more 上（up、down），
 * CSS 把那一邊的邊緣淡出（見 base.css「可以捲動的畫面」），看得出還能往哪邊捲；放得下的時候什麼都不標。
 * 只在捲動、大小改變、內容增減時重算，而且都在瀏覽器排完版之後才讀（scroll 事件、ResizeObserver），
 * 不會逼出額外的版面計算；改標記留到下一格再寫，不在 ResizeObserver 的回呼裡動版面。
 * 節點拿掉之後觀察對象跟著回收，不必另外停。
 */
export function scrollCue(el) {
  let shown = '';
  let next = '';
  let queued = false;
  const write = () => {
    queued = false;
    if (next === shown) return;
    shown = next;
    if (shown) el.dataset.more = shown;
    else delete el.dataset.more;
  };
  const update = () => {
    const max = el.scrollHeight - el.clientHeight;
    const top = el.scrollTop;
    next = max <= 2 ? '' : [top > 2 ? 'up' : '', top < max - 2 ? 'down' : ''].filter(Boolean).join(' ');
    if (next !== shown && !queued) {
      queued = true;
      requestAnimationFrame(write);
    }
  };
  el.addEventListener('scroll', update, { passive: true });
  const sizes = new ResizeObserver(update);
  sizes.observe(el);
  for (const kid of el.children) sizes.observe(kid);
  new MutationObserver((list) => {
    for (const change of list) for (const node of change.addedNodes) if (node.nodeType === 1) sizes.observe(node);
  }).observe(el, { childList: true });
  return el;
}

/**
 * 把「有沒有面板開著」與「舞台現在是哪個階段」鏡射到 <body>（data-sheet、data-phase），給 CSS 當普通的屬性選擇器用。
 * 原本 CSS 寫的是 body:has(dialog[open]) 與 body:has(#stage[data-phase=…])：:has() 掛在 body 上，
 * 整份文件任何地方增減節點（開面板、逐字字幕、提示訊息）瀏覽器都得回頭重新核對；量起來面板開關一輪有四分之一花在這裡。
 * 面板是 index.html 裡固定的那幾個 <dialog>；open 屬性與 data-phase 一變就同步（同一格畫面內）。只需要叫一次。
 */
let mirrored = false;
export function mirrorStage(stage) {
  const body = document.body;
  if (!body || mirrored) return;
  mirrored = true;
  const sheets = [...document.querySelectorAll('dialog')];
  const sync = () => {
    const open = sheets.some((d) => d.open);
    if (open !== body.hasAttribute('data-sheet')) body.toggleAttribute('data-sheet', open);
    const phase = stage.dataset.phase || '';
    if (body.dataset.phase !== phase) body.dataset.phase = phase;
  };
  const watch = new MutationObserver(sync);
  for (const dialog of sheets) watch.observe(dialog, { attributes: true, attributeFilter: ['open'] });
  watch.observe(stage, { attributes: true, attributeFilter: ['data-phase'] });
  sync();
}

export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export function abortError() {
  return new DOMException('flow aborted', 'AbortError');
}

/**
 * 包一個可中止的互動：signal 中止時先跑 cleanup，再以 AbortError 結束。
 * run(resolve) 可回傳 cleanup 函式。
 */
export function interaction(signal, run) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError());
      return;
    }
    let cleanup = null;
    let settled = false;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup?.();
      reject(abortError());
    };
    const done = (value) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', onAbort);
      cleanup?.();
      resolve(value);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    cleanup = run(done) || null;
  });
}

export function wait(ms, signal) {
  return interaction(signal, (done) => {
    const id = setTimeout(done, ms);
    return () => clearTimeout(id);
  });
}

export function formatDelta(n) {
  return n > 0 ? `+${n}` : `−${Math.abs(n)}`;
}

export function clockToHours(clock) {
  const [hh, mm] = String(clock || '').split(':').map(Number);
  if (!Number.isFinite(hh)) return 8;
  return hh + (Number.isFinite(mm) ? mm / 60 : 0);
}

export function hoursToClock(hours) {
  const total = Math.round((((hours % 24) + 24) % 24) * 60);
  const hh = String(Math.floor(total / 60) % 24).padStart(2, '0');
  const mm = String(total % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}
