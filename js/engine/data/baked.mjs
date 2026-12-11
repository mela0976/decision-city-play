// R2 boot：離線烘焙的開機資料（js/engine/data/xinyi-bake.json，由 tools/map/bake.mjs 產生）。
// 裡面只放「只跟地圖資料有關、開機時要花很多時間才找得出來的決定」（例如哪些圓角真的切到鋪面、
// 行道樹與路邊設施哪些位置放得下），不放成品幾何；各模組讀到決定後仍用原本的程式建出同樣的物件。
//
// 兩道防線，管的事情不同：
//   · 每一段（section）帶一個簽章 sig，由使用它的模組開機時從手上的地圖資料算出來。地圖資料換了而烘焙檔沒重產，
//     簽章對不上，那一段就不用，照原本的算法現場算（結果正確，只是慢）。
//   · 簽章不含程式本身。改了擺放的演算法（門檻、順序、多問或少問一題）而沒重產烘焙檔，簽章仍然相符，
//     讀到的就是舊答案，擺出來的東西會錯。這種情況靠 `node tools/map/bake.mjs --check` 擋：它重算一次並與檔案逐位元比對，
//     過期時以非零狀態結束。發布前一定要跑；開發時改了 js/engine 的建置程式也要重跑 `node tools/map/bake.mjs`。
//     （決定的數量變了的話，decisions().end() 會在主控台警告，但數量剛好一樣時不會。）
// 網址加 ?bake=0 可以不讀烘焙檔、全部現場算（除錯或懷疑烘焙檔過期時對照用）。
import data from './xinyi-bake.json' with {type:'json'};

// tools/map/bake.mjs 執行時設定：一律現場算，並把各模組沿路做的決定記下來交給工具寫檔
const live=Boolean(globalThis.__DC_BAKE_LIVE__);
const off=live||(typeof location==='object'&&location!==null&&new URLSearchParams(location.search).get('bake')==='0');
const warned=new Set();
export function bakedSection(name,sig){
  if(off)return null;
  const section=data.sections?.[name];
  if(!section)return null;
  if(section.sig!==sig){
    if(!warned.has(name)){warned.add(name);console.warn(`[bake] ${name} 的烘焙資料過期（${section.sig} ≠ ${sig}），改為現場計算。請重跑 node tools/map/bake.mjs`);}
    return null;
  }
  return section;
}
// 模組頂層的長計算之間把主執行緒讓出去：`await breathe();`
// 引擎的地圖模組（world、street-crossings、sidewalks、crowds……）在載入時就把路網、人行道、固定物算好，
// 原本整串模組一口氣執行完，手機上是一個一秒以上（改前三秒多）的長任務，玩家這時按什麼都沒反應。
// 模組頂層的 await 會讓這個模組（與等它的模組）晚一點接著跑，中間瀏覽器可以處理輸入、畫面更新。
// 有 scheduler.yield 就用它（接續的工作排在一般工作前面，不會被計時器拖慢）；沒有的瀏覽器用 setTimeout，
// 但分頁在背景時計時器會被拖到一秒一次，那時就不讓。Node（工具、測試）不必讓。
export function breathe(){
  if(typeof document!=='object'||document===null)return undefined;
  if(globalThis.scheduler?.yield)return globalThis.scheduler.yield();
  if(document.hidden)return undefined;
  return new Promise(resolve=>setTimeout(resolve,0));
}
// 簽章：把一串數字（整數或浮點數）混成 8 位十六進位字串（FNV-1a，浮點數取 64 位元的兩半）
const f64=new Float64Array(1),u32=new Uint32Array(f64.buffer);
export function signature(){
  let h=0x811c9dc5,n=0;
  const api={
    add(v){
      f64[0]=v;
      h=Math.imul(h^u32[0],16777619);h=Math.imul(h^u32[1],16777619);n++;
      return api;
    },
    text(s){for(let i=0;i<s.length;i++)h=Math.imul(h^s.charCodeAt(i),16777619);n++;return api;},
    done(){return (h>>>0).toString(16).padStart(8,'0')+'.'+n;},
  };
  return api;
}
// 位元組陣列 ⇄ base64 字串
export function packBytes(bytes){
  let s='';
  for(let i=0;i<bytes.length;i++)s+=String.fromCharCode(bytes[i]);
  return btoa(s);
}
export function unpackBytes(text){
  const s=atob(text),bytes=new Uint8Array(s.length);
  for(let i=0;i<s.length;i++)bytes[i]=s.charCodeAt(i);
  return bytes;
}
// 位元陣列 ⇄ base64 字串
export function packBits(flags){
  const bytes=new Uint8Array(Math.ceil(flags.length/8));
  for(let i=0;i<flags.length;i++)if(flags[i])bytes[i>>3]|=1<<(i&7);
  return packBytes(bytes);
}
export const unpackBits=unpackBytes;
export const bitAt=(bytes,i)=>(bytes[i>>3]>>(i&7))&1;

