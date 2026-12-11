import packed from './data/xinyi-osm.pack.json' with { type:'json' };
import ecologyPond from './data/xinyi-ecology-pond.json' with { type:'json' };
import {breathe,decisions,signature} from './data/baked.mjs?v=13a65466'; // R2 boot

// R2 boot：開機讀的是重新編碼過的 xinyi-osm.pack.json（tools/map/pack-osm.mjs：一欄一個陣列、座標存整數差值，
// gzip 後少約四成）。這裡還原成與 xinyi-osm.json 相同的結構；座標 整數/1e7 與原檔的浮點數逐位元相同。
let osm=(()=>{
  function points(col){
    const out=new Array(col.n.length);
    let lat=0,lon=0,at=0;
    for(let i=0;i<out.length;i++){
      const list=out[i]=new Array(col.n[i]);
      for(let k=0;k<list.length;k++,at++){lat+=col.lat[at];lon+=col.lon[at];list[k]=[lat/1e7,lon/1e7];}
    }
    return out;
  }
  const {roads:r,buildings:b}=packed,roadPoints=points(r),buildingPoints=points(b);
  let id=0;
  const roads=roadPoints.map((line,i)=>[id+=r.id[i],r.name[i],r.kind[i],r.oneway[i],r.layer[i],line,r.width[i],r.lanes[i]]);
  id=0;
  const buildings=buildingPoints.map((ring,i)=>[id+=b.id[i],b.name[i],b.h[i],b.levels[i],ring]);
  return {origin:packed.origin,bounds:packed.bounds,attribution:packed.attribution,roads,buildings,water:packed.water};
})();
// 原始地圖資料的簽章（座標差值逐一混進去）：給「建物有沒有蓋在路上」這種在 worldSignature 算出來之前就要用的烘焙資料
const rawSignature=(()=>{
  let h=0x811c9dc5;
  for(const col of [packed.roads,packed.buildings]){
    for(let i=0;i<col.lat.length;i++)h=Math.imul(Math.imul(h^col.lat[i],16777619)^col.lon[i],16777619);
    for(let i=0;i<col.n.length;i++)h=Math.imul(h^col.n[i],16777619);
  }
  return signature().add(h).add(packed.roads.n.length).add(packed.buildings.n.length).done();
})();
export const metersPerUnit=.105;
export const geographicOrigin=osm.origin;
export const geographicBounds=osm.bounds;
const [south,west,north,east]=osm.bounds;
const earth=6378137,rad=Math.PI/180,cosLat=Math.cos(geographicOrigin[0]*rad);
export function projectMeters(lat,lon) {
  return {x:(lon-geographicOrigin[1])*rad*earth*cosLat,y:(geographicOrigin[0]-lat)*rad*earth};
}
const upperLeft=projectMeters(north,west);
export function toWorld(lat,lon) {
  const p=projectMeters(lat,lon);
  return {x:(p.x-upperLeft.x)/metersPerUnit,y:(p.y-upperLeft.y)/metersPerUnit};
}
export function toGeo(x,y) {
  return {lat:geographicOrigin[0]-(upperLeft.y+y*metersPerUnit)/(rad*earth),
    lon:geographicOrigin[1]+(upperLeft.x+x*metersPerUnit)/(rad*earth*cosLat)};
}
const limit=toWorld(south,east);
export const width=limit.x,height=limit.y;
export const scooterSpeed=13.1/metersPerUnit;
export const osmAttribution=osm.attribution;
export const roadNodes=[];
export const ways=[];
export const roads=[];
export const columns=[],rows=[],columnNames=[],rowNames=[];
export const river=toWorld(25.055,west).y;
// A19 terrain-landmarks water: retain an inaccessible island inside the pond collision perimeter.
export const water=(osm.water??[]).filter(w=>w[1]==='基隆河'||w[2].length>24).map(([id,name,line])=>({
  id,name,points:line.map(p=>toWorld(...p)),
})).concat({
  id:ecologyPond.id,name:ecologyPond.name,points:ecologyPond.outer.map(p=>toWorld(...p)),
  holes:[ecologyPond.island.map(p=>toWorld(...p))],
});
export const civicWalkway={...toWorld(25.038,121.56696),y0:toWorld(25.0395,121.56696).y,y1:toWorld(25.0348,121.56696).y,name:'香堤大道行人徒步區'};
const nodesByKey=new Map();
const widths={trunk:14,primary:13,secondary:12,tertiary:9,residential:6.5,unclassified:6,service:4,
  living_street:5,pedestrian:5,primary_link:7,secondary_link:6,tertiary_link:5};
