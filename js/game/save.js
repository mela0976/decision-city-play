// 存檔：照 docs/CONTRACTS.md 第 8 節，localStorage 鍵 decision-city-save-v1。
//   { version, roleId, meters, clock, doneMissionIds, currentMissionId, books,
//     quizSeen: { correct, asked, right }, grandma: { unlocked, on, templeVisits },
//     relief, bond, interludesSeen, prologueSeen, morningDone,
//     side: { <支線 id>: { option, quiz } }, sideGain: { <meter>: 支線累計帶來的增減 } }   ← 支線；舊存檔沒有就當成空的
//     inspiration: [<靈感 id>]   ← 自己騎車沿路撿到的靈感，依撿到的順序；舊存檔沒有就當成空的
//     coffees   ← 肝指數滿了選擇灌黑咖啡撐下去的次數；舊存檔沒有就當成 0
//     burnedOut ← 肝指數滿了選了「收工」：這一局已經結束，繼續就直接到結局。舊存檔沒有這個欄位：
//                 改版前肝指數到 100 一律直接進結局，所以肝指數 100 的舊存檔當成已經收工
// 讀寫都包在 try/catch；讀不到、版本不符或欄位不齊（例如舊格式的存檔），一律當作沒有存檔。
// 音效、提示列等偏好另存 decision-city-prefs-v1。破關紀錄與年度重玩的成績也記在偏好裡（finished、lastRole、replay），
// 所以重新開一局、或年度重玩，都不會動到主線存檔。

import { METER_IDS } from './strings.js?v=49a66a1c';

export const SAVE_KEY = 'decision-city-save-v1';
export const SAVE_VERSION = 1;
const PREFS_KEY = 'decision-city-prefs-v1';

const isCount = (n) => Number.isInteger(n) && n >= 0;
const strings = (list) => list.filter((item) => typeof item === 'string');

function normalizeSide(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [id, item] of Object.entries(raw)) {
    if (!item || typeof item !== 'object') continue;
    out[id] = { option: Number.isInteger(item.option) ? item.option : -1, quiz: !!item.quiz };
  }
  return out;
}

function normalizeGain(raw) {
  const out = {};
  for (const id of METER_IDS) out[id] = Number.isFinite(raw?.[id]) ? raw[id] : 0;
  return out;
}

function normalize(data) {
  if (!data || typeof data !== 'object' || data.version !== SAVE_VERSION) return null;
  if (data.roleId !== null && typeof data.roleId !== 'string') return null;
  if (!data.meters || typeof data.meters !== 'object') return null;
  const meters = {};
  for (const id of METER_IDS) {
    const value = data.meters[id];
    if (!Number.isFinite(value)) return null;
    meters[id] = Math.max(0, Math.min(100, Math.round(value)));
  }
  if (typeof data.clock !== 'string' || !/^\d{1,2}:\d{2}$/.test(data.clock)) return null;
  if (!Array.isArray(data.doneMissionIds) || !Array.isArray(data.books)) return null;
  if (data.currentMissionId !== null && typeof data.currentMissionId !== 'string') return null;
  const quiz = data.quizSeen;
  if (!quiz || typeof quiz !== 'object' || !Array.isArray(quiz.correct) || !isCount(quiz.asked) || !isCount(quiz.right)) return null;
  const grandma = data.grandma;
  if (!grandma || typeof grandma !== 'object') return null;
  if (!Array.isArray(data.relief) || !Array.isArray(data.interludesSeen)) return null;
  if (!Number.isFinite(data.bond) || typeof data.prologueSeen !== 'boolean') return null;
  return {
    version: SAVE_VERSION,
    roleId: data.roleId,
    meters,
    clock: data.clock,
    carUnlocked: data.carUnlocked === true, // A26
    carNoticePending: data.carNoticePending === true,
    doneMissionIds: strings(data.doneMissionIds),
    currentMissionId: data.currentMissionId,
    books: data.books.filter((year) => Number.isInteger(year)),
    quizSeen: { correct: strings(quiz.correct), asked: quiz.asked, right: Math.min(quiz.right, quiz.asked) },
    grandma: { unlocked: !!grandma.unlocked, on: !!grandma.unlocked && !!grandma.on, templeVisits: isCount(grandma.templeVisits) ? grandma.templeVisits : 0 },
    relief: strings(data.relief),
    bond: Math.round(data.bond),
    interludesSeen: strings(data.interludesSeen),
    prologueSeen: data.prologueSeen,
    // 晨會：舊存檔沒有這個欄位，已經有任務進度的就當作看過，免得回來又被擋在晨會
    morningDone: typeof data.morningDone === 'boolean' ? data.morningDone : data.doneMissionIds.length > 0 || (data.prologueSeen && data.currentMissionId !== null),
    side: normalizeSide(data.side),
    sideGain: normalizeGain(data.sideGain),
    inspiration: Array.isArray(data.inspiration) ? [...new Set(strings(data.inspiration))] : [],
    coffees: isCount(data.coffees) ? data.coffees : 0,
    burnedOut: typeof data.burnedOut === 'boolean' ? data.burnedOut : meters.liver >= 100,
  };
}