// 決定串流：一段演算法裡「要花時間才判斷得出來」的是非題（這個位置放不放得下、這塊招牌有沒有被擋住……）與小整數選擇，
// 依呼叫順序存成位元與位元組。使用方式（不建立閉包）：
//   const d=decisions('名稱',簽章);
//   const clear=d.replay?d.take():d.put(原本的判斷式);
//   const pick=d.replay?d.takeByte():d.putByte(原本找出來的索引);
//   d.end();
// 有烘焙資料（而且簽章相符）時 replay 為 true，直接照順序讀答案，不執行判斷式；否則照原本的算，結果相同。
// 演算法的流程是決定性的，所以同一份地圖資料下第 n 次問的一定是同一題；end() 會核對讀取的數量，對不上就在主控台警告
// （表示程式改過而烘焙檔沒重產：`node tools/map/bake.mjs --check` 會擋下來）。
const recorded=new Map();
const passthrough={replay:false,put:v=>v,putByte:v=>v,take:null,takeByte:null,end(){}};
export function decisions(name,sig,enabled=true){
  if(live){
    if(!enabled)return passthrough;
    const bits=[],bytes=[];
    recorded.set(name,{sig,bits,bytes});
    return {replay:false,put(v){bits.push(v?1:0);return v;},putByte(v){bytes.push(v);return v;},take:null,takeByte:null,end(){}};
  }
  const section=enabled?bakedSection(name,sig):null;
  // 比對工具用：記下這次哪些串流讀了烘焙資料、哪些是現場算的
  if(globalThis.__DC_DIGESTS__)(globalThis.__DC_DIGESTS__[section?'replayed':'computed']??=[]).push(name);
  if(!section)return passthrough;
  const bits=section.bits?unpackBytes(section.bits):null,bytes=section.bytes?unpackBytes(section.bytes):null;
  let i=0,j=0;
  return {replay:true,put:null,putByte:null,
    take(){const v=(bits[i>>3]>>(i&7))&1;i++;return v===1;},
    takeByte(){return bytes[j++];},
    end(){
      if(i!==(section.n??0)||j!==(section.m??0))
        console.warn(`[bake] ${name} 讀了 ${i} 個位元、${j} 個位元組，烘焙檔是 ${section.n??0}／${section.m??0}：烘焙檔與程式不同步，請重跑 node tools/map/bake.mjs`);
    },
  };
}
// 非負整數陣列 ⇄ base64（LEB128：小於 128 的佔一個位元組）
export function packVarints(numbers){
  const bytes=[];
  for(let v of numbers){
    if(!(Number.isInteger(v)&&v>=0))throw new Error('packVarints：只收非負整數');
    while(v>=128){bytes.push(v%128+128);v=Math.floor(v/128);}
    bytes.push(v);
  }
  return packBytes(bytes);
}
export function unpackVarints(text){
  const bytes=unpackBytes(text),out=[];
  for(let i=0;i<bytes.length;){
    let v=0,scale=1,b;
    do{b=bytes[i++];v+=(b&127)*scale;scale*=128;}while(b>=128);
    out.push(v);
  }
  return Int32Array.from(out);
}
// 烘焙工具執行中（各模組可以順便把別種形式的資料交出來）
export const recording=live;
const extra=new Map();
export function recordSection(name,section){if(live)extra.set(name,section);}
// 烘焙工具用：這次執行記下來的所有決定串流
export function recordedSections(){
  const out={};
  for(const [name,{sig,bits,bytes}] of recorded){
    const section={sig};
    if(bits.length){section.n=bits.length;section.bits=packBits(bits);}
    if(bytes.length){
      if(bytes.some(v=>!(Number.isInteger(v)&&v>=0&&v<256)))throw new Error(`${name}：位元組決定超出 0–255`);
      section.m=bytes.length;section.bytes=packBytes(bytes);
    }
    out[name]=section;
  }
  for(const [name,section] of extra)out[name]=section;
  return out;
}
