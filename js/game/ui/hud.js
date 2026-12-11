// HUD：職稱與立繪、時鐘、四項數值、目前任務與提示、倒數、電台跑馬燈、小地圖外框、選單鈕。
// 骨架寫在 index.html（小地圖 canvas 要在引擎建立前就存在），這裡只負責填內容。

import { h, formatDelta, reducedMotion } from '../dom.js?v=49a66a1c';
import { T, METER_IDS, METER_NAMES } from '../strings.js?v=49a66a1c';
import { icon } from './icons.js?v=49a66a1c';

export function createHud({ root, assets, onMenu, onRadio, onAutoRide }) {
  const $ = (id) => root.querySelector(`#${id}`);
  const els = {
    portrait: $('hud-portrait'),
    role: $('hud-role'),
    clock: $('hud-clock'),
    meters: $('hud-meters'),
    task: $('hud-task'),
    taskTitle: $('hud-task-title'),
    taskHint: $('hud-task-hint'),
    timer: $('hud-timer'),
    auto: $('hud-autoride'),
    map: $('hud-map'),
    menu: $('hud-menu'),
    radio: $('hud-radio'),
    station: $('radio-station'),
    ticker: $('radio-ticker'),
    text: $('radio-text'),
  };

  const rows = {};
  for (const id of METER_IDS) {
    const fill = h('i');
    const num = h('b', { class: 'm-num', text: '0' });
    const row = h('li', { dataset: { meter: id } }, h('span', { class: 'm-name', text: METER_NAMES[id] }), h('span', { class: 'm-bar', 'aria-hidden': 'true' }, fill), num);
    rows[id] = { row, fill, num };
    els.meters.append(row);
  }

  // 選單鈕：窄螢幕只留三條線的圖示（字仍給螢幕報讀），寬螢幕照舊寫「選單」
  els.menu.replaceChildren(icon('menu', { className: 'menu-icon' }), h('span', { class: 'menu-name', text: T.menu }));
  els.menu.addEventListener('click', onMenu);
  els.map.querySelector('canvas')?.setAttribute('aria-label', T.mapToggle);
  els.auto.textContent = T.autoRide;
  els.auto.addEventListener('click', onAutoRide);
  els.station.setAttribute('title', T.radioSwitch);
  // 電台名放在自己的 span 裡：窄螢幕只留圖示（名字仍給螢幕報讀），寬螢幕照舊顯示名字
  const stationName = h('span', { class: 'radio-name' });
  els.station.replaceChildren(icon('radio', { className: 'radio-icon' }), stationName);
  els.station.addEventListener('click', onRadio);

  let rotateTimer = 0;
  // 值有變才寫 DOM：倒數每 200 毫秒、提示每次重算都會叫進來，同樣的字不重寫（重寫會讓樣式與版面重算）
  const shown = { clock: null, task: null, hint: null, timer: undefined, auto: null, meters: {} };

  return {
    show(flag) {
      if (root.hidden !== !flag) root.hidden = !flag;
    },
    setRole(role, { grandmaOn = false } = {}) {
      els.role.textContent = role?.title || '';
      els.portrait.replaceChildren(assets.art(grandmaOn ? 'grandma_portrait' : role?.portrait, { kind: 'portrait' }));
    },
    setClock(clock) {
      if (shown.clock === clock) return;
      shown.clock = clock;
      els.clock.textContent = clock;
      els.clock.setAttribute('datetime', clock);
    },
    setMeters(meters, deltas = null) {
      for (const id of METER_IDS) {
        const { row, fill, num } = rows[id];
        const value = meters[id] ?? 0;
        if (shown.meters[id] !== value) {
          shown.meters[id] = value;
          fill.style.setProperty('--v', String(value));
          num.textContent = String(value);
          row.classList.toggle('is-danger', id === 'liver' && value >= 80);
        }
        const delta = deltas?.[id];
        if (delta) {
          const good = id === 'liver' ? delta < 0 : delta > 0;
          const chip = h('em', { class: `m-delta ${good ? 'is-good' : 'is-bad'}`, text: formatDelta(delta) });
          row.append(chip);
          setTimeout(() => chip.remove(), 1600);
        }
      }
    },
    setTask(title, hint = '') {
      const nextTitle = title || '';
      const nextHint = hint || '';
      if (shown.task === nextTitle && shown.hint === nextHint) return;
      if (els.task.hidden !== !nextTitle) els.task.hidden = !nextTitle;
      if (shown.task !== nextTitle) els.taskTitle.textContent = nextTitle;
      if (shown.hint !== nextHint) els.taskHint.textContent = nextHint;
      // 沒有第二行時整個收掉，牌子不留一條空行
      if (els.taskHint.hidden !== !nextHint) els.taskHint.hidden = !nextHint;
      shown.task = nextTitle;
      shown.hint = nextHint;
    },
    setTimer(seconds) {
      const s = seconds == null ? null : Math.max(0, Math.ceil(seconds));
      if (shown.timer === s) return;
      // 有沒有倒數記在任務牌自己身上（has-timer）：版面要跟著換排法，寫成 class 比讓 CSS 用 :has() 去找便宜
      const had = shown.timer != null;
      shown.timer = s;
      if (s == null) {
        els.timer.hidden = true;
        els.timer.classList.remove('is-urgent');
        if (had) els.task.classList.remove('has-timer');
        return;
      }
      if (!had) els.task.classList.add('has-timer');
      els.timer.hidden = false;
      els.timer.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
      els.timer.setAttribute('aria-label', `${T.timeLeft} ${T.seconds(s)}`);
      els.timer.classList.toggle('is-urgent', s <= 10);
    },
    setRadio(station) {
      clearInterval(rotateTimer);
      els.radio.hidden = station === undefined;
      if (!station) {
        stationName.textContent = T.radioOff;
        els.text.textContent = '';
        els.ticker.classList.remove('is-rolling');
        return;
      }
      stationName.textContent = station.name || '';
      const lines = (station.ticker || []).filter(Boolean);
      if (reducedMotion() || lines.length === 0) {
        let index = 0;
        els.ticker.classList.remove('is-rolling');
        els.text.textContent = lines[0] || '';
        if (lines.length > 1) {
          rotateTimer = setInterval(() => {
            index = (index + 1) % lines.length;
            els.text.textContent = lines[index];
          }, 6000);
        }
      } else {
        const text = lines.join('　◆　');
        els.text.textContent = text;
        els.text.style.setProperty('--dur', `${Math.max(12, text.length * 0.32)}s`);
        els.ticker.classList.remove('is-rolling');
        void els.ticker.offsetWidth;
        els.ticker.classList.add('is-rolling');
      }
    },
    /** 自動前往的按鈕：有導航點、引擎也支援時才出現；進行中換字。 */
    setAutoRide({ visible, on }) {
      const key = `${!!visible}|${!!on}`;
      if (shown.auto === key) return;
      shown.auto = key;
      els.auto.hidden = !visible;
      els.auto.textContent = on ? T.autoRiding : T.autoRide;
      els.auto.setAttribute('aria-pressed', String(!!on));
    },
  };
}
