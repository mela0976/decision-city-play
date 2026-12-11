// 下方提示列的內容：依目前狀態與輸入方式（鍵盤或觸控）決定。
// 回傳 { task, parts }；parts 每段是 { keys: [鍵帽…], text }。
//
// 原則：提示列只寫「版面本身看不出來」的事。
// - 鍵盤：畫面上的按鈕看不出要按哪個鍵，所以列出鍵帽；畫面已經寫明的事（這是任務卡、在跟誰說話）不再重複一塊牌子。
// - 觸控：按鈕就在畫面上，「點一下 繼續」這類字不寫；只留看不出來的狀態（紅燈停等、動搖桿取消、右下動作鈕現在會做什麼）。
// 沒東西可寫時提示列整列收掉，底部那一列高度還給畫面。

import { T, KEY, HINT } from './strings.js?v=13a65466';

// A24 the engine publishes wait transitions on its canvas before refreshing the ride hint.
let waitingForSignal=false;
globalThis.document?.addEventListener('signal:wait',event=>{waitingForSignal=event.detail.seconds>0;});

const part = (keys, text) => ({ keys: [].concat(keys || []), text: text || '' });
const curbNotes = { parked: T.curbParked, road: T.curbRoad, walk: T.curbWalk, // A24
  // A25 autoride refusals and the stuck-player rescue
  'auto-here': T.autoHere, 'auto-target': T.autoNoTarget, 'auto-route': T.autoNoRoute, 'auto-mount': T.autoNoMount,
  carDrivingTouch: T.carDrivingTouch, carBoard: T.carBoard, carLocked: T.carLocked, carSpace: T.carSpace, carDriving: T.carDriving, // A26
  'auto-landing': T.autoLanding, rescued: T.rescued, dodged: T.dodged,
  // 飛天車飛不過去的原因：建築太高、沒有降落點、地圖邊界
  'flyBlocked-tall': T.flyBlockedTall, 'flyBlocked-landing': T.flyBlockedLanding, 'flyBlocked-boundary': T.flyBlockedBoundary };
export const curbHint = kind => curbNotes[kind] ?? T.curbRoad;
const say = (text) => part([], text);
const numbers = (count) => Array.from({ length: count }, (_, i) => String(i + 1));
const NONE = { task: '', parts: [] };
/** 只有鍵盤需要的提示：觸控時整列不顯示。 */
const keysOnly = (touch, parts) => (touch ? NONE : { task: '', parts });

// 引擎在建築門口給的 enter：targetId 是地點本身（例如 office、targetName「富幫 A25」），不是某個任務標記
const isPlaceDoor = (context) => !!context.targetName && (context.entrance || context.targetId === 'office');

