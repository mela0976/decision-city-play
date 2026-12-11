import * as T from '../vendor/three.module.min.js?v=49a66a1c';
import {loadTextureCanvas} from './gpu-only.js?v=49a66a1c';

export function canvasTexture(doc,w,h,paint) {
  const canvas=doc.createElement('canvas');
  Object.assign(canvas,{width:w,height:h});
  // 第二輪記憶體：貼圖來源畫布用軟體畫布。硬體加速的 2D 畫布每一張都是留在繪圖行程裡的貼圖（再加上瀏覽器繪圖管線的暫存），
  // 上傳成 WebGL 貼圖後等於同一份像素佔兩次；軟體畫布的像素在網頁行程，上傳後縮成 0×0 就整個還掉。
  paint(canvas.getContext('2d',{willReadFrequently:true}),w,h);
  const texture=new T.CanvasTexture(canvas);
  texture.colorSpace=T.SRGBColorSpace;
  texture.anisotropy=8; // 斜看的招牌與路名牌保持清楚（三.js 會依顯示卡上限截斷）
  return texture;
}
const box=new T.BoxGeometry(1,1,1),plane=new T.PlaneGeometry(1,1),
  cylinder=new T.CylinderGeometry(.5,.5,1,10),crown=new T.IcosahedronGeometry(.55,1),
  dome=new T.SphereGeometry(.5,24,11,0,Math.PI*2,0,Math.PI/2);
export const shapes={box,plane,cylinder,crown,dome};
export const matrix=new T.Object3D(),color=new T.Color();
export const hash=(a,b=0)=>{const v=Math.sin(a*127.1+b*311.7+17.3)*43758.5453;return v-Math.floor(v);};
// 畫質／記憶體分級（第三輪整理成四級，第四輪改了預設；每一級都包含上面各級省的東西）。判斷只在引擎載入時做一次。
//
// 第四輪記憶體：**預設一律是「標準級」**（電腦、平板、手機都一樣）。原因：瀏覽器行程的實際佔用（renderer＋繪圖行程）
// 在電腦上比手機多出一大截——畫面像素多，WebGL 與 2D 疊圖的交換緩衝、頁面圖層的圖塊都跟著畫面大小走——
// 原本電腦用的一般級在 1920×1080 要 1.6 GB，連低記憶體級也要 1.4 GB（tests/evidence/perf/r4-mem-*）。
//
//   高畫質（highQuality）  原本的一般級，只在玩家自己打開時用：網址 ?memTier=high，或遊戲選單的「高畫質」開關
//                     （game/save.js 記在 localStorage，main.js 在引擎載入前設 DC_MEM_TIER='high'）。
//                     街景貼圖原尺寸、有法線與粗糙度衍生圖、最高畫質第 2 級（解析度上限 2、近景半徑 340 公尺）。
//   低記憶體級        mobileTextures（只剩網址 ?memTier=low，量測對照用）。
//                     街景貼圖寬高減半、模型貼圖減半、不產生法線與粗糙度衍生圖；天空全景 512×256、反射圖來源 256×128、
//                     陰影圖最大 768；最高畫質的解析度上限 1.5；人行道圖元離開可見半徑 250 公尺就還掉（高畫質 600）；
//                     遠景外殼先只建一定會畫的那一半，其餘等橫向而且畫質最高時才建（far-city.js）。
//   標準級（預設）    phoneMemory（同時也算低記憶體級；第三輪叫「手機級」，原本只給螢幕短邊不到 600 的觸控裝置）。比低記憶體級再少：
//                       · 建物立面、店面、屋頂、廣告看板的貼圖寬高再減半（共四分之一）；地面（柏油、人行道鋪面）、
//                         樹葉、霓虹招牌、車身圖集維持減半一次（這幾張再減半看得出來：樹葉糊成一團、招牌的字認不出來）；
//                       · 路人、路上的車、停放的機車、公車、垃圾車的模型底色圖 256×256（玩家的車與具名角色不縮）；
//                       · 地面底色圖 512×512、遠景地面圖 512×512；
//                       · 畫面上的 2D 疊圖層解析度上限 1.5（overlay.js），而且畫進 WebGL 畫面（render.js 的 composeUi）；
//                       · 畫質最高停在第 1 級（解析度上限 1.25、近景半徑 265 公尺；上街那一刻要展開的區塊少四成）；
//                       · 遠景外殼晚 2.5 秒才開始建，而且近景會接手的矮樓（18 公尺以下）只留三分之一。
//                     遠景外殼（天際線）保留。
//   最低記憶體級      minimalMemory（同時也算標準級）。符合任一項：
//                       · navigator.deviceMemory ≤ 2；
//                       · 遊戲層指定：載入引擎之前設 globalThis.DC_MEM_TIER='min'（上次玩到一半被瀏覽器收掉的裝置，
//                         紀錄在遊戲層的 localStorage，引擎不直接讀）。
//                     再少：所有街景貼圖都是四分之一、不建遠景外殼（最遠看到 2.5 公里內的近景模型與霧）。
//
// 網址 ?memTier=high｜low｜phone｜min 可以強制指定（phone 與預設相同）；globalThis.DC_MEM_TIER 同樣的值也可以，網址優先。
// 天空全景圖（pbr.js 自己的 loader）不經過這裡的 TextureLoader：它占滿整個背景、只有三張，尺寸另外定。
const tierParam=(typeof location==='object'&&location?new URLSearchParams(location.search).get('memTier'):null)??globalThis.DC_MEM_TIER??null;
const deviceGB=globalThis.navigator?.deviceMemory??8;
export const highQuality=tierParam==='high';
export const minimalMemory=tierParam==='min'||!highQuality&&tierParam!=='low'&&deviceGB<=2;
export const phoneMemory=minimalMemory||!highQuality&&tierParam!=='low';
export const mobileTextures=phoneMemory||tierParam==='low';
// 第二輪記憶體：圖檔改由 gpu-only.js 的 loadTextureCanvas 載入（背景解碼、低記憶體級直接縮一半、結果是軟體畫布，
// 不經過 <img> 與硬體加速畫布——原因與實測見該檔）。與 three.js 的 TextureLoader 相同：先回傳空貼圖，
// 圖好了才設 image 與 needsUpdate。沒有 createImageBitmap 的環境退回 three.js 原本的 <img> 載入（不縮圖）。
const nearTextures=/\/(tex_asphalt|tex_sidewalk|vegetation-[a-z]+|neon-shop-atlas|featured-car-wraps)\.webp/;
export class TextureLoader extends T.TextureLoader{
  load(url,onLoad,onProgress,onError){
    if(typeof createImageBitmap!=='function'||typeof fetch!=='function')return super.load(url,onLoad,onProgress,onError);
    const texture=new T.Texture();
    // 手機級再減半的是建物立面、店面、屋頂與廣告看板（都在幾公尺到幾十公尺外）；
    // 貼在眼前的地面（柏油、人行道鋪面）、樹葉圖集、有字的霓虹招牌圖集與車身圖集只減半一次——
    // 實測這幾張再減半，樹葉糊成一團、招牌上的字認不出來（第三輪記憶體用 tools/map/render.mjs --memTier 截圖比對過）。
    // 最低記憶體級照舊全部減半兩次。
    const shrink=minimalMemory?2:phoneMemory?(nearTextures.test(url)?1:2):mobileTextures?1:0;
    loadTextureCanvas(url,{shrink}).then(image=>{
      texture.image=image;texture.needsUpdate=true;onLoad?.(texture);
    },error=>onError?.(error));
    return texture;
  }
}
