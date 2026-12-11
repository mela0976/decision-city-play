// 進入點：讀素材清單與內容（?fixtures=1 用假資料；真的內容讀不到時在標題畫面顯示可重試的錯誤），建立遊戲、顯示標題；
// 引擎在背景載入（真的載不到或 ?mock=1 就用假引擎），好了再接到遊戲上。

import { installErrorGuard } from './game/errors.js?v=13a65466';
import { installCrashNotice } from './game/crash-notice.js?v=13a65466';
import { VERSION } from './game/version.js?v=13a65466';
import { registerServiceWorker } from './game/sw-register.js?v=13a65466';
import { loadAssets } from './game/assets.js?v=13a65466';
import { loadContent } from './game/content.js?v=13a65466';
import { createStore, chooseMemTier, highQuality, takeResumeAfterReload } from './game/save.js?v=13a65466';
import { createSound, voiceKey } from './game/sound.js?v=13a65466';
import { Game } from './game/game.js?v=13a65466';
import { showTitle } from './game/ui/title.js?v=13a65466';
import { createHint } from './game/ui/hint.js?v=13a65466';
import { hintFor } from './game/hints.js?v=13a65466';
import { T, LANG } from './game/strings.js?v=13a65466';
import { createBootProgress } from './game/boot-progress.js?v=13a65466';

const params = new URLSearchParams(window.location.search);
const opts = {
  mock: params.get('mock') === '1',
  fixtures: params.get('fixtures') === '1',
  debug: params.get('debug') === '1',
};
// 第四輪記憶體：沒有開「高畫質」時，介面也用省記憶體的樣式（不做背景模糊，見 css/base.css 的 .lean）。
// 越早設越好（標題畫面就有面板）；被瀏覽器收掉過的裝置在 chooseMemTier 之後再確認一次。
document.documentElement.classList.toggle('lean', !highQuality());

const $ = (id) => document.getElementById(id);
// 先裝錯誤攔截：之後任何一步出錯都會記進本機紀錄，並顯示可以回到路上、重新整理或複製資訊的錯誤卡。
const guard = installErrorGuard({ root: document.body });
// 上次在前景被瀏覽器強制關閉（手機記憶體不足）時，說明原因
installCrashNotice({ root: document.body });
document.documentElement.dataset.version = VERSION;
// 再次造訪不必重新下載、離線也開得了標題；只在發布版註冊，等頁面載完、瀏覽器有空才做（網址加 ?sw=0 可解除）
registerServiceWorker();
if (opts.debug) window.__DC_ERRORS__ = guard;

// SEO：canonical 指向目前網址本身。帶 ?lang= 的是該語言的正式網址；不帶的依瀏覽器語言顯示，是 hreflang 的 x-default。
// 基準網址取 index.html 的 og:url（正式站網址），本機或其他參數（?mock、?debug）都不會寫進 canonical。
{
  const base = document.querySelector('meta[property="og:url"]')?.content;
  if (base) {
    const url = new URL(base);
    const urlLang = params.get('lang');
    if (['zh', 'en', 'ja'].includes(urlLang)) url.searchParams.set('lang', urlLang);
    const link = document.querySelector('link[rel="canonical"]') || document.head.appendChild(Object.assign(document.createElement('link'), { rel: 'canonical' }));
    link.href = url.href;
    document.querySelector('meta[property="og:url"]')?.setAttribute('content', url.href);
  }
}

