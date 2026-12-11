// 引擎的圖檔與模型下載排隊：同時最多 LIMIT 個，其餘照「先到先抓、高優先插隊」排著。
// 為什麼：建城市時引擎一口氣要四十幾張貼圖與十幾個模型（手機約 7 MB）。全部同時發出去的話，
// 標題配樂、開場語音與音效要和五十條連線平分頻寬——手機 4G 模擬（tests/evidence/perf/load-media.mjs）實測
// 標題配樂 play() 到出聲 5.4 秒。限制同時數量後聲音分得到比較大的一份（標題配樂約 1 秒）。
// 上限不能太小：排隊靠主執行緒接續，建城市的長任務期間發不出下一個請求（試過 6，公車等車輛晚到 8 秒）。
// 高優先（玩家的車、人物、常見車輛）插在貼圖前面。
const LIMIT = 12;
let active = 0;
const waiting = [];

function pump() {
  while (active < LIMIT && waiting.length) {
    const job = waiting.shift();
    active += 1;
    Promise.resolve().then(job.run).then(job.resolve, job.reject).finally(() => { active -= 1; pump(); });
  }
}

/** 排隊執行 run（回傳 promise，整個檔案讀完才算結束）。high：排在其他一般請求前面。 */
export function queued(run, { high = false } = {}) {
  return new Promise((resolve, reject) => {
    const job = { run, resolve, reject, high };
    if (high) {
      const at = waiting.findIndex((j) => !j.high);
      waiting.splice(at < 0 ? waiting.length : at, 0, job);
    } else waiting.push(job);
    pump();
  });
}

