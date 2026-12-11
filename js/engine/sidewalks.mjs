import {convexLeavesWhole,subtractConvex,subtractRectangle} from './paving-geometry.mjs?v=49a66a1c';
import {wuxingArcades} from './wuxing-arcades.mjs?v=49a66a1c'; // A24
// All geometry here is in metres (x east, z south). World queries take simulation units.
import {buildings, inWuxing, inBuilding, metersPerUnit as unit, oldStreetDistrict, roadAt, roadNodes, roads, toGeo, worldContact, worldSignature} from './world.mjs?v=49a66a1c';
import {urbanInfill} from './infill.mjs?v=49a66a1c';
import {crosswalkEnds} from './crosswalks.mjs?v=49a66a1c';
import {bakedSection,bitAt,breathe,decisions,signature,unpackBits} from './data/baked.mjs?v=49a66a1c'; // R2 boot
await breathe(); // R2 boot：模組頂層的長計算之間把主執行緒讓出去（見 data/baked.mjs）

const cells = new Map(), asphalt = new Map();
export const fillets=[]; // A25 rounded kerb corners
const filletCells=new Map();
const cellSize = 24;
const cellKey = (i,j) => i*8192+j;
export const paving = [];
export const curbWidth = .18;
const roadLevel = .02;

function register(grid, s, padding=0) {
  const rx = Math.abs(s.dx)*s.half + Math.abs(s.nx)*s.depth/2 + padding;
  const rz = Math.abs(s.dz)*s.half + Math.abs(s.nz)*s.depth/2 + padding;
  for(let i=Math.floor((s.x-rx)/cellSize);i<=Math.floor((s.x+rx)/cellSize);i++)
    for(let j=Math.floor((s.z-rz)/cellSize);j<=Math.floor((s.z+rz)/cellSize);j++) {
      const key=cellKey(i,j);
      if(!grid.has(key))grid.set(key,[]);
      grid.get(key).push(s);
    }
}
const nearby=(grid,x,z)=>grid.get(cellKey(Math.floor(x/cellSize),Math.floor(z/cellSize)))??[];
const along=(s,x,z)=>(x-s.x)*s.dx+(z-s.z)*s.dz;
const across=(s,x,z)=>(x-s.x)*s.nx+(z-s.z)*s.nz;
export function pavingPoint(s,t,d) {
  return {x:s.x+s.dx*t+s.nx*(d-s.depth/2), z:s.z+s.dz*t+s.nz*(d-s.depth/2)};
}
// R2 boot：這塊鋪面有沒有算過圓角切割（見 cutSlab）。用 Symbol 當鍵：不出現在 Object.keys、JSON 與場景比對裡。
const CUT=Symbol('cut'),INDEX=Symbol('index');
function add(s) {
  s[CUT]=false;
  paving.push(s);
  // Largest ground vehicle is a 10.8 m bus. Padding keeps each footprint query in one cell.
  register(cells,s,6);
}

// Interval along the proposed slab that intersects a carriageway. Project the
// moving cross-section on both road axes and its own side normal (separating axes).
// R2 boot：三條分離軸原本每次呼叫都建一個陣列的陣列來走訪（全城呼叫數十萬次）；改成依序取軸，運算式不變。
function roadInterval(s,r) {
  let start=-s.half,end=s.half;
  for(let axis=0;axis<3;axis++) {
    const ux=axis===0?r.dx:axis===1?r.nx:s.dx,uz=axis===0?r.dz:axis===1?r.nz:s.dz;
    const reach=Math.abs(r.dx*ux+r.dz*uz)*r.half+Math.abs(r.nx*ux+r.nz*uz)*r.depth/2+
      Math.abs(s.nx*ux+s.nz*uz)*s.depth/2;
    const origin=(s.x-r.x)*ux+(s.z-r.z)*uz, rate=s.dx*ux+s.dz*uz;
    if(Math.abs(rate)<1e-8){if(Math.abs(origin)>=reach-.001)return null;continue;}
    const a=(-reach-origin)/rate,b=(reach-origin)/rate;
    start=Math.max(start,Math.min(a,b));end=Math.min(end,Math.max(a,b));
    if(start>=end)return null;
  }
  return [start,end];
}
function addClipped(s,owner,sink=add) {
  const obstacles=new Set();
  const steps=Math.ceil(2*s.half/10);
  for(let i=0;i<=steps;i++){
    const t=(2*i/steps-1)*s.half;
    for(const r of nearby(asphalt,s.x+s.dx*t,s.z+s.dz*t))if(r!==owner)obstacles.add(r);
  }
  const cuts=[];
  for(const r of obstacles){const cut=roadInterval(s,r);if(cut)cuts.push(cut);}
  cuts.sort((a,b)=>a[0]-b[0]);
  let start=-s.half;
  for(const [lo,hi] of [...cuts,[s.half,s.half]]){
    if(lo-start>.12){
      const mid=(start+lo)/2;
      sink({...s,x:s.x+s.dx*mid,z:s.z+s.dz*mid,half:(lo-start)/2});
    }
    start=Math.max(start,hi);
  }
}