// i18n：index.html 寫的是中文；譯版在這裡換掉頁面標題、說明與無障礙標籤（<html lang> 由 lang.js 設定）
if (LANG !== 'zh') {
  document.title = T.metaTitle;
  for (const sel of ['meta[name="description"]', 'meta[property="og:description"]', 'meta[name="twitter:description"]']) document.querySelector(sel)?.setAttribute('content', T.metaDesc);
  for (const sel of ['meta[property="og:title"]', 'meta[property="og:site_name"]', 'meta[name="twitter:title"]']) document.querySelector(sel)?.setAttribute('content', T.metaTitle);
  document.querySelector('meta[property="og:locale"]')?.setAttribute('content', LANG === 'ja' ? 'ja_JP' : 'en_US');
  $('city')?.setAttribute('aria-label', T.a11yCity);
  $('hud-clock')?.setAttribute('aria-label', T.a11yClock);
  $('boot-plate').textContent = T.loading;
}
const els = {
  stage: $('stage'),
  world: $('world'),
  canvas: $('city'),
  minimap: $('minimap'),
  scene: $('scene'),
  hud: $('hud'),
  layer: $('layer'),
  screen: $('screen'),
  toasts: $('toasts'),
  hint: $('hint'),
  pause: $('pause-plate'),
  menu: $('menu'),
  proposal: $('proposal'),
  judge: $('judge'),
  sidelist: $('sidelist'),
  elder: $('elder'),
  manual: $('manual'),
  confirm: $('confirm'),
};
els.dialogs = [els.menu, els.proposal, els.judge, els.sidelist, els.elder, els.manual, els.confirm];

// 手機上任務牌可能折成兩行、還有靈感計數：量 HUD 實際的底邊，提示訊息一律排在它下面（CSS 的 --hud-bottom）。
// 只看那幾塊的大小（出現、消失、折行都會變）：ResizeObserver 的回呼在瀏覽器排完版之後才跑，這時讀位置不會逼出額外的版面計算。
// 以前用 MutationObserver 盯整個 HUD 的文字與屬性，倒數與靈感距離每跳一次就強制重排一次。
// 值有變才寫，而且只寫在用到它的 #toasts 上（寫在 #stage 會讓整個舞台的樣式重算）。
let watchHud = () => {};
try {
  const BLOCKS = '.hud-task, .hud-meters, .hud-id, #hud-inspire, .hud-corner, #coach';
  let lastBottom = -1;
  const syncHudBottom = () => {
    const top = els.stage.getBoundingClientRect().top;
    let bottom = 0;
    for (const el of els.hud.querySelectorAll(BLOCKS)) {
      const r = el.getBoundingClientRect();
      if (r.height) bottom = Math.max(bottom, r.bottom - top);
    }
    bottom = Math.round(bottom);
    if (bottom === lastBottom) return;
    lastBottom = bottom;
    els.toasts.style.setProperty('--hud-bottom', `${bottom}px`);
  };
  const observer = new ResizeObserver(syncHudBottom);
  // 靈感計數是遊戲建好之後才加進 HUD 的，那時再呼叫一次（同一個元素重複 observe 沒有副作用）
  watchHud = () => {
    observer.observe(els.hud);
    for (const el of els.hud.querySelectorAll(BLOCKS)) observer.observe(el);
  };
  watchHud();
} catch {
  /* 舊瀏覽器沒有 ResizeObserver：維持 CSS 的固定位置 */
}
// 遊戲內畫面的樣式（index.html 裡標 data-late 的那幾份）不擋第一次繪製，載入畫面與標題先出來。
// 這裡等它們都套用了才往下：標題交給遊戲、進任何遊戲畫面之前樣式一定到齊。
// load 事件會來兩次：第一次是 preload 下載完（這時 onload 把它換成樣式表），第二次才是樣式套用，所以看 link.sheet。
const stylesReady = Promise.all(
  [...document.querySelectorAll('link[data-late]')].map(
    (link) =>
      new Promise((resolve) => {
        const check = () => {
          if (link.sheet) resolve();
        };
        check();
        link.addEventListener('load', check);
        link.addEventListener('error', resolve, { once: true });
        setTimeout(resolve, 10000);
      }),
  ),
);
const progress = createBootProgress($('boot-plate'));
els.pause.textContent = T.paused;

/** 換一張全新的 canvas：真引擎初始化到一半失敗時，舊 canvas 可能已經被綁了別種 context。 */
function freshCanvas(key) {
  const old = els[key];
  const next = old.cloneNode(false);
  old.replaceWith(next);
  els[key] = next;
  return next;
}