// A23 alleys: the Wuxing street blocks south of Xinyi Road (excluding the market and civic core).
export const wuxingBounds={nw:toWorld(25.0318,121.5594),se:toWorld(25.0258,121.5668)};
export function inWuxing(x,y){
  const {nw,se}=wuxingBounds;
  return x>=nw.x&&x<=se.x&&y>=nw.y&&y<=se.y;
}
function nodeFor(p) {
  const key=p.join(',');
  if(nodesByKey.has(key))return nodesByKey.get(key);
  const index=roadNodes.length;
  nodesByKey.set(key,index);
  roadNodes.push({...toWorld(...p),index,out:[],around:[]});
  return index;
}
// 光復南路：實際是每個方向 3 車道的單向大道，但資料裡 16 段沒標車道數，會套用「次要道路」預設 12 公尺，
// 同一條路時而 9.3 公尺、時而 12 公尺。缺車道數的路段改用同一條路最常見的車道數（3）。
const FILL_LANES=new Map([['光復南路',3]]);
for(const [id,name,kind,oneway,layer,points,widthTag,lanes] of osm.roads) {
  if(parseFloat(layer)<0||kind==='trunk') continue;
  const declared=parseFloat(widthTag),laneCount=parseInt(lanes,10)>0?parseInt(lanes,10):(FILL_LANES.get(name)??NaN);
  const widthMeters=(declared>2&&declared<45?declared:laneCount>0&&laneCount<10?Math.max(3.4,laneCount*3.1):widths[kind]??5);
  const way={id,name,kind,oneway,layer:parseFloat(layer)||0,points:points.map(pt=>toWorld(...pt))};
  ways.push(way);
  for(let j=0;j<points.length-1;j++) {
    const a=roadNodes[nodeFor(points[j])],b=roadNodes[nodeFor(points[j+1])];
    const d=Math.hypot(a.x-b.x,a.y-b.y);
    if(d<.1)continue;
    // A23 alleys: preserve the graph and OSM widths elsewhere, including the rest of a boundary-crossing way.
    const wuxing=way.layer===0&&inWuxing((a.x+b.x)/2,(a.y+b.y)/2);
    const alley=wuxing&&(/^(residential|service|living_street)$/.test(kind)||/[巷弄]/.test(name));
    let metres=widthMeters;
    if(wuxing&&name==='吳興街')metres=Math.min(15,Math.max(12,widthMeters));
    else if(alley){
      const inferred=declared>2||laneCount>0?widthMeters:kind==='service'?4:kind==='living_street'?4.5:5.4;
      metres=Math.min(8,Math.max(4,inferred));
    }
    const w=metres/metersPerUnit;
    const edge={a:a.index,b:b.index,d,w,way,forward:oneway!=='-1',reverse:!['yes','1','true'].includes(oneway)};
    roads.push([a.x,a.y,b.x,b.y,w,edge]);
    if(kind!=='pedestrian'&&way.layer===0) {
      a.around.push(b.index);b.around.push(a.index);
      if(edge.forward)a.out.push({...edge,to:b.index});
      if(edge.reverse)b.out.push({...edge,to:a.index});
    }
  }
}
await breathe(); // R2 boot：模組頂層的長計算之間把主執行緒讓出去（見 data/baked.mjs）
const groups=new Int32Array(roadNodes.length).fill(-1);
let largest=-1,largestSize=0;
for(const node of roadNodes) {
  if(groups[node.index]!==-1)continue;
  const queue=[node.index];
  groups[node.index]=node.index;
  for(let i=0;i<queue.length;i++)for(const next of roadNodes[queue[i]].around){
    if(groups[next]!==-1)continue;
    groups[next]=node.index;queue.push(next);
  }
  if(queue.length>largestSize){largest=node.index;largestSize=queue.length;}
}
const cellSize=144;
const buildingCells=new Map(),roadCells=new Map();
const key=(x,y)=>y*1024+x;
function insert(map,item,x0,y0,x1,y1) {
  for(let y=Math.floor(y0/cellSize);y<=Math.floor(y1/cellSize);y++)
    for(let x=Math.floor(x0/cellSize);x<=Math.floor(x1/cellSize);x++){
      const k=key(x,y);
      if(!map.has(k))map.set(k,[]);
      map.get(k).push(item);
    }
}
// R2 boot：與 insert 相同的格子範圍；每格另外記路段編號（ids，同順序），給下面的型別陣列用
roads.forEach((r,index)=>{
  const x0=Math.min(r[0],r[2])-r[4],y0=Math.min(r[1],r[3])-r[4],x1=Math.max(r[0],r[2])+r[4],y1=Math.max(r[1],r[3])+r[4];
  for(let y=Math.floor(y0/cellSize);y<=Math.floor(y1/cellSize);y++)
    for(let x=Math.floor(x0/cellSize);x<=Math.floor(x1/cellSize);x++){
      const k=key(x,y);
      let list=roadCells.get(k);
      if(!list){roadCells.set(k,list=[]);list.ids=[];}
      list.push(r);list.ids.push(index);
    }
});

