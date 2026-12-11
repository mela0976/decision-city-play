// 在 worker 執行緒把檔案下載進瀏覽器的 HTTP 快取。主執行緒建城市時是一連串長任務，
// 在主執行緒讀回應會讓下載跟著停住；放在 worker 讀，網路在建城市期間也一直有在用。
// 訊息：
//   { id, urls: [...], priority: 'low' | 'high', batch }  一組檔案；照收到的順序一組一組做，
//       每組同時最多抓 batch 個（預設 6），全部抓完回傳 id。
//   { id, batch, priority }（沒有 urls）  已經收到的那一組改成同時抓 batch 個、優先序改成 priority（還沒發出去的才有差）。
//   { pause: true | false }  切到背景時暫停（正在抓的中斷，回來再重抓），回到前景再繼續。
// 回應一塊一塊讀掉就丟：只是要讓瀏覽器把檔案放進快取，不把整個檔案（模型一個五百 KB）留在 worker 的記憶體。
const groups = [];
let active = 0;
let paused = false;
let abort = new AbortController();

async function fetchOne(url, priority) {
  const response = await fetch(url, { priority, signal: abort.signal });
  if (!response.ok) return;
  const reader = response.body?.getReader?.();
  if (!reader) { await response.arrayBuffer(); return; }
  while (!(await reader.read()).done) { /* 丟掉 */ }
}

function pump() {
  const group = groups[0];
  if (!group || paused) return;
  while (active < group.batch && group.todo.length) {
    const url = group.todo.shift();
    active += 1;
    group.running += 1;
    fetchOne(url, group.priority)
      .catch((err) => { if (err?.name === 'AbortError') group.todo.unshift(url); }) // 被暫停打斷的放回去；其他失敗就算了，用到時再載
      .finally(() => {
        active -= 1;
        group.running -= 1;
        if (!group.todo.length && !group.running && groups[0] === group) {
          groups.shift();
          self.postMessage(group.id);
        }
        pump();
      });
  }
}

self.onmessage = ({ data }) => {
  if (!data) return;
  if ('pause' in data) {
    paused = !!data.pause;
    if (paused) {
      abort.abort();
      abort = new AbortController();
    } else pump();
    return;
  }
  if (!data.urls) {
    const group = groups.find((g) => g.id === data.id);
    if (group) {
      group.batch = Math.max(1, data.batch || group.batch);
      group.priority = data.priority || group.priority;
      pump();
    }
    return;
  }
  const todo = [...data.urls];
  if (!todo.length) { self.postMessage(data.id); return; }
  groups.push({ id: data.id, todo, running: 0, priority: data.priority || 'low', batch: Math.max(1, data.batch || 6) });
  pump();
};
