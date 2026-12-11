import * as T from '../vendor/three.module.min.js?v=49a66a1c';
import {canvasTexture,shapes,mobileTextures} from './city-primitives.js?v=49a66a1c';
import {freeBuffer,releaseSource} from './gpu-only.js?v=49a66a1c'; // P3 memory
import {warm} from './idle-work.js?v=49a66a1c';
import {crossings,signalState} from '../street-crossings.mjs?v=49a66a1c';
import {placedPoles} from '../signal-poles.mjs?v=49a66a1c';

// 燈桿位置見 signal-poles.mjs：落在車道上的會先移到路外，繪製和碰撞用同一份
const poles=placedPoles;
export const signalReflections=poles.map(p=>({x:p.x-p.dy*2.7,z:p.y+p.dx*2.7,crossing:p})); // A24
const names=[...new Map(poles.map(p=>[p.name,p])).values()];
const nameTile=new Map(names.map((p,i)=>[p.name,i]));
const cell=128,columns=16,sharp=mobileTextures?1:2; // 路名牌貼圖：繪製座標仍以 128 為一格，畫布放大兩倍，近看不糊
// 記憶體：手機不放大（兩張路名牌圖集原本 4096×3584 與 4096×2048，約 117 MB GPU，是手機最大宗的貼圖）
function atlas(doc,count,paint){
  const rows=Math.ceil(count/columns);
  const map=canvasTexture(doc,columns*cell*sharp,rows*cell*sharp,(ctx)=>{
    ctx.scale(sharp,sharp);
    for(let i=0;i<count;i++){
      ctx.save();ctx.translate((i%columns)*cell,Math.floor(i/columns)*cell);
      paint(ctx,i);ctx.restore();
    }
  });
  // P3 memory：圖集畫一次就不再改，上傳後把畫布的像素放掉
  return {map:releaseSource(map),rows};
}
// P3 memory：路名牌只有兩種顏色（綠底、白字白框），整張圖集改存單一通道的「字的覆蓋率」，底色與字色在 shader 裡混，
// 貼圖記憶體剩四分之一（桌機 4096×3584：78 MB → 20 MB；手機 2048×1792：19 MB → 5 MB），解析度與 mipmap 不變。
// 一次只讀一列的像素，不會同時握著整張 RGBA。
// defer（一般遊戲）：圖集留到開機後的空檔才畫（四百多個路名要 0.1 秒以上），畫好之前路名牌是沒有字的綠底；
// 上傳後把 CPU 端的像素放掉。截圖工具照舊當場畫。
function maskAtlas(doc,count,paint,defer){
  const rows=Math.ceil(count/columns),band=cell*sharp,w=columns*band,h=rows*band;
  const map=new T.DataTexture(null,w,h,T.RedFormat,T.UnsignedByteType);
  map.unpackAlignment=1;
  map.generateMipmaps=true;map.minFilter=T.LinearMipmapLinearFilter;map.magFilter=T.LinearFilter;
  map.anisotropy=8;
  let canvas,ctx,data;
  const begin=()=>{
    canvas=doc.createElement('canvas');
    canvas.width=w;canvas.height=band;
    ctx=canvas.getContext('2d',{willReadFrequently:true});
    data=new Uint8Array(w*h);
  };
  const paintRow=row=>{
    ctx.setTransform(1,0,0,1,0,0);
    ctx.fillStyle='#000';ctx.fillRect(0,0,w,band);
    for(let i=row*columns;i<Math.min(count,(row+1)*columns);i++){
      ctx.setTransform(sharp,0,0,sharp,(i%columns)*band,0);
      paint(ctx,i);
    }
    const pixels=ctx.getImageData(0,0,w,band).data;
    // 貼圖的第一列在下方：畫布由上往下的列倒著放
    for(let y=0;y<band;y++){
      const o=(h-1-(row*band+y))*w,from=y*w*4;
      for(let x=0;x<w;x++)data[o+x]=pixels[from+x*4];
    }
    freeBuffer(pixels); // 第三輪記憶體：每列讀出來的 RGBA（手機一列 1 MB、全部 23 MB）用完立刻歸還，不等完整回收
  };
  const finish=()=>{
    canvas.width=canvas.height=0;
    map.image.data=data;map.needsUpdate=true;
  };
  if(defer){
    // 一次只畫一列就把主執行緒還回去：整張一口氣畫完在手機上是將近半秒的長任務，
    // 正好落在玩家按鍵跳過開場的那段時間，會讓按鍵沒反應。每列的畫法與像素搬法不變，結果相同。
    releaseSource(map);
    let row=0;
    const step=()=>{
      if(!row)begin();
      paintRow(row++);
      if(row<rows)warm(step);else finish();
    };
    warm(step);
  }else{
    begin();
    for(let row=0;row<rows;row++)paintRow(row);
    finish();
  }
  return {map,rows};
}
function faceBatch(doc,count,paint,multiplier=1,mask=null,defer=false){
  const {map,rows}=mask?maskAtlas(doc,count,paint,defer):atlas(doc,count,paint);
  // Two back-to-back faces with independent, readable UVs on both sides.
  const geometry=new T.BufferGeometry();
  const front=shapes.plane.toNonIndexed();
  for(const key of ['position','normal','uv']){
    const attr=front.getAttribute(key),values=Array.from(attr.array);
    for(let i=0;i<attr.count;i++){
      if(key==='uv')values.push(attr.getX(i),attr.getY(i));
      else values.push(-attr.getX(i),attr.getY(i),-attr.getZ(i));
    }
    geometry.setAttribute(key,new T.Float32BufferAttribute(values,attr.itemSize));
  }
  front.dispose();
  const tile=new T.InstancedBufferAttribute(new Float32Array(poles.length*multiplier),1);
  geometry.setAttribute('tile',tile);
  const material=new T.MeshBasicMaterial({map,toneMapped:false});
  material.onBeforeCompile=shader=>{
    shader.vertexShader='attribute float tile;\n'+(mask?'varying vec2 vCellUv; varying float vTile;\n':'')+shader.vertexShader.replace('#include <uv_vertex>',
      `#include <uv_vertex>
      ${mask?'vCellUv = uv; vTile = tile;':''}
      vMapUv = (vec2(mod(tile,16.),${rows-1}. - floor(tile / 16.)) + clamp(uv,.005,.995)) / vec2(16.,${rows}.);`);
    // 單通道圖集：canvas 原本就是在 sRGB 數值上線性混色，這裡照樣混完再轉成線性色。
    // mask[0] 是底色、mask[1] 是圖案顏色的 GLSL 運算式（可依格內位置 vCellUv、格子編號 vTile 選色）
    if(mask)shader.fragmentShader='varying vec2 vCellUv; varying float vTile;\n'+shader.fragmentShader.replace('#include <map_fragment>',
      `diffuseColor *= sRGBTransferEOTF(vec4(mix(vec3(${mask[0]}),${mask[1]},texture2D(map,vMapUv).r),1.));`);
  };
  material.customProgramCacheKey=()=>'signal-atlas-'+rows+(mask?'-mask':'');
  const mesh=new T.InstancedMesh(geometry,material,poles.length*multiplier);
  return {mesh,tile};
}
function vehicle(ctx,i){
  ctx.fillStyle='#202726';ctx.fillRect(0,0,128,128);
  for(let n=0;n<4;n++){
    const x=17+n*31;
    ctx.fillStyle=n===i&&n<3?['#ff4433','#ffce33','#49fa89'][n]:'#34413d';
    ctx.save();ctx.translate(x,64);ctx.scale(1,2.4);
    ctx.beginPath();ctx.arc(0,0,12,0,Math.PI*2);ctx.fill();ctx.restore();
    if(n===3){ctx.fillStyle='#63756b';ctx.font='bold 30px sans-serif';ctx.fillText('←',x-14,76);}
  }
}
// P3 memory：行人號誌圖集（122 格：紅燈、熄燈、60 個倒數秒數各兩格）也改成單通道。
// 小人在格子左側（x<55）、秒數在右側，兩者不重疊：小人的顏色由格子編號決定（0 紅、1 熄燈的暗色、其餘綠），秒數一律琥珀色。
// 畫的是覆蓋率（黑＝底色 #182020）。桌機 4096×2048：43 MB → 11 MB；手機 2048×1024：11 MB → 3 MB。
const pedestrianColors=['.0941,.1255,.1255',
  '(vCellUv.x<.4336?(vTile<.5?vec3(1.,.3176,.2667):vTile<1.5?vec3(.2196,.2627,.2431):vec3(.3804,1.,.5843)):vec3(1.,.8039,.3412))'];
