import {createSignalLayer,signalReflections} from './traffic-signals.js?v=13a65466'; // A24
import {createNeonStreet} from './neon-street.js?v=13a65466'; // A22 street signs
import {useBakedStreets} from './sign-layout.mjs?v=13a65466'; // R2 boot
import {surfaceMaps} from './pbr.js?v=13a65466';
import * as T from '../vendor/three.module.min.js?v=13a65466';
import {canvasTexture,hash,shapes,color,TextureLoader,mobileTextures} from './city-primitives.js?v=13a65466';
import {addGround,addWaterAndParks} from './terrain.js?v=13a65466';
import {createRoads} from './roads.js?v=13a65466'; // A24 decks are owned by roads
import {createLandmarks,addEntrances} from './landmarks.js?v=13a65466';
import {curtainMaterial} from './buildings-tower.js?v=13a65466'; // A23 towers
import {addBuildings} from './buildings.js?v=13a65466';
import {addInfill,apartmentWindowMask} from './buildings-old.js?v=13a65466';
import {createStorefront,addBillboards,addStreetNames,updateSigns} from './storefront.js?v=13a65466';
import {placeStreetLife} from './furniture.js?v=13a65466';
import {createNight,updateNight,windowKinds} from './night.js?v=13a65466';
import {placeGroundVegetation} from './vegetation.js?v=13a65466';
import {foliageBatch,landscapeTrunkBatch,populateInstances,vegetationMaterials} from './vegetation-cards.js?v=13a65466';
import {dropAfterUpload,freeBuffer,inflateRaw,releaseSource} from './gpu-only.js?v=13a65466'; // P3 memory；inflateRaw：第五輪記憶體
import {warm} from './idle-work.js?v=13a65466';
import {byId,metersPerUnit as unit,worldSignature} from '../world.mjs?v=13a65466';
import {bakedSection,packVarints,recordSection,recording,unpackVarints} from '../data/baked.mjs?v=13a65466'; // R2 boot
import {later,preload} from './idle-work.js?v=13a65466'; // P2 perf
import {paving,fillets,footways,hasCut,ensureCut} from '../sidewalks.mjs?v=13a65466';
import {drawSidewalks} from './sidewalks.js?v=13a65466';
const chunkSize=100;

// P1 perf: tint strings parse once (same values Color.set produces); pushes without spreading.
const tintCache=new Map();
// P3 memory：區塊的三角網原本每個頂點各存一份座標、貼圖座標、顏色、法線（每個三角形 132 位元組），
// 整座城市 270 萬個三角形在 CPU 端常駐約 290 MB，另有等量的資料上傳到 GPU。
// 現在常駐的只有「圖元串流」：一筆是一個四邊形或一個三角形，19 個 float（76 位元組）。
//   四邊形：四個角的座標（12）＋ 貼圖座標的兩個對角（4）＋ 顏色（3）
//   三角形：三個角的座標（9）＋ 三組貼圖座標（6）＋ 顏色（3）
// 要畫的時候才由 expand() 展開成頂點陣列（順序、數值與原本 triangle()/quad() 寫出來的逐位元相同），
// 上傳到 GPU 後就把展開的陣列丟掉（dropAfterUpload）；區塊離開範圍時連 GPU 緩衝與 mesh 物件一起還掉。
// reserve() 在目前位置插入一段空白，之後再由 writer(slot) 補上內容；展開時依段落順序串起來，
// 所以補寫的圖元落在原本會在的位置，頂點順序與一次寫完完全相同。
const REC=19,noFloats=new Float32Array(0),noKinds=new Uint8Array(0);
const part=()=>({f:noFloats,k:noKinds,n:0,tris:0});
function grow(p){
  const cap=p.n?p.n*2:4;
  const f=new Float32Array(cap*REC),k=new Uint8Array(cap);
  f.set(p.f.subarray(0,p.n*REC));k.set(p.k.subarray(0,p.n));
  freeBuffer(p.f);freeBuffer(p.k); // 舊的那份立刻歸還，不等 GC（開機時倍增留下的舊陣列加起來和成品一樣大）
  p.f=f;p.k=k;
}
// 開機時陣列是倍增的，平均多配三分之一；寫完後裁成剛好的大小
function trim(p){
  if(p.k.length===p.n)return;
  const f=p.f,k=p.k;
  p.f=f.slice(0,p.n*REC);p.k=k.slice(0,p.n);
  freeBuffer(f);freeBuffer(k);
}
function tintOf(tint){
  const cached=typeof tint==='string'?tintCache.get(tint):null;
  if(cached){color.r=cached[0];color.g=cached[1];color.b=cached[2];}
  else{color.set(tint);if(typeof tint==='string')tintCache.set(tint,[color.r,color.g,color.b]);}
}
const corner0=[0,0],corner1=[0,1],corner2=[1,0];
function writerFor(p){
  function triangle(a,b,c,tint,ta=corner0,tb=corner1,tc=corner2){
    if(p.n===p.k.length)grow(p);
    const f=p.f,i=p.n*REC;
    f[i]=a[0];f[i+1]=a[1];f[i+2]=a[2];f[i+3]=b[0];f[i+4]=b[1];f[i+5]=b[2];f[i+6]=c[0];f[i+7]=c[1];f[i+8]=c[2];
    f[i+9]=ta[0];f[i+10]=ta[1];f[i+11]=tb[0];f[i+12]=tb[1];f[i+13]=tc[0];f[i+14]=tc[1];
    tintOf(tint);
    f[i+15]=color.r;f[i+16]=color.g;f[i+17]=color.b;
    p.k[p.n++]=0;p.tris++;
  }
  // 與原本相同的兩個三角形：(a,b,c) 配 [uo,vo],[uo+u,vo],[uo+u,vo+w]，(a,c,d) 配 [uo,vo],[uo+u,vo+w],[uo,vo+w]
  function quad(a,b,c,d,tint,u=1,w=1,uo=0,vo=0) {
    if(p.n===p.k.length)grow(p);
    const f=p.f,i=p.n*REC;
    f[i]=a[0];f[i+1]=a[1];f[i+2]=a[2];f[i+3]=b[0];f[i+4]=b[1];f[i+5]=b[2];
    f[i+6]=c[0];f[i+7]=c[1];f[i+8]=c[2];f[i+9]=d[0];f[i+10]=d[1];f[i+11]=d[2];
    f[i+12]=uo;f[i+13]=vo;f[i+14]=uo+u;f[i+15]=vo+w;
    tintOf(tint);
    f[i+16]=color.r;f[i+17]=color.g;f[i+18]=color.b;
    p.k[p.n++]=1;p.tris+=2;
  }
  return {triangle,quad};
}
function expand(parts){
  let tris=0;for(const p of parts)tris+=p.tris;
  const pos=new Float32Array(tris*9),uv=new Float32Array(tris*6),rgb=new Float32Array(tris*9);
  let v=0,t=0;
  for(const p of parts){
    const f=p.f,k=p.k;
    for(let n=0,i=0;n<p.n;n++,i+=REC){
      if(k[n]){
        const ax=f[i],ay=f[i+1],az=f[i+2],cx=f[i+6],cy=f[i+7],cz=f[i+8];
        const u0=f[i+12],v0=f[i+13],u1=f[i+14],v1=f[i+15],r=f[i+16],g=f[i+17],b=f[i+18];
        pos[v]=ax;pos[v+1]=ay;pos[v+2]=az;pos[v+3]=f[i+3];pos[v+4]=f[i+4];pos[v+5]=f[i+5];pos[v+6]=cx;pos[v+7]=cy;pos[v+8]=cz;
        pos[v+9]=ax;pos[v+10]=ay;pos[v+11]=az;pos[v+12]=cx;pos[v+13]=cy;pos[v+14]=cz;pos[v+15]=f[i+9];pos[v+16]=f[i+10];pos[v+17]=f[i+11];
        uv[t]=u0;uv[t+1]=v0;uv[t+2]=u1;uv[t+3]=v0;uv[t+4]=u1;uv[t+5]=v1;
        uv[t+6]=u0;uv[t+7]=v0;uv[t+8]=u1;uv[t+9]=v1;uv[t+10]=u0;uv[t+11]=v1;
        for(let e=v+18;v<e;v+=3){rgb[v]=r;rgb[v+1]=g;rgb[v+2]=b;}
        t+=12;
      }else{
        const r=f[i+15],g=f[i+16],b=f[i+17];
        for(let j=0;j<9;j++)pos[v+j]=f[i+j];
        for(let j=0;j<6;j++)uv[t+j]=f[i+9+j];
        for(let e=v+9;v<e;v+=3){rgb[v]=r;rgb[v+1]=g;rgb[v+2]=b;}
        t+=6;
      }
    }
  }
  const geometry=new T.BufferGeometry();
  geometry.setAttribute('position',new T.BufferAttribute(pos,3));
  geometry.setAttribute('uv',new T.BufferAttribute(uv,2));
  geometry.setAttribute('color',new T.BufferAttribute(rgb,3));
  geometry.computeVertexNormals();
  return geometry;
}
// R2 boot：newPart 由 buildOsmCity 提供。有烘焙資料時每一段一開始就配置成最後的大小（見 sizedParts），
// 不必從 4 筆開始一路倍增、搬移、再裁切。
function meshBuffers(material,newPart=part) {
  let current=newPart();
  const parts=[current];
  const writer=writerFor(current);
  return {
    parts,
    // 直接寫進目前這一段（與原本的 triangle/quad 相同）；reserve() 之後換成寫進新的一段
    triangle:writer.triangle,
    quad:writer.quad,
    reserve(){
      const slot=newPart(),next=newPart();
      parts.push(slot,next);
      current=next;
      const w=writerFor(next);
      this.triangle=w.triangle;this.quad=w.quad;
      return slot;
    },
    writer:writerFor,
    // keep：CPU 端陣列留著（截圖工具與場景比對要讀）；否則上傳到 GPU 後就丟掉
    make(keep){
      const geometry=expand(parts);
      if(!keep){geometry.computeBoundingSphere();dropAfterUpload(geometry);}
      const mesh=new T.Mesh(geometry,material);
      mesh.matrixAutoUpdate=false; // 區塊都在世界原點、不會動：不必每幀重算矩陣
      return mesh;
    },
  };
}
// 實例（柱子、冷氣、樹葉卡片……）常駐的也是壓縮形式：每個 12 個 float（顏色 3、位置 3、縮放 3、轉角 3），
// 要畫的時候才建 InstancedMesh。原本是每個實例一個 11 格的 JS 陣列，建完再換成 76 位元組的矩陣與顏色。
const INST=12;
function instanceList(capacity=0){return {f:capacity?new Float32Array(capacity*INST):noFloats,n:0,slots:null};}
function pushInstance(list,tint,x,y,z,w,h,d,turn,rx,rz,atlasSlot){
  if(list.n*INST===list.f.length){
    const f=new Float32Array((list.n?list.n*2:4)*INST);
    f.set(list.f);freeBuffer(list.f);list.f=f;
  }
  const f=list.f,i=list.n*INST;
  tintOf(tint);
  f[i]=color.r;f[i+1]=color.g;f[i+2]=color.b;f[i+3]=x;f[i+4]=y;f[i+5]=z;f[i+6]=w;f[i+7]=h;f[i+8]=d;f[i+9]=turn;f[i+10]=rx;f[i+11]=rz;
  if(atlasSlot!==undefined)(list.slots??=[])[list.n]=atlasSlot;
  list.n++;
}

