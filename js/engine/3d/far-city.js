import * as T from '../vendor/three.module.min.js?v=13a65466';
import {mobileTextures,phoneMemory} from './city-primitives.js?v=13a65466';
import {buildings,toWorld,roadAt,width as worldWidth,height as worldDepth,metersPerUnit as unit} from '../world.mjs?v=13a65466';
import {isTowerBlock} from '../tower-structures.mjs?v=13a65466'; // A23 towers
import {shellHeight,towerFacade} from './buildings-tower.js?v=13a65466'; // A23 towers
import {oldFacade} from './buildings-old.js?v=13a65466';
import {hash} from './city-primitives.js?v=13a65466';
import {urbanInfill} from '../infill.mjs?v=13a65466';
import {dropAfterUpload,freeBuffer,releaseSource} from './gpu-only.js?v=13a65466'; // P3 memory
import {later,draining} from './idle-work.js?v=13a65466';

// R2 boot：遠景資料（far-city.json，gzip 後 242 KB）原本是靜態匯入，引擎要等它下載完才能開始執行——
// 但遠景本來就是上街之後才在背景建的。遊戲本身（engine/index.js 設 __DC_LAZY_FAR_CITY__）改成不等：
// 模組載入時開始下載，createFarCity 在資料到之前先回傳一個空殼，資料到了才真正建。
// 工具與測試（截圖、場景比對、Node 腳本）沒設這個旗標，照舊在模組載入完成前就把資料讀好，createFarCity 當場建完。
const lazy=Boolean(globalThis.__DC_LAZY_FAR_CITY__);
const loadData=()=>import('../data/far-city.json',{with:{type:'json'}}).then(module=>module.default);
let data=null,ox=0,oz=0;
function useData(loaded){
  data=loaded;
  const origin=toWorld(...data.origin);
  ox=origin.x*unit;oz=origin.y*unit;
}
if(!lazy)useData(await loadData());
/** 遠景資料讀好了（工具可以等它）。下載失敗時遠景就不建，其餘照常。 */
export const farCityReady=lazy?loadData().then(useData):Promise.resolve();
farCityReady.catch(()=>{});
function unpack(row,start=0){
  const ring=[];
  let x=ox,z=oz;
  for(let i=start;i<row.length;i+=2){
    x+=row[i]*data.grid;z+=row[i+1]*data.grid;
    ring.push(new T.Vector2(x,z));
  }
  return ring;
}
function rectangle(x,z,w,d,angle=0){
  const cos=Math.cos(angle),sin=Math.sin(angle);
  return [[-1,-1],[1,-1],[1,1],[-1,1]].map(([a,b])=>
    new T.Vector2(x+a*w*cos/2-b*d*sin/2,z+a*w*sin/2+b*d*cos/2));
}
function groundMap(doc){
  const canvas=doc.createElement('canvas');
  canvas.width=canvas.height=phoneMemory?512:mobileTextures?768:1536; // 低記憶體級減半、手機級 512
  const ctx=canvas.getContext('2d'),radius=data.radius;
  const scale=canvas.width/(2*radius);
  ctx.setTransform(scale,0,0,scale,(radius-ox)*scale,(radius-oz)*scale);
  ctx.fillStyle='#8e9184';
  ctx.fillRect(ox-radius,oz-radius,2*radius,2*radius);
  for(const type of [1,0,2]){
    for(const [kind,...rings] of data.land){
      if(kind!==type)continue;
      ctx.beginPath();
      for(const row of rings){
        const path=unpack(row);
        ctx.moveTo(path[0].x,path[0].y);
        for(const p of path.slice(1))ctx.lineTo(p.x,p.y);
        if(type!==0)ctx.closePath();
      }
      if(type===0){ctx.strokeStyle='#646966';ctx.lineWidth=15;ctx.stroke();}
      else{ctx.fillStyle=type===2?'#637f89':'#6d805c';ctx.fill('evenodd');}
    }
  }
  const texture=new T.CanvasTexture(canvas);
  texture.colorSpace=T.SRGBColorSpace;
  return texture;
}
function facadeMap(doc,lights=false){
  const canvas=doc.createElement('canvas');
  canvas.width=canvas.height=256;
  const ctx=canvas.getContext('2d');
  ctx.fillStyle=lights?'#000':'#eeeae2';ctx.fillRect(0,0,256,256);
  for(let y=0;y<8;y++)for(let x=0;x<16;x++){
    const hash=Math.sin(x*93.23+y*41.17)*24763.31;
    const lit=hash-Math.floor(hash)<.23;
    ctx.fillStyle=lights?(lit?'#fff':'#000'):(lit?'#88969d':'#647889');
    ctx.fillRect(x*16+2,y*32+7,12,14);
  }
  ctx.fillStyle=lights?'#000':'#adb0af';for(let y=0;y<8;y++)ctx.fillRect(0,y*32+29,256,3);
  const texture=new T.CanvasTexture(canvas);
  texture.wrapS=texture.wrapT=T.RepeatWrapping;
  texture.colorSpace=T.SRGBColorSpace;
  return texture;
}