export function hintFor(state, mode) {
  const touch = mode === 'touch';
  switch (state?.kind) {
    case 'title':
      return keysOnly(touch, [part(KEY.action, state.canContinue ? HINT.resume : HINT.start)]);
    case 'years':
      // 只有結果卡（還沒破關、從評審速覽直接玩 2026）：唯一能做的是回標題
      if (state.resultOnly) return keysOnly(touch, [part(KEY.action, T.backToTitle)]);
      return keysOnly(touch, [part([KEY.left, KEY.right], HINT.select), part(KEY.action, HINT.confirm)]);
    case 'error':
      return keysOnly(touch, [part(KEY.action, HINT.retry)]);
    case 'roles':
      return keysOnly(touch, [part([KEY.left, KEY.right], HINT.switchRole), part(KEY.action, HINT.thisOne)]);
    case 'ride': {
      // 觸控：要去哪裡已經寫在 HUD 的任務牌上，這裡只在到了的時候說一聲。鍵盤版的提示列夠寬，照舊寫「前往 某地」
      const task = !state.place ? '' : state.arrived ? HINT.arrived(state.place) : touch ? '' : HINT.goTo(state.place);
      if (state.auto) return { task, parts: touch ? [...(waitingForSignal ? [say(HINT.signalWait)] : []), say(HINT.cancelTouch)] : [say(waitingForSignal ? HINT.signalWait : T.autoRiding), say(HINT.cancelKeyboard)] };
      // goto 步驟一開始先提醒可以自動前往
      if (state.remindAuto) return { task, parts: touch ? [say(HINT.tapAuto)] : [part(KEY.auto, T.autoRide), part(KEY.arrows, HINT.move)] };
      const context = state.context;
      if (context?.action) {
        const what = context.action === 'drive' ? T.carTake : state.work ? state.work : context.action === 'talk' && context.targetName ? HINT.talkTo(context.targetName) : context.action === 'enter' ? (isPlaceDoor(context) ? HINT.enterPlace(context.targetName) : HINT.enterMission) : HINT.interact; // A26
        // 觸控：右下那顆動作鈕現在會做的事
        return { task, parts: [touch ? say(what) : part(KEY.action, what)] };
      }
      // 觸控：搖桿、自動前往鈕、車型鈕都在畫面上，不另外寫
      if (touch) return { task, parts: [] };
      // A22 featured vehicle hint
      const move = part(KEY.arrows, HINT.move);
      const auto = part(KEY.auto, T.autoRide);
      const map = part(KEY.map, HINT.map);
      const tesla = part('T', HINT.flyCar);
      if (state.carUnlocked) { // A26 preserve the normal action prompt by showing vehicle keys only when free.
        const vehicle = part('C', state.driving ? T.carExit : T.carTake);
        return { task, parts: [move, ...(state.canAuto ? [auto] : []), map, vehicle, ...(state.driving ? [part('V', T.carView)] : []), tesla] };
      }
      return { task, parts: state.canAuto ? [move, auto, map, tesla] : [move, map, tesla] };
    }
    case 'card':
      return keysOnly(touch, [part(KEY.action, T.acceptMission), part(KEY.esc, HINT.menu)]);
    case 'pick':
      return keysOnly(touch, [part(numbers(Math.min(state.count || 2, 9)), HINT.select), part(KEY.arrows, HINT.move), part(KEY.action, HINT.confirm)]);
    case 'place':
      return keysOnly(touch, [part(KEY.action, T.depart), part(KEY.esc, HINT.menu)]);
    case 'dialogue':
      // 序幕與收尾還沒有（或已經沒有）選單可開，就不提 Esc
      return keysOnly(touch, state.menu === false ? [part(KEY.action, HINT.next)] : [part(KEY.action, HINT.next), part(KEY.esc, HINT.menu)]);
    case 'choice':
      return keysOnly(touch, [part(numbers(state.count || 3), HINT.select), part(KEY.arrows, HINT.move), part(KEY.action, HINT.confirm)]);
    case 'quiz':
      return keysOnly(touch, [part(numbers(state.count || 4), HINT.select), part(KEY.arrows, HINT.move), part(KEY.action, HINT.confirm)]);
    case 'result':
    case 'quiz-result':
    case 'clear':
    case 'message':
      return keysOnly(touch, [part(KEY.action, HINT.next)]);
    case 'cutscene':
    case 'feed':
      return keysOnly(touch, [part(KEY.action, HINT.skip)]);
    case 'flyover':
      // 空拍沒有自己的按鈕：地名與「怎麼跳過」都寫在這裡
      return { task: state.place || '', parts: touch ? [say(`${HINT.tapAction} ${HINT.skip}`)] : [part(KEY.action, HINT.skip)] };
    case 'slide':
      return keysOnly(touch, [part(KEY.action, HINT.keepSlide)]);
    case 'reply':
      return keysOnly(touch, [part(numbers(state.count || 3), HINT.replyKeys), part(KEY.arrows, HINT.move), part(KEY.action, HINT.confirm)]);
    case 'ask':
      return keysOnly(touch, [part(KEY.action, T.takeBasket)]);
    case 'ending':
      return keysOnly(touch, [part(KEY.action, T.playAgain)]);
    default:
      return NONE;
  }
}
