import {InterleavedBuffer,InterleavedBufferAttribute} from '../vendor/three.module.min.js?v=49a66a1c';
import {queued} from './net-queue.js?v=49a66a1c';
// P3 memory：幾何上傳到 GPU 之後，Three.js 預設仍留著 CPU 端的陣列（頂點、索引、實例矩陣），等於每份幾何佔兩份記憶體。
// 這裡把「上傳後就不再讀」的陣列在上傳完成時放掉。只能用在：
//   · 不做射線檢測、不再改內容（needsUpdate）的靜態幾何；
//   · 外框（boundingSphere）已經先算好——Three.js 的視錐裁切要用，陣列放掉後就算不出來；
//   · WebGL context 遺失後 Three.js 沒有陣列可以重傳：一般遊戲在 context 還回來時整個渲染器重建（見 engine/index.js）。
// 放掉陣列時不等垃圾回收：ArrayBuffer.transfer(0) 會讓原本的緩衝立刻失效並歸還記憶體（Chrome 114、Safari 17.4、Firefox 122 起）。
// 沒有這個方法的瀏覽器照舊等 GC。只能用在沒有別的 view 共用同一個緩衝的陣列。
export function freeBuffer(array){
  const buffer=array?.buffer;
  if(!buffer||!buffer.byteLength||typeof buffer.transfer!=='function'||buffer.detached)return; // 長度 0 的是共用的空陣列，不能動
  try{buffer.transfer(0);}catch{}
}
function drop(){const array=this.array;this.array=null;freeBuffer(array);}
// 第二輪記憶體：上傳後就不再讀的幾何，上傳前把 float 的顏色與法線換成整數：
//   顏色 3 個 float → 16 位元正規化整數（誤差 1/65535，看不出來；8 位元在暗色會差到幾個色階，不用）
//   法線 3 個 float → 8 位元正規化整數（方向誤差不到 0.5 度）
// 區塊三角網每個頂點 44 → 32 位元組，遠景外殼 48 → 44。兩者各用 4 個分量一格（Metal 要求每格是 4 位元組的倍數，
// 不然繪圖行程會另外轉一份 float 的副本），著色器照舊只讀前 3 個。有超出範圍的值（例如大於 1 的發光色）就不轉。
function compactColor(geometry){
  const color=geometry.attributes.color,c=color?.array;
  if(!(c instanceof Float32Array)||color.itemSize!==3||color.isInterleavedBufferAttribute)return;
  const count=color.count,rgb=new Uint16Array(count*4);
  for(let i=0,j=0,k=0;i<count;i++,j+=3,k+=4){
    const r=c[j],g=c[j+1],b=c[j+2];
    if(!(r>=0&&r<=1&&g>=0&&g<=1&&b>=0&&b<=1))return;
    rgb[k]=r*65535+.5;rgb[k+1]=g*65535+.5;rgb[k+2]=b*65535+.5;rgb[k+3]=65535;
  }
  geometry.setAttribute('color',new InterleavedBufferAttribute(new InterleavedBuffer(rgb,4),3,0,true));
  freeBuffer(c);
}
function compactNormal(geometry){
  const normal=geometry.attributes.normal,v=normal?.array;
  if(!(v instanceof Float32Array)||normal.itemSize!==3||normal.isInterleavedBufferAttribute)return;
  const count=normal.count,direction=new Int8Array(count*4);
  for(let i=0,j=0,k=0;i<count;i++,j+=3,k+=4){
    const x=v[j],y=v[j+1],z=v[j+2];
    if(!(x>=-1&&x<=1&&y>=-1&&y<=1&&z>=-1&&z<=1))return;
    direction[k]=Math.round(x*127);direction[k+1]=Math.round(y*127);direction[k+2]=Math.round(z*127);
  }
  geometry.setAttribute('normal',new InterleavedBufferAttribute(new InterleavedBuffer(direction,4),3,0,true));
  freeBuffer(v);
}
// 第三輪記憶體：只放掉陣列、不改格式（模型用）。glTF 的幾個幾何可能共用同一個屬性物件，
// 不能像區塊三角網那樣把顏色、法線換成另一份再釋放原本的——共用的屬性只會上傳一次，上傳完放掉就好。
// 外框（boundingSphere、boundingBox）要先算好。
export function dropArraysAfterUpload(geometry){
  for(const attribute of Object.values(geometry.attributes))(attribute.isInterleavedBufferAttribute?attribute.data:attribute).onUpload(drop);
  geometry.index?.onUpload(drop);
}
export function dropAfterUpload(target){
  if(target.isInstancedMesh){
    target.instanceMatrix.onUpload(drop);
    target.instanceColor?.onUpload(drop);
    return;
  }
  compactColor(target);compactNormal(target);
  for(const attribute of Object.values(target.attributes))(attribute.isInterleavedBufferAttribute?attribute.data:attribute).onUpload(drop);
  target.index?.onUpload(drop);
}
// 第二輪記憶體：每幀重寫內容的實例緩衝（路上的車、路人零件、光暈）只上傳「這一幀用到的那一段」。
// 原本每幀把整個容量重傳（600 個位置的矩陣只用到十幾個也傳 38 KB），手機模擬每秒送出 71 MB，改後 1.7 MB。
//   · 用到幾個就傳幾個（updateRanges；範圍物件重複使用，不產生每幀垃圾）；一個都沒用到就不傳。
//   · 用途標成 DYNAMIC_DRAW（每幀改寫的緩衝本來就該這樣標）：只對還沒上傳過的緩衝有效，所以要在第一次畫之前就呼叫過。
// 省下的是每幀複製與跨行程傳送的量；行程記憶體在遊戲裡量到的差距在量測誤差內（約 −12 MB）。
// 用途標記本身對記憶體的影響，小型對照測試兩次結果不一致（r2-mem-upload-cost.mjs 的「每幀更新」那幾列），不能當作結論。
const DYNAMIC_DRAW=35048;
export function uploadUsed(attribute,items){
  if(!attribute)return;
  if(attribute.usage!==DYNAMIC_DRAW)attribute.usage=DYNAMIC_DRAW;
  if(items<=0)return;
  const range=attribute.dcRange??={start:0,count:0};
  range.start=0;range.count=items*attribute.itemSize;
  const ranges=attribute.updateRanges;
  if(ranges.length!==1||ranges[0]!==range){ranges.length=0;ranges.push(range);}
  attribute.needsUpdate=true;
}
export function uploadInstances(mesh){
  uploadUsed(mesh.instanceMatrix,mesh.count);
  uploadUsed(mesh.instanceColor,mesh.count);
}
// 第二輪記憶體：電腦版的街景貼圖來源是 1024×1024 的畫布（4 MB），上傳後還要留到「由它算遮罩、法線圖」的背景工作做完
// （上街之後才做），開場那段時間十幾張一起佔著。那些工作最多只讀到 512×512（法線、粗糙度）與 256×256（遮罩），
// 所以上傳一完成就把來源換成縮一半的畫布（1 MB），原本那張立刻還掉。
//   · 只處理超過 1024×512 像素的畫布：商場立面（1024×512）之後還要原尺寸貼上海報重新上傳，不能縮；手機那一級的來源本來就小。
//   · 法線與粗糙度圖的結果不變：它們本來就是先把來源縮成 512×512 再算，現在只是提早縮。
//     遮罩（夜間窗戶、店面亮區）改由 512 縮到 256，取樣比原本直接由 1024 縮更完整，個別像素會有些微差異。
export function shrinkSource(texture){
  const image=texture.image;
  if(typeof image?.getContext!=='function'||image.width*image.height<=1024*512)return;
  const small=image.ownerDocument.createElement('canvas');
  small.width=image.width>>1;small.height=image.height>>1;
  small.getContext('2d',{willReadFrequently:true}).drawImage(image,0,0,small.width,small.height);
  texture.image=small; // 只換來源，不標 needsUpdate：GPU 上那份是原尺寸，不重傳
  image.width=0;image.height=0;
}
// 貼圖：上傳完成後把來源像素放掉——canvas 縮成 0×0、ImageBitmap 關閉、DataTexture 的 data 設為 null。
// 只能用在之後不再重畫、也沒有別處要讀來源像素的貼圖（context 遺失後同樣靠整個渲染器重建）。
export function releaseSource(texture){
  texture.onUpdate=()=>{
    texture.onUpdate=null;
    const image=texture.image;
    if(!image)return;
    if(typeof image.close==='function')image.close();
    else if(typeof image.getContext==='function'){image.width=0;image.height=0;}
    else if(image.data){freeBuffer(image.data);image.data=null;}
  };
  return texture;
}