function pedestrian(ctx,i){
  const walk=i>=2;
  ctx.fillStyle=ctx.strokeStyle='#fff';
  ctx.beginPath();ctx.arc(32,27,10,0,Math.PI*2);ctx.fill();
  ctx.lineWidth=8;ctx.lineCap='round';ctx.beginPath();
  ctx.moveTo(32,43);ctx.lineTo(32,75);
  for(const side of [-1,1]){
    ctx.moveTo(32,46);ctx.lineTo(32+side*(walk?17:11),63);
    ctx.moveTo(32,71);ctx.lineTo(32+side*(walk?17:7),99);
  }
  ctx.stroke();
  if(walk){
    ctx.font='bold 52px monospace';ctx.textAlign='center';
    ctx.fillText(String(Math.floor((i-2)/2)),91,84,65);
    if(i%2){ctx.fillStyle='#000';ctx.fillRect(0,0,55,128);}
  }
}
// 畫的是覆蓋率（黑＝綠底 #087756、白＝白字）；白框原本是 #eef9e8，落在綠底到白的 93% 處
const plateColors=['.0314,.4667,.3373','vec3(1.)'];
function plate(ctx,i){
  const p=names[i];
  ctx.strokeStyle='#ededed';ctx.lineWidth=3;ctx.strokeRect(3,5,122,118);
  ctx.fillStyle='#fff';ctx.textAlign='center';ctx.font='bold 54px sans-serif';ctx.fillText(p.name,64,p.en?72:85,112);
  if(p.en){ctx.font='bold 22px sans-serif';ctx.fillText(p.en,64,107,113);}
}
export function createSignalLayer(scene,doc,defer=false){
  const group=new T.Group();scene.add(group);
  const metal=new T.MeshStandardMaterial({color:'#899793',roughness:.65});
  const posts=new T.InstancedMesh(shapes.cylinder,metal,poles.length);
  const brackets=new T.InstancedMesh(shapes.box,metal,poles.length);
  const heads=faceBatch(doc,4,vehicle),people=faceBatch(doc,122,pedestrian,2,pedestrianColors,defer),signs=faceBatch(doc,names.length,plate,1,plateColors,defer);
  group.add(posts,brackets,heads.mesh,people.mesh,signs.mesh);
  for(const m of group.children){m.count=0;m.frustumCulled=false;}
  const transform=new T.Object3D();
  function set(mesh,index,x,y,z,w,h,d,yaw){
    transform.position.set(x,y,z);transform.scale.set(w,h,d);transform.rotation.set(0,yaw,0);
    transform.updateMatrix();mesh.setMatrixAt(index,transform.matrix);
  }
  let lastX=Infinity,lastZ=Infinity,lastTick=-1,lastHour=-1,visible=[];
  return (x,z,clock,hour)=>{
    const moved=Math.hypot(x-lastX,z-lastZ)>7;
    if(moved){
      lastX=x;lastZ=z;visible=poles.filter(p=>Math.abs(x-p.x)<155&&Math.abs(z-p.y)<155);
      for(const [i,p] of visible.entries()){
        const yaw=Math.atan2(p.dx,p.dy),ax=-p.dy,az=p.dx;
        set(posts,i,p.x,2.7,p.y,.17,5.4,.17,0);
        set(brackets,i,p.x+ax*1.55,5.31,p.y+az*1.55,3.25,.12,.14,yaw);
        set(heads.mesh,i,p.x+ax*2.7+p.dx*.12,5.00,p.y+az*2.7+p.dy*.12,1.66,.51,1,yaw);
        set(people.mesh,2*i,p.x+p.dx*.36,2.65,p.y+p.dy*.36,.68,.69,1,yaw);
        set(people.mesh,2*i+1,p.x+ax*.36,2.65,p.y+az*.36,.68,.69,1,yaw-Math.PI/2);
        set(signs.mesh,i,p.x+ax*1.0+p.dx*.10,4.51,p.y+az*1.0+p.dy*.10,1.9,.53,1,yaw);
        signs.tile.setX(i,nameTile.get(p.name));
      }
      for(const mesh of group.children){mesh.count=visible.length;mesh.instanceMatrix.needsUpdate=true;}
      people.mesh.count=2*visible.length;
      signs.tile.needsUpdate=true;
    }
    const tick=Math.floor(clock*2);
    if(!moved&&tick===lastTick&&hour===lastHour)return;
    lastTick=tick;lastHour=hour;
    for(const [i,p] of visible.entries()){
      const s=signalState(p.junction,clock,hour),light=s[p.group?'a':'b'];
      heads.tile.setX(i,s.flashing?(tick%2?3:1):{red:0,yellow:1,green:2}[light]);
      const greenTile=2+2*s.countdown+(s.countdown<=10?tick%2:0);
      for(const [k,along] of [[0,p.group],[1,!p.group]]){
        people.tile.setX(2*i+k,s.flashing?1:s[along?'a':'b']==='green'?greenTile:0);
      }
    }
    heads.tile.needsUpdate=people.tile.needsUpdate=true;
  };
}