async function loadEngine() {
  if (!opts.mock) {
    try {
      progress.start('code');
      const mod = await import('./engine/index.js?v=13a65466');
      progress.done('code');
      progress.start('city');
      const engine = await mod.createEngine({ canvas: els.canvas, minimapCanvas: els.minimap });
      progress.done('city');
      return { engine, kind: 'real' };
    } catch (err) {
      console.warn('[決策之城] 真引擎載入失敗，改用假引擎。', err);
      for (const node of els.world.querySelectorAll('[class^="dc-engine-"], [class*=" dc-engine-"]')) node.remove();
      freshCanvas('canvas');
      freshCanvas('minimap');
    }
  }
  // 玩家可能正看著載入畫面等這一步（已經走到要上街了）：步驟寫「建立城市」
  progress.start('city');
  const mock = await import('./game/dev/mock-engine.js?v=13a65466');
  const engine = await mock.createEngine({ canvas: els.canvas, minimapCanvas: els.minimap });
  progress.done('code');
  progress.done('city');
  return { engine, kind: 'mock' };
}

// 第五輪記憶體：選完職能、畫面整個換成序幕的那一下（本來就會頓一下）請瀏覽器回收一次（engine/3d/gpu-only.js 的 reclaimNow）。
// 標題與選職能期間，引擎在背景做暖身工作（招牌排版、陣列裁切、遠處區塊壓縮、貼圖預先上傳），留下近百 MB 等著回收的暫時物件；
// 不回收的話會一路帶到序幕與上街（1920×1080 實測：上街前 renderer 的最高值 598–610 → 570–574 MB，最高點變成在標題畫面）。
// 只在標準級（沒開高畫質）、沒有 ?reclaim=0 時做；只做一次。
function reclaimAfterRolePick() {
  if (highQuality() || new URLSearchParams(location.search).get('reclaim') === '0') return;
  let last = els.stage.dataset.phase;
  const watch = new MutationObserver(() => {
    const now = els.stage.dataset.phase;
    if (last === 'select' && now !== 'select') {
      watch.disconnect();
      setTimeout(() => import('./engine/3d/gpu-only.js?v=13a65466').then((m) => m.reclaimNow()).catch(() => {}), 0);
    }
    last = now;
  });
  watch.observe(els.stage, { attributes: true, attributeFilter: ['data-phase'] });
}