export function createStore() {
  let available = false;
  try {
    const probe = '__decision-city-probe__';
    window.localStorage.setItem(probe, '1');
    window.localStorage.removeItem(probe);
    available = true;
  } catch {
    available = false;
  }

  return {
    get available() {
      return available;
    },
    read() {
      if (!available) return null;
      try {
        const text = window.localStorage.getItem(SAVE_KEY);
        if (!text) return null;
        return normalize(JSON.parse(text));
      } catch {
        return null;
      }
    },
    write(data) {
      if (!available) return false;
      try {
        window.localStorage.setItem(SAVE_KEY, JSON.stringify({ ...data, version: SAVE_VERSION }));
        return true;
      } catch {
        available = false;
        return false;
      }
    },
    clear() {
      if (!available) return;
      try {
        window.localStorage.removeItem(SAVE_KEY);
      } catch {
        /* 清不掉就算了，下次讀到再判斷 */
      }
    },
    readPrefs() {
      if (!available) return {};
      try {
        const prefs = JSON.parse(window.localStorage.getItem(PREFS_KEY) || '{}');
        return prefs && typeof prefs === 'object' ? prefs : {};
      } catch {
        return {};
      }
    },
    writePrefs(prefs) {
      if (!available) return;
      try {
        window.localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
      } catch {
        /* 偏好存不了不影響遊戲 */
      }
    },
  };
}

// ── 畫質（第四輪記憶體）──────────────────────────────
// 預設畫質壓在 1 GB 以內（引擎的分級見 js/engine/3d/city-primitives.js）。玩家在選單打開「高畫質」才用原本的電腦畫質：
//   decision-city-quality-v1 = 'high'   玩家選了高畫質（引擎載入前由 main.js 設 DC_MEM_TIER='high'）
//   decision-city-memtier-v1 = 'min'    上次玩到一半被瀏覽器收掉（記憶體不足）；之後都用最省的一級
// 被收掉時一併取消高畫質（不會被它蓋回更耗記憶體的一級）；玩家之後自己再打開高畫質，才把「被收掉」的紀錄清掉。
// 換畫質要重新載入頁面：重新載入前記一筆 sessionStorage，載入後直接接續存檔（main.js）。
const QUALITY_KEY = 'decision-city-quality-v1';
const TIER_KEY = 'decision-city-memtier-v1';
const RESUME_KEY = 'decision-city-resume-after-reload';

function local() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** 目前是不是高畫質：網址 ?memTier= 優先（量測與除錯用），其次是玩家的選擇。 */
export function highQuality() {
  try {
    const forced = new URLSearchParams(window.location.search).get('memTier');
    if (forced) return forced === 'high';
    return local()?.getItem(QUALITY_KEY) === 'high';
  } catch {
    return false;
  }
}

/**
 * 引擎載入前決定分級：回傳要設給 globalThis.DC_MEM_TIER 的值（null＝照裝置條件）。
 * killed：上一次是在前景被瀏覽器收掉的（assets.memory.killedLastTime）。
 */
export function chooseMemTier({ killed = false } = {}) {
  const store = local();
  if (!store) return null;
  try {
    if (killed) {
      store.setItem(TIER_KEY, 'min');
      store.removeItem(QUALITY_KEY);
    }
    if (store.getItem(QUALITY_KEY) === 'high') return 'high';
    if (store.getItem(TIER_KEY) === 'min') return 'min';
  } catch {
    /* 私密模式等存不了：照裝置條件決定 */
  }
  return null;
}

/** 切換高畫質：記住選擇、拿掉網址上的 memTier（不然會蓋過選擇）、記下「載入後接續存檔」，重新載入。 */
export function switchQuality(high) {
  let saved = false;
  try {
    const store = local();
    if (high) {
      store.setItem(QUALITY_KEY, 'high');
      store.removeItem(TIER_KEY); // 玩家自己再打開：不再沿用「被收掉過」的最省一級
    } else store.removeItem(QUALITY_KEY);
    saved = true;
  } catch {
    /* 存不了：改用網址參數帶過去 */
  }
  try {
    window.sessionStorage.setItem(RESUME_KEY, '1');
  } catch {
    /* 存不了就回標題 */
  }
  const url = new URL(window.location.href);
  url.searchParams.delete('memTier');
  if (!saved && high) url.searchParams.set('memTier', 'high');
  window.location.assign(url.toString());
}

/** 這次載入是不是換畫質造成的（讀過就清掉）。 */
export function takeResumeAfterReload() {
  try {
    const flag = window.sessionStorage.getItem(RESUME_KEY) === '1';
    window.sessionStorage.removeItem(RESUME_KEY);
    return flag;
  } catch {
    return false;
  }
}
