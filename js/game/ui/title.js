// 標題畫面：主視覺滿版，標誌是一支直式霓虹招牌；開始／繼續／年鑑。
// 輸入阿嬤代碼（grandma.json 的 unlock.titleCode）或連點標誌七下會呼叫 onSecret。

import { h, arrowFocus, releaseArt } from '../dom.js?v=13a65466';
import { T, ZH_T } from '../strings.js?v=13a65466';
import { langSwitch } from './lang-switch.js?v=13a65466';

const TAPS_NEEDED = 7;
const TAP_WINDOW_MS = 4000;

export function showTitle({ screen, assets, canContinue, continueNote, grandmaOn, secretCode, badge, error, onStart, onContinue, onProposal, onYears = null, onJudge = null, onSecret, onRetry, onFixtures }) {
  // 霓虹招牌是街景的一部分，各語言都掛中文原名；讀屏念目前語言的名字
  const signs = [...ZH_T.name].map((ch, i) => h('span', { class: `sign sign--${i + 1}`, 'aria-hidden': 'true', text: ch }));
  const logo = h('h1', { class: 'logo', 'aria-label': T.name }, signs, h('span', { class: 'logo-en', 'aria-hidden': 'true', text: T.nameEn }));

  let actions;
  if (error) {
    actions = h(
      'div',
      { class: 'title-actions' },
      h('p', { class: 'title-error', role: 'alert' }, h('strong', { text: T.contentFailed }), h('span', { text: error })),
      h('button', { type: 'button', class: 'btn btn--primary', 'data-primary': true, onClick: onRetry, text: T.retryContent }),
      h('button', { type: 'button', class: 'btn', onClick: onFixtures, text: T.useFixtures }),
    );
  } else {
    actions = h(
      'nav',
      { class: 'title-actions', 'aria-label': T.menu },
      // 有存檔時動作鍵是「繼續」，免得一按就把進度蓋掉
      h('button', { type: 'button', class: `btn btn--big${canContinue ? '' : ' btn--primary'}`, id: 'title-start', 'data-primary': !canContinue, onClick: onStart, text: T.start }),
      // 「繼續」上直接寫出會回到誰、幾點，按下去之前就知道會發生什麼
      h(
        'button',
        { type: 'button', class: `btn btn--big${canContinue ? ' btn--primary' : ''}`, id: 'title-continue', 'data-primary': canContinue, disabled: !canContinue, onClick: onContinue },
        h('span', { text: T.resume }),
        canContinue && continueNote ? h('small', { class: 'btn-note', text: continueNote }) : null,
      ),
      h('button', { type: 'button', class: 'btn btn--big', id: 'title-proposal', onClick: onProposal, text: T.proposal }),
      // 破關過一次才出現：挑一年單獨重玩、補支線
      onYears ? h('button', { type: 'button', class: 'btn btn--big', id: 'title-years', onClick: onYears, text: T.replay.button }) : null,
    );
  }

  arrowFocus(actions, () => [...actions.querySelectorAll('button:not([disabled])')]);

  // 標題主視覺是首屏最大的一張圖（LCP）：圖的請求在這一輪結束才送出，先標成高優先
  const art = assets.art('title_key', { kind: 'cover', className: 'title-art' });
  const artImg = art.querySelector('img');
  if (artImg) {
    artImg.fetchPriority = 'high';
    // 原圖尺寸（橫式 1600×900、直式 1080×1920）。版面由外框決定，這裡讓瀏覽器在圖到之前就知道比例
    artImg.setAttribute('width', '1600');
    artImg.setAttribute('height', '900');
    const tall = art.querySelector('source');
    tall?.setAttribute('width', '1080');
    tall?.setAttribute('height', '1920');
  }

  const root = h(
    'section',
    { class: `title${grandmaOn ? ' is-grandma' : ''}` },
    art,
    h('div', { class: 'title-scrim', 'aria-hidden': 'true' }),
    h('div', { class: 'title-main' }, logo, h('p', { class: 'title-hook', text: T.hook })),
    actions,
    badge ? h('p', { class: 'title-badge', text: badge }) : null,
    // 右上角：語言切換，旁邊（窄螢幕在下面）是給評審的 2026 速覽
    h('div', { class: 'title-corner' }, langSwitch(), onJudge && !error ? h('button', { type: 'button', class: 'btn btn--small title-judge', id: 'title-judge', onClick: onJudge, text: T.judge.button }) : null),
  );

  let taps = [];
  const onLogoTap = () => {
    if (!onSecret) return;
    const now = performance.now();
    taps = taps.filter((t) => now - t < TAP_WINDOW_MS);
    taps.push(now);
    logo.classList.remove('is-tapped');
    void logo.offsetWidth;
    logo.classList.add('is-tapped');
    if (taps.length >= TAPS_NEEDED) {
      taps = [];
      onSecret('taps');
    }
  };
  logo.addEventListener('click', onLogoTap);

  let typed = '';
  const code = String(secretCode || '').toUpperCase();
  const onKey = (e) => {
    if (!code || !onSecret || e.ctrlKey || e.metaKey || e.altKey || e.key.length !== 1) return;
    typed = (typed + e.key.toUpperCase()).slice(-code.length);
    if (typed === code) {
      typed = '';
      onSecret('code');
    }
  };
  window.addEventListener('keydown', onKey);

  screen.replaceChildren(root);
  root.querySelector('[data-primary]')?.focus({ preventScroll: true });

  return {
    setGrandma(on) {
      root.classList.toggle('is-grandma', on);
    },
    destroy() {
      window.removeEventListener('keydown', onKey);
      root.remove();
      releaseArt(assets, root);
    },
  };
}