const ways=[];
for(const [ax,ay,bx,by,w,edge] of roads){
  if(edge.way.layer!==0||edge.way.kind==='pedestrian')continue;
  const dx=(bx-ax)/edge.d,dz=(by-ay)/edge.d;
  const r={x:(ax+bx)*unit/2,z:(ay+by)*unit/2,dx,dz,nx:-dz,nz:dx,half:edge.d*unit/2,depth:w*unit,edge};
  ways.push(r);register(asphalt,r,12);
}
await breathe();
for(const r of ways){
  const {edge}=r,kind=edge.way.kind;
  const arterial=['primary','secondary','tertiary'].includes(kind);
  const {lat,lon}=toGeo(r.x/unit,r.z/unit);
  const planned=lat>=25.0317&&lat<=25.042&&lon>=121.561&&lon<=121.5735&&!oldStreetDistrict(lat,lon);
  if(!arterial&&!planned)continue;
  const depth=arterial?2.6:1.65;
  for(const side of [-1,1]){
    const offset=(r.depth+depth)*side/2;
    addClipped({...r,x:r.x+r.nx*offset,z:r.z+r.nz*offset,nx:r.nx*side,nz:r.nz*side,
      depth,kind:'sidewalk',rise:.15,roadId:edge.way.id},r);
  }
}

// A25 OSM footways and pedestrian streets are drawn as flush stone paving. They are
// pedestrian space too: scooters treat their edge like a curb, walkers cross freely.
export const footways=[];
const footCells=new Map();
for(const [ax,ay,bx,by,w,edge] of roads){
  if(edge.way.kind!=='pedestrian'||edge.way.layer!==0||edge.d<1e-6)continue;
  const dx=(bx-ax)/edge.d,dz=(by-ay)/edge.d;
  addClipped({x:(ax+bx)*unit/2,z:(ay+by)*unit/2,dx,dz,nx:-dz,nz:dx,half:edge.d*unit/2,depth:w*unit,kind:'footway',rise:0},
    null,f=>{f[CUT]=false;footways.push(f);register(footCells,f,6);});
}