export function nearestOnRoad(x,y,r) {
  const [ax,ay,bx,by]=r,dx=bx-ax,dy=by-ay;
  const t=Math.max(0,Math.min(1,((x-ax)*dx+(y-ay)*dy)/(dx*dx+dy*dy)));
  return {x:ax+dx*t,y:ay+dy*t,t,d:Math.hypot(x-ax-dx*t,y-ay-dy*t)};
}
export function roadDistance(x,y,r) {return nearestOnRoad(x,y,r).d;}
// R2 boot：roadAt 是開機時被呼叫最多次的查詢（建人行道、騎樓、行道樹、路邊設施、招牌排版，合計上百萬次）。
// 原本每次都用 some() 建一個閉包、每條路配置一個 {x,y,t,d} 物件再算 Math.hypot。
// 現在每格把路段攤成型別陣列（ax、ay、dx、dy、寬），用同一組運算式算最近點；距離先比平方：
// 明顯在內或在外（留百萬分之一的相對餘量，遠大於捨入誤差）就直接回答，貼著邊界的才用原本的 Math.hypot 判斷，結果逐位元相同。
// 全部格子共用幾個大陣列（每格各配一組型別陣列的話，光配置就要幾十毫秒）：格子鍵 → 第幾格，cellStart 是各格在大陣列裡的起點。
const roadLine=new Float64Array(roads.length*4); // 每條路：ax、ay、dx、dy
const roadEligible=new Uint8Array(roads.length); // roadOptions 的 componentOnly 條件
const roadWide=new Uint8Array(roads.length); // roadAt 的 minWidth 條件：不是行人徒步區、在地面層
roads.forEach((r,i)=>{
  roadLine[i*4]=r[0];roadLine[i*4+1]=r[1];roadLine[i*4+2]=r[2]-r[0];roadLine[i*4+3]=r[3]-r[1];
  roadWide[i]=r[5].way.kind!=='pedestrian'&&r[5].way.layer===0?1:0;
  roadEligible[i]=groups[r[5].a]===largest&&groups[r[5].b]===largest&&roadWide[i]?1:0;
});
const roadCellIndex=new Map(),roadCellStart=new Int32Array(roadCells.size+1);
let roadEntries=0;
for(const list of roadCells.values())roadEntries+=list.length;
const cellRoadF=new Float64Array(roadEntries*5),cellRoadId=new Int32Array(roadEntries); // 每格每條路：ax、ay、dx、dy、寬
{
  let cell=0,at=0;
  for(const [k,list] of roadCells){
    roadCellIndex.set(k,cell);roadCellStart[cell++]=at;
    const ids=list.ids;
    for(let n=0;n<ids.length;n++,at++){
      const id=ids[n];
      cellRoadF[at*5]=roadLine[id*4];cellRoadF[at*5+1]=roadLine[id*4+1];cellRoadF[at*5+2]=roadLine[id*4+2];cellRoadF[at*5+3]=roadLine[id*4+3];
      cellRoadF[at*5+4]=roads[id][4];cellRoadId[at]=id;
    }
    list.ids=null;
  }
  roadCellStart[cell]=at;
}
export function roadAt(x,y,inset=0,minWidth=0) { // A26 apply road width to car navigation.
  const cell=roadCellIndex.get(key(Math.floor(x/cellSize),Math.floor(y/cellSize)));
  if(cell===undefined)return false;
  const f=cellRoadF;
  for(let n=roadCellStart[cell],end=roadCellStart[cell+1],i=n*5;n<end;n++,i+=5){
    const w=f[i+4];
    if(minWidth&&!(w>=minWidth&&roadWide[cellRoadId[n]]))continue;
    const limit=w/2-inset;
    if(!(limit>=0))continue; // 距離不會是負的
    const ax=f[i],ay=f[i+1],dx=f[i+2],dy=f[i+3];
    const t=Math.max(0,Math.min(1,((x-ax)*dx+(y-ay)*dy)/(dx*dx+dy*dy)));
    const ex=x-ax-dx*t,ey=y-ay-dy*t,d2=ex*ex+ey*ey,l2=limit*limit;
    if(d2>l2*1.000001)continue;
    if(d2<l2*.999999||Math.hypot(ex,ey)<=limit)return true;
  }
  return false;
}
// 原本的寫法：引數不是有限數字或 count 不是非負整數時仍走這裡（排序、slice 對這些值的行為照舊）。
function roadOptionsGeneric(x,y,count,componentOnly) {
  const nearby=new Set();
  const eligible=r=>!componentOnly||groups[r[5].a]===largest&&groups[r[5].b]===largest&&r[5].way.kind!=='pedestrian'&&r[5].way.layer===0;
  for(let size=0;size<=14 && nearby.size<Math.max(22,count*2);size++) {
    for(let cy=-size;cy<=size;cy++)for(let cx=-size;cx<=size;cx++)
      for(const r of roadCells.get(key(Math.floor(x/cellSize)+cx,Math.floor(y/cellSize)+cy))??[])if(eligible(r))nearby.add(r);
  }
  return [...(nearby.size?nearby:roads.filter(eligible))]
    .map(r=>({...nearestOnRoad(x,y,r),r})).sort((a,b)=>a.d-b.d).slice(0,count);
}
// R2 boot：最近的幾條路。原本每擴大一圈都把整個方塊重掃一遍、把候選放進 Set、每條各建一個物件再整批排序。現在：
//   · 新找到的路只會來自最外面那一圈，所以每圈只掃外圈的格子；順序和原本掃整個方塊時遇到外圈格子的順序相同
//     （由上到下、由左到右），候選的先後不變；
//   · 候選用路段編號記（世代戳記去重複），距離用同一組運算式算；
//   · 只留距離最小的 count 條：距離相同時先遇到的排前面，與原本「穩定排序後取前 count 個」逐項相同。
const optionStamp=new Int32Array(roads.length);
let optionGen=0,optionCand=new Int32Array(256);
export function roadOptions(x,y,count=5,componentOnly=true) {
  if(!(Number.isInteger(count)&&count>=0&&Number.isFinite(x)&&Number.isFinite(y)))return roadOptionsGeneric(x,y,count,componentOnly);
  const gen=++optionGen;
  let n=0;
  const ix=Math.floor(x/cellSize),iy=Math.floor(y/cellSize),want=Math.max(22,count*2);
  for(let size=0;size<=14&&n<want;size++){
    for(let cy=-size;cy<=size;cy++){
      const edge=cy===-size||cy===size;
      for(let cx=-size;cx<=size;cx+=edge?1:Math.max(1,size*2)){
        const cell=roadCellIndex.get(key(ix+cx,iy+cy));
        if(cell===undefined)continue;
        for(let i=roadCellStart[cell],end=roadCellStart[cell+1];i<end;i++){
          const id=cellRoadId[i];
          if(optionStamp[id]===gen||componentOnly&&!roadEligible[id])continue;
          optionStamp[id]=gen;
          if(n===optionCand.length){const grown=new Int32Array(n*2);grown.set(optionCand);optionCand=grown;}
          optionCand[n++]=id;
        }
      }
    }
  }
  const all=n===0; // 14 圈內都沒有：改看全部路段（依編號）
  const total=all?roads.length:n,bestD=[],bestId=[];
  let worst2=Infinity;
  for(let j=0;j<total&&count>0;j++){
    const id=all?j:optionCand[j];
    if(all&&componentOnly&&!roadEligible[id])continue;
    const ax=roadLine[id*4],ay=roadLine[id*4+1],dx=roadLine[id*4+2],dy=roadLine[id*4+3];
    const t=Math.max(0,Math.min(1,((x-ax)*dx+(y-ay)*dy)/(dx*dx+dy*dy)));
    const ex=x-ax-dx*t,ey=y-ay-dy*t;
    if(ex*ex+ey*ey>worst2)continue; // 明顯比目前第 count 名遠
    const d=Math.hypot(ex,ey);
    let at=bestD.length;
    if(at===count){
      if(!(d<bestD[at-1]))continue;
      bestD.pop();bestId.pop();at--;
    }
    while(at>0&&bestD[at-1]>d)at--;
    bestD.splice(at,0,d);bestId.splice(at,0,id);
    if(bestD.length===count){const w=bestD[count-1];worst2=w*w*1.000001;}
  }
  const result=new Array(bestD.length);
  for(let k=0;k<bestD.length;k++){
    const id=bestId[k],ax=roadLine[id*4],ay=roadLine[id*4+1],dx=roadLine[id*4+2],dy=roadLine[id*4+3];
    const t=Math.max(0,Math.min(1,((x-ax)*dx+(y-ay)*dy)/(dx*dx+dy*dy)));
    result[k]={x:ax+dx*t,y:ay+dy*t,t,d:bestD[k],r:roads[id]};
  }
  return result;
}
export function random(seed) {return ((Math.sin(seed*127.1+91.7)*43758.5453)%1+1)%1;}
const colors=['#a08c7c','#7c9091','#c4ad84','#869077','#967d78','#aaa299','#8f8b8f'];
const locationDefs=[
  ['home','吳興街租屋處',25.02851,121.56313,'house','吳興街街廓估點'],
  ['breakfast','巷口早餐店',25.02814,121.56377,'house','吳興街巷口估點'],
  ['office','富幫 A25',25.0396333,121.5705752,'office','way/1010525370',1010525370],
  ['client_hq','台北一洞么',25.0339372,121.5646194,'spire','way/1159328965',1159328965],
  ['mrt','捷運市政府站',25.0413185,121.5670568,'mrt','node/569951808'],
  ['department','新光三月',25.0381443,121.5667804,'mall','way/274647896',274647896],
  ['convenience','巷口超商',25.03589,121.56785,'house','松壽路街廓估點'],
  ['studio','鬆山文創攝影棚',25.04503,121.55951,'studio','node/13607291754'],
  ['datalab','藍山廣場數據實驗室',25.0343944,121.5673855,'datalab','way/383731054',383731054],
  ['tvstation','大巨旦轉播中心',25.0424104,121.5594054,'dome','way/442195153',442195153],
  ['night_market','拎薑街夜市',25.02952,121.55406,'market','node/8755153190'],
  ['temple','福德街土地公廟',25.03636,121.57913,'temple','福德街街廓估點'],
  ['gamadiam','思思南村柑仔店',25.03155,121.56253,'village','松勤街四四南村估點'],
  ['riverside','彩虹河濱公園',25.0529,121.5712,'park','基隆河彩虹公園陸側估點'],
  ['rechao','吳興街熱炒',25.02790,121.56421,'house','吳興街街廓估點'],
];
const scenicDefs=[
  ['twist','陶朱隱園',383731055],['cityhall','台北市政府',142113976],['memorial','國父紀念館',189788192],
  ['construction','天空塔工地',1339580862],
];
const special=new Map([...locationDefs.filter(a=>a[6]).map(a=>[a[6],{id:a[0],name:a[1],shape:a[4]}]),
  ...scenicDefs.map(a=>[a[2],{shape:a[0],name:a[1]}])]);
