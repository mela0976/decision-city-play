// 下方提示列：永遠在畫面底部置中。左段是現在要做什麼，右段是現在能按什麼；按鍵名稱用小鍵帽。
// 沒有東西可寫（或玩家關了操作提示）時整列收掉，#stage 的 data-hint 設成 off：CSS 把留給提示的那一列高度（--hint-h）歸零，
// 按鈕與內容往下用滿。臨時提醒（setNote）不佔那一列，浮在畫面上。

import { h, fill, mirrorStage } from '../dom.js?v=49a66a1c';

export function createHint({ root, stage }) {
  // 提示列是最早建立的介面元件（標題出現之前）：面板開著時要把它藏起來，藏不藏看 body 上的 data-sheet，順手在這裡接上
  mirrorStage(stage);
  const taskEl = root.querySelector('#hint-task');
  const keysEl = root.querySelector('#hint-keys');
  let enabled = true;
  let last = '';
  let content = false;
  let flashTimer = 0;
  let note = null;
  const noteEl = h('span', { class: 'hint-note', hidden: true });
  root.prepend(noteEl);

  // 手指按下去的那一瞬間，輸入方式從鍵盤換成觸控，提示列要收掉；但 #stage 的 data-hint 一變，留給提示列的那一列高度跟著歸零，
  // 標題的按鈕整排往下移四十幾像素——手指還沒放開，放開時那一下 click 就落在上面那一顆（想按「繼續」卻按到「開始新的一天」）。
  // 所以按著的時候提示列照樣先藏起來，版面等手指放開、click 送完之後才收。
  let pressing = false;
  let collapseLater = false;
  const release = () => {
    pressing = false;
    if (!collapseLater) return;
    collapseLater = false;
    setTimeout(sync, 120);
  };
  window.addEventListener('pointerdown', () => { pressing = true; }, true);
  window.addEventListener('pointerup', release, true);
  window.addEventListener('pointercancel', release, true);

  function sync() {
    const on = enabled && content;
    const state = on ? 'on' : 'off';
    if (stage.dataset.hint !== state) {
      if (state === 'off' && stage.dataset.hint === 'on' && pressing) collapseLater = true;
      else stage.dataset.hint = state;
    }
    const hidden = !note && !on;
    if (root.hidden !== hidden) root.hidden = hidden;
    // 只有臨時提醒、沒有按鍵提示：不佔底部那一列，位置由 CSS 另外排
    root.classList.toggle('is-note-only', !!note && !on);
    if (taskEl.hidden !== !(on && taskEl.textContent)) taskEl.hidden = !(on && taskEl.textContent);
    if (keysEl.hidden !== !on) keysEl.hidden = !on;
  }

  // 街上的提示跟著引擎的事件換字。自動前往巡航得快，有些狀態只維持一兩格畫面就過去了——
  // 快到路口時號誌剛好轉綠（「紅燈停等」閃一下）、抵達的那一瞬間緊接著空拍（「到了 某地」閃一下）——
  // 字還沒看清楚就換掉，整列還會跟著寬度跳一下。所以街上要顯示新的一段字時等一下才畫上去，
  // 這段時間內又換回原樣、換成別的、或畫面已經切到過場，中間那一段就不畫。
  // 整列收掉，以及過場與選單裡的提示（會牽動版面留給提示列的高度），照舊立刻換。
  const SETTLE_MS = 200;
  let settleTimer = 0;
  let queued = null;
  let flashAfter = 0;

  const apply = ({ task, parts }, signature) => {
    last = signature;
    content = !!task || parts.length > 0;
    taskEl.textContent = task || '';
    const nodes = [];
    parts.forEach((item, i) => {
      if (i > 0) nodes.push(h('span', { class: 'hint-sep', 'aria-hidden': 'true', text: '·' }));
      nodes.push(h('span', { class: 'hint-part' }, item.keys.map((key) => h('kbd', { text: key })), item.text ? h('span', { text: item.text }) : null));
    });
    fill(keysEl, nodes);
    sync();
  };

  const flashNow = (ms) => {
    clearTimeout(flashTimer);
    if (root.hidden) return;
    root.classList.remove('is-flash');
    void root.offsetWidth;
    root.classList.add('is-flash');
    flashTimer = setTimeout(() => root.classList.remove('is-flash'), ms);
  };

  const render = (hint) => {
    const signature = JSON.stringify([hint.task, hint.parts]);
    // 同一段字又來一次（引擎的事件很密）：照原本排好的時間畫，不重新起算
    if (queued && queued.signature === signature) return;
    clearTimeout(settleTimer);
    queued = null;
    if (signature === last) {
      flashAfter = 0;
      return;
    }
    const street = stage.dataset.phase === 'play' && !stage.dataset.scene;
    if (street && (!!hint.task || hint.parts.length > 0)) {
      queued = { hint, signature };
      settleTimer = setTimeout(() => {
        const next = queued;
        queued = null;
        if (!next) return;
        apply(next.hint, next.signature);
        // 等著畫的這段期間有人要它閃一下：畫上去之後補閃
        if (flashAfter) flashNow(flashAfter);
        flashAfter = 0;
      }, SETTLE_MS);
      return;
    }
    flashAfter = 0;
    apply(hint, signature);
  };

  sync();

  return {
    set: render,
    /** 短暫放大閃一下，提醒玩家往下看。 */
    flash(ms = 2600) {
      if (queued) flashAfter = ms;
      else flashNow(ms);
    },
    /** 一則臨時的提醒（例如「點一下開啟聲音」），放在提示列最前面；傳 null 收掉。就算玩家關了操作提示也會顯示。 */
    setNote(text) {
      note = text || null;
      noteEl.textContent = note || '';
      noteEl.hidden = !note;
      sync();
    },
    get enabled() {
      return enabled;
    },
    setEnabled(flag) {
      enabled = !!flag;
      sync();
    },
  };
}