// R2 boot：每一面牆往外找「幾公尺會碰到車道」（最多試 40 步），全城五萬多面牆。
// 烘焙資料記的是「有沒有」與「第幾步」（步長 0.25 公尺，累加的值與 步數×0.25 逐位元相同）。
const facadeDecide=decisions('facades',worldSignature);
function facade(ax,az,bx,bz,nx,nz,maxDepth){
  const length=Math.hypot(bx-ax,bz-az);
  if(length<1)return;
  const x=(ax+bx)/2,z=(az+bz)/2;
  let step=0;
  if(facadeDecide.replay){
    if(facadeDecide.take())step=facadeDecide.takeByte();
  }else{
    if(roadAt(x/unit,z/unit,-72)){
      let k=1;
      for(let d=.25;d<=maxDepth;d+=.25,k++){
        if(!roadAt((x+nx*d)/unit,(z+nz*d)/unit))continue;
        step=k;break;
      }
    }
    if(facadeDecide.put(step>0))facadeDecide.putByte(step);
  }
  if(!step)return;
  const d=step*.25,depth=Math.max(.2,d-.15);
  // Orient the slab from its street-facing lip towards the facade.
  addClipped({x:x+nx*depth/2,z:z+nz*depth/2,dx:(bx-ax)/length,dz:(bz-az)/length,
    nx:-nx,nz:-nz,half:length/2,depth,kind:'arcade',rise:.12});
}
await breathe();
for(const b of buildings){
  if(b.modern||b.shape||inWuxing(b.x+b.w/2,b.y+b.h/2))continue;
  const points=b.polygon;
  const winding=Math.sign(points.reduce((sum,a,i)=>{
    const c=points[(i+1)%points.length];return sum+a.x*c.y-c.x*a.y;
  },0));
  for(let i=0;i<points.length;i++){
    const a=points[i],c=points[(i+1)%points.length],length=Math.hypot(c.x-a.x,c.y-a.y);
    if(length*unit<1)continue;
    facade(a.x*unit,a.y*unit,c.x*unit,c.y*unit,(c.y-a.y)*winding/length,(a.x-c.x)*winding/length,10);
  }
}
await breathe();
const infillParcels=urbanInfill();
await breathe();
for(const p of infillParcels){
  if(!p.street||p.civic||!p.housing||inWuxing(p.x/unit,p.z/unit))continue;
  const dx=Math.cos(p.heading),dz=Math.sin(p.heading),nx=-dz*p.streetSide,nz=dx*p.streetSide;
  const x=p.x+nx*p.depth/2,z=p.z+nz*p.depth/2;
  facade(x-dx*p.width/2,z-dz*p.width/2,x+dx*p.width/2,z+dz*p.width/2,nx,nz,4.25);
}

facadeDecide.end();
await breathe();
for(const {cx,cz,dx,dz,nx,nz,span,depth} of wuxingArcades()){
  addClipped({x:cx+nx*depth/2,z:cz+nz*depth/2,dx,dz,nx:-nx,nz:-nz,half:span/2,depth,
    kind:'arcade',rise:.12});
}