// Underground MRT station outlines do not represent a street-level obstruction.
const undergroundStations=new Set([810557338,810557339,810653312]);
export function oldStreetDistrict(lat,lon){ // A24 shared street classification
  return (lat>=25.0258&&lat<=25.0319&&lon>=121.5605&&lon<=121.568)
    ||(lat>=25.0276&&lat<=25.0311&&lon>=121.5535&&lon<121.5605)
    ||(lat>=25.0338&&lat<=25.0397&&lon>=121.5764);
}

const residentialTowers=/世貿新城|信義之星|鴻禧花園|贊泰花園|首席公館|住宅|名廈|名宮|公館|華廈|華夏/;
const otherLargeBuildings=/大樓|大廈|金融|經貿|商業|辦公|銀行|醫院|醫學|學校|國小|國中|大學|派出所/;
// A19 landmarks elevated-roof: OSM building=roof, building:min_level=1, layer=2,
// all verified against adjacent level-2 pedestrian ways.
const elevatedRoofIds=new Set([
  1339401633,1339401646,1339401647,1339401650,1339401654,
  1339401655,1339401657,1339401658,1339401659,1340000486,
]);
await breathe();
export const elevatedRoofs=osm.buildings.filter(([id])=>elevatedRoofIds.has(id))
  .map(([id,,,,points])=>({id,points:points.map(point=>toWorld(...point))}));