// 第二輪記憶體：貼圖圖檔的載入方式。原本是 <img> →（手機再用 2D 畫布縮一半）→ 上傳。實測留下三份多餘的記憶體：
//   · <img> 解碼後的像素留在瀏覽器的解碼快取裡，貼圖還掛著這個 <img> 就一直不放；
//   · 用硬體加速的 2D 畫布 drawImage 一張圖，瀏覽器會把**原尺寸**解碼結果再上傳一份到繪圖行程的快取（手機模擬 51 MB），
//     畫布本身也是一張留在繪圖行程的貼圖；
//   · 一次上傳一整張大圖，瀏覽器送像素用的共用記憶體就長到那麼大，之後不會縮回去，而且 renderer 與繪圖行程各算一次。
// 現在：fetch 圖檔 → createImageBitmap 在背景執行緒解碼（需要時直接縮小）→ 畫到**軟體** 2D 畫布（willReadFrequently）→ 關掉點陣圖。
// 整個過程沒有 <img>，解碼快取裡不留東西；畫布是唯一一份像素，之後要讀（算遮罩、法線圖）就讀它，
// 用完由呼叫端把畫布縮成 0×0（releaseSource，或 osm-city 自己的釋放時機）。
//   shrink ＝寬高各減半幾次（低記憶體級 1 次、最低記憶體級 2 次；任一邊小於 128 就不再縮，規則與原本的 halve() 相同）。
//   maxSize＝長邊上限（天空全景用）。
// 例外：有透明度的圖（目前只有兩張植栽圖集）不縮圖時照舊回傳 <img>。2D 畫布存的是預乘過透明度的顏色，
// 半透明邊緣的顏色經過畫布會掉精度、全透明的地方顏色變黑，樹葉邊緣取樣時會帶到黑邊。
// 縮圖的那兩級原本（P3）就是經過畫布，維持不變。是否有透明度直接讀 WebP 檔頭的旗標，不必解碼。
async function hasAlpha(blob){
  const head=new Uint8Array(await blob.slice(0,30).arrayBuffer());
  const tag=String.fromCharCode(...head.subarray(8,16));
  if(tag==='WEBPVP8 ')return false;                       // 有損、無透明度
  if(tag==='WEBPVP8X')return Boolean(head[20]&0x10);      // 擴充格式：ALPHA 旗標
  if(tag==='WEBPVP8L')return Boolean(head[24]&0x10);      // 無損：alpha_is_used
  return true;                                            // 其他格式（PNG 等）當作有
}
function imageElement(blob,doc){
  return new Promise((resolve,reject)=>{
    const image=doc.createElement('img'),src=URL.createObjectURL(blob);
    image.onload=()=>{URL.revokeObjectURL(src);resolve(image);};
    image.onerror=()=>{URL.revokeObjectURL(src);reject(new Error('texture decode'));};
    image.src=src;
  });
}
export async function loadTextureCanvas(url,{shrink=0,maxSize=0,doc=globalThis.document}={}){
  const blob=await queued(async()=>{ // 排隊下載（net-queue.js）：不和聲音搶頻寬
    const response=await fetch(url);
    if(!response.ok)throw new Error('texture '+response.status+' '+url);
    return response.blob();
  });
  if(!shrink&&!maxSize&&await hasAlpha(blob))return imageElement(blob,doc);
  let bitmap=await createImageBitmap(blob);
  let w=bitmap.width,h=bitmap.height;
  for(let i=0;i<shrink&&w>=128&&h>=128;i++){w>>=1;h>>=1;}
  while(maxSize&&Math.max(w,h)>maxSize){w>>=1;h>>=1;}
  if(w!==bitmap.width||h!==bitmap.height){
    // 縮圖也在背景做；瀏覽器不支援 resize 參數就留到下面 drawImage 時縮
    const small=await createImageBitmap(bitmap,{resizeWidth:w,resizeHeight:h,resizeQuality:'high'}).catch(()=>null);
    if(small){bitmap.close();bitmap=small;}
  }
  const canvas=doc.createElement('canvas');
  canvas.width=w;canvas.height=h;
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  ctx.imageSmoothingQuality='high';
  ctx.drawImage(bitmap,0,0,w,h);
  bitmap.close();
  return canvas;
}