// A crossing belongs to the markings module. Leave an endpoint flush on asphalt
// when the upstream rectangle stops in another lane. Report that specific endpoint.
function buildRamps(crosswalks){
  const results=[];
  for(const {junctionId,roadId,depthMeters,ends} of crosswalks)for(const [side,e] of ends.entries()){
    const x=e.x*unit,z=e.y*unit,nx=e.dx,nz=e.dy,depth=1.5;
    const entry={junctionId,roadId,side,x:e.x,y:e.y};
    results.push(entry);
    if(carriagewayAt(e.x+nx*.08/unit,e.y+nz*.08/unit)){
      entry.status='in-carriageway';continue;
    }
    const ramp={x:x+nx*depth/2,z:z+nz*depth/2,dx:-nz,dz:nx,nx,nz,half:depthMeters/2+.36,depth,
      rise:.15,kind:'ramp',roadId,index:results.length};
    // Clip the landing as a polygon: at a skew corner one lip corner can be on
    // asphalt even though the centre and the entire accessible approach are clear.
    let polys=[[[-ramp.half,0],[ramp.half,0],[ramp.half,depth],[-ramp.half,depth]].map(([t,d])=>{
      const p=pavingPoint(ramp,t,d);return [p.x,0,p.z];
    })];
    for(const road of nearby(asphalt,ramp.x,ramp.z)){
      if(!roadInterval(ramp,road))continue;
      (ramp.cutouts??=[]).push(road);
      polys=polys.flatMap(poly=>subtractRectangle(poly,road));
    }
    if(!polys.length){entry.status='no-clear-depth';continue;}
    if(ramp.cutouts)ramp.polys=polys;
    add(ramp);
    entry.status='placed';
  }
  // Tie clipping to the physical ramp, including secondary slabs at skew junctions.
  for(const ramp of paving){
    if(ramp.kind!=='ramp')continue;
    for(const slab of nearby(cells,ramp.x,ramp.z)){
      if(slab===ramp||!roadInterval(slab,ramp))continue;
      (slab.cutouts??=[]).push(ramp);
    }
  }
  return results;
}
await breathe();
export const rampEnds=buildRamps(crosswalkEnds());
await breathe();
// A25 round every kerb corner between two consecutive streets with a circular fillet
// (1.5–3 m, wider streets get the larger radius). The fan of triangles between the sharp
// corner and the arc is subtracted from each slab it touches; rendering, collision and
// surface queries all read the resulting polygons, and the cut area is drawn as asphalt.
function slabPolygon(s){
  return [[-s.half,0],[s.half,0],[s.half,s.depth],[-s.half,s.depth]].map(([t,d])=>{
    const p=pavingPoint(s,t,d);return [p.x,0,p.z];
  });
}
const inTriangle=(x,z,[a,b,c])=>{
  const d1=(b[0]-a[0])*(z-a[1])-(b[1]-a[1])*(x-a[0]),d2=(c[0]-b[0])*(z-b[1])-(c[1]-b[1])*(x-b[0]),
    d3=(a[0]-c[0])*(z-c[1])-(a[1]-c[1])*(x-c[0]);
  return !((d1<0||d2<0||d3<0)&&(d1>0||d2>0||d3>0));
};
export let skippedFillets=0;
// R2 boot：這塊鋪面會不會被圓角的任何一個三角形動到。不會的話（絕大多數）直接跳過，不必先把鋪面攤成多邊形再逐一試切。
// 四個角的座標用與 slabPolygon／pavingPoint 相同的運算式算，判斷用 convexLeavesWhole（與 subtractConvex 同一組距離），
// 所以「沒動到」的結論與原本實際切一遍、比對是否原封不動完全一致。
let scratchX=new Float64Array(16),scratchZ=new Float64Array(16);
function untouchedBy(slab,triangles){
  const polys=slab.polys;
  if(!polys){
    const half=slab.half,depth=slab.depth,back=0-depth/2,front=depth-depth/2;
    scratchX[0]=slab.x+slab.dx*-half+slab.nx*back;scratchZ[0]=slab.z+slab.dz*-half+slab.nz*back;
    scratchX[1]=slab.x+slab.dx*half+slab.nx*back;scratchZ[1]=slab.z+slab.dz*half+slab.nz*back;
    scratchX[2]=slab.x+slab.dx*half+slab.nx*front;scratchZ[2]=slab.z+slab.dz*half+slab.nz*front;
    scratchX[3]=slab.x+slab.dx*-half+slab.nx*front;scratchZ[3]=slab.z+slab.dz*-half+slab.nz*front;
    for(const tri of triangles)if(!convexLeavesWhole(scratchX,scratchZ,4,tri))return false;
    return true;
  }
  for(const poly of polys){
    const n=poly.length;
    if(n>scratchX.length){scratchX=new Float64Array(n*2);scratchZ=new Float64Array(n*2);}
    for(let k=0;k<n;k++){scratchX[k]=poly[k][0];scratchZ[k]=poly[k][2];}
    for(const tri of triangles)if(!convexLeavesWhole(scratchX,scratchZ,n,tri))return false;
  }
  return true;
}
function buildFillets(){
  const arms=new Map();
  for(const r of ways){
    const {edge}=r;
    for(const [node,sign] of [[edge.a,1],[edge.b,-1]]){
      if(!arms.has(node))arms.set(node,[]);
      arms.get(node).push({r,ux:r.dx*sign,uz:r.dz*sign,h:r.depth/2,length:r.half*2});
    }
  }
  for(const [index,list] of arms){
    if(list.length<2)continue;
    const node=roadNodes[index],ox=node.x*unit,oz=node.y*unit;
    list.sort((a,b)=>Math.atan2(a.uz,a.ux)-Math.atan2(b.uz,b.ux));
    for(let i=0;i<list.length;i++){
      const A=list[i],B=list[(i+1)%list.length];
      if(A===B)continue;
      let phi=Math.atan2(B.uz,B.ux)-Math.atan2(A.uz,A.ux);
      if(phi<=0)phi+=Math.PI*2;
      if(phi<.35||phi>2.75)continue;
      // Normals pointing into the sector between A and B.
      const nA=[-A.uz,A.ux],nB=[B.uz,-B.ux];
      const meet=R=>{
        // ox + t*A.u + nA*(hA+R) = ox + s*B.u + nB*(hB+R)
        const rx=nB[0]*(B.h+R)-nA[0]*(A.h+R),rz=nB[1]*(B.h+R)-nA[1]*(A.h+R);
        const det=A.ux*(-B.uz)-A.uz*(-B.ux);
        if(Math.abs(det)<1e-6)return null;
        const t=(rx*(-B.uz)-rz*(-B.ux))/det,u=(A.ux*rz-A.uz*rx)/det;
        return {t,u,x:ox+A.ux*t+nA[0]*(A.h+R),z:oz+A.uz*t+nA[1]*(A.h+R)};
      };
      const corner=meet(0);
      if(!corner||corner.t<=0||corner.u<=0)continue;
      const shape=R=>{
        const centre=meet(R);
        if(!centre||centre.t<=0||centre.u<=0||centre.t>A.length*.9||centre.u>B.length*.9)return null;
        const a0=Math.atan2(-nA[1],-nA[0]),a1=Math.atan2(-nB[1],-nB[0]);
        let sweepAngle=a1-a0;
        while(sweepAngle>Math.PI)sweepAngle-=Math.PI*2;
        while(sweepAngle<-Math.PI)sweepAngle+=Math.PI*2;
        const steps=6,arc=[];
        for(let k=0;k<=steps;k++){
          const a=a0+sweepAngle*k/steps;
          arc.push([centre.x+Math.cos(a)*R,centre.z+Math.sin(a)*R]);
        }
        const triangles=[];
        for(let k=0;k<steps;k++)triangles.push([[corner.x,corner.z],arc[k],arc[k+1]]);
        return {centre,arc,triangles,R};
      };
      // Keep every crosswalk ramp's accessible landing: shrink the radius until no ramp probe is cut.
      const ramps=nearby(cells,corner.x,corner.z).filter(r=>r.kind==='ramp');
      const conflict=f=>ramps.some(r=>[0,.08,.4,.75,1.1,1.46].some(d=>{
        const x=r.x+r.nx*(d-r.depth/2),z=r.z+r.nz*(d-r.depth/2);
        return f.triangles.some(t=>inTriangle(x,z,t));
      }));
      let chosen=null,partial=false;
      const preferred=Math.max(1.5,Math.min(3,1.2+.14*Math.min(A.h,B.h)*2));
      for(let R=preferred;R>=1.5-1e-9;R-=.25){
        const f=shape(R);
        if(f&&!conflict(f)){chosen=f;break;}
      }
      // A crosswalk landing sits on the corner itself: round the kerb with 1.5 m and keep the ramp whole.
      if(!chosen){chosen=shape(1.5);partial=true;skippedFillets++;}
      if(!chosen)continue;
      const {centre,arc,triangles,R}=chosen;
      const fillet={x:corner.x,z:corner.z,cx:centre.x,cz:centre.z,R,arc,triangles,node:index,cut:[],partial,ramps};
      // Bounding radius for grid registration.
      fillet.reach=Math.max(...arc.map(([x,z])=>Math.hypot(x-corner.x,z-corner.z)))+.05;
      fillets.push(fillet);
    }
  }
  for(const [index,f] of fillets.entries()){
    f[INDEX]=index;
    const r=f.reach;
    for(let i=Math.floor((f.x-r)/cellSize);i<=Math.floor((f.x+r)/cellSize);i++)
      for(let j=Math.floor((f.z-r)/cellSize);j<=Math.floor((f.z+r)/cellSize);j++){
        const key=cellKey(i,j);
        if(!filletCells.has(key))filletCells.set(key,[]);
        filletCells.get(key).push(f);
      }
    const home=cellKey(Math.floor(f.x/cellSize),Math.floor(f.z/cellSize));
    if(!filletHomes.has(home))filletHomes.set(home,[]);
    filletHomes.get(home).push(f);
  }
}
// R2 boot：圓角切鋪面是開機時最花時間的一段（桌機約 200 ms、手機降速後近 1 秒）：6,183 個圓角各切附近每一塊鋪面六刀，
// 全城切出 23 萬個小多邊形、92 萬個頂點。但要用到切割結果的只有主角附近的查詢與看得到的區塊。
// 所以改成「用到才切」：原本的做法是依圓角順序，每個圓角去切它所在格子裡的每一塊鋪面；
// 現在是每塊鋪面第一次被讀到時（cutSlab），找出「所在格子有登記這塊鋪面」的所有圓角，依圓角順序切同樣的幾刀。
// 對同一塊鋪面而言，切它的圓角、先後順序、每一刀的運算都和原本相同，得到的 polys、fillets 也相同。
// f.cut（這個圓角切到的鋪面，依原本的順序）要等它格子裡的鋪面都切完才完整，由 completeFillet 補齊；
// 開機時只需要知道「有沒有切到任何一塊」，這個答案離線算好放在烘焙檔（filletCuts），hasCut 直接查表。
const filletHomes=new Map(); // 圓角的轉角點所在的格子 → 圓角（依順序）
function cellRange(s,padding){ // 與 register 相同的範圍
  const rx=Math.abs(s.dx)*s.half+Math.abs(s.nx)*s.depth/2+padding;
  const rz=Math.abs(s.dz)*s.half+Math.abs(s.nz)*s.depth/2+padding;
  return [Math.floor((s.x-rx)/cellSize),Math.floor((s.x+rx)/cellSize),Math.floor((s.z-rz)/cellSize),Math.floor((s.z+rz)/cellSize)];
}
const byIndex=(a,b)=>a[INDEX]-b[INDEX];
function cutSlab(slab){
  slab[CUT]=true;
  const [i0,i1,j0,j1]=cellRange(slab,6);
  let touching=null;
  for(let i=i0;i<=i1;i++)for(let j=j0;j<=j1;j++){
    const list=filletHomes.get(cellKey(i,j));
    if(list)(touching??=[]).push(...list);
  }
  if(touching){
    touching.sort(byIndex);
    for(const f of touching){
      if(f.partial&&slab.kind==='ramp')continue;
      if(untouchedBy(slab,f.triangles))continue;
      let polys=slab.polys??[slabPolygon(slab)],changed=false;
      for(const tri of f.triangles){
        const next=polys.flatMap(poly=>{
          const pieces=subtractConvex(poly,tri);
          // Unchanged polygon: a single piece with the same vertex count and area.
          if(pieces.length===1&&pieces[0].length===poly.length&&pieces[0].every((p,i)=>p===poly[i]))return pieces;
          changed=true;return pieces;
        });
        polys=next;
      }
      if(!changed)continue;
      slab.polys=polys;
      (slab.fillets??=[]).push(f);
    }
  }
  if(Array.isArray(slab.polys))slab.polys=packPolys(slab.polys);
}
// 讀 slab.polys、slab.fillets 之前先呼叫
export function ensureCut(slab){if(!slab[CUT])cutSlab(slab);}
const COMPLETE=Symbol('complete');
function completeFillet(f){
  if(f[COMPLETE])return;
  f[COMPLETE]=true;
  // 與原本相同的走訪順序：先是鋪面格子裡的，再是步道格子裡的
  const touched=new Set([...nearby(cells,f.x,f.z),...nearby(footCells,f.x,f.z)]);
  for(const slab of touched){
    ensureCut(slab);
    if(slab.fillets?.includes(f))f.cut.push(slab);
  }
}
buildFillets();
await breathe();
const filletSig=signature().add(fillets.length);
for(const f of fillets)filletSig.add(f.node).add(f.R).add(f.partial?1:0).add(f.x).add(f.z);
export const filletSignature=filletSig.done();
const bakedCuts=bakedSection('filletCuts',filletSignature);
const cutBits=bakedCuts?unpackBits(bakedCuts.bits):null;
// 這個圓角有沒有切到任何鋪面（原本的 f.cut.length>0）
export function hasCut(f){
  if(cutBits&&!f[COMPLETE])return bitAt(cutBits,f[INDEX])===1;
  completeFillet(f);
  return f.cut.length>0;
}
// 把還沒算的都算完（工具、比對用）：之後 paving、footways、fillets 的內容與原本開機時一次算完的完全相同
export function finishPaving(){
  for(const s of paving)ensureCut(s);
  for(const s of footways)ensureCut(s);
  for(const f of fillets)completeFillet(f);
}
// P3 memory：切過圓角或車道的鋪面多邊形（surfaceAt／curbContact／footwayAt 查詢用）原本是「陣列的陣列的 [x,0,z]」，
// 幾十萬個小陣列約佔 45 MB JS heap。每塊鋪面切完後壓成一個 Float64Array（x、z 交錯）加各多邊形的起點，
// 座標值不變，查詢用的運算式也和原本逐項相同。
function packPolys(polys){
  let count=0;
  for(const poly of polys)count+=poly.length;
  const p=new Float64Array(count*2),start=new Uint32Array(polys.length+1);
  let at=0;
  for(let k=0;k<polys.length;k++){
    start[k]=at;
    for(const v of polys[k]){p[at++]=v[0];p[at++]=v[2];}
  }
  start[polys.length]=at;
  return {p,start};
}
// Inside a rounded kerb corner that was cut out of raised or footway paving.
export function filletAt(x,y){
  x*=unit;y*=unit;
  for(const f of filletCells.get(cellKey(Math.floor(x/cellSize),Math.floor(y/cellSize)))??[]){
    if(!f.triangles.some(t=>inTriangle(x,y,t))||!hasCut(f))continue;
    if(f.partial&&f.ramps.some(r=>Math.abs(along(r,x,y))<=r.half&&across(r,x,y)+r.depth/2>=0&&across(r,x,y)+r.depth/2<=r.depth))continue;
    return f;
  }
  return null;
}
// 點是否落在其中一個多邊形內（原本的 polys.some(poly=>inPolygon(x,z,poly))）
const inPolys=(x,z,polys)=>{
  const p=polys.p,start=polys.start;
  for(let k=0;k+1<start.length;k++){
    const s=start[k],e=start[k+1];
    let inside=false;
    for(let i=s,j=e-2;i<e;j=i,i+=2){
      const az=p[i+1],bz=p[j+1];
      if((az>z)!==(bz>z)&&x<(p[j]-p[i])*(z-az)/(bz-az)+p[i])inside=!inside;
    }
    if(inside)return true;
  }
  return false;
};
export function pavingHeight(s,t,d){
  return roadLevel+s.rise*(s.kind==='ramp'?Math.max(0,Math.min(1,d/s.depth)):1);
}
// Render loops may supply a scratch result to query multiple contact points per actor.
export function surfaceAt(x,y,result){
  x*=unit;y*=unit;
  let top=null,height=0,ramp=null,rampHeight=Infinity;
  for(const s of nearby(cells,x,y)){
    const t=along(s,x,y),d=across(s,x,y)+s.depth/2;
    if(Math.abs(t)>s.half||d<0||d>s.depth)continue;
    if(!s[CUT])cutSlab(s);
    const h=pavingHeight(s,t,d);
    if(s.kind==='ramp'){
      if(h<rampHeight&&(!s.polys||!carriagewayAt(x/unit,y/unit))){ramp=s;rampHeight=h;}
      continue;
    }
    if(s.polys&&!inPolys(x,y,s.polys))continue; // A25 rounded corners
    if(h>height){top=s;height=h;}
  }
  if(!ramp&&!top)return null;
  result??={};
  result.slab=ramp??top;
  result.height=ramp?rampHeight:height;
  return result;
}
// Extra separating axes for the small subset of ramps clipped by skew carriageways.
function hitsPolygon(p,s,e,x,z,ux,uz,length,width){
  const axes=[[ux,uz],[-uz,ux]];
  for(let i=s;i<e;i+=2){
    const j=i+2===e?s:i+2,dx=p[j]-p[i],dz=p[j+1]-p[i+1];
    if(Math.abs(dx)+Math.abs(dz)>.00001)axes.push([-dz,dx]);
  }
  for(const [ax,az] of axes){
    let lo=Infinity,hi=-Infinity;
    for(let i=s;i<e;i+=2){const v=(p[i]-x)*ax+(p[i+1]-z)*az;lo=Math.min(lo,v);hi=Math.max(hi,v);}
    const extent=Math.abs(ax*ux+az*uz)*length+Math.abs(az*ux-ax*uz)*width;
    if(lo>=extent||hi<=-extent)return false;
  }
  return true;
}
function hitsPolys(polys,x,z,ux,uz,length,width){
  const p=polys.p,start=polys.start;
  for(let k=0;k+1<start.length;k++)if(hitsPolygon(p,start[k],start[k+1],x,z,ux,uz,length,width))return true;
  return false;
}
export function curbContact(x,y,halfLength,halfWidth,heading,ramps=true){
  x*=unit;y*=unit;halfLength*=unit;halfWidth*=unit;
  const ux=Math.cos(heading),uz=Math.sin(heading);
  for(const s of [...nearby(cells,x,y),...nearby(footCells,x,y)]){ // A25 footways are pedestrian space
    if(!ramps&&s.kind==='ramp')continue; // A25 junction wedges: NPC lanes may clip a crosswalk landing
    const l=Math.abs(ux*s.dx+uz*s.dz),w=Math.abs(ux*s.nx+uz*s.nz);
    if(Math.abs(across(s,x,y))>=s.depth/2+l*halfWidth+w*halfLength||
       Math.abs(along(s,x,y))>=s.half+l*halfLength+w*halfWidth)continue;
    const dx=x-s.x,dz=y-s.z;
    if(Math.abs(dx*ux+dz*uz)<halfLength+s.half*l+s.depth/2*w&&
       Math.abs(dz*ux-dx*uz)<halfWidth+s.half*w+s.depth/2*l&&
       (ensureCut(s),!s.polys||hitsPolys(s.polys,x,y,ux,uz,halfLength,halfWidth)))return true;
  }
  return false;
}