// R2 boot：「這棟建物是不是蓋在有名字的車道中心線上」（blocksRoad，沿每條路逐點做點在多邊形內判斷）記在烘焙檔
const blockedDecide=decisions('blockedBuildings',rawSignature);
export const buildings=osm.buildings.filter(([id])=>!undergroundStations.has(id)&&!elevatedRoofIds.has(id)).map(([id,name,h,levels,points])=>{
  const polygon=points.map(p=>toWorld(...p));
  const xs=polygon.map(p=>p.x),ys=polygon.map(p=>p.y);
  const x=Math.min(...xs),y=Math.min(...ys),w=Math.max(...xs)-x,d=Math.max(...ys)-y;
  const {lat,lon}=toGeo(x+w/2,y+d/2);
  const shape=special.get(id),district=oldStreetDistrict(lat,lon)&&!shape;
  const largeResidence=residentialTowers.test(name);
  const knownLarge=largeResidence||otherLargeBuildings.test(name);
  // The mapped five-floor block north-west of the Fude Street temple reads as a single wall from the forecourt.
  const templeEdgeBlock=id===588109922;
  const narrow=w*d*metersPerUnit**2<=1250&&Math.max(w,d)*metersPerUnit<=50;
  const taggedFloors=parseFloat(levels)||0,taggedHeight=parseFloat(h)||0;
  const measuredFloors=Math.max(taggedFloors,taggedHeight/3.45);
  // Without use tags, a narrow footprint alone cannot establish that a tall tower is a walk-up.
  const walkup=district&&narrow&&!knownLarge&&measuredFloors<=9;
  const inferredFloors=taggedFloors||2+Math.floor(random(id)*5);
  const lowRiseFloors=4+Number(random(id+13)>.5);
  const useWalkupHeight=walkup&&(measuredFloors>6||(!measuredFloors&&inferredFloors>=4));
  const floors=Math.max(1,useWalkupHeight?lowRiseFloors:inferredFloors);
  const elevation=useWalkupHeight?3.8+(floors-1)*3.15:taggedHeight||floors*3.45;
  const wuxingNorthResidence=largeResidence&&lat>25.0319&&lat<25.033&&lon>=121.5605&&lon<=121.568;
  const residential=(district&&(walkup||largeResidence||templeEdgeBlock||(!knownLarge&&measuredFloors>6)))
    ||wuxingNorthResidence;
  const modern=!residential&&x>toWorld(25,121.563).x&&y>toWorld(25.042,121).y&&y<toWorld(25.033,121).y;
  return {osmId:id,x,y,w,h:d,z:elevation*2,elevation,floors,polygon,modern,walkup,residential,
    color:colors[id%colors.length],name:'',...shape};
}).filter(b=>b.w>5 && b.h>5 && (b.shape||!(blockedDecide.replay?blockedDecide.take():blockedDecide.put(blocksRoad(b)))));
blockedDecide.end();
osm=null; // 還原出來的座標陣列到這裡用完了（約 6 MB），不必一直留著

