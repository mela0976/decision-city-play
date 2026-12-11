import { h } from '../dom.js?v=49a66a1c';

// 一則訊息至少顯示到讀得完：1.6 秒起跳，中日文每個字加 0.09 秒，英文每個字母加 0.045 秒（空白不算），最多 8 秒。
// 呼叫的人給的時間比這個長就照給的；英文句子比中文長，同一個毫秒數英文會來不及讀。
const READ_BASE_MS = 1600;
const READ_MAX_MS = 8000;
const readMs = (text) => Math.min(READ_MAX_MS, READ_BASE_MS + [...String(text || '')].reduce((n, ch) => n + (/[\u3000-\u9fff\uff00-\uffef]/.test(ch) ? 90 : /\s/.test(ch) ? 0 : 45), 0));

/** art：一塊插畫（assets.art 的結果），有的話做成一張小卡，插畫當背景。title：小卡上的地名。 */
export function createToasts(root) {
  return function toast(text, { tone = 'plain', ms = 2800, art = null, title = '' } = {}) {
    const item = art
      ? h('div', { class: `toast toast--${tone} toast--place` }, art, h('p', {}, title ? h('strong', { class: 'sign-plate', text: title }) : null, h('span', { text })))
      : h('p', { class: `toast toast--${tone}`, text });
    root.append(item);
    while (root.children.length > 3) root.firstElementChild.remove();
    setTimeout(() => item.remove(), Math.max(ms, readMs(`${title}${text}`)));
  };
}
