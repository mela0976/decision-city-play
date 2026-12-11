// 靈感指針：HUD 右上（選單鈕下面）一顆小牌子，發光的 ✦ 加一支箭頭指向最近的靈感、距離，以及撿到幾個。
// 箭頭以玩家朝向為準（往上＝正前方），手機與鍵盤一樣，不需要點它。
// 每 100 毫秒更新一次，所以每一項都是「值有變才寫 DOM」：騎車時距離一直在跳，
// 顯示的距離取整（遠的每 10 公尺、近的每 5 公尺跳一次），箭頭角度取到 5 度，讀屏的說明只在個數或大段距離變了才換。

import { h } from '../dom.js?v=49a66a1c';
import { T } from '../strings.js?v=49a66a1c';

const shownMeters = (m) => (m > 50 ? Math.round(m / 10) * 10 : m > 15 ? Math.round(m / 5) * 5 : m);

export function createInspireChip(root) {
  const arrow = h('span', { class: 'inspire-arrow', 'aria-hidden': 'true', text: '➤' });
  const dist = h('span', { class: 'inspire-dist' });
  const count = h('b', { class: 'inspire-count' });
  const chip = h('div', { class: 'inspire-chip', id: 'hud-inspire', hidden: true, role: 'img' }, h('span', { class: 'inspire-spark', 'aria-hidden': 'true', text: '✦' }), count, arrow, dist);
  root.append(chip);
  const last = { visible: false, near: null, auto: null, target: null, turn: null, count: '', dist: '', label: '', title: '' };
  const flag = (key, name, value) => {
    if (last[key] === value) return;
    last[key] = value;
    chip.classList.toggle(name, value);
  };
  return {
    el: chip,
    /** near：{ meters, angle } 或 null；auto：自動前往中（撿不到，牌子變暗）。 */
    update({ visible, got, total, near, auto }) {
      if (last.visible !== !!visible) {
        last.visible = !!visible;
        chip.hidden = !visible;
      }
      if (!visible) return;
      flag('near', 'is-near', !!near && near.meters <= 40 && !auto);
      flag('auto', 'is-auto', !!auto);
      flag('target', 'has-target', !!near);
      const turn = near ? Math.round((near.angle * 180) / Math.PI / 5) * 5 - 90 : -90;
      if (last.turn !== turn) {
        last.turn = turn;
        arrow.style.setProperty('--turn', `${turn}deg`);
      }
      const countText = `${got}／${total}`;
      if (last.count !== countText) {
        last.count = countText;
        count.textContent = countText;
      }
      const meters = near ? shownMeters(near.meters) : null;
      const distText = meters == null ? '' : `${meters} m`;
      if (last.dist !== distText) {
        last.dist = distText;
        dist.textContent = distText;
      }
      // 讀屏：個數變了、或距離跨過 25 公尺一格才換說明，不要一秒念十次
      const step = near ? Math.ceil(near.meters / 25) * 25 : null;
      const label = near ? T.inspire.a11y(got, total, step) : T.inspire.count(got, total);
      if (last.label !== label) {
        last.label = label;
        chip.setAttribute('aria-label', label);
      }
      const title = auto ? T.inspire.autoMiss : T.inspire.name;
      if (last.title !== title) {
        last.title = title;
        chip.title = title;
      }
    },
    pop() {
      chip.classList.remove('is-pop');
      void chip.offsetWidth;
      chip.classList.add('is-pop');
    },
  };
}