// 遠景外殼換成近景模型的那一刻顏色不能跳：照 buildings.js 的同一套決定性算法取 tint，
// 乘上近景立面貼圖的平均色（assets/tex 量測值），再補上「近景有打光、遠景外殼不打光且自帶淺色立面貼圖」的差
// （係數用 probe-lod-pair 同鏡頭近／遠兩張截圖對色量出來）。
const nearTexture={new:'#436373',towerB:'#33484c',towerC:'#727370',old:'#756d65',oldB:'#6e6d61',oldC:'#847c73'};
const NEAR_LIGHT=4,nearRoof=new T.Color('#c7c1b8').multiply(new T.Color('#837e76')).multiplyScalar(1.4);
function nearTone(b,out){
  const variant=Math.min(2,Math.floor(hash(b.osmId,7)*3));
  const tint=new T.Color(b.color).lerp(new T.Color('#ebe6dc'),.68);
  const {material}=b.modern?towerFacade(variant,tint,(hash(b.osmId,19)-.5)*.1,false):oldFacade(variant,tint,b.osmId);
  return out.copy(tint).multiply(new T.Color(nearTexture[material])).multiplyScalar(NEAR_LIGHT);
}
function infillTone(q,out){ // 與 buildings-old.js addInfill 同一套
  const seed=Math.round(q.x*31+q.z),tint=new T.Color('#e0d8c8');
  const {material}=q.civic?{material:'new'}:oldFacade(Math.floor(hash(seed,2)*3),tint,seed);
  return out.copy(tint).multiply(new T.Color(nearTexture[material])).multiplyScalar(NEAR_LIGHT);
}