async function boot() {
  const store = createStore();
  progress.start('assets');
  progress.start('content');
  const assets = await loadAssets();
  // 畫質分級（引擎載入前讀 DC_MEM_TIER，見 3d/city-primitives.js；規則見 game/save.js 的 chooseMemTier）：
  // 上次玩到一半在前景被瀏覽器收掉（記憶體不足）：這台裝置之後都用最省記憶體的一級，並取消高畫質；
  // 記在 localStorage：只看「上一次」的話，換成省記憶體之後玩得順，下一次又會回到原本那一級再被收掉。
  // 玩家在選單打開「高畫質」：用原本的電腦畫質（需要較多記憶體）。
  const memTier = chooseMemTier({ killed: !!assets.memory?.killedLastTime });
  if (memTier) globalThis.DC_MEM_TIER = memTier;
  document.documentElement.classList.toggle('lean', !highQuality());
  progress.done('assets');
  // P1 perf：標題主視覺最先抓；引擎檔案在標題期間背景下載（不執行），標題畫好才建城市。
  assets.warmTitle?.();
  if (!opts.mock) {
    progress.start('code');
    assets.warmEngine?.();
  }
  const prefs = store.readPrefs();
  // 聲音：第一次使用者操作之後才啟動，檔案用到才載，所以不會拖慢標題畫面。
  const sound = createSound({
    assets,
    prefs: { volumes: prefs.volumes, muted: prefs.muted ?? prefs.sound === false },
    onPrefs: (next) => store.writePrefs({ ...store.readPrefs(), ...next }),
  });

  let game = null;
  // 內容還沒載入成功時，動作鍵與提示列由這裡先頂著。
  const hint = createHint({ root: els.hint, stage: els.stage });
  window.addEventListener('keydown', (e) => {
    if (game || !['Enter', ' ', 'e', 'E'].includes(e.key) || e.repeat) return;
    const primary = els.screen.querySelector('[data-primary]');
    if (primary && document.activeElement !== primary) primary.click();
  });
  const inputMode = () => (matchMedia('(pointer: coarse)').matches ? 'touch' : 'keyboard');

  // P1 perf：引擎只建一次；標題畫好（或最多等 2.5 秒）才開始執行引擎程式。
  let engineInfo = null;
  const engineReady = () => (engineInfo ??= loadEngine().then((info) => {
    info.engine.setPaused(true);
    info.engine.setInputEnabled(false);
    info.engine.start();
    if (info.kind === 'real') reclaimAfterRolePick();
    return info;
  }));

  const startWith = async (useFixtures) => {
    let content;
    try {
      progress.start('content');
      content = await loadContent({ useFixtures });
      progress.done('content');
    } catch (err) {
      // PRD 第 10 節：內容載入失敗時留在標題畫面，顯示可重試的錯誤，不進入遊戲。
      els.stage.dataset.phase = 'title';
      hint.set(hintFor({ kind: 'error' }, inputMode()));
      const ui = showTitle({
        screen: els.screen,
        assets,
        error: err?.message || String(err),
        onRetry: () => {
          ui.destroy();
          startWith(useFixtures);
        },
        onFixtures: () => {
          ui.destroy();
          startWith(true);
        },
      });
      progress.finish();
      return;
    }
    if (content.source === 'fixtures') {
      // 假資料自帶一份極短的測試音，讓聲音的行為（該播、該停）在沒有正式音檔時也驗得到。
      const { buildFixtureAudio } = await import('./game/dev/fixtures/audio.js?v=13a65466');
      assets.setAudio(buildFixtureAudio(content, voiceKey));
    }

    // 遊戲不必等城市：標題、選職能、序幕、開場影片與各面板都不需要街景，城市在背景建。
    // 玩家走到真的要上街的那一步而引擎還沒好，遊戲才蓋上載入畫面（百分比照走），好了自動接續（game.js 的 afterWorld）。
    // 第二批樣式這時通常早就到了（和第一批同時下載，內容檔還要再等一輪）。
    await stylesReady;
    game = new Game({ content, assets, store, sound, hint, els, opts });
    watchHud();
    guard.setActions({
      unstuck: () => {
        if (game.inGame && game.free) game.unstuck();
        game.syncWorld();
        game.focusCanvas();
      },
      recovered: () => game.toast(T.oops.recovered),
    });
    guard.setContext(() => game.errorContext());
    // 引擎還沒接上的這段期間 #stage[data-boot="early"]（測試用它判斷「整個開機完成」）
    els.stage.dataset.boot = 'early';
    progress.done('title');
    game.showTitle();
    // 在選單切換畫質會重新載入頁面：載入後直接接續存檔，不停在標題（和按「繼續」一樣，回到最近的存檔點）
    if (takeResumeAfterReload() && game.committed?.roleId) game.continueRun();
    if (opts.debug) {
      const { mountDebug } = await import('./game/ui/debug.js?v=13a65466');
      mountDebug({ game, content });
      window.__DC_GAME__ = game;
    }
    // P1 perf：標題主視覺畫上去之後才開始建城市，引擎的下載與運算不跟標題搶
    await titlePainted();
    if (!opts.mock) assets.warmEngine?.().afterTitle();
    const { engine, kind } = await engineReady();
    game.attachEngine(engine, kind);
    watchHud(); // 互動教學的面板是引擎接上之後才加進 HUD 的
    delete els.stage.dataset.boot;
    progress.finish();
  };

  await startWith(opts.fixtures);
}

/** 標題主視覺載完（最多等 2.5 秒）且畫上去；玩家已經離開標題（按了開始）就不等了。 */
function titlePainted() {
  const img = els.screen.querySelector('.title-art img');
  return new Promise((resolve) => {
    const left = new MutationObserver(() => {
      if (els.stage.dataset.phase !== 'title') done();
    });
    const done = () => {
      left.disconnect();
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    };
    if (!img || img.complete || els.stage.dataset.phase !== 'title') {
      done();
      return;
    }
    left.observe(els.stage, { attributes: true, attributeFilter: ['data-phase'] });
    img.addEventListener('load', done, { once: true });
    img.addEventListener('error', done, { once: true });
    setTimeout(done, 2500);
  });
}

boot().catch((err) => {
  console.error('[決策之城] 啟動失敗', err);
  guard.report(err, 'boot');
  progress.fail();
  $('boot-plate').textContent = `${T.contentFailed} ${err?.message || ''}`;
});