// P3：建城市是開機時最長的一段主執行緒工作（桌機約 1 秒、手機數秒）。改成 generator，在各階段之間與建物迴圈裡 yield；
// createOsmCity 一口氣跑完（截圖工具、場景比對），一般遊戲由 render.js 的 createRendererAsync 每 50 ms 把主執行緒讓出去一次。
// 兩種跑法執行的是同一段程式、同一個順序，建出來的場景相同。
export function createOsmCity(...args) {
  const steps=buildOsmCity(...args);
  for(;;){const step=steps.next();if(step.done)return step.value;}
}
export function* buildOsmCity(scene,doc,anisotropy,has=()=>true,deferDerived=false) {
  const group=new T.Group();
  const replacements=new T.Group();
  scene.add(group,replacements);
  const lighting=createNight({doc,group,has,enabled:has('night')}); // A23 night
  const {glow}=lighting;
  const {plane}=shapes;
  const textUv={total:0,osm:0,infill:0,other:0,failed:0};
  function textWall(buffer,a,b,c,d,nx,nz,tint,u,v,source='other',uo=0){
    // A23 night: the baked street-facing display shares its source position with the wet asphalt.
    if(buffer.shopKind)lighting.optics?.windowLight(a,b,nx,nz,buffer.shopKind);
    const direction=(b[0]-a[0])*nz-(b[2]-a[2])*nx;
    const face=direction<0?[b,a,d,c]:[a,b,c,d];
    const du=(face[1][0]-face[0][0])*nz-(face[1][2]-face[0][2])*nx;
    textUv.total++;textUv[source]++;
    if(!(du>0&&u>0))textUv.failed++;
    buffer.quad(...face,tint,u,v,uo);
  }
  const materials={}, loadedTextures=[];
  const types={
    road:['#7b7880','tex_asphalt'],paving:['#b6ad9c','tex_sidewalk'],
    old:['#afa093','tex_facade_apartment'],shop:['#a09587','tex_facade_shophouse'],
    new:['#8caaa9','tex_facade_glass'],office:['#a5a49e','tex_facade_office'],
    roof:['#837e76'],water:['#648d97'],curb:['#ada89d'],drain:['#474b4c'],repair:['#777571'],earth:['#82857b'],park:['#809461'],line:['#d4c8b2'],
    concrete:['#fff'],metal:['#fff'],dark:['#fff'],glass:['#fff'],grass:['#fff'],
  };
  const enabled=new URLSearchParams(doc.defaultView.location.search).get('textures')!=='0';
  const variants={
    oldB:['old','tex_facade_apartment_b'],oldC:['old','tex_facade_apartment_c'],
    towerB:['new','tex_facade_tower_b'],towerC:['new','tex_facade_tower_c'],
    roofTop:['roof','tex_roof_top'],mall:['concrete','tex_facade_mall'],temple:['concrete','tex_temple_front'],
    ...Object.fromEntries([...'abcdefghijkl'].map(letter=>['shop'+letter,['shop','tex_shopfront_'+letter]])),
  };
  for(const [variant,[fallback,key]] of Object.entries(variants))types[variant]=[types[fallback][0],key];
  const available=enabled?fetch(new URL('../../../assets/manifest.json',import.meta.url))
    .then(response=>response.ok?response.json():null).then(manifest=>manifest?.images??{}).catch(()=>({})):Promise.resolve({});
  const loader=new TextureLoader();
  const adImages=new Map();
  function loadAd(id){
    const key='ad_'+id;
    if(!adImages.has(id))adImages.set(id,available.then(images=>images[key]?
      loader.loadAsync(new URL('../../../assets/tex/'+key+'.webp',import.meta.url).href).then(texture=>{
        texture.colorSpace=T.SRGBColorSpace;texture.anisotropy=anisotropy;
        return texture;
      }).catch(()=>null):null));
    return adImages.get(id);
  }
  function fillMallPanels(texture,mask){
    Promise.all([loadAd(1),loadAd(4)]).then(posters=>{
      if(!posters.some(Boolean))return;
      const image=texture.image,facade=doc.createElement('canvas');
      facade.width=image.width;facade.height=image.height;
      const color=facade.getContext('2d'),light=mask.image.getContext('2d');
      color.drawImage(image,0,0);
      posters.forEach((poster,i)=>{
        if(!poster)return;
        const u=i===0?.088:.555,v=.350,w=.357,h=.215;
        const photo=poster.image,ratio=w*facade.width/(h*facade.height);
        const sw=Math.min(photo.width,photo.height*ratio),sh=Math.min(photo.height,photo.width/ratio);
        color.drawImage(photo,(photo.width-sw)/2,(photo.height-sh)/2,sw,sh,
          u*facade.width,v*facade.height,w*facade.width,h*facade.height);
        light.fillStyle='#bcbcbc';
        light.fillRect(u*mask.image.width,v*mask.image.height,w*mask.image.width,h*mask.image.height);
      });
      texture.image=facade;texture.needsUpdate=true;mask.needsUpdate=true;
    });
  }
  // P3 memory：手機的街景貼圖是縮成一半畫在畫布上的。衍生貼圖（遮罩等）都由它算完、它自己也上傳 GPU 之後，
  // 畫布的像素就沒有人讀了，放掉（約 30 張、合計 20 MB 上下）。商場立面之後還要貼上海報重畫，不放。
  const halved=texture=>typeof texture.image?.getContext==='function'; // 第二輪記憶體：電腦版的圖檔現在也是畫布（city-primitives 的 TextureLoader），同樣用完就放
  function loadMaterial(kind,tex,material,variant=false){
    loader.load(new URL('../../../assets/tex/'+tex+'.webp',import.meta.url).href,texture=>{
      if(halved(texture))texture.onUpdate=()=>{texture.onUpdate=null;texture.userData.uploaded=true;texture.userData.free?.();};
      if(deferDerived){
        // P2 perf：貼圖一到先掛上底色貼圖就能看；遮罩、法線與粗糙度圖（每張要算幾十萬個像素）
        // 連同原本整段設定，依到達順序排進 later()，玩家開始騎乘後在背景照原順序執行，最後的材質狀態與原本相同。
        texture.colorSpace=T.SRGBColorSpace;texture.wrapS=texture.wrapT=T.RepeatWrapping;
        texture.generateMipmaps=true;texture.minFilter=T.LinearMipmapLinearFilter;texture.anisotropy=anisotropy;
        material.map=texture;
        if(['new','office','towerB','towerC'].includes(kind)){material.metalness=.32;material.roughness=.47;}
        material.color.set(kind==='road'?'#b3a8a0':kind==='paving'?'#d1c7b7':'#fff');
        material.visible=true;material.needsUpdate=true;
        preload(texture);
        later(()=>applyTexture(kind,tex,material,variant,texture));
      }else applyTexture(kind,tex,material,variant,texture);
    },undefined,()=>{});
  }
  function applyTexture(kind,tex,material,variant,texture){
      texture.colorSpace=T.SRGBColorSpace;texture.wrapS=texture.wrapT=T.RepeatWrapping;
      texture.generateMipmaps=true;texture.minFilter=T.LinearMipmapLinearFilter;texture.anisotropy=anisotropy;
      material.map=texture;
      if(/^shop[a-l]$/.test(kind)||kind==='mall'){
        const mask=canvasTexture(doc,256,128,(ctx,w,h)=>{
          ctx.drawImage(texture.image,0,0,w,h);
          const data=ctx.getImageData(0,0,w,h);
          for(let y=0;y<h;y++)for(let x=0;x<w;x++){
            const k=(y*w+x)*4,r=data.data[k],g=data.data[k+1],b=data.data[k+2];
            const light=Math.max(0,Math.min(1,((r*.28+g*.58+b*.14)-75)/123));
            const gate=y>=h*.38?1:.14;
            const value=Math.round(255*light*light*gate);
            data.data[k]=value;data.data[k+1]=value;data.data[k+2]=value;
          }
          ctx.putImageData(data,0,0);
          freeBuffer(data.data); // 讀出來的像素寫回畫布後就沒用了：立刻歸還
        });
        mask.wrapS=T.RepeatWrapping;
        material.emissiveMap=mask;
        if(kind==='mall')fillMallPanels(texture,mask);
        else releaseSource(mask); // 第三輪記憶體：遮罩畫一次就不再改（商場的還要補畫海報），上傳後放掉畫布
        material.emissive.set('#ffcb83');material.emissiveIntensity=0;
      }
      if(windowKinds.includes(kind)){
        // Old residential atlases use grouped household glazing, while other atlases retain their own lighting.
        const mask=apartmentWindowMask(doc,kind)??canvasTexture(doc,256,256,(ctx,w,h)=>{
          ctx.drawImage(texture.image,0,0,w,h);
          const data=ctx.getImageData(0,0,w,h),lum=new Float32Array(w*h);
          let mean=0;
          for(let i=0;i<w*h;i++){lum[i]=data.data[i*4]*.28+data.data[i*4+1]*.58+data.data[i*4+2]*.14;mean+=lum[i];}
          mean/=w*h;
          for(let y=0;y<h;y++)for(let x=0;x<w;x++){
            const k=(y*w+x)*4,cell=hash(Math.floor(x/8),Math.floor(y/8)+kind.length*31);
            const on=lum[y*w+x]<mean*.78&&cell<.32;
            const warm=hash(Math.floor(x/8)+3,Math.floor(y/8))<.7;
            data.data[k]=on?(warm?255:205):0;data.data[k+1]=on?(warm?214:228):0;data.data[k+2]=on?(warm?150:255):0;
          }
          ctx.putImageData(data,0,0);
          freeBuffer(data.data);freeBuffer(lum);
        });
        mask.wrapS=mask.wrapT=T.RepeatWrapping;
        releaseSource(mask);
        material.emissiveMap=mask;material.emissive.set('#fff');material.emissiveIntensity=0;
      }
      // 手機（觸控螢幕）不產生法線與粗糙度貼圖：小螢幕看不出差別，省掉開局約 30 秒、每 5 秒約 40 MB 的貼圖運算卡頓
      if(!mobileTextures)try{Object.assign(material,surfaceMaps(doc,texture.image,anisotropy,['new','office','towerB','towerC'].includes(kind)?.42:1.6,deferDerived));}catch{}
      if(['new','office','towerB','towerC'].includes(kind)){material.metalness=.32;material.roughness=.47;}
      material.color.set(kind==='road'?'#b3a8a0':kind==='paving'?'#d1c7b7':'#fff');
      material.userData.authored=variant;
      material.visible=true;
      material.needsUpdate=true;
      loadedTextures.push(tex);
      if(kind!=='mall'&&halved(texture)){
        const canvas=texture.image,free=()=>{canvas.width=0;canvas.height=0;};
        if(texture.userData.uploaded)free();else texture.userData.free=free;
      }
      if(!variant)for(const [alias,[fallback]] of Object.entries(variants)){
        if(fallback!==kind||materials[alias].userData.authored||/^shop[a-l]$/.test(alias))continue;
        for(const name of ['map','normalMap','roughnessMap','emissiveMap'])materials[alias][name]=material[name];
        if(material.emissiveMap){materials[alias].emissive.set('#fff');materials[alias].emissiveIntensity=0;}
        materials[alias].color.copy(material.color);materials[alias].needsUpdate=true;
      }
  }
  for(const [kind,[tint,tex]] of Object.entries(types)){
    const material=new T.MeshStandardMaterial({color:tint,roughness:.86,side:T.DoubleSide,vertexColors:true});
    if(kind==='glass'){material.metalness=.51;material.roughness=.28;}
    if(/^shop[a-l]$/.test(kind)||kind==='temple')material.visible=false;
    materials[kind]=material;
    if(!tex||!enabled)continue;
    if(variants[kind])available.then(images=>{if(images[tex])loadMaterial(kind,tex,material,true);});
    else loadMaterial(kind,tex,material);
  }
  for(const kind of ['luminous','signal','signalRed','signalGreen','towerLights','window','highglass']) {
    materials[kind]=kind==='highglass'?new T.MeshStandardMaterial({roughness:.42,fog:false}):new T.MeshBasicMaterial({fog:kind!=='towerLights'});
  }
  // A23 towers: OSM meshes carry vertex tints, landmark batches carry instance tints.
  materials.curtain=curtainMaterial(doc,anisotropy,enabled);
  materials.landmarkCurtain=materials.curtain.clone();
  materials.landmarkCurtain.vertexColors=false;
  materials.landmarkCurtain.onBeforeCompile=materials.curtain.onBeforeCompile;
  materials.lobbyTrim=materials.concrete;
  materials.lobbyLight=new T.MeshBasicMaterial();
  materials.lobbyGlass=new T.MeshStandardMaterial({metalness:.2,roughness:.16,transparent:true,opacity:.40,depthWrite:false});
  materials.reflection=new T.MeshBasicMaterial({map:glow,transparent:true,depthWrite:false,opacity:0,blending:T.AdditiveBlending});
  const foliageMaterials=has('vegetation')?vegetationMaterials(doc,available,anisotropy):null;
  const updateSignals=has('furniture')?createSignalLayer(scene,doc,deferDerived):null; // A24
  const chunks=new Map(),signs=[],instanceMaterials=new Map();
  // R2 boot：區塊的圖元串流與實例清單原本都從 4 筆開始倍增：全城寫完約 100 MB，途中配置與搬移的量是它的三倍，
  // 寫完還要再裁一次。每一段、每一張清單最後有幾筆只跟地圖資料有關，離線記在烘焙檔（chunkParts，依建立順序）；
  // 開機時照表一次配置成剛好的大小。表對不上（模組被關掉、資料改了）也只是退回倍增與裁切，內容不受影響。
  const allModules=['terrain','roads','buildings-old','buildings-tower','landmarks','storefront','furniture','vegetation','night'].every(has);
  const sizeSig=worldSignature+(enabled?'':'/no-textures');
  const sized=allModules&&!recording?bakedSection('chunkParts',sizeSig):null;
  const partSizes=sized?unpackVarints(sized.parts):null,listSizes=sized?unpackVarints(sized.lists):null;
  const madeParts=[],madeLists=[];
  const newPart=()=>{
    const index=madeParts.length,capacity=partSizes&&index<partSizes.length?partSizes[index]:0;
    const p=capacity?{f:new Float32Array(capacity*REC),k:new Uint8Array(capacity),n:0,tris:0}:part();
    madeParts.push(recording?p:null);
    return p;
  };
  const newList=()=>{
    const index=madeLists.length,list=instanceList(listSizes&&index<listSizes.length?listSizes[index]:0);
    madeLists.push(recording?list:null);
    return list;
  };
  const shadowMaterials=new Set(['old','shop','new','office','roof','curtain']);
  const still=object=>{object.matrixAutoUpdate=false;return object;}; // P3：靜態物件不必每幀重算矩陣
  // R2 boot：連續的呼叫多半落在同一格：記住上一格，不必每次串字串查表
  let lastIx=NaN,lastIz=NaN,lastChunk=null;
  const groupOf=(x,z)=>{
    const ix=Math.floor(x/chunkSize),iz=Math.floor(z/chunkSize);
    if(ix===lastIx&&iz===lastIz)return lastChunk;
    const key=ix+','+iz;
    if(!chunks.has(key))chunks.set(key,{x:(ix+.5)*chunkSize,z:(iz+.5)*chunkSize,meshes:new Map(),instances:new Map(),roofMeshes:new Map(),storeMeshes:new Map(),shadowMeshes:[],group:still(new T.Group()),detail:null,storeDetail:null,vegetation:null, // 第三輪記憶體：三個子群組展開時才建（全城兩千多格，多數從沒展開過）
      
      ready:false,live:false,detailLive:false,storeLive:false,vegetationLive:false,box:null,lastKind:null,lastShape:null,lastList:null,
      packed:null,packing:false,version:0}); // 第五輪記憶體：壓起來的常駐資料（見 pack）
    lastIx=ix;lastIz=iz;
    return lastChunk=chunks.get(key);
  };
  function bufferFor(meshes,kind){
    if(!meshes.has(kind)){
      const buffer=meshBuffers(materials[kind],newPart);
      if(/^shop[a-l]$/.test(kind))buffer.shopKind=kind; // A23 night
      meshes.set(kind,buffer);
    }
    return meshes.get(kind);
  }
  const batch=(x,z,kind)=>bufferFor(groupOf(x,z).meshes,kind);
  let neon; // A24c Reserve the actual facade fixtures before packing sign slots.
  function instance(kind,shape,tint,x,y,z,w,h,d,turn=0,rx=0,rz=0,atlasSlot) {
    const c=groupOf(x,z);
    if(c.packed)unpack(c);else if(c.packing)c.version++; // 招牌排版晚到的支架：先解開；正在壓的這一次作廢
    let list;
    if(c.lastKind===kind&&c.lastShape===shape)list=c.lastList; // 同一格連續放同一種零件
    else{
      const key=kind+'/'+shape;
      list=c.instances.get(key);
      if(!list)c.instances.set(key,list=newList());
      c.lastKind=kind;c.lastShape=shape;c.lastList=list;
    }
    pushInstance(list,tint,x,y,z,w,h,d,turn,rx,rz,atlasSlot);
  }
  const emptyBatch={quad(){},triangle(){}};
  const batchFor=module=>has(module)?batch:()=>emptyBatch;
  const instanceFor=module=>has(module)?instance:()=>{};
  const signLayer=createStorefront({doc,anisotropy,group,signs,loadAd,nightEnabled:false}); // A23 night: fixture footprints replace mirrored lettering.
  const {loadedAds,storefrontAt}=signLayer;
  const signFor=module=>(...args)=>signLayer.sign(has(module),...args);
  const sign=signFor('storefront');
  const roadBatch=batchFor('roads'),furnitureInstance=instanceFor('furniture');
  const terrainBatch=batchFor('terrain'),treeInstance=instanceFor('vegetation');
  // A24c Register actual building fixtures in the same coordinates used for rendering.
  // R2 boot：具名參數（原本用 ...args 收再展開，全城二十幾萬次呼叫各配置一個陣列）；沒給的引數照舊是 undefined，由被呼叫端的預設值處理
  const fixtureFor=module=>has(module)?(kind,shape,tint,x,y,z,w,h,d,turn,rx,rz,atlasSlot)=>{
    neon?.obstacle(kind,shape,tint,x,y,z,w,h,d,turn,rx,rz,atlasSlot);
    instance(kind,shape,tint,x,y,z,w,h,d,turn,rx,rz,atlasSlot);
  }:()=>{};
  const storeBatch=batchFor('storefront'),storeInstance=fixtureFor('storefront');
  const towerBatch=batchFor('buildings-tower'),oldBatch=batchFor('buildings-old');
  const oldRoofDetailBatch=has('buildings-old')?(x,z,kind)=>bufferFor(groupOf(x,z).roofMeshes,kind):()=>emptyBatch;
  const oldStoreDetailBatch=has('storefront')?(x,z,kind)=>bufferFor(groupOf(x,z).storeMeshes,kind):()=>emptyBatch;
  const towerInstance=fixtureFor('buildings-tower'),oldInstance=fixtureFor('buildings-old');
  const nightInstance=instanceFor('night');
  const landmarkBatch=batchFor('landmarks');
  useBakedStreets(allModules);
  // R2 boot：招牌排版（neon.finish）延到開機後的空檔才做時，記下它加的支架落在哪些區塊（見下面的 finishNeon）
  let neonPending=false,built=false;
  const neonTouched=new Set();
  const neonInstance=(...args)=>{if(neonPending)neonTouched.add(groupOf(args[3],args[5]));instance(...args);};
  neon=has('storefront')&&enabled?createNeonStreet({group,scene,groupOf,available,anisotropy,instance:neonInstance,nightEnabled:has('night')}):null; // A24c Reuse the metal fixture batch for roof uprights.
  yield;
  const {updateOfficeDoor,landmark}=createLandmarks({group,replacements,batch:landmarkBatch,materials,textWall,obstacle:neon?.obstacle,enabled:has('landmarks'),towerDetail:has('buildings-tower')?towerInstance:null});
  yield;
  const localPave=(...args)=>paveFront(roadBatch,...args);
  if(has('terrain'))addGround(group,doc,anisotropy);
  yield;
  // P2 perf：一般遊戲（deferDerived）時人行道幾何（全城約 97 萬個三角形呼叫）不在開機時算：
  // 先在每個區塊會收到人行道的 buffer 裡保留位置（呼叫 batch 的順序與 drawSidewalks 一樣），
  // 區塊第一次進入可見半徑時（prepare），才只算那個區塊的鋪面與圓角，寫回保留的位置。沒去過的街區不算也不佔記憶體。
  const deferChunks=deferDerived;
  const sidewalkWork=new Map();
  const reserveSidewalks=b=>{
    const touch=(x,z,kind)=>{
      const buffer=b(x,z,kind);
      if(buffer.reserve&&!buffer.sidewalk){buffer.sidewalkSlot=buffer.reserve();buffer.sidewalk=buffer.writer(buffer.sidewalkSlot);}
    };
    const work=(x,z)=>{
      const c=groupOf(x,z);
      if(!sidewalkWork.has(c))sidewalkWork.set(c,{paving:[],fillets:[]});
      return sidewalkWork.get(c);
    };
    for(const s of paving){touch(s.x,s.z,'paving');if(s.kind!=='ramp')touch(s.x,s.z,'curb');work(s.x,s.z).paving.push(s);}
    for(const f of fillets){if(!hasCut(f))continue;touch(f.x,f.z,'road');touch(f.x,f.z,'curb');work(f.x,f.z).fillets.push(f);}
  };
  const road=createRoads({
    batch:roadBatch,instance:instanceFor('roads'),furnitureInstance,doc,group,signs,enabled:has('roads'),
    ...(deferChunks?{sidewalks:reserveSidewalks}:{}),
  });
  yield;
  yield* road.steps();
  yield;
  if(has('terrain'))addWaterAndParks(terrainBatch,createRoads({
    batch:terrainBatch,doc,group,signs,enabled:false,
  }).strip);
  yield;
  // A22 storefront geometry and night lighting share the existing chunk and material pools.

  yield* addBuildings({neon,oldBatch,oldInstance,oldRoofDetailBatch,oldStoreDetailBatch,towerBatch,towerInstance,storeBatch,storeInstance,nightInstance,
    textWall,storefrontAt,sign,materials,landmark});
  yield;
  yield* addInfill({neon, // A22 street-facing infill
    oldInstance, // A23 alleys: covered frontage belongs to the old-building module.
    batch:oldBatch,oldRoofDetailBatch,oldStoreDetailBatch,towerBatch,terrainBatch,storeBatch,storeInstance,roadBatch,furnitureInstance,treeInstance,
    textWall,paveFront:localPave});
  yield;
  const collisionProps=[],parkedScooters=[];
  placeStreetLife({instance:furnitureInstance,paint:road.strip,roadMark:road.addRoadMark,sign:signFor('furniture'),treeInstance,nightInstance,
    lampGlow:has('furniture')?lighting.lampGlow:undefined,vendorLight:has('furniture')?lighting.optics?.vendorLight:undefined, // A23 night
    obstacle:(x,z,r,top)=>collisionProps.push({x:x/unit,y:z/unit,r:r/unit,top}),
    parked:(x,z,heading)=>{
      if(has('furniture'))parkedScooters.push({x,z,heading});
      return true;
    },
  });
  yield;
  if(has('vegetation'))placeGroundVegetation(treeInstance); // A19 vegetation hook
  yield;
  addEntrances({instance:fixtureFor('landmarks'),sign,batch:landmarkBatch,textWall,foliage:has('vegetation')}); // A23 landmarks2: reuse leaf atlas on the old banyan.
  yield;
  // R2 boot：招牌排版（全城三萬多個店面，桌機約 50 ms、手機降速後 0.2 秒以上）原本在這裡做。
  // 招牌本身要等圖集貼圖下載完才掛上場景，開機當下用不到排版結果；一般遊戲改成排進暖身工作，引擎交出去之後的第一個空檔才做。
  // 排版順便加的立牌支架（metal/box 實例）照樣接在各區塊清單的最後面，與原本的順序相同；
  // 那時已經展開的區塊（主角身邊幾格）把細節重新展開一次、外框補上支架。截圖工具、場景比對與烘焙照舊當場做。
  const finishNeon=()=>{
    if(!neonPending)return;
    neon.finish(); // A24c All awnings and storefront fixtures are available now.
    neonPending=false;
    if(!built){neonTouched.clear();return;} // 還在建置中（沒有背景排程的瀏覽器會插隊）：後面的收尾會照常處理
    for(const c of chunks.values())if(!cityChunks.includes(c)){ // 支架落在原本沒有任何東西的格子
      c.primaryVegetation=false;group.add(c.group);cityChunks.push(c);
    }
    for(const c of neonTouched){
      if(c.ready)for(const list of c.instances.values())growBox(c.box,list);
      if(c.detailLive){releaseTree(c.detail);c.detail.clear();c.detailLive=false;showDetail(c);}
    }
    neonTouched.clear();
  };
  if(neon&&deferChunks&&!recording){neonPending=true;warm(finishNeon);}
  else neon?.finish();
  // 烘焙工具執行時：開機要寫的都寫完了（人行道是區塊進入範圍才補寫，不算），記下每一段、每張清單的筆數
  if(recording&&allModules)recordSection('chunkParts',{sig:sizeSig,parts:packVarints(madeParts.map(p=>p.n)),lists:packVarints(madeLists.map(list=>list.n))});
  yield;
  // P2 perf：材質副本先依原本的遇到順序建好（副本必須是貼圖載入前的狀態），區塊的 group 也照原順序先掛上場景。
  for(const c of chunks.values())for(const key of c.instances.keys()){
    const [kind,shape]=key.split('/');
    if(shape==='vegetationCards'||instanceMaterials.has(kind))continue;
    const material=materials[kind];
    if(material.vertexColors){
      const copy=material.clone();
      copy.vertexColors=false;
      instanceMaterials.set(kind,copy);
    }else instanceMaterials.set(kind,material);
  }
  // P3 memory：區塊分成「常駐的壓縮資料」與「要畫才有的 mesh」。
  //   prepare(c)：第一次進入可見半徑時做一次——算這一格的人行道（寫回保留的位置）、把陣列裁成剛好、量外框。
  //   showCore／showDetail／showStore／showVegetation：各自第一次要被看到時才展開成 mesh；
  //     一般遊戲（lazy）時核心 mesh 還要外框在鏡頭視錐內（或離主角 80 m 內，陰影要用）才展開，
  //     背後沒看到的區塊連物件都沒有。展開的陣列上傳 GPU 後即丟。
  //   hideChunk(c)：離開可見半徑再遠 120 m，把 GPU 緩衝與 mesh 物件一起還掉；回來時從壓縮資料重新展開。
  //   unprepare(c)：離開可見半徑再遠 600 m，把 prepare 補寫的人行道圖元也還掉（全城合計約 70 MB，占常駐資料一半以上）；
  //     回來時 prepare 重算一次，結果相同。這樣常駐資料只跟「主角附近多大」有關，不會騎過越多街區就越大。
  // 截圖工具與場景比對（keepAll）：全部當場展開、陣列留著，場景內容與原本逐位元相同。
  let keepAll=!deferChunks;
  for(const c of chunks.values())c.primaryVegetation=[...c.instances.keys()].some(key=>key.endsWith('/vegetationTrunk'));
  const measure=new T.Vector3();
  function prepare(c){
    if(c.ready)return;
    if(c.packed)unpack(c);
    c.ready=true;
    const work=sidewalkWork.get(c);
    if(work){
      drawSidewalks((x,z,kind)=>bufferFor(groupOf(x,z).meshes,kind).sidewalk,work.paving,work.fillets);
      c.sidewalks=true;
    }
    const box=c.box=new T.Box3();
    box.min.set(c.x-chunkSize/2,-1,c.z-chunkSize/2);box.max.set(c.x+chunkSize/2,2,c.z+chunkSize/2);
    for(const buffers of [c.meshes,c.roofMeshes,c.storeMeshes])for(const buffer of buffers.values())for(const p of buffer.parts){
      trim(p);
      const f=p.f,k=p.k;
      for(let n=0,i=0;n<p.n;n++,i+=REC)for(let j=i,e=i+(k[n]?12:9);j<e;j+=3)box.expandByPoint(measure.set(f[j],f[j+1],f[j+2]));
    }
    for(const list of c.instances.values()){
      // 招牌支架還沒加進來時先不裁（清單是照最後的筆數配置的）；之後的暖身工作 trimSome 會處理
      if(!neonPending&&list.f.length!==list.n*INST)list.f=list.f.slice(0,list.n*INST);
      growBox(box,list);
    }
  }
  function growBox(box,list){
    const f=list.f;
    for(let i=0,end=list.n*INST;i<end;i+=INST){
      const r=.9*Math.hypot(f[i+6],f[i+7],f[i+8]);
      box.expandByPoint(measure.set(f[i+3]-r,f[i+4]-r,f[i+5]-r));box.expandByPoint(measure.set(f[i+3]+r,f[i+4]+r,f[i+5]+r));
    }
  }
  // 只在區塊沒展開時呼叫（展開中的 mesh 已經不需要這份資料，但 hideChunk 之後回來要靠它重新展開）
  function unprepare(c){
    for(const buffer of c.meshes.values()){
      const p=buffer.sidewalkSlot;
      if(!p||!p.k.length)continue;
      freeBuffer(p.f);freeBuffer(p.k);
      p.f=noFloats;p.k=noKinds;p.n=0;p.tris=0;
    }
    c.sidewalks=false;c.ready=false;
  }
  function showCore(c){
    if(c.live)return;
    if(c.packed)unpack(c);
    c.live=true;
    c.detail=still(new T.Group());c.storeDetail=still(new T.Group());c.vegetation=still(new T.Group());
    c.group.add(c.detail,c.storeDetail,c.vegetation);
    for(const [kind,batch] of c.meshes){
      const mesh=batch.make(keepAll);
      mesh.receiveShadow=true;
      if(shadowMaterials.has(kind))c.shadowMeshes.push(mesh);
      c.group.add(mesh);
    }
    c.shadow=undefined; // 讓下一次 update 依距離設定陰影
  }
  function instancedFor(kind){
    if(!instanceMaterials.has(kind)){
      const material=materials[kind];
      if(material.vertexColors){
        const copy=material.clone();
        copy.vertexColors=false;
        instanceMaterials.set(kind,copy);
      }else instanceMaterials.set(kind,material);
    }
    return instanceMaterials.get(kind);
  }
  // P3：Three.js 的頂點綁定狀態（VAO）以「幾何＋著色器程式」為單位快取。幾百個 InstancedMesh 共用同一個基本形狀時，
  // 每畫到下一個都因為實例矩陣不同而重設一次綁定（每次 draw 多一輪 vertexAttribPointer 與一批暫時物件）。
  // 所以每個 InstancedMesh 配一個自己的幾何外殼：頂點緩衝仍是共用的那一份，只是各有各的綁定狀態。
  // 外殼用完放回池子重用，不 dispose（dispose 會把共用的頂點緩衝一起刪掉）。
  const shellPool=new Map();
  function shellFor(shape){
    const free=shellPool.get(shape);
    if(free?.length)return free.pop();
    const base=shapes[shape],shell=new T.BufferGeometry();
    if(!base.boundingSphere)base.computeBoundingSphere();
    shell.attributes=base.attributes;shell.index=base.index;
    shell.boundingSphere=base.boundingSphere;shell.boundingBox=base.boundingBox;
    shell.userData.shell=shape;
    return shell;
  }
  function showDetail(c){
    if(c.detailLive)return;
    if(c.packed)unpack(c);
    c.detailLive=true;
    for(const [key,list] of c.instances){
      const [kind,shape]=key.split('/');
      if(shape==='vegetationCards'||shape==='vegetationTrunk')continue;
      const mesh=still(new T.InstancedMesh(keepAll?shapes[shape]:shellFor(shape),instancedFor(kind),list.n));
      populateInstances(mesh,list);
      if(!keepAll)dropAfterUpload(mesh);
      mesh.receiveShadow=kind!=='reflection';
      c.detail.add(mesh);
    }
    for(const buffer of c.roofMeshes.values()){
      const mesh=buffer.make(keepAll);
      mesh.receiveShadow=true;
      c.detail.add(mesh);
    }
  }
  function showStore(c){
    if(c.storeLive)return;
    if(c.packed)unpack(c);
    c.storeLive=true;
    for(const buffer of c.storeMeshes.values()){
      const mesh=buffer.make(keepAll);
      mesh.receiveShadow=true;
      c.storeDetail.add(mesh);
    }
  }
  function showVegetation(c){
    if(c.vegetationLive)return;
    if(c.packed)unpack(c);
    c.vegetationLive=true;
    for(const [key,list] of c.instances){
      const [kind,shape]=key.split('/');
      if(shape==='vegetationCards'){
        c.foliage=still(foliageBatch(list,foliageMaterials));
        if(!keepAll)dropAfterUpload(c.foliage);
        c.vegetation.add(c.foliage);
      }else if(shape==='vegetationTrunk'){
        const mesh=still(landscapeTrunkBatch(list,instancedFor(kind),keepAll?undefined:shellFor('cylinder')));
        if(!keepAll)dropAfterUpload(mesh);
        c.vegetation.add(mesh);
      }
    }
  }
  // 只還區塊自己的 GPU 緩衝；共用的基本形狀（shapes）留著，不然每個區塊進出都要重傳
  const sharedShapes=new Set(Object.values(shapes));
  function releaseChunk(c){releaseTree(c.group);}
  function releaseTree(root){
    root.traverse(o=>{
      if(o.isInstancedMesh)o.dispose(); // 只放掉 instanceMatrix 等每個 mesh 自己的緩衝
      for(const geometry of o.userData.geometries??[])geometry.dispose(); // 樹葉卡片的遠近兩份
      const shell=o.geometry?.userData.shell;
      if(shell){
        if(!shellPool.has(shell))shellPool.set(shell,[]);
        shellPool.get(shell).push(o.geometry);
      }else if(o.geometry&&!sharedShapes.has(o.geometry))o.geometry.dispose();
    });
  }
  function hideChunk(c){
    releaseChunk(c);
    c.detail.clear();c.storeDetail.clear();c.vegetation.clear();c.group.clear();
    c.detail=c.storeDetail=c.vegetation=null;
    c.shadowMeshes.length=0;c.foliage=null;c.shadow=undefined;
    c.live=c.detailLive=c.storeLive=c.vegetationLive=false;
  }
  function showAll(c){prepare(c);showCore(c);showDetail(c);showStore(c);showVegetation(c);}
  // 第五輪記憶體：離主角遠的區塊，常駐的圖元串流與實例清單壓起來放（deflate：全城約 76 MB → 約 25 MB，實測見
  // tests/evidence/perf/r5-mem-*.json），要用的時候（prepare、各種展開、招牌排版補支架）當場同步解開（gpu-only.js 的 inflateRaw），
  // 解出來的陣列與壓之前逐位元相同，之後的展開、外框、人行道照舊。
  //   · 只壓「沒準備、沒展開」而且離主角比「人行道圖元還掉的距離」再遠 100 公尺的區塊（標準級約 615 公尺）；
  //     騎回來時先經過那一圈，解開的時機在進入可見半徑、prepare 的時候（每格約 1 毫秒，算在每幀的展開時間上限裡）。
  //   · 壓是非同步的（瀏覽器的 CompressionStream），排在背景暖身工作裡一次 8 格：開機後在標題、選職能、序幕那段空檔就壓完大半。
  //     壓的途中區塊被用到、或內容變了（招牌排版補支架：version 會變），這一次就作廢，原本的陣列不動。
  //   · 截圖工具與場景比對（keepAll）、烘焙（recording）、沒有 CompressionStream 的瀏覽器不壓；?pack=0 可關（量測對照用）。
  const canPack=deferChunks&&!recording&&typeof CompressionStream==='function'&&
    new URLSearchParams(doc.defaultView?.location?.search??'').get('pack')!=='0';
  const packStats={chunks:0,unpacks:0,rawBytes:0,packedBytes:0,unpackMs:0};
  async function pack(c){
    c.packing=true;
    const version=c.version,parts=[],lists=[];
    for(const buffers of [c.meshes,c.roofMeshes,c.storeMeshes])for(const buffer of buffers.values())for(const p of buffer.parts)if(p.n)parts.push(p);
    for(const list of c.instances.values())if(list.n)lists.push(list);
    // 先依序複製成一份再壓（浮點數在前，四位元組對齊；種類位元組最後）：原本的陣列在壓的途中可能被裁成剛好的大小（換成新陣列）
    let size=0;
    for(const p of parts)size+=p.n*(REC*4+1);
    for(const list of lists)size+=list.n*INST*4;
    const raw=new Uint8Array(size);
    let o=0;
    for(const p of parts){raw.set(new Uint8Array(p.f.buffer,p.f.byteOffset,p.n*REC*4),o);o+=p.n*REC*4;}
    for(const list of lists){raw.set(new Uint8Array(list.f.buffer,list.f.byteOffset,list.n*INST*4),o);o+=list.n*INST*4;}
    for(const p of parts){raw.set(p.k.subarray(0,p.n),o);o+=p.n;}
    let bytes=null;
    try{
      // 直接寫進 CompressionStream、自己收輸出（不經 Blob／Response：那兩條路各多複製一份，壓的那幾秒 renderer 會多佔幾十 MB）
      const stream=new CompressionStream('deflate-raw'),writer=stream.writable.getWriter(),reader=stream.readable.getReader();
      writer.write(raw).then(()=>writer.close()).catch(()=>{});
      const pieces=[];let total=0;
      for(;;){const {value,done}=await reader.read();if(done)break;pieces.push(value);total+=value.byteLength;}
      bytes=new Uint8Array(total);
      for(let i=0,at=0;i<pieces.length;i++){bytes.set(pieces[i],at);at+=pieces[i].byteLength;}
    }catch{bytes=null;}
    freeBuffer(raw);
    c.packing=false;
    if(!bytes||keepAll||c.version!==version||c.ready||c.live||c.packed)return;
    c.packed={bytes,size,parts,lists};
    for(const p of parts){freeBuffer(p.f);freeBuffer(p.k);p.f=noFloats;p.k=noKinds;}
    for(const list of lists){freeBuffer(list.f);list.f=noFloats;}
    packStats.chunks++;packStats.rawBytes+=size;packStats.packedBytes+=bytes.byteLength;
  }
  function unpack(c){
    const packed=c.packed,t0=performance.now();
    c.packed=null;c.version++;
    const raw=new Uint8Array(packed.size);
    inflateRaw(packed.bytes,raw);
    let o=0;
    for(const p of packed.parts){const n=p.n*REC;p.f=new Float32Array(n);p.f.set(new Float32Array(raw.buffer,o,n));o+=n*4;}
    for(const list of packed.lists){const n=list.n*INST;list.f=new Float32Array(n);list.f.set(new Float32Array(raw.buffer,o,n));o+=n*4;}
    for(const p of packed.parts){p.k=raw.slice(o,o+p.n);o+=p.n;}
    freeBuffer(raw);
    packStats.chunks--;packStats.rawBytes-=packed.size;packStats.packedBytes-=packed.bytes.byteLength;
    packStats.unpacks++;packStats.unpackMs+=performance.now()-t0;
  }
  // P3 高速串流：自動前往的巡航速度到每秒 200–300 公尺時，一幀裡會有好幾個區塊同時進入範圍。
  // 展開（prepare／showCore／showDetail／showStore／showVegetation）是主執行緒上的同步工作，所以每幀設時間上限：
  //   · 每幀至少做一件（不會餓死）；累計超過 streamBudget 毫秒後，其餘的留到下一幀，下一幀從離主角近的先做；
  //   · 離主角 80 m 內的核心 mesh 不受限（腳下不能是空的，陰影也要它）；
  //   · 第一幀與瞬間移動（一次跳超過 200 m：傳送、任務開場、讀檔）不受限，和原本一樣一次到位，畫面由轉場蓋住；
  //   · 截圖工具與場景比對（keepAll）不走這條路。
  // ?streamBudget=毫秒 可以改上限（0＝不設限），量測用。
  const budgetParam=new URLSearchParams(doc.defaultView.location.search).get('streamBudget');
  const streamBudget=budgetParam===null?6:Number(budgetParam)||Infinity;
  // 第三輪記憶體：人行道圖元留到離開可見半徑再遠多少公尺才還掉。一般級 600 公尺（繞回來不必重算）；
  // 低記憶體級 250 公尺：常駐的人行道圖元約少一半（手機模擬 ArrayBuffer 常駐少約 9 MB），代價是折返時多重算幾格。
  const keepSidewalks=mobileTextures?250:600;
  const stream={frames:0,expands:0,deferred:0,ms:0,maxMs:0,maxLive:0};
  let began=0,limited=false,lastX=NaN,lastZ=NaN,backlog=false,lastAt=0,pace=0;
  // r9（2026-12-10）：自動前往一段縮到 10–15 秒、巡航最高每秒 800 公尺。這麼快時近景細節（街道家具、店面、路樹）
  // 進入範圍不到 0.2 秒就又離開，展開了也看不清楚，只是讓串流更密、回收跟不上（1920×1080／二倍解析度電腦合計峰值超過 1 GB）。
  // 平滑後的移動速度超過每秒 250 公尺（原本的最高巡航 300 以下大致照舊）就先不展開細節，慢下來（抵達前減速）再補上；核心區塊照常展開
  const fastPace=250;
  function take(must){
    const now=performance.now();
    if(!began)began=now;
    else if(limited&&!must&&now-began>=streamBudget){stream.deferred++;backlog=true;return false;}
    stream.expands++;
    return true;
  }
  for(const c of chunks.values()){
    group.add(c.group);
    if(keepAll)showAll(c);
  }
  yield;
  // 城市建好後，趁開機到上街之間的空檔把各區塊的陣列裁成剛好（倍增配置多出來的部分，約占三分之一），一次幾格
  let focusX=0,focusZ=0;
  const frustum=new T.Frustum(),viewMatrix=new T.Matrix4();
  if(!keepAll){
    const pending=[...chunks.values()];
    const trimSome=()=>{
      if(!pending.length||keepAll)return;
      pending.sort((a,b)=>((b.x-focusX)**2+(b.z-focusZ)**2)-((a.x-focusX)**2+(a.z-focusZ)**2));
      for(let n=0;n<8&&pending.length;n++){ // 一次 8 格：手機上一件工作約 10 ms，不擋按鍵
        const c=pending.pop();
        if(c.packed)continue; // 壓起來的本來就是剛好的大小
        for(const buffers of [c.meshes,c.roofMeshes,c.storeMeshes])for(const buffer of buffers.values())for(const p of buffer.parts)trim(p);
        for(const list of c.instances.values())if(list.f.length!==list.n*INST)list.f=list.f.slice(0,list.n*INST);
      }
      if(pending.length)warm(trimSome);
    };
    warm(trimSome);
  }
  if(has('storefront'))addBillboards(signLayer.billboard);
  if(has('roads'))addStreetNames(signFor('roads'));
  const cityChunks=[...chunks.values()];
  built=true;
  // 第五輪記憶體：壓遠處區塊（見 pack）。一次 8 格，壓完再排下一批；沒有可壓的就停，update 每 3 秒再看一次。
  let packQueued=false,packRadius=265,packCheck=0;
  function packSome(){
    packQueued=false;
    if(!canPack||keepAll)return;
    const limit=(packRadius+keepSidewalks+100)**2,batch=[];
    for(const c of cityChunks){
      if(c.packed||c.packing||c.ready||c.live||(c.x-focusX)**2+(c.z-focusZ)**2<limit)continue;
      batch.push(c);
      if(batch.length===8)break;
    }
    if(!batch.length)return;
    packQueued=true;
    Promise.all(batch.map(pack)).then(()=>warm(packSome));
  }
  // R2 boot：第一幀要用的區塊先在這裡準備好（算這一格的人行道、量外框），一格一段。
  // 原本全部擠在第一幀裡做（手機上約 0.25 秒，和著色器編譯疊成一個六百多毫秒的長任務）。主角一開始站在家門口；
  // 準備的內容與時機無關，猜錯位置也只是白做幾格（走遠後照常還掉）。
  if(!keepAll){
    const home=byId.get('home'),hx=home.x*unit,hz=home.y*unit;
    focusX=hx;focusZ=hz; // 上街前還沒有 update：先當作在家門口（暖身的裁切與壓縮都依它挑遠近）
    const first=cityChunks.filter(c=>(c.x-hx)**2+(c.z-hz)**2<340*340).sort((a,b)=>((a.x-hx)**2+(a.z-hz)**2)-((b.x-hx)**2+(b.z-hz)**2));
    // 步道（不畫成區塊的鋪面，只給路面查詢用）的圓角切割也先算好：模擬第一步就會查主角附近的車與行人腳下是什麼
    let cut=0;
    for(const s of footways)if((s.x-hx)**2+(s.z-hz)**2<340*340){ensureCut(s);if(++cut%32===0)yield;}
    for(const c of first){
      prepare(c);
      yield;
      // 主角腳下 80 公尺內的區塊不管鏡頭朝哪都會在第一幀展開（update 裡的 must）：也先展開
      if((c.x-hx)**2+(c.z-hz)**2<80*80){
        showCore(c);
        yield;
        showDetail(c);showStore(c);showVegetation(c);
        yield;
      }
    }
  }
  if(canPack&&!keepAll){packQueued=true;warm(packSome);} // 之後由 update 每 3 秒檢查一次
  const lightState={...lighting,...signLayer,materials,signalFaces:has('furniture')?signalReflections:[],signs}; // A24 share lamps with A23 night
  return {
    // 測試與工具用：全部區塊立刻展開並留著 CPU 端陣列（場景比對要讀），之後不再收回
    finishAll(){
      if(keepAll)return;
      finishNeon();
      keepAll=true;
      for(const c of cityChunks){if(c.live)hideChunk(c);showAll(c);}
    },
    // 量測用：常駐的壓縮資料有多大（位元組）、目前展開了幾個區塊
    memory(){
      let quads=0,triangles=0,bytes=0,slack=0,instances=0,instanceBytes=0,live=0,ready=0;
      for(const c of cityChunks){
        live+=c.live?1:0;ready+=c.ready?1:0;
        if(c.packed)continue; // 壓起來的另計（packStats）
        for(const buffers of [c.meshes,c.roofMeshes,c.storeMeshes])for(const buffer of buffers.values())for(const p of buffer.parts){
          for(let n=0;n<p.n;n++)if(p.k[n])quads++;else triangles++;
          bytes+=p.f.byteLength+p.k.byteLength;slack+=(p.k.length-p.n)*(REC*4+1);
        }
        for(const list of c.instances.values()){instances+=list.n;instanceBytes+=list.f.byteLength;}
      }
      return {chunks:cityChunks.length,live,ready,quads,triangles,packedMB:+(bytes/1048576).toFixed(1),slackMB:+(slack/1048576).toFixed(1),instances,instanceMB:+(instanceBytes/1048576).toFixed(1),
        compressed:{chunks:packStats.chunks,rawMB:+(packStats.rawBytes/1048576).toFixed(1),packedMB:+(packStats.packedBytes/1048576).toFixed(1),unpacks:packStats.unpacks,unpackMs:+packStats.unpackMs.toFixed(1)},
        stream:{...stream,budgetMs:streamBudget,ms:+stream.ms.toFixed(1),maxMs:+stream.maxMs.toFixed(1)}};
    },
    // 量測用：串流統計歸零；把所有區塊的一次性準備（人行道、裁切、外框）做完，量「整座城市都走過」之後常駐資料的上限
    resetStream(){stream.frames=stream.expands=stream.deferred=stream.ms=stream.maxMs=stream.maxLive=0;},
    prepareAll(){for(const c of cityChunks)prepare(c);},
    // 第五輪記憶體（檢查用，tests/evidence/perf/r5-mem-pack-check.mjs）：每一格「沒準備、沒展開」的區塊各壓一次再解開，
    // 與壓之前的位元組逐一比對（已經壓著的先解開當作「壓之前」）。回傳檢查了幾格、幾格不同。遊戲本身不會呼叫。
    async packSelfTest(){
      const bytesOf=c=>{
        const out=[];
        for(const buffers of [c.meshes,c.roofMeshes,c.storeMeshes])for(const buffer of buffers.values())for(const p of buffer.parts){out.push(new Uint8Array(p.f.buffer,p.f.byteOffset,p.n*REC*4).slice(),p.k.slice(0,p.n));}
        for(const list of c.instances.values())out.push(new Uint8Array(list.f.buffer,list.f.byteOffset,list.n*INST*4).slice());
        return out;
      };
      let checked=0,different=0,rawBytes=0,packedBytes=0;
      for(const c of cityChunks){
        if(c.packed)unpack(c);
        if(c.ready||c.live||c.packing)continue;
        const before=bytesOf(c);
        await pack(c);
        if(!c.packed)continue;
        rawBytes+=c.packed.size;packedBytes+=c.packed.bytes.byteLength;
        unpack(c);
        const after=bytesOf(c);
        checked++;
        if(before.length!==after.length||before.some((a,i)=>a.length!==after[i].length||a.some((v,j)=>v!==after[i][j])))different++;
      }
      return {checked,different,rawMB:+(rawBytes/1e6).toFixed(1),packedMB:+(packedBytes/1e6).toFixed(1)};
    },
    group,replacements,updateOfficeDoor,collisionProps,parkedScooters,glow,loadedTextures,loadedAds,textUv,
    update(x,z,night,rain,quality,clock,lamps=night,aerial=false,hour,nearRadius,camera){
      materials.road.roughness=rain?.19:.94;
      materials.road.metalness=rain?.27:0;
      updateNight(lightState,x,z,has('night')?night:0,rain,clock,has('night')?lamps:0,hour); // A23 night
      materials.curtain.emissiveIntensity=materials.landmarkCurtain.emissiveIntensity=has('night')?night*.65:0; // A23 towers
      const radius=nearRadius??(aerial?535:quality===2?340:265);
      const detailRadius=quality===2?117:88;
      const storeRadius=quality===2?186:145;
      neon?.update(x,z,has('night')?lamps:0,aerial?0:storeRadius,clock); // A24c Also visible over live tiles.
      const leafRadius=quality===2?97:76;
      const corridorRadius=quality===2?230:154;
      focusX=x;focusZ=z;
      const lazy=!keepAll;
      packRadius=radius;
      if(canPack&&lazy&&!packQueued&&Math.abs(clock-packCheck)>3){packCheck=clock;packQueued=true;warm(packSome);}
      if(lazy&&camera)frustum.setFromProjectionMatrix(viewMatrix.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
      // 上一幀有沒做完的展開：這一幀改由近到遠處理，先補離主角近的
      if(backlog)cityChunks.sort((a,b)=>((a.x-x)**2+(a.z-z)**2)-((b.x-x)**2+(b.z-z)**2));
      began=0;backlog=false;
      const moved=Math.hypot(x-lastX,z-lastZ),now=performance.now(),span=(now-lastAt)/1000;
      limited=lazy&&moved<200; // 第一幀（lastX 是 NaN）與瞬間移動不設限
      if(limited&&span>0&&span<.5)pace+=(moved/span-pace)*Math.min(1,span/.25);else pace=0; // 約 0.25 秒的平滑
      const rushing=limited&&pace>fastPace;
      lastX=x;lastZ=z;lastAt=now;
      let live=0;
      for(const chunk of cityChunks){
        const dx=x-chunk.x,dz=z-chunk.z,d2=dx*dx+dz*dz;
        const near=d2<radius*radius;
        if(lazy){
          if(near){
            const must=d2<80*80;
            if(!chunk.ready&&take(must))prepare(chunk);
            // 陰影只由 77 m 內的區塊投射：這個範圍不管在不在鏡頭裡都要有；其餘看到了才展開
            if(chunk.ready&&!chunk.live&&(must||!camera||frustum.intersectsBox(chunk.box))&&take(must))showCore(chunk);
          }else if(chunk.live){if(d2>(radius+120)**2)hideChunk(chunk);}
          else if(chunk.sidewalks&&d2>(radius+keepSidewalks)**2)unprepare(chunk);
          if(chunk.live)live++;
        }else{
          // 記憶體：Three.js 把畫過的區塊幾何留在 GPU，物件隱藏也不釋放，騎越遠 GPU 用量越大（手機分頁會被系統殺掉）。
          // 離開可見圈再遠 120 m 就把區塊的 GPU 緩衝還掉（CPU 端資料保留，回來時 Three.js 自動重傳）。
          if(chunk.uploaded&&d2>(radius+120)**2){releaseChunk(chunk);chunk.uploaded=false;}
          else if(near)chunk.uploaded=true;
        }
        chunk.group.visible=near;
        if(!chunk.live)continue;
        const detail=!aerial&&d2<detailRadius*detailRadius;
        if(detail&&near&&!chunk.detailLive&&!rushing&&take(false))showDetail(chunk);
        chunk.detail.visible=detail;
        const vegetationRadius=chunk.primaryVegetation?corridorRadius:detailRadius;
        const vegetation=!aerial&&d2<vegetationRadius*vegetationRadius;
        if(vegetation&&near&&!chunk.vegetationLive&&!rushing&&take(false))showVegetation(chunk);
        chunk.vegetation.visible=vegetation;
        if(vegetation)chunk.foliage?.userData.setLod(d2>=leafRadius*leafRadius);
        const store=!aerial&&d2<storeRadius*storeRadius;
        if(store&&near&&!chunk.storeLive&&!rushing&&take(false))showStore(chunk);
        chunk.storeDetail.visible=store;
        const shadow=d2<77*77;
        if(shadow!==chunk.shadow){
          for(const mesh of chunk.shadowMeshes)mesh.castShadow=shadow;
          chunk.shadow=shadow;
        }
      }
      if(began){
        const ms=performance.now()-began;
        stream.frames++;stream.ms+=ms;
        if(ms>stream.maxMs)stream.maxMs=ms;
      }
      if(live>stream.maxLive)stream.maxLive=live;
      updateSignals?.(x,z,clock,hour); // A24
      updateSigns(signs,x,z,rain,has('night')?night:0);
    },
  };
}