// OSM arrival coordinates are lane anchors. Look towards the venue for an
// accessible pedestrian entrance within the original interaction radius.
export function pedestrianEntrance(site,accessible=()=>true){
  if(surfaceAt(site.x,site.y)&&accessible(site.x,site.y))return site;
  const ux=Math.cos(site.viewHeading),uz=Math.sin(site.viewHeading);
  for(const offset of [0,.8,-.8,1.6,-1.6,2.4,-2.4])for(let d=.5;d<=8;d+=.5){
    const x=site.x+(ux*d-uz*offset)/unit,y=site.y+(uz*d+ux*offset)/unit;
    const surface=surfaceAt(x,y);
    if(surface&&across(surface.slab,x*unit,y*unit)+surface.slab.depth/2>=.40&&
       !inBuilding(x,y)&&!worldContact(x,y,.29/unit)&&accessible(x,y))return {x,y};
  }
  return null;
}

export function carriagewayAt(x,y){
  x*=unit;y*=unit;
  return nearby(asphalt,x,y).some(r=>Math.abs(along(r,x,y))<=r.half+.01&&Math.abs(across(r,x,y))<=r.depth/2)||
    Boolean(filletAt(x/unit,y/unit)); // A25 rounded kerb corners are asphalt
}
// A25 point on an OSM footway strip (flush pedestrian paving).
export function footwayAt(x,y){
  x*=unit;y*=unit;
  return nearby(footCells,x,y).some(s=>Math.abs(along(s,x,y))<=s.half&&Math.abs(across(s,x,y))<=s.depth/2&&
    (ensureCut(s),!s.polys||inPolys(x,y,s.polys)));
}