// 第三輪記憶體：請瀏覽器「現在」做一次完整的垃圾回收，並把空出來的記憶體還給系統。
//
// 為什麼需要：建城市與上街的那幾秒會配置一兩 GB 的暫時物件。V8 依「上次回收後還活著多少」的倍數決定下次什麼時候回收，
// 記憶體大的機器倍數到 4：建置中途回收過一次（當時活著約 100 MB）之後，heap 要長到三四百 MB 才會再回收，
// 所以上街那一刻 heap 裡有七八十 MB 已經沒人用的物件、新生代的空間也撐到最大，連帶它們拿著的東西都還沒還。
// 實測（tests/evidence/perf/r3-mem-gc-nudge.mjs --try=fail）：上街後 1.5 秒做一次，renderer 行程
// 手機模擬 619 → 500 MB、電腦 717 → 585 MB，之後也不會馬上長回去。
//
// 怎麼做：網頁沒有 gc() 可以叫。V8 在 ArrayBuffer「配置失敗」時會先做完整回收再重試，最後才丟出 RangeError
// （Heap::AllocateExternalBackingStore；這條路會把空頁還給系統）。所以要一塊一定配不到的大小：
//   · 16 GB（2^34）：小於 V8 允許的 ArrayBuffer 長度上限（有記憶體沙箱的 64 位元版是 32 GB，超過會直接丟
//     「Invalid array buffer length」，不經過配置也就沒有回收），又大於放 ArrayBuffer 的那個位址池（16 GB），所以一定失敗。
//   · 試過較小的（4 GB、8 GB）：配置會成功（只是保留位址，沒寫過的頁面不佔記憶體），heap 有回收但空頁沒有還給系統，行程佔用不變。
//   · 試過配置後丟掉幾個 256 MB 的緩衝、連續配置大陣列：有時有效有時沒有，不採用。
// 只在 Chromium 系瀏覽器做（用 performance.memory 判斷，只有它們有）；其他引擎的行為沒有驗證過，不碰。
// 萬一哪個版本真的配置成功（位址池變大了），拿到的緩衝立刻歸還，等於什麼都沒做。
// 代價：主執行緒停一下——手機模擬（CPU 降速 4 倍）約 175 ms、電腦約 40 ms。所以只在畫面本來就會頓一下的時候叫：
// 城市建完的那一刻（畫面還在標題或選職能）、上街的第一幀（render.js）。
export function reclaimNow(){
  if(!globalThis.performance?.memory||typeof ArrayBuffer!=='function')return false;
  try{
    const buffer=new ArrayBuffer(2**34);
    try{buffer.transfer?.(0);}catch{}
    return false;
  }catch(error){
    return /alloc/i.test(String(error?.message)); // 「Array buffer allocation failed」＝回收做過了
  }
}