function blocksRoad(b){
  const candidates=new Set();
  for(let iy=Math.floor(b.y/cellSize);iy<=Math.floor((b.y+b.h)/cellSize);iy++){
    for(let ix=Math.floor(b.x/cellSize);ix<=Math.floor((b.x+b.w)/cellSize);ix++){
      for(const road of roadCells.get(key(ix,iy))??[])candidates.add(road);
    }
  }
  for(const [ax,ay,bx,by,,edge] of candidates){
    if(edge.way.layer!==0||edge.way.kind==='pedestrian'||edge.way.kind==='service'||!edge.way.name)continue;
    if(Math.max(ax,bx)<b.x||Math.min(ax,bx)>b.x+b.w||Math.max(ay,by)<b.y||Math.min(ay,by)>b.y+b.h)continue;
    const steps=Math.max(2,Math.ceil(edge.d*metersPerUnit/.75));
    let consecutive=0;
    for(let i=0;i<=steps;i++){
      const t=i/steps;
      if(contains(ax+(bx-ax)*t,ay+(by-ay)*t,b.polygon)){
        if(++consecutive>=3)return true;
      }else consecutive=0;
    }
  }
  return false;
}
// 建築角凸進車道（沒蓋到中心線，所以上面的 blocksRoad 沒拿掉）：把凸進去的頂點推回路緣外 2 公尺（保留人行道）。
// 凸進超過 4 公尺的通常是騎樓或穿越道，不動。畫面與碰撞用同一份輪廓，車子不會再被路邊的房子卡住。
await breathe();
const trimmedBuildings=[];
const siteAnchors=locationDefs.map(([,,lat,lon])=>toWorld(lat,lon));
for(const b of buildings){
  if(b.shape)continue;
  // 地點（店家、公司）附近 40 公尺內不修：那裡是上下車與進出的路線，動了會影響入口
  if(siteAnchors.some(a=>Math.hypot(b.x+b.w/2-a.x,b.y+b.h/2-a.y)*metersPerUnit<40))continue;
  let moved=false;
  for(const p of b.polygon){
    const near=new Set();
    for(const road of roadCells.get(key(Math.floor(p.x/cellSize),Math.floor(p.y/cellSize)))??[])near.add(road);
    for(const [ax,ay,bx,by,w,edge] of near){
      if(edge.way.layer!==0||['pedestrian','service','footway','steps','elevator'].includes(edge.way.kind))continue;
      if(w*metersPerUnit<6)continue; // 窄巷不修：兩側很近，往外推會推到另一條巷子
      const dx=bx-ax,dy=by-ay,len=Math.hypot(dx,dy);if(!len)continue;
      const ux=dx/len,uy=dy/len,along=(p.x-ax)*ux+(p.y-ay)*uy;
      if(along<0||along>len)continue;
      const side=-(p.x-ax)*uy+(p.y-ay)*ux,half=w/2,depth=half-Math.abs(side);
      if(depth<=0||depth*metersPerUnit>4)continue;
      const push=depth+2/metersPerUnit,sign=Math.sign(side)||1; // 推到路緣外 2 公尺，留一條人行道（推到 0.3 公尺會讓人行道、路緣消失）
      p.x+=-uy*sign*push;p.y+=ux*sign*push;moved=true;
    }
  }
  if(moved){
    const xs=b.polygon.map(p=>p.x),ys=b.polygon.map(p=>p.y);
    b.x=Math.min(...xs);b.y=Math.min(...ys);b.w=Math.max(...xs)-b.x;b.h=Math.max(...ys)-b.y;
    trimmedBuildings.push({id:b.osmId,x:b.x+b.w/2,y:b.y+b.h/2});
  }
}
export const trimmedBuildingCount=trimmedBuildings.length;
export const trimmedBuildingList=trimmedBuildings;
// R2 boot：與 insert 相同的格子範圍；每格另外記建物編號（ids，同順序）
buildings.forEach((b,index)=>{
  for(let y=Math.floor(b.y/cellSize);y<=Math.floor((b.y+b.h)/cellSize);y++)
    for(let x=Math.floor(b.x/cellSize);x<=Math.floor((b.x+b.w)/cellSize);x++){
      const k=key(x,y);
      let list=buildingCells.get(k);
      if(!list){buildingCells.set(k,list=[]);list.ids=[];}
      list.push(b);list.ids.push(index);
    }
});
// R2 boot：建物輪廓另存一份型別陣列 polygonData：每棟先是由頂點算出的外框 minX、maxX、minY、maxY，之後是 x、y 交錯；
// polygonAt[i]、polygonAt[i+1] 是第 i 棟的起訖。inBuilding／worldContact／buildingHeightAt 用它跑同一組運算式，
// 不必逐點讀 {x,y} 物件；輪廓在這之後不再變動（修剪凸進車道的頂點在上面已經做完）。
const polygonAt=new Int32Array(buildings.length+1);
buildings.forEach((b,i)=>{polygonAt[i+1]=polygonAt[i]+4+b.polygon.length*2;});
const polygonData=new Float64Array(polygonAt[buildings.length]);
buildings.forEach((b,i)=>{
  const o=polygonAt[i],points=b.polygon;
  let minX=Infinity,maxX=-Infinity,minY=Infinity,maxY=-Infinity;
  for(let k=0;k<points.length;k++){
    const q=points[k];
    polygonData[o+4+k*2]=q.x;polygonData[o+5+k*2]=q.y;
    if(q.x<minX)minX=q.x;if(q.x>maxX)maxX=q.x;if(q.y<minY)minY=q.y;if(q.y>maxY)maxY=q.y;
  }
  polygonData[o]=minX;polygonData[o+1]=maxX;polygonData[o+2]=minY;polygonData[o+3]=maxY;
});
// 與 contains 相同的射線判斷（o、e 是這棟在 polygonData 裡的起訖）。先看外框：y 在外框之外時沒有任何一邊跨過這條水平線
// （判斷式本身的結論，與捨入無關）；x 在外框外超過百萬分之一單位時，每一條跨線的邊不是全在左邊就是全在右邊，
// 跨線的邊數必為偶數，結果一定是外面。
function containsPacked(x,y,o,e){
  const p=polygonData;
  if(y<p[o+2]||y>=p[o+3]||x<p[o]-1e-6||x>p[o+1]+1e-6)return false;
  let inside=false;
  for(let i=o+4,j=e-2;i<e;j=i,i+=2){
    const ay=p[i+1],by=p[j+1];
    if((ay>y)!==(by>y)&&x<(p[j]-p[i])*(y-ay)/(by-ay)+p[i])inside=!inside;
  }
  return inside;
}
function intersectsPacked(x,y,a,b,angle,o,e){
  if(containsPacked(x,y,o,e))return true;
  const p=polygonData,u=Math.cos(angle),v=Math.sin(angle);
  let px=p[e-2],py=p[e-1],sx=(px-x)*u+(py-y)*v,sy=(py-y)*u-(px-x)*v;
  for(let i=o+4;i<e;i+=2){
    px=p[i];py=p[i+1];
    const ex=(px-x)*u+(py-y)*v,ey=(py-y)*u-(px-x)*v;
    if(Math.min(sx,ex)<a&&Math.max(sx,ex)>-a&&Math.min(sy,ey)<b&&Math.max(sy,ey)>-b){
      const dx=ex-sx,dy=ey-sy;
      const t0=dx===0?(Math.abs(sx)<a?-Infinity:Infinity):Math.min((-a-sx)/dx,(a-sx)/dx);
      const t1=dx===0?Infinity:Math.max((-a-sx)/dx,(a-sx)/dx);
      const u0=dy===0?(Math.abs(sy)<b?-Infinity:Infinity):Math.min((-b-sy)/dy,(b-sy)/dy);
      const u1=dy===0?Infinity:Math.max((-b-sy)/dy,(b-sy)/dy);
      if(Math.max(0,t0,u0)<=Math.min(1,t1,u1))return true;
    }
    sx=ex;sy=ey;
  }
  return false;
}
export const landmarks=buildings.filter(b=>b.shape && !b.id);
function contains(x,y,polygon) {
  let inside=false;
  for(let i=0,j=polygon.length-1;i<polygon.length;j=i++){
    const a=polygon[i],b=polygon[j];
    if((a.y>y)!==(b.y>y)&&x<(b.x-a.x)*(y-a.y)/(b.y-a.y)+a.x)inside=!inside;
  }
  return inside;
}
export const riverWidthMeters=115;
const waterCells=new Map();
function insertWater(points){
  const minX=Math.min(...points.map(p=>p.x)),minY=Math.min(...points.map(p=>p.y));
  const maxX=Math.max(...points.map(p=>p.x)),maxY=Math.max(...points.map(p=>p.y));
  if(maxX<0||maxY<0||minX>width||minY>height)return;
  insert(waterCells,{points,minX,minY,maxX,maxY},minX,minY,maxX,maxY);
}
for(const body of water){
  const points=body.points;
  const closed=points.length>3&&Math.hypot(points[0].x-points.at(-1).x,points[0].y-points.at(-1).y)<1;
  if(closed)insertWater(points);
  else if(body.name==='基隆河')for(let i=1;i<points.length;i++){
    const a=points[i-1],b=points[i],dx=b.x-a.x,dy=b.y-a.y,len=Math.hypot(dx,dy);
    if(len===0)continue;
    const radius=riverWidthMeters/(2*metersPerUnit),x=-dy/len*radius,y=dx/len*radius;
    insertWater([{x:a.x+x,y:a.y+y},{x:b.x+x,y:b.y+y},{x:b.x-x,y:b.y-y},{x:a.x-x,y:a.y-y}]);
  }
}
function intersectsBody(x,y,a,b,angle,points){
  if(contains(x,y,points))return true;
  const u=Math.cos(angle),v=Math.sin(angle);
  let start=points.at(-1),sx=(start.x-x)*u+(start.y-y)*v,sy=(start.y-y)*u-(start.x-x)*v;
  for(const end of points){
    const ex=(end.x-x)*u+(end.y-y)*v,ey=(end.y-y)*u-(end.x-x)*v;
    if(Math.min(sx,ex)<a&&Math.max(sx,ex)>-a&&Math.min(sy,ey)<b&&Math.max(sy,ey)>-b){
      const dx=ex-sx,dy=ey-sy;
      const t0=dx===0?(Math.abs(sx)<a?-Infinity:Infinity):Math.min((-a-sx)/dx,(a-sx)/dx);
      const t1=dx===0?Infinity:Math.max((-a-sx)/dx,(a-sx)/dx);
      const u0=dy===0?(Math.abs(sy)<b?-Infinity:Infinity):Math.min((-b-sy)/dy,(b-sy)/dy);
      const u1=dy===0?Infinity:Math.max((-b-sy)/dy,(b-sy)/dy);
      if(Math.max(0,t0,u0)<=Math.min(1,t1,u1))return true;
    }
    sx=ex;sy=ey;
  }
  return false;
}
export function worldContact(x,y,a,b=a,angle=0){
  const r=Math.hypot(a,b);
  if(x-r<0||y-r<0||x+r>width||y+r>height)return 'boundary';
  for(let iy=Math.floor((y-r)/cellSize);iy<=Math.floor((y+r)/cellSize);iy++){
    for(let ix=Math.floor((x-r)/cellSize);ix<=Math.floor((x+r)/cellSize);ix++){
      const cell=key(ix,iy);
      const list=buildingCells.get(cell);
      if(list){
        const ids=list.ids;
        for(let i=0;i<list.length;i++){
          const building=list[i];
          if(x+r<building.x||x-r>building.x+building.w||y+r<building.y||y-r>building.y+building.h)continue;
          if(intersectsPacked(x,y,a,b,angle,polygonAt[ids[i]],polygonAt[ids[i]+1]))return 'building';
        }
      }
      for(const shore of waterCells.get(cell)??[]){
        if(x+r<shore.minX||x-r>shore.maxX||y+r<shore.minY||y-r>shore.maxY)continue;
        if(intersectsBody(x,y,a,b,angle,shore.points))return 'water';
      }
    }
  }
  return null;
}
export function buildingHeightAt(x,y,a,b,heading,except){
  const r=Math.hypot(a,b);
  let height=0;
  for(let iy=Math.floor((y-r)/cellSize);iy<=Math.floor((y+r)/cellSize);iy++){
    for(let ix=Math.floor((x-r)/cellSize);ix<=Math.floor((x+r)/cellSize);ix++){
      const list=buildingCells.get(key(ix,iy));
      if(!list)continue;
      const ids=list.ids,p=polygonData;
      for(let i=0;i<list.length;i++){
        const building=list[i];
        if(building===except||!(building.elevation>height))continue;
        const o=polygonAt[ids[i]]; // 外框與原本 boundsOf(building.polygon) 的值相同
        if(x+r<p[o]||x-r>p[o+1]||y+r<p[o+2]||y-r>p[o+3])continue;
        if(intersectsPacked(x,y,a,b,heading,o,polygonAt[ids[i]+1]))height=building.elevation;
      }
    }
  }
  return height;
}
export function inBuilding(x,y) {
  const ids=buildingCells.get(key(Math.floor(x/cellSize),Math.floor(y/cellSize)))?.ids;
  if(!ids)return false;
  for(let i=0;i<ids.length;i++)if(containsPacked(x,y,polygonAt[ids[i]],polygonAt[ids[i]+1]))return true;
  return false;
}
await breathe();
export const locations=locationDefs.map(([id,name,lat,lon,shape,source,osmId])=>{
  const anchor=toWorld(lat,lon);
  const options=roadOptions(anchor.x,anchor.y,14);
  // The stadium transfer stop uses the eastbound Zhongxiao East Road
  // carriageway. The westbound frontage is retained for street traffic.
  const transferOptions=id==='tvstation'?roadOptions(anchor.x,anchor.y,45).filter(p=>p.r[5].way.id===297603932):options;
  const candidates=transferOptions.flatMap(p=>{
    const r=p.r,dx=r[2]-r[0],dy=r[3]-r[1],d=Math.hypot(dx,dy);
    const side=Math.sign(dx*(anchor.y-p.y)-dy*(anchor.x-p.x))||1;
    const direction=Math.atan2(dx/d*side,-dy/d*side);
    return [1,.55,0,-.45].map(scale=>{
      const shift=Math.min(r[4]*.28,39)*side*scale;
      return {x:p.x-dy/d*shift,y:p.y+dx/d*shift,r,viewHeading:direction,
        score:p.d+(r[5].way.kind==='service'?36:0)+Math.abs(1-scale)*47};
    });
  }).filter(p=>!inBuilding(p.x,p.y)).sort((a,b)=>a.score-b.score);
  if(!candidates.length)throw new Error('No open OSM road around '+id);
  const {x,y,r,viewHeading}=candidates[0];
  const b=osmId?buildings.find(b=>b.osmId===osmId):null;
  if(b) b.angle=viewHeading-Math.PI/2;
  return {id,name,x,y,lat,lon,source,road:r[5].way.id,viewHeading,shape,
    anchorX:anchor.x,anchorY:anchor.y};
});
export const byId=new Map(locations.map(site=>[site.id,site]));
export function blocked(x,y,r=10) {
  if(x<0||y<0||x>width||y>height||inBuilding(x,y))return true;
  return !roadAt(x,y,-Math.min(r*1.3,20));
}
// R2 boot：烘焙資料的簽章（js/engine/data/baked.mjs）。把路段、建物、地點的座標量化到 1/16 單位（約 6.5 公釐）後混在一起：
// 地圖資料或上面的推導改了就會變；各瀏覽器三角函數末位的差異不會改變它。
export const worldSignature=(()=>{
  const s=signature().add(roads.length).add(buildings.length).add(roadNodes.length).add(water.length);
  const q=v=>Math.round(v*16);
  for(const r of roads)s.add(q(r[0])).add(q(r[1])).add(q(r[2])).add(q(r[3])).add(q(r[4])).add(r[5].way.layer);
  for(const b of buildings){s.add(b.osmId).add(b.polygon.length).add(q(b.x)).add(q(b.y)).add(q(b.w)).add(q(b.h)).add(q(b.elevation)).add(b.modern?1:0).add(b.residential?1:0);}
  for(const site of locations)s.add(q(site.x)).add(q(site.y)).add(Math.round(site.viewHeading*4096));
  return s.done();
})();