// Project the oriented ground footprint onto the nearest lane that can hold it.
// This only runs while choosing a touchdown, never while the vehicle is airborne.
export function laneTouchdown(x,y,heading,length,width,clear){
  if(carriagewayAt(x,y)&&clear(x,y))return {x,y};
  if(!surfaceAt(x,y))return null;
  const mx=x*unit,mz=y*unit,ux=Math.cos(heading),uz=Math.sin(heading);
  let best=null,bestDistance=Infinity;
  for(const r of nearby(asphalt,mx,mz)){
    const parallel=Math.abs(ux*r.dx+uz*r.dz),cross=Math.abs(ux*r.nx+uz*r.nz);
    const bound=r.depth/2-(length*cross+width*parallel)*unit-.04;
    if(bound<0)continue;
    const t=Math.max(-r.half,Math.min(r.half,along(r,mx,mz)));
    const nearest=Math.max(-bound,Math.min(bound,across(r,mx,mz)));
    for(const lateral of [nearest,nearest*.5,0,-nearest*.5,-nearest]){
      const cx=(r.x+r.dx*t+r.nx*lateral)/unit,cy=(r.z+r.dz*t+r.nz*lateral)/unit;
      const distance=Math.hypot(x-cx,y-cy);
      if(distance>=bestDistance||!clear(cx,cy))continue;
      best={x:cx,y:cy};bestDistance=distance;
    }
  }
  return best;
}