// 第五輪記憶體：同步的 raw deflate 解壓（RFC 1951）。放在這個檔案（而不是另開一個模組）：引擎模組在標題期間已預先下載，
// 多一個新模組在模擬 4G 上會多等一趟網路來回（實測「引擎就緒」晚約 0.2 秒）。
//區塊的常駐資料離主角遠時用瀏覽器的 CompressionStream('deflate-raw')
// 壓起來（非同步、在背景做），要用的時候在這裡當場解開（同步：區塊展開的流程本來就是同步的，不必改成等待）。
// 只解本專案自己壓的資料；輸出長度事先知道（out 給剛好的大小），解出來的位元組與壓之前完全相同。
// 霍夫曼碼用「查一次表」解：每個表的大小是 2 的（最長碼長）次方，一個區塊的資料通常只有一兩個 deflate 區段，建表很便宜。
const LBASE=[3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258];
const LEXT=[0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,0];
const DBASE=[1,2,3,4,5,7,9,13,17,25,33,49,65,97,129,193,257,385,513,769,1025,1537,2049,3073,4097,6145,8193,12289,16385,24577];
const DEXT=[0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7,8,8,9,9,10,10,11,11,12,12,13,13];
const ORDER=[16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15];

// 由各符號的碼長建查表：表[位元（低位先讀）] = 符號 << 4 | 碼長
function table(lengths){
  let max=0;
  const count=new Uint16Array(16);
  for(let i=0;i<lengths.length;i++){const l=lengths[i];count[l]++;if(l>max)max=l;}
  count[0]=0;
  const next=new Uint16Array(16);
  for(let bits=1,code=0;bits<=15;bits++){code=(code+count[bits-1])<<1;next[bits]=code;}
  const size=1<<max,out=new Int32Array(size);
  for(let s=0;s<lengths.length;s++){
    const len=lengths[s];
    if(!len)continue;
    let c=next[len]++,r=0;
    for(let k=0;k<len;k++){r=r<<1|c&1;c>>=1;}
    for(let i=r;i<size;i+=1<<len)out[i]=s<<4|len;
  }
  return {t:out,max};
}
let fixed=null;
function fixedTables(){
  if(fixed)return fixed;
  const l=new Uint8Array(288);
  l.fill(8,0,144);l.fill(9,144,256);l.fill(7,256,280);l.fill(8,280,288);
  fixed=[table(l),table(new Uint8Array(30).fill(5))];
  return fixed;
}
/** 把 src（raw deflate）解到 out；回傳寫了幾個位元組。資料不對會丟出錯誤。 */
export function inflateRaw(src,out){
  let pos=0,bb=0,bc=0,o=0;
  const need=n=>{while(bc<n){bb|=(pos<src.length?src[pos]:0)<<bc;pos++;bc+=8;}};
  const bits=n=>{if(!n)return 0;need(n);const v=bb&((1<<n)-1);bb>>>=n;bc-=n;return v;};
  const sym=h=>{need(h.max);const e=h.t[bb&((1<<h.max)-1)],len=e&15;if(!len)throw new Error('inflate: bad code');bb>>>=len;bc-=len;return e>>4;};
  let last=0;
  do{
    last=bits(1);
    const type=bits(2);
    if(type===0){
      // 未壓縮的區段：丟掉到位元組邊界，退回預讀的位元組
      const drop=bc&7;bb>>>=drop;bc-=drop;pos-=bc>>3;bb=0;bc=0;
      const len=src[pos]|src[pos+1]<<8;pos+=4;
      if(o+len>out.length||pos+len>src.length)throw new Error('inflate: stored length');
      out.set(src.subarray(pos,pos+len),o);o+=len;pos+=len;
      continue;
    }
    if(type===3)throw new Error('inflate: bad block');
    let lit,dist;
    if(type===1)[lit,dist]=fixedTables();
    else{
      const hlit=bits(5)+257,hdist=bits(5)+1,hclen=bits(4)+4;
      const cl=new Uint8Array(19);
      for(let i=0;i<hclen;i++)cl[ORDER[i]]=bits(3);
      const ct=table(cl),lens=new Uint8Array(hlit+hdist);
      for(let i=0;i<hlit+hdist;){
        const s=sym(ct);
        if(s<16)lens[i++]=s;
        else if(s===16){const prev=lens[i-1];for(let r=3+bits(2);r>0;r--)lens[i++]=prev;}
        else if(s===17)i+=3+bits(3);
        else i+=11+bits(7);
      }
      lit=table(lens.subarray(0,hlit));dist=table(lens.subarray(hlit));
    }
    for(;;){
      const s=sym(lit);
      if(s<256){out[o++]=s;continue;}
      if(s===256)break;
      const li=s-257,len=LBASE[li]+bits(LEXT[li]);
      const di=sym(dist),d=DBASE[di]+bits(DEXT[di]);
      if(d>o||o+len>out.length)throw new Error('inflate: bad distance');
      for(let k=0;k<len;k++,o++)out[o]=out[o-d];
    }
  }while(!last);
  return o;
}