// gpuOnly（一般遊戲）：外殼幾何上傳到 GPU 後就把 CPU 端陣列放掉（約 43 MB）；截圖工具與場景比對照舊留著
// onBuilt：一般遊戲時，第一批網格全部建完後呼叫一次（render.js 用它在這個時候請瀏覽器回收暫時物件）
export function createFarCity(group,doc,gpuOnly=false,onBuilt=null){
  if(data)return buildFarCity(group,doc,gpuOnly,onBuilt);
  // 資料還在下載：update 先記下最後一次的參數；資料到了排進背景工作去建（與原本「上街後第一件背景工作」同一條佇列）
  let layer=null,disposed=false,last=null;
  farCityReady.then(()=>later(()=>{
    if(disposed)return;
    layer=buildFarCity(group,doc,gpuOnly,onBuilt);
    if(last)layer.update(...last);
  },true),()=>{});
  return {
    update(...args){if(layer)layer.update(...args);else last=args;},
    dispose(){disposed=true;layer?.dispose();},
  };
}
function buildFarCity(group,doc,gpuOnly,onBuilt){
  const focus={value:new T.Vector2()},near={value:340},dark={value:0};
  const facade=facadeMap(doc),lights=facadeMap(doc,true),cover=groundMap(doc);
  if(gpuOnly)for(const texture of [facade,lights,cover])releaseSource(texture); // 畫一次就不再改：上傳後放掉畫布像素
  const material=new T.MeshBasicMaterial({vertexColors:true,map:facade,side:T.DoubleSide});
  // 高度只會被「脫離玩家的鏡頭」壓低（cameraGap）：劇照與截圖工具把鏡頭擺到別的街廓、焦點仍在玩家身上，
  // 鏡頭旁的外殼會擋住畫面，才依鏡頭到外殼的距離把外殼壓低。一般騎車、走路、開車的追尾鏡頭離焦點不到 20 m，
  // 若照樣壓，剛出近景圈（265／340 m）的大樓會先矮一截（外框大的高樓甚至整棟壓平）、進圈時近景模型才整棟冒出來；
  // 所以鏡頭離焦點 30 m 內不壓、60 m 外照舊（detached）。
  // 何時畫（fcFade，看 owner.z）：
  //   < 0  永遠畫（近景資料矩形外、玩家碰不到、也不壓到近景內容）；
  //   = 0  owned：焦點離所在 100 m 格中心超過 fcNear 才畫，與近景區塊同一格同時換手（近景模型同高，換手看不出來）；
  //   > 0  要讓位的非 owned（壓到近景內容，或外框在地圖內、玩家騎得進去）：焦點離中心超過 fcNear+owner.z 才開始出現，
  //        再往外 60 m 用網點漸顯、顏色從霧色過渡回原色（只有 fadeMaterial 有這段 discard）。
  //        不再垂直壓扁：看起來是從霧裡淡出來，不是長高或變矮；位置在近景圈外，離玩家 265 m 以上。
  // （GLSL 字串裡只放 ASCII 註解）
  const lod=s=>{
    Object.assign(s.uniforms,{fcFocus:focus,fcNear:near,fcNight:dark,fcLights:{value:lights}});
    s.vertexShader=s.vertexShader.replace('void main() {',
      'attribute vec4 owner; uniform vec2 fcFocus; uniform float fcNear; varying float fcFade; void main() {')
      .replace('#include <project_vertex>',`#include <project_vertex>
      float d=distance(fcFocus,owner.xy);
      // Camera protection only for a camera detached from the focus (portraits, capture tool).
      float detached=smoothstep(30.,60.,distance(cameraPosition.xz,fcFocus));
      float cameraGap=length(vec2(max(0.,distance(cameraPosition.xz,owner.xy)-owner.w),cameraPosition.y));
      float scale=mix(1.,smoothstep(155.,225.,cameraGap),detached);
      fcFade=owner.z<0. ? 1. : owner.z<.5 ? step(fcNear,d) : smoothstep(fcNear+owner.z,fcNear+owner.z+60.,d);
      if(scale<=0. || fcFade<=0.)gl_Position=vec4(2.,2.,2.,1.);
      else gl_Position=projectionMatrix*(mvPosition-viewMatrix[1]*position.y*(1.-scale));`);
    s.fragmentShader=s.fragmentShader.replace('void main() {',`uniform float fcNight; uniform sampler2D fcLights;
      #ifdef FC_FADE
      varying float fcFade;
      float fcBayer2(vec2 a){a=floor(a);return fract(dot(a,vec2(.5,a.y*.75)));}
      #endif
      void main() {
      #ifdef FC_FADE
      // 8x8 ordered dither: screen-door fade-in, no height change.
      if(fcFade<1.){vec2 p=gl_FragCoord.xy;if(fcBayer2(.25*p)*.0625+fcBayer2(.5*p)*.25+fcBayer2(p)>=fcFade)discard;}
      #endif`)
      .replace('#include <map_fragment>',`vec3 surface=texture2D(map,vMapUv).rgb;
      diffuseColor.rgb*=mix(surface,vec3(1.),float(vMapUv.y<0.));
      diffuseColor.rgb*=1.-fcNight*.78;`)
      .replace('#include <opaque_fragment>',`if(fcNight>.05 && vMapUv.y>=0.)
        outgoingLight+=vec3(.88,.58,.31)*fcNight*texture2D(fcLights,vMapUv).r;
      #include <opaque_fragment>`)
      .replace('#include <fog_fragment>',T.ShaderChunk.fog_fragment.replaceAll('vFogDepth','(vFogDepth*mix(.75,.42,fcNight))')+`
      #if defined(FC_FADE) && defined(USE_FOG)
      gl_FragColor.rgb=mix(fogColor,gl_FragColor.rgb,fcFade); // emerge from the haze: low-contrast dots while sparse
      #endif`);
  };
  material.onBeforeCompile=lod;
  // 要讓位的建物集中成一個網格、另用一份帶 FC_FADE 的材質（discard 只在這一份，其餘外殼的 early-Z 不受影響；多 1 個 draw call）
  const fadeMaterial=material.clone();
  fadeMaterial.defines={FC_FADE:''};fadeMaterial.onBeforeCompile=lod;
  material.userData.lod=fadeMaterial.userData.lod={focus,near}; // 給 probe-lod-ride 讀實際的焦點與近景半徑
  const floor=new T.MeshBasicMaterial({map:cover,polygonOffset:true,polygonOffsetFactor:-2,polygonOffsetUnits:-2});
  floor.onBeforeCompile=s=>{
    Object.assign(s.uniforms,{fcFocus:focus,fcNear:near,fcNight:dark});
    s.vertexShader='varying vec2 fcXZ;\n'+s.vertexShader.replace('#include <worldpos_vertex>',
      '#include <worldpos_vertex>\nfcXZ=(modelMatrix*vec4(position,1.)).xz;');
    s.fragmentShader='varying vec2 fcXZ; uniform vec2 fcFocus; uniform float fcNear; uniform float fcNight;\n'+s.fragmentShader.replace('#include <map_fragment>',
      '#include <map_fragment>\nif(distance(fcXZ,fcFocus)<fcNear+75. || length(vec3(fcXZ-cameraPosition.xz,cameraPosition.y))<225.)discard; diffuseColor.rgb*=1.-.78*fcNight;');
  };
  const plane=new T.Mesh(new T.PlaneGeometry(2*data.radius,2*data.radius),floor);
  plane.rotation.x=-Math.PI/2;plane.position.set(ox,-.072,oz);
  group.add(plane);
  // 非 owned 的遠景建物（近景資料矩形外的 OSM 輪廓與外圍街廓）沒有近景模型接手。原本一律在焦點 560–620 m 內壓扁，
  // 往地圖邊緣騎時整排樓先變矮再消失。現在只有兩種要讓位，其餘一直保持原高：
  //   conflict：外框碰到近景建物或補樓（owned 外殼，都在這之前加入），或牆邊 2 m 內有地圖內的道路；
  //   inMap：外框在地圖範圍內（再放寬 12 m 給追尾鏡頭）。近景資料沒蓋到的角落（西北角八德路三段以北、南京東路五段西段）
  //          是一片沒有路也沒有碰撞的空地，機車從巷底、行人從路邊都能直接走進去；外殼若留著，人和鏡頭會穿進沒有碰撞的盒子裡。
  // 兩種都等整棟離開近景圈才淡入（見 lod 的 owner.z > 0）；地圖外的建物玩家到不了（worldContact 的 boundary），維持一直畫。
  const ownedCells=new Map(),ownedBounds=new T.Box2(),reach=12,mapW=worldWidth*unit,mapD=worldDepth*unit;
  const reachable=(x,z)=>x>-reach&&z>-reach&&x<mapW+reach&&z<mapD+reach;
  const inMap=box=>box.max.x>-reach&&box.max.y>-reach&&box.min.x<mapW+reach&&box.min.y<mapD+reach;
  function overlapsNear(box,ring){
    if(box.intersectsBox(ownedBounds)){
      for(let i=Math.floor(box.min.x/100);i<=Math.floor(box.max.x/100);i++)
        for(let j=Math.floor(box.min.y/100);j<=Math.floor(box.max.y/100);j++)
          for(const other of ownedCells.get(i*65536+j)??[])if(other.intersectsBox(box))return true;
    }
    if(!inMap(box))return false;
    for(let i=0;i<ring.length;i++){
      const a=ring[i],b=ring[(i+1)%ring.length],steps=Math.max(1,Math.ceil(a.distanceTo(b)/3));
      for(let k=0;k<steps;k++){
        const x=a.x+(b.x-a.x)*k/steps,z=a.y+(b.y-a.y)*k/steps;
        if(reachable(x,z)&&roadAt(x/unit,z/unit,-2/unit))return true;
      }
    }
    return false;
  }
  // 第三輪記憶體：要畫成外殼的建物有六萬多棟。原本先把每一棟的外框點（Vector2 陣列）、外框盒、顏色都建成物件、
  // 依格子存起來，等全部網格建完才清掉：建置的那兩三秒常駐約 13 MB，清掉後又是 14 MB 活過新生代的垃圾，
  // 要等 V8 做完整回收才真的還掉（正好落在上街那一刻）。現在分兩趟：
  //   第一趟（collect）只記「這一棟在哪一格、要不要讓位、是不是一定會畫」——幾個整數，存在型別陣列裡；
  //   第二趟（buildMesh）輪到那一格時，再照來源把那一格的建物一棟一棟算出外框、馬上寫成頂點。
  // 外框的算法兩趟是同一個函式（describe），格內的順序也與原本相同（先一定會畫的、再其餘的，各自照加入順序），
  // 所以建出來的幾何逐位元相同；每一棟的暫時物件用完就沒人拿著，新生代回收就清掉了。
  // 來源：0 近景建物 buildings[i]、1 補樓 urbanInfill()[i]、2 遠景輪廓 data.buildings[i]、3 遠景街廓 data.blocks[i]
  const skipped=[228920407,228920409,441377762,1131522120];
  function describe(kind,i,withColor){
    if(kind===0){
      const b=buildings[i];
      if(b.shape||skipped.includes(b.osmId))return null;
      const curtain=isTowerBlock(b);
      // 與近景模型同高（buildings.js 用 shellHeight(b)，最低 3 m），換手時才不會差一截
      return {ring:b.polygon.map(p=>new T.Vector2(p.x*unit,p.y*unit)),h:shellHeight(b),owned:true,seed:b.osmId,coarse:false,curtain,
        color:withColor&&!curtain?nearTone(b,new T.Color()):null};
    }
    if(kind===1){
      const q=urbanInfill()[i];
      if(!q.housing)return null;
      return {ring:rectangle(q.x,q.z,q.width,q.depth,q.heading),h:q.tin?Math.min(q.height,5.4):q.height,owned:true,
        seed:Math.abs(Math.round(q.x*31+q.z)),coarse:false,curtain:false,color:withColor?infillTone(q,new T.Color()):null};
    }
    if(kind===2){
      const row=data.buildings[i];
      return {ring:unpack(row,1),h:row[0],owned:false,seed:i,coarse:false,curtain:false,color:null};
    }
    const [h,x,z,w,d]=data.blocks[i];
    return {ring:rectangle(ox+2*x+w,oz+2*z+d,2*w,2*d),h,owned:false,seed:i,coarse:true,curtain:false,color:null};
  }
  // 每一棟一筆：來源種類、來源編號、讓位方式（0 不讓、1 conflict、2 map）。各格依加入順序記下筆的編號，分成一定會畫的與其餘的。
  let recKind=new Uint8Array(1<<14),recIndex=new Uint32Array(1<<14),recHold=new Uint8Array(1<<14),records=0;
  const cells=new Map(); // 格子名稱 → {primary:[筆的編號…],rest:[…]}，Map 的順序就是原本各格第一次出現的順序
  const box=new T.Box2(),center=new T.Vector2();
  function place(kind,i){
    const item=describe(kind,i,false);
    if(!item||item.ring.length<3)return;
    const {ring,h,owned,seed}=item;
    box.setFromPoints(ring);box.getCenter(center);
    const x=center.x,z=center.y;
    const conflict=!owned&&overlapsNear(box,ring),hold=conflict?1:!owned&&inMap(box)?2:0;
    const ix=Math.floor((x-ox)/1500),iz=Math.floor((z-oz)/1500),key=hold?'fade':ix+','+iz;
    let cell=cells.get(key);
    if(!cell)cells.set(key,cell={primary:[],rest:[]});
    if(owned){
      const kept=box.clone();
      ownedBounds.union(kept);
      for(let a=Math.floor(kept.min.x/100);a<=Math.floor(kept.max.x/100);a++)
        for(let b=Math.floor(kept.min.y/100);b<=Math.floor(kept.max.y/100);b++){
          const id=a*65536+b;
          if(!ownedCells.has(id))ownedCells.set(id,[]);
          ownedCells.get(id).push(kept);
        }
    }
    if(records===recKind.length){
      const grow=old=>{const next=new old.constructor(old.length*2);next.set(old);return next;};
      recKind=grow(recKind);recIndex=grow(recIndex);recHold=grow(recHold);
    }
    recKind[records]=kind;recIndex[records]=i;recHold[records]=hold;
    // 一定會畫的：近景會接手的、25 公尺以上的、其餘每三棟留一棟。
    // 第三輪記憶體，手機級：近景會接手的建物裡，18 公尺以下的（四五層樓的公寓）只留三分之一——
    // 外殼只在近景圈（265–340 公尺）之外出現，那個距離霧已經蓋掉九成九，矮樓又被前排擋住，看得到的是高樓的輪廓；
    // 這些矮樓佔外殼頂點的一大半。橫向而且畫質最高時仍會補建（rest）。
    const always=owned&&(!phoneMemory||!gpuOnly||h>=18);
    (always||h>=25||seed%3===0?cell.primary:cell.rest).push(records++);
  }
  function collect(){
    for(let i=0;i<buildings.length;i++)place(0,i);
    for(let i=0,n=urbanInfill().length;i<n;i++)place(1,i);
    for(let i=0;i<data.buildings.length;i++)place(2,i);
    for(let i=0;i<data.blocks.length;i++)place(3,i);
    ownedCells.clear(); // 只有分格時查重疊要用
  }
  collect();
  // 幾何直接寫進型別陣列。
  // 原本每個頂點的座標、貼圖座標、顏色、所屬建物都先 push 進一般的 JS 陣列（一個數字 8 位元組，陣列長大時還要整個搬一次），
  // 全部建完才轉成 Float32Array：八十萬個頂點在上街後的第一件背景工作裡一口氣配置三百多 MB 的暫時物件
  //（tests/evidence/perf/r3-mem-spike.mjs --alloc：far-city.js 366 MB，是開機到上街之間配置最多的一個檔案），
  // 正好疊在「區塊展開、貼圖上傳、序幕插畫還沒放掉」的那一兩秒，是合計峰值裡最大的一塊。
  // 現在寫進一組重複使用的暫存陣列（不夠才加倍，舊的立刻歸還），每個網格建完只複製出剛好大小的那一份；
  // 寫進去的數值與順序和原本相同（一樣是用倍精度算完再存成 float32），建出來的幾何逐位元相同。
  const scratch={pos:new Float32Array(3<<14),uv:new Float32Array(2<<14),rgb:new Float32Array(3<<14),owner:new Float32Array(4<<14),index:new Uint32Array(6<<14)};
  const room=(name,need)=>{
    const old=scratch[name];
    if(need<=old.length)return old;
    const next=new old.constructor(Math.max(need,old.length*2));
    next.set(old);freeBuffer(old);
    return scratch[name]=next;
  };
  const freeScratch=()=>{for(const name of Object.keys(scratch)){freeBuffer(scratch[name]);scratch[name]=new scratch[name].constructor(0);}};
  // gpuOnly（一般遊戲）上傳前把貼圖座標、顏色、所屬建物這三樣換成半精度浮點數（著色器照舊讀到浮點數，程式不必改）：
  // 每個頂點 48 → 32 位元組，外殼是顯示記憶體裡最大的一塊幾何（電腦版 45 MB、手機 34 MB），少三分之一。
  //   貼圖座標：一格立面貼圖 256 像素，數值在 8 以內時誤差不到 2 像素（多數在 2 以內，不到半像素）；
  //   顏色：相對誤差 1/2048，看不出來；每格 4 個分量（Metal 要求每格是 4 位元組的倍數，見 gpu-only.js），著色器只讀前 3 個；
  //   所屬建物（格子中心、讓位距離、半徑）：4096 公尺內的整數座標誤差最多 1 公尺，只影響外殼淡入淡出的起點。
  // 座標不動。截圖工具與場景比對（不是 gpuOnly）照舊全部用 float32；?farHalf=0 可以在一般遊戲也關掉（場景比對用）。
  const half=T.DataUtils.toHalfFloat,compact=gpuOnly&&new URLSearchParams(doc.defaultView.location.search).get('farHalf')!=='0';
  function halfAttribute(source,count,size,stride=size){
    const packed=new Uint16Array(count*stride);
    for(let i=0,j=0,k=0;i<count;i++,j+=size,k+=stride){
      for(let c=0;c<size;c++)packed[k+c]=half(source[j+c]);
      for(let c=size;c<stride;c++)packed[k+c]=15360; // 補上的分量填 1.0
    }
    if(stride===size){
      const attribute=new T.BufferAttribute(packed,size);
      attribute.isFloat16BufferAttribute=true; // three.js 依這個旗標把 Uint16Array 當成半精度浮點數上傳
      return attribute;
    }
    const buffer=new T.InterleavedBuffer(packed,stride);
    buffer.isFloat16BufferAttribute=true;
    return new T.InterleavedBufferAttribute(buffer,size,0,false);
  }
  const meshes=[];
  // range：'all' 整格一個網格（一般級、截圖工具、場景比對：與原本相同）；
  //        'primary' 只建一定會畫的那一半、'rest' 只建其餘的（低記憶體級，見下面）。
  function buildMesh(key,cell,range){
    let vertices=0,indices=0,mobileCount=0;
    const tone=new T.Color();let roofTone=null;
    function vertex(p,y,u,v,shade){
      const pos=room('pos',vertices*3+3),uv=room('uv',vertices*2+2),rgb=room('rgb',vertices*3+3);
      pos[vertices*3]=p.x;pos[vertices*3+1]=y;pos[vertices*3+2]=p.y;
      uv[vertices*2]=u;uv[vertices*2+1]=v;
      rgb[vertices*3]=tone.r*shade;rgb[vertices*3+1]=tone.g*shade;rgb[vertices*3+2]=tone.b*shade;
      vertices++;
    }
    function shell(ring,bottom,top,roofOnly=false,seed=0){
      const faces=T.ShapeUtils.triangulateShape(ring,[]);
      const base=vertices;
      if(roofTone){const wall=tone.clone();tone.copy(roofTone);for(const p of ring)vertex(p,top,0,-1,1);tone.copy(wall);}
      else for(const p of ring)vertex(p,top,0,-1,1.08);
      const index=room('index',indices+faces.length*3+ring.length*6);
      for(const [a,b,c] of faces){index[indices++]=base+a;index[indices++]=base+b;index[indices++]=base+c;}
      for(let i=0;i<ring.length;i++){
        const a=ring[i],b=ring[(i+1)%ring.length],w=a.distanceTo(b);
        if(w<.1)continue;
        const k=vertices,shade=.77+.15*(b.x-a.x)/w;
        const u0=(seed%16)/16,v0=roofOnly?-1:(seed%8)/8+.001,v1=roofOnly?-1:v0+(top-bottom)/26.4;
        vertex(a,bottom,u0,v0,shade);vertex(b,bottom,u0+w/40,v0,shade);
        vertex(b,top,u0+w/40,v1,shade);vertex(a,top,u0,v1,shade);
        index[indices++]=k;index[indices++]=k+1;index[indices++]=k+2;index[indices++]=k;index[indices++]=k+2;index[indices++]=k+3;
      }
      return faces;
    }
    function emit(record,primary){
      const item=describe(recKind[record],recIndex[record],true),hold=recHold[record];
      const {ring,h,owned,seed,coarse}=item;
      box.setFromPoints(ring);box.getCenter(center);
      const x=center.x,z=center.y,modern=x-ox>-160&&x-ox<1050&&z-oz>-750&&z-oz<520;
      tone.set((modern?['#8199a5','#a0aeb1','#8e9ca5','#9caaa9']:['#c2b6a8','#c4bbae','#bab6ac','#b7ada2'])[seed%4]);
      if(item.curtain)tone.set(['#667d87','#70838c','#788b91','#647b84'][seed%4]); // A23 towers
      if(item.color)tone.copy(item.color); // 與近景同色
      roofTone=item.color?nearRoof:null;
      const start=vertices;
      const faces=shell(ring,0,h,false,seed);
      if(!coarse&&seed%4===0&&ring.length>=4&&ring[0].distanceTo(ring[1])>8){
        // Put equipment inside a roof triangle, including concave footprints.（屋頂的三角剖分上面剛算過，直接用）
        const [a,b,c]=faces[0]??[];
        if(a!==undefined){
          const roof=ring[a].clone().add(ring[b]).add(ring[c]).multiplyScalar(1/3);
          tone.set(seed%8?'#b8b7ac':'#989fa3');
          const equipment=seed%8?Array.from({length:6},(_,i)=>new T.Vector2(roof.x+Math.cos(i*Math.PI/3),roof.y+Math.sin(i*Math.PI/3))):rectangle(roof.x,roof.y,3.8,2);
          shell(equipment,h,h+(seed%8?1.8:2.6),true);
        }
      }
      const cx=owned?(Math.floor(x/100)+.5)*100:x,cz=owned?(Math.floor(z/100)+.5)*100:z;
      let radius=-Infinity;
      for(const p of ring)radius=Math.max(radius,Math.hypot(p.x-cx,p.y-cz));
      // owner.z = 焦點要比近景半徑再遠幾公尺才開始畫：owned 與近景同一個 100 m 格同時換手（0）；
      // conflict 要等底下可能重疊的近景區塊都收起來（自身半徑＋近景物件與區塊半對角線的餘裕 120 m）；
      // inMap 等整棟都在近景圈外（自身半徑）；其餘 -1 不讓位。
      const hide=owned?0:hold===1?radius+120:hold===2?Math.max(1,radius):-1;
      const owner=room('owner',vertices*4);
      for(let j=start*4,end=vertices*4;j<end;j+=4){owner[j]=cx;owner[j+1]=cz;owner[j+2]=hide;owner[j+3]=radius;}
      if(primary)mobileCount=indices;
    }
    if(range!=='rest')for(const record of cell.primary)emit(record,true);
    if(range!=='primary')for(const record of cell.rest)emit(record,false);
    if(!vertices&&range!=='all')return null;
    const geo=new T.BufferGeometry();
    geo.setAttribute('position',new T.BufferAttribute(scratch.pos.slice(0,vertices*3),3));
    if(compact){
      geo.setAttribute('uv',halfAttribute(scratch.uv,vertices,2));
      geo.setAttribute('color',halfAttribute(scratch.rgb,vertices,3,4));
      geo.setAttribute('owner',halfAttribute(scratch.owner,vertices,4));
    }else{
      geo.setAttribute('uv',new T.BufferAttribute(scratch.uv.slice(0,vertices*2),2));
      geo.setAttribute('color',new T.BufferAttribute(scratch.rgb.slice(0,vertices*3),3));
      geo.setAttribute('owner',new T.BufferAttribute(scratch.owner.slice(0,vertices*4),4));
    }
    // 與 three.js 的 setIndex(一般陣列) 相同的規則：有索引到 65535 以上才用 32 位元
    geo.setIndex(new T.BufferAttribute(vertices>65535?scratch.index.slice(0,indices):Uint16Array.from(scratch.index.subarray(0,indices)),1));
    geo.computeBoundingSphere();
    const mesh=new T.Mesh(geo,key==='fade'?fadeMaterial:material);
    const entry={mesh,mobileCount,rest:range==='rest',sent:!gpuOnly};
    if(gpuOnly){
      dropAfterUpload(geo);
      // 座標上傳時另外記一筆「這個網格傳完了」（陣列照 dropAfterUpload 的做法放掉）：下一個網格等它傳完才建
      geo.attributes.position.onUpload(function(){const array=this.array;this.array=null;freeBuffer(array);entry.sent=true;});
    }
    group.add(mesh);meshes.push(entry);
    return entry;
  }
  // 低記憶體級（手機、平板、4 GB 以下的電腦）：窄螢幕（寬度不到 650）或畫質沒到最高時，每一格只畫「一定會畫的那一半」
  //（primary：近景會接手的、25 公尺以上的、其餘每三棟留一棟），其餘的頂點傳上去也畫不到——直向的手機整場都是這樣。
  // 所以這一級先只建 primary 的網格；其餘的等到真的要畫（橫向而且畫質最高）才另外建成第二批網格（rest），
  // 畫面與一格一個網格時相同（不透明、同一份材質，只是分兩次畫）。一般級照舊一格一個網格。
  const split=gpuOnly&&mobileTextures;
  let restState=split?'idle':'none',disposed=false;
  const forget=()=>{cells.clear();recKind=recIndex=recHold=new Uint8Array(0);};
  // 一般遊戲（gpuOnly）：一件背景工作只建一個網格，下一個接在佇列最前面（與原本「上街後第一件背景工作」同一個位置與順序）。
  // 上一個網格還沒上傳（它的陣列還沒放掉）就先等一下，同一時間只有一兩個網格的陣列留在記憶體，也不會一口氣卡住主執行緒；
  // 等超過一秒還沒傳（分頁在背景）或測試正在清空佇列（draining）就不等了。
  function buildQueued(range,first,done){
    const queue=[...cells];
    let previous=null,builtAt=0;
    const step=()=>{
      if(disposed)return;
      if(previous&&!previous.sent&&!draining()&&performance.now()-builtAt<1000){setTimeout(()=>later(step,first),30);return;}
      const next=queue.shift();
      if(next){previous=buildMesh(next[0],next[1],range)??previous;builtAt=performance.now();}
      if(queue.length){later(step,first);return;}
      freeScratch();
      done?.();
    };
    step();
  }
  if(gpuOnly)buildQueued(split?'primary':'all',true,()=>{if(!split)forget();onBuilt?.();}); // 低記憶體級留著分格的紀錄（幾十萬個整數），之後補建另一半要用
  else{
    for(const [key,cell] of cells)buildMesh(key,cell,'all');
    freeScratch();forget();
  }
  // gpuOnly：Three.js 只在 mesh 第一次進視錐時才上傳；沒看過的方向會一直握著 CPU 端陣列。
  // 所以每幀輪流讓一個還沒傳過的 mesh 不做視錐裁切（畫一次就上傳、陣列隨即放掉），傳完恢復裁切。
  let warm=0,unculled=null;
  return {
    update(x,z,night,quality,aerial,mobile,nearRadius){
      if(gpuOnly){
        if(unculled){unculled.frustumCulled=true;unculled=null;}
        if(warm<meshes.length){unculled=meshes[warm++].mesh;unculled.frustumCulled=false;}
      }
      focus.value.set(x,z);near.value=nearRadius??(aerial?535:quality===2?340:265);dark.value=night;
      const full=quality===2&&!mobile;
      if(full&&restState==='idle'){
        // 第一次要畫另一半：照分格的紀錄只建 rest 的網格
        restState='building';
        later(()=>{if(!disposed)buildQueued('rest',false,()=>{restState='done';forget();});});
      }
      for(const {mesh,mobileCount,rest} of meshes){
        const geo=mesh.geometry,{center,radius}=geo.boundingSphere;
        const distant=Math.hypot(center.x-x,center.z-z)-radius>2500;
        if(rest)mesh.visible=full&&!distant;
        else geo.setDrawRange(0,full&&!distant?Infinity:mobileCount);
      }
    },
    dispose(){
      disposed=true;
      for(const {mesh} of meshes){mesh.geometry.dispose();group.remove(mesh);}
      group.remove(plane);plane.geometry.dispose();floor.dispose();cover.dispose();facade.dispose();lights.dispose();material.dispose();fadeMaterial.dispose();
    },
  };
}
