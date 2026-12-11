import {carRoute,carParking} from './drive-car.mjs?v=13a65466'; // A26
import {crossingForNode,gateAhead,junctionById} from './street-crossings.mjs?v=13a65466'; // A24
import {curbContact} from './sidewalks.mjs?v=13a65466';
import {blocked,roadNodes,roadOptions,nearestOnRoad,metersPerUnit,worldContact} from './world.mjs?v=13a65466';
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
const drivable=new Map();
export function clearPath(a,b) {
  const n=Math.max(1,Math.ceil(distance(a,b)/3.8));
  for(let i=0;i<=n;i++){
    const t=i/n;
    if(blocked(a.x+(b.x-a.x)*t,a.y+(b.y-a.y)*t,10))return false;
  }
  return true;
}

function heap() {
  const list=[];
  return {
    push(value) {
      let i=list.length;
      list.push(value);
      while(i>0){
        const p=(i-1)>>1;
        if(list[p].cost<=value.cost)break;
        list[i]=list[p];i=p;
      }
      list[i]=value;
    },
    pop() {
      if(!list.length)return null;
      const first=list[0],tail=list.pop();
      if(!list.length)return first;
      let i=0;
      while(i*2+1<list.length){
        let j=i*2+1;
        if(j+1<list.length&&list[j+1].cost<list[j].cost)j++;
        if(list[j].cost>=tail.cost)break;
        list[i]=list[j];i=j;
      }
      list[i]=tail;
      return first;
    },
  };
}
const localRoutes=new Map();
export function aroundObstacle(a,b,test=clearPath,foot=false){ // A27 sub-metre grid for narrow doorways
  const key=[a.x,a.y,b.x,b.y].map(n=>n.toFixed(2)).join(',');
  const cacheable=!foot&&test===clearPath; // A27 road routes use a different clearance grid
  if(cacheable&&localRoutes.has(key))return localRoutes.get(key);
  const cell=foot?6:cacheable?14:12,margin=foot?90:cacheable?145:46;
  const inside=(x,y)=>x>=Math.min(a.x,b.x)-margin&&x<=Math.max(a.x,b.x)+margin&&
    y>=Math.min(a.y,b.y)-margin&&y<=Math.max(a.y,b.y)+margin;
  const queue=heap(),seen=new Map(),start={x:a.x,y:a.y,g:0,cost:distance(a,b),from:null};
  queue.push(start);
  let end=null,n=0;
  while(n++<(foot?2300:cacheable?4000:350)){
    const item=queue.pop();
    if(!item)break;
    if(distance(item,b)<45&&test(item,b)){end=item;break;}
    for(const [dx,dy] of [[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]]){
      const x=item.x+dx*cell,y=item.y+dy*cell,k=Math.round(x/cell)+','+Math.round(y/cell);
      const g=item.g+Math.hypot(dx,dy)*cell;
      if(!inside(x,y)||g>=(seen.get(k)??Infinity)||!test(item,{x,y}))continue;
      seen.set(k,g);
      queue.push({x,y,g,cost:g+distance({x,y},b)*1.15,from:item});
    }
  }
  const path=end?[b]:null;
  if(path)for(let p=end;p?.from;p=p.from)path.unshift({x:p.x,y:p.y});
  if(localRoutes.size>1200)localRoutes.clear();
  if(cacheable)localRoutes.set(key,path);
  return path;
}

// 自動前往的步行段（走到上車點、下車走到門口）要走的路：繞開建築與固定物的格狀最短路徑，再拉直。
// 原本是朝目標直線走，被建築擋住就停 2 秒再整個人換位到目標（汽車的上車點、停車點離門口 35–108 公尺，等於瞬間移動）。
// solid(x,y)：行人站在這裡會不會碰到固定障礙。找不到路回傳 null（呼叫端退回原本的直線走法）。
// open(p,q)：選填，改用「從 p 直線到 q 過不過得去」的判斷（機車車身要看行進方向，見 clearCurbs），這時不用 solid。
export function walkRoute(a,b,solid,{cell=1.2/metersPerUnit,margin=70/metersPerUnit,limit=30000,open:custom}={}){
  const open=custom??((p,q)=>{
    const n=Math.max(1,Math.ceil(distance(p,q)/3));
    for(let i=1;i<=n;i++)if(solid(p.x+(q.x-p.x)*i/n,p.y+(q.y-p.y)*i/n))return false;
    return true;
  });
  if(open(a,b))return [b];
  const x0=Math.min(a.x,b.x)-margin,x1=Math.max(a.x,b.x)+margin,y0=Math.min(a.y,b.y)-margin,y1=Math.max(a.y,b.y)+margin;
  const queue=heap(),seen=new Map();
  queue.push({x:a.x,y:a.y,i:0,j:0,g:0,cost:distance(a,b),from:null});seen.set('0,0',0);
  let end=null;
  for(let n=0;n<limit;n++){
    const item=queue.pop();
    if(!item)break;
    if(item.g>(seen.get(item.i+','+item.j)??Infinity))continue;
    if(distance(item,b)<cell*1.6&&open(item,b)){end=item;break;}
    for(const [di,dj] of [[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]]){
      const i=item.i+di,j=item.j+dj,x=a.x+i*cell,y=a.y+j*cell,k=i+','+j;
      const g=item.g+Math.hypot(di,dj)*cell;
      if(x<x0||x>x1||y<y0||y>y1||g>=(seen.get(k)??Infinity)||!open(item,{x,y}))continue;
      seen.set(k,g);
      queue.push({x,y,i,j,g,cost:g+distance({x,y},b)*1.1,from:item});
    }
  }
  if(!end)return null;
  const cells=[];
  for(let p=end;p;p=p.from)cells.unshift({x:p.x,y:p.y});
  cells.push(b);
  // 拉直：從目前的點往後找還能直線走到的最遠一點
  const path=[];
  for(let i=0;i<cells.length-1;){
    let j=i+1;
    while(j+1<cells.length&&open(cells[i],cells[j+1]))j++;
    path.push(cells[j]);i=j;
  }
  return path;
}

export function rightLane(a,b,width,scooter=true) {
  const len=distance(a,b);
  let offset=Math.min((scooter?2.3:1.45)/metersPerUnit,width*.27);
  // 8 公尺以下的巷子：機車盡量靠右，車身右緣離路邊約 0.4 公尺（半個車寬 0.37 加 0.38 餘裕）
  if(scooter&&width*metersPerUnit<=8)offset=Math.max(offset,Math.min(2.3/metersPerUnit,width/2-.75/metersPerUnit));
  return len>0?{x:-(b.y-a.y)*offset/len,y:(b.x-a.x)*offset/len}:{x:0,y:0};
}
const add=(p,v)=>({x:p.x+v.x,y:p.y+v.y});
function endpoints(candidate,outgoing) {
  const {r}=candidate,e=r[5],a=roadNodes[e.a],b=roadNodes[e.b];
  return [
    ...(e.forward?[{end:outgoing?b:a,lane:rightLane(a,b,e.w),width:e.w}]:[]),
    ...(e.reverse?[{end:outgoing?a:b,lane:rightLane(b,a,e.w),width:e.w}]:[]),
  ];
}
function findRide(origin,target,avoid=[],timing,turns=Boolean(timing),car=Boolean(timing?.car)) {
  const from=roadOptions(origin.x,origin.y,28),to=roadOptions(target.x,target.y,28);
  const open=heap(),records=new Map(),finish=new Map();
  const clearConnector=(a,b)=>clearPath(a,b)?[b]:aroundObstacle(a,b);
  const hazard=(a,b)=>avoid.some(q=>nearestOnRoad(q.x,q.y,[a.x,a.y,b.x,b.y]).d<65)?420:0;
  const eligible=p=>!car||p.r[4]*metersPerUnit>=4; // A26 motor lanes for both endpoints and every graph edge
  for(const p of from.filter(eligible))for(const e of endpoints(p,true)){
    const first=clearConnector(origin,p),second=first&&clearConnector(p,e.end);
    if(!second)continue;
    // 找「不必待轉」的替代路線時，出發接線（格狀路徑，不看行車方向、常貼著路緣）超過 40 公尺的部分加倍計：
    // 不然會為了躲一次待轉，從門口逆著單行道貼路緣走一百多公尺，一路擦路緣反而更慢
    const lead=timing?.turnCost?Math.max(0,rideLength(origin,first)-40/metersPerUnit)*2:0;
    const cost=rideLength(origin,[...first,...second])+p.d*.25+hazard(origin,p)+hazard(p,e.end)+lead;
    if(cost>=(records.get(e.end.index)?.cost??Infinity))continue;
    const entry={index:e.end.index,cost,from:null,point:p,lane:e.lane,connector:[...first,...second]};
    records.set(entry.index,entry);open.push(entry);
  }
  for(const p of to.filter(eligible))for(const e of endpoints(p,false)){ // A26
    const first=clearConnector(e.end,p),second=first&&clearConnector(p,target);
    if(!second)continue;
    const cost=rideLength(e.end,[...first,...second])+p.d*.25;
    if(cost<(finish.get(e.end.index)?.cost??Infinity))finish.set(e.end.index,{...e,point:p,cost,connector:[...first,...second]});
  }
  let winner,last,min=Infinity,entry;
  while((entry=open.pop())) {
    if(entry.cost>=min)break;
    if(records.get(entry.index)!==entry)continue;
    const end=finish.get(entry.index);
    if(end && entry.cost+end.cost<min){winner=entry;last=end;min=entry.cost+end.cost;}
    for(const edge of roadNodes[entry.index].out) {
      if(car&&edge.w*metersPerUnit<4)continue; // A26
      const k=entry.index*roadNodes.length+edge.to;
      const a=roadNodes[entry.index],b=roadNodes[edge.to];
      if(!drivable.has(k))drivable.set(k,clearConnector(a,b));
      const link=drivable.get(k);
      if(!link)continue;
      const caution=avoid.some(q=>nearestOnRoad(q.x,q.y,[a.x,a.y,b.x,b.y]).d<75);
      let cost=entry.cost+rideLength(a,link)+(caution?1400:0);
      // 兩段式左轉要在待轉格等對向綠燈（至少黃燈加全紅 5 秒）：換算成距離計入，繞一小段就能避開時改走別條。
      // 路口常由好幾個節點合併：進路口時記下進來的方向（arm），一路帶到離開路口的那一段再判斷是不是左轉
      let arm=null;
      if(timing?.turnCost){
        const junction=crossingForNode.get(a.index);
        if(junction?.twoStage){
          arm=entry.arm?.j===junction?entry.arm:null;
          const found=!arm&&junction.approaches.find(x=>x.from===a.index&&x.to===entry.from?.index&&x.reverse&&x.turnBox);
          if(found)arm={j:junction,dx:found.dx,dy:found.dy};
          if(arm&&crossingForNode.get(edge.to)!==junction){
            if((b.x-a.x)*arm.dy-(b.y-a.y)*arm.dx<-.45*edge.d)cost+=timing.turnCost;
            arm=null;
          }
        }
      }
      if(cost>=(records.get(edge.to)?.cost??Infinity))continue;
      const next={index:edge.to,cost,from:entry,lane:rightLane(a,b,edge.w),link,arm};
      records.set(next.index,next);open.push(next);
    }
  }
  if(!winner)return null;
  const chain=[];
  for(let current=winner;current;current=current.from)chain.unshift(current);
  const spine=[...chain[0].connector,...chain.slice(1).flatMap(step=>step.link),...last.connector];
  const route=[];
  let previous=origin;
  for(let i=0;i<spine.length;i++){
    const center=spine[i],next=spine[i+1];
    if(distance(center,previous)<.1)continue;
    // 偏移量依實際路寬（路口取相交道路中最窄的一條）；原本寫死 42 單位（4.4 公尺），每條路都套到 8 公尺以下巷子的靠右規則，
    // 3～4 公尺的窄巷車身右緣會壓到路緣
    const roadWidth=Math.min(42,...roadOptions(center.x,center.y,4).filter(o=>o.d<6).map(o=>o.r[4]));
    const lane=next?rightLane(previous,next,roadWidth,!car):null; // A26
    let point=center;
    if(lane&&distance(center,previous)>24&&distance(center,next)>24){
      const orientation=Math.atan2(next.y-previous.y,next.x-previous.x);
      // 機車：OSM 路寬常比實際路緣間距寬，靠右偏移後整段車身可能壓到路緣或建築；放不下就減半，再不行就走中心線
      for(const scale of car?[1]:[1,.5]){
        const candidate=add(center,{x:lane.x*scale,y:lane.y*scale});
        // 機車在轉角點會從進來的方向轉成出去的方向：兩個方向的車身也都要放得下（原本只看前後兩點連線的方向，
        // 貼著建築角或路緣的轉角點一轉向就卡住，要等脫困機制繞開）
        const turned=h=>worldContact(candidate.x,candidate.y,1.03/metersPerUnit,.37/metersPerUnit,h)||curbContact(candidate.x,candidate.y,1.03/metersPerUnit,.37/metersPerUnit,h);
        if(!car&&(turned(Math.atan2(candidate.y-previous.y,candidate.x-previous.x))||turned(Math.atan2(next.y-candidate.y,next.x-candidate.x))))continue;
        if(!worldContact(candidate.x,candidate.y,1.03/metersPerUnit,.37/metersPerUnit,orientation)&&
          (car||!curbContact(candidate.x,candidate.y,1.03/metersPerUnit,.37/metersPerUnit,orientation)&&bodyFree(previous,candidate,2/metersPerUnit))&&
          clearPath(previous,candidate)&&clearPath(candidate,next)){point=candidate;break;}
      }
    }
    if(!clearPath(previous,point))return null;
    const previousNode=spine[i-1],junction=crossingForNode.get(center.index);
    const entryArm=junction?.approaches.find(a=>a.from===center.index&&a.to===previousNode?.index&&a.reverse);
    if(!car&&turns&&junction?.twoStage&&entryArm?.turnBox&&next){ // A26
      let exit=i+1;
      while(exit<spine.length-1&&crossingForNode.get(spine[exit].index)===junction)exit++;
      const lastNode=spine[exit-1],out=spine[exit];
      const turn=(out.x-lastNode.x)*entryArm.dy-(out.y-lastNode.y)*entryArm.dx;
      const box={x:entryArm.turnBox.x/metersPerUnit,y:entryArm.turnBox.y/metersPerUnit};
      if(turn < -.45*distance(lastNode,out)&&clearPath(previous,box)&&clearPath(box,out)){
        route.push({...box,turnSignal:junction.id,turnGroup:!entryArm.group});previous=box;i=exit-1;continue;
      }
    }
    route.push({x:point.x,y:point.y});
    previous=point;
  }
  return car?route:clearCurbs(origin,pullTight(origin,route),target);

}
// 出發／抵達接線與繞障礙用的格狀路徑（aroundObstacle，每格 14 單位、可走對角）會在路口切成 45 度斜角，
// 而且格點容許超出路面 1.3 公尺，結果機車在路口前就斜切進彎角內側、擦到路緣或建築停住。
// 這裡把連續的短間距點拉直：只有整段機車車身（含 0.15 公尺餘裕）都碰不到路緣與建築時才省略中間點，
// 拉不直就保留原本的點。間距 24 單位以上的車道點（含右側偏移的轉角點）與兩段式左轉點一律保留。
const bodyFree=(a,b,skip=0)=>{
  const len=distance(a,b),heading=Math.atan2(b.y-a.y,b.x-a.x),half=1.03/metersPerUnit,width=.52/metersPerUnit;
  for(let s=skip;s<=len;s+=3){
    const x=a.x+(b.x-a.x)*s/Math.max(len,1e-6),y=a.y+(b.y-a.y)*s/Math.max(len,1e-6);
    if(curbContact(x,y,half,width,heading)||worldContact(x,y,half,width,heading))return false;
  }
  return true;
};
// 撞到路緣或建築的格點：拉回最近道路中心線上（拉回後車身放得下才採用）。終點前 3 點保留，因為終點常在路外。
function snapGrid(route){
  return route.map((p,i)=>{
    if(p.turnSignal||i>=route.length-3)return p;
    const prev=route[i-1],next=route[i+1];
    if(!(prev&&distance(prev,p)<24||next&&distance(p,next)<24))return p;
    const heading=next?Math.atan2(next.y-p.y,next.x-p.x):0,half=1.03/metersPerUnit,width=.52/metersPerUnit;
    if(!curbContact(p.x,p.y,half,width,heading)&&!worldContact(p.x,p.y,half,width,heading))return p;
    for(const option of roadOptions(p.x,p.y,3)){
      if(option.d>3.5/metersPerUnit)break;
      if(!curbContact(option.x,option.y,half,width,heading)&&!worldContact(option.x,option.y,half,width,heading))return {x:option.x,y:option.y};
    }
    return p;
  });
}
// 路線修補：機車路線上還會擦到路緣或建築的路段，改成一條車身放得下的路。
// 出發接線是不看路緣的格狀路徑（aroundObstacle 只避開建築），常斜切過人行道的角落：車一上路就頂住路緣，
// 要等轉折點、繞行、重新規劃一樣樣試過才脫身（捷運站 (1536,1761)、資料中心 (1563–1567,2557–2563)、廟口 (2730,2292)，
// 量測見 tests/evidence/engine/route-curb-scan.mjs）。這裡逐段用實際車身（長 2.06、寬 0.74 公尺，車頭朝行進方向）檢查，
// 擦到的那一串路段——從它前面最後一個乾淨的點，到它後面第一個「接下來那一段也乾淨」的點——用車身（多留 0.15 公尺）重新找一條路換掉。
// 離終點 15 公尺內不修：終點常在人行道或廣場上，那裡本來就是騎到路緣停車、下車用走的。找不到路就維持原樣。
const repairs=new Map();
function clearCurbs(origin,route,target){
  const half=1.03/metersPerUnit,wide=.37/metersPerUnit;
  const scrapes=(a,b)=>{
    const len=distance(a,b),heading=Math.atan2(b.y-a.y,b.x-a.x);
    for(let d=0;d<=len;d+=2){
      const x=a.x+(b.x-a.x)*d/Math.max(len,1e-6),y=a.y+(b.y-a.y)*d/Math.max(len,1e-6);
      if(curbContact(x,y,half,wide,heading)||worldContact(x,y,half,wide,heading))return true;
    }
    return false;
  };
  const far=p=>distance(p,target)>15/metersPerUnit;
  const points=[origin,...route];
  for(let i=1;i<points.length;i++){
    if(!far(points[i])||!scrapes(points[i-1],points[i]))continue;
    let end=i;
    while(end<points.length-1&&scrapes(points[end],points[end+1]))end++;
    if(end>=points.length-1||!far(points[end])||points.slice(i,end).some(p=>p.turnSignal)){i=end;continue;} // 一路擦到終點：留給抵達時的停車
    const a=points[i-1],b=points[end],key=[a.x,a.y,b.x,b.y].map(v=>v.toFixed(1)).join(',');
    if(!repairs.has(key)){
      if(repairs.size>300)repairs.clear();
      repairs.set(key,walkRoute(a,b,null,{cell:1/metersPerUnit,margin:18/metersPerUnit,limit:3000,open:(p,q)=>bodyFree(p,q)}));
    }
    const path=repairs.get(key);
    if(!path){i=end;continue;}
    points.splice(i,end-i+1,...path.map(p=>p===b?b:{x:p.x,y:p.y}));
    i+=path.length-1;
  }
  return points.slice(1);
}
function pullTight(origin,input){
  const route=snapGrid(input),out=[];
  let anchor=origin;
  for(let i=0;i<route.length;){
    let j=i;
    // 只在短間距的格狀點串裡往前找；遇到長段或轉彎號誌點就停
    while(j+1<route.length&&!route[j+1].turnSignal&&!route[j].turnSignal&&distance(route[j],route[j+1])<24&&distance(anchor,route[j+1])<120&&bodyFree(anchor,route[j+1])&&clearPath(anchor,route[j+1]))j++;
    out.push(route[j]);anchor=route[j];i=j+1;
  }
  return out;
}
// ───────── 自動前往的配速（2026-12-08：關卡與關卡之間 20–30 秒抵達）─────────
// 改前的量測（tests/evidence/engine/leg-times/before-*.json）：一天路線的 15 段，最短路線 0.4–3.5 公里、路上 1–19 個號誌，
// 自動前往 42–240 秒。時間不是花在車速（巡航早就是每秒 30–140 公尺），而是號誌：30 秒週期、每個方向只有 10 秒綠燈，
// 把巡航速度從每秒 60 公尺提到 150 公尺，估時幾乎不變（都是 80–150 秒）。所以改成三件事一起做：
//   1. 配速：整趟（上車、騎乘、下車走到門口）以 autoRideTargetSeconds 為目標，騎乘段依「還剩多遠、還剩幾秒」隨時重算巡航速度；
//   2. 綠燈帶（requestGreen）：路線上幾秒內會到的號誌，提前排成到的時候是綠燈。自動前往遇到紅燈一樣停，只是很少遇到；
//   3. 走最短路線，不再為了躲號誌繞遠路（原本會繞到 2.5 倍長）。
// 第二輪（2026-12-09）：驗收條件收緊成「每一趟都在 20.0–30.0 秒內、沒有瞬間移位」。第一輪剩下的超時趟次，時間都不是花在配速，
// 而是卡住（改後的完整矩陣在 tests/evidence/engine/leg-times/r2-*.json，重跑：node tests/evidence/engine/leg-matrix.mjs --assert）：
//   · 超車路線疊在上一次超車的輔助點後面，接起來的那一段沒檢查車身，頂住路緣 4 秒（simulation.js 的超車段落已修）；
//   · 出發接線斜切過人行道角落（本檔 clearCurbs：規劃完逐段用車身檢查、擦到的路段重找）；
//   · 巷子裡被車擋住沒有退路，等 7 秒後被「脫困移位」往前換位（simulation.js 的 squeezePast：從旁邊擠過去）；
//   · 耽擱之後只補到 1.5 倍巡航，補不回來（下面的 autoRideGraceSeconds：硬期限）。
// 第三輪（2026-12-10）：使用者要求「15 秒內換下一關」，驗收範圍改成每一趟 10.0–15.0 秒（autoRideWindow，測試也讀這個）。
// 目標 23.5 → 12 秒、配速上限每秒 300 → 800 公尺（最長約 3.6 公里直線路程、實際 4.1 公里的夜市→龍山寺要用到）、步行段約 2.5 秒走完、待轉最多等 2 秒（requestGreen 的 hurry）。
// 量測在 tests/evidence/engine/leg-times/r9-*.json
export const autoRideWindow={min:10,max:15};
export const autoRideTargetSeconds=12; // 整趟的目標秒數；被車流擋住只會更慢不會更快，所以訂在 10–15 的前半
// 硬期限的寬限：被車流、紅燈耽擱之後，平常最多補到原訂巡航的 1.5 倍；這樣還是會比目標晚這麼多秒以上時，
// 再把巡航上限放寬到剛好趕得上「目標＋寬限」（最高仍是 autoRideTopSpeed）。目標 12＋寬限 1.5＝13.5 秒，離 15 秒還有 1.5 秒給收尾與步行的誤差
export const autoRideGraceSeconds=1.5;
export const autoRideTopSpeed=800/metersPerUnit; // 配速上限：最長的路線（約 4 公里）也排得進目標秒數
// 自動前往的步行段（走到車道上車、下車走到門口）用小跑步：每秒 3 公尺，一般步行是 1.39。
// 汽車開不進巷子的地點（百貨、攝影棚、公司）上車點、停車點離門口 75–108 公尺，走 3 m/s 要半分鐘：
// 12 公尺以上的步行段加快到約 4 秒走完（原本最快每秒 12 公尺）。
// 第三輪（2026-12-10）：小跑步改成每秒 5 公尺。早餐店門口到機車只有 7 公尺，但要繞過桌椅走 13 公尺，用 3 m/s 走了 4.5 秒
export const autoWalkSpeed=5/metersPerUnit;
// 第二輪（2026-12-09）：48 公尺以上的步行段上限提高到每秒 18 公尺（72 公尺以上才會用到）。
// 攝影棚、百貨的上車點離門口 94–113 公尺，用每秒 12 公尺要走 7.8–9.4 秒，兩頭一加就 17 秒，
// 車再快（上限每秒 300 公尺）整趟也要 25–29 秒，貼著 30 秒的上限
// 第三輪（2026-12-10）：整趟只剩 10–15 秒，步行段改成約 2.5 秒走完（12.5 公尺以下是每秒 5 公尺），上限每秒 45 公尺
export const autoWalkPace=length=>Math.min(45/metersPerUnit,Math.max(autoWalkSpeed,length/2.5));
export const autoWalkSeconds=length=>length/autoWalkPace(length);
export const turnBoxSeconds=2.5; // 兩段式左轉在待轉格等的時間：自動前往直接讓對向進全紅（requestGreen 的 hurry），等全紅 2 秒再加起步
// 速度越快加減速越大：不管巡航多快，起步到巡航約 1.2 秒、巡航到慢行約 1.4 秒再接一小段緩停，不會整趟都在加速
const rampUp=1.2,rampDown=1.4,settleRate=2.2;
export const rideAccel=(cruise,floor)=>Math.max(floor,cruise/rampUp);
export const rideBrake=cruise=>Math.max(7/metersPerUnit,cruise/rampDown);
export const rideCrawl=base=>Math.max(base*.45,4.5/metersPerUnit); // 最後幾公尺的慢行速度；阿嬤的代步車極速只有每秒 5 公尺，慢行不低於 4.5
// 抵達前的減速收尾：離終點 remaining 時最快能多快。先等減速，最後一段速度正比於剩餘距離（越近越慢，不急煞），最慢 crawl。
export function arrivalLimit(remaining,cruise,base){
  return Math.max(rideCrawl(base),Math.min(Math.sqrt(2*rideBrake(cruise)*remaining),settleRate*remaining));
}
// 收尾那一段的距離與時間（配速要先扣掉）
function arrivalPhase(cruise,base){
  const crawl=rideCrawl(base),brake=rideBrake(cruise);
  if(cruise<=crawl)return {d:0,t:0};
  const knee=Math.min(cruise,brake*2/settleRate); // 等減速曲線與正比曲線的交點速度
  const d=(cruise*cruise-knee*knee)/(2*brake)+knee/settleRate;
  const t=(cruise-knee)/brake+Math.log(Math.max(1,knee/crawl))/settleRate+1/settleRate;
  return {d,t};
}
// 以 cruise 巡航，從現在的速度 speed 出發，走完 remaining 要幾秒（含起步與收尾）
export function rideSeconds(remaining,cruise,base,speed=0,accelFloor=12/metersPerUnit){
  const accel=rideAccel(cruise,accelFloor),end=arrivalPhase(cruise,base);
  const tUp=Math.max(0,cruise-speed)/accel,dUp=(Math.min(speed,cruise)+cruise)/2*tUp;
  if(dUp+end.d>=remaining)return (tUp+end.t)*Math.sqrt(remaining/Math.max(dUp+end.d,1e-6));
  return tUp+end.t+(remaining-dUp-end.d)/cruise;
}
// 要在 seconds 秒內走完 remaining，巡航要多快：不低於平常的車速 base（短路段就提早到），不高於 autoRideTopSpeed
export function paceFor(remaining,seconds,base,speed=0,accelFloor=12/metersPerUnit){
  if(rideSeconds(remaining,base,base,speed,accelFloor)<=seconds)return base;
  let low=base,high=autoRideTopSpeed;
  if(rideSeconds(remaining,high,base,speed,accelFloor)>=seconds)return high;
  for(let i=0;i<20;i++){
    const mid=(low+high)/2;
    if(rideSeconds(remaining,mid,base,speed,accelFloor)>seconds)low=mid;else high=mid;
  }
  return high;
}
// 整趟估時：walkSeconds 是上車前與下車後的步行，turns 是路線上的兩段式左轉次數
export function quoteRide(length,base,{walkSeconds=0,turns=0,accelFloor=12/metersPerUnit}={}){
  const budget=Math.max(4,autoRideTargetSeconds-walkSeconds-turns*turnBoxSeconds);
  const cruise=paceFor(length,budget,base,0,accelFloor);
  return {cruise,seconds:rideSeconds(length,cruise,base,0,accelFloor)+turns*turnBoxSeconds};
}
const quoted=(path,origin,timing,accelFloor)=>{
  const length=rideLength(origin,path),turns=path.filter(p=>p.turnSignal).length;
  const quote=quoteRide(length,timing.speed,{walkSeconds:timing.walkSeconds??6,turns,accelFloor});
  return Object.assign(path,{cruise:quote.cruise,seconds:quote.seconds,signalCount:routeGates(origin,path).length,turns,reserve:0});
};
export function planRide(origin,target,avoid=[],timing){
  if(timing?.car){ // A26 汽車走車道中線、不走 4 公尺以下的巷子；估時與配速和機車同一套
    const path=carRoute(origin,target,avoid,heap,endpoints,false,timing.walk);
    if(path?.length){
      const start=path.mount??origin;
      quoted(path,start,timing,8/metersPerUnit);
      if(path.mount)path.seconds+=autoWalkSeconds(distance(origin,start));
      return path;
    }
    // A26 an isolated departure can need the existing obstacle-recovery route.
    // Its endpoint must also be a motor lane wide enough for the car.
    const stop=carParking(target,()=>true,145);
    if(!stop)return null;
    target=stop;
  }
  const direct=findRide(origin,target,avoid,null,Boolean(timing),Boolean(timing?.car)); // A26
  if(!timing||!direct)return direct;
  quoted(direct,origin,timing,(timing.car?8:12)/metersPerUnit);
  if(!direct.turns)return direct;
  // 最短路線上有兩段式左轉：和「把待轉的秒數（turnBoxSeconds）算進去」的路線比，取整趟比較快的
  const cruise=direct.cruise;
  const other=findRide(origin,target,avoid,{turnCost:cruise*turnBoxSeconds},true,Boolean(timing.car));
  if(!other)return direct;
  quoted(other,origin,timing,(timing.car?8:12)/metersPerUnit);
  // 兩條路線都得在同一個目標秒數內到：比的是需要的巡航速度（越低越從容），差不多時走短的。
  // 第三輪（2026-12-10）：整趟只有 12 秒，待轉一次就吃掉 2.5 秒；繞路要的巡航只要還在上限的八成內，就不待轉
  return other.turns<direct.turns&&other.cruise<Math.max(direct.cruise*1.35,autoRideTopSpeed*.8)?other:direct;
}
export const trafficFlashing=hour=>hour!=null&&(hour>=23||hour<6);

export function trafficGreen(horizontal,time,x,y,hour) {
  if(trafficFlashing(hour))return true; // Flashing-yellow operation uses junction priority.
  const offset=x*metersPerUnit/15;
  const phase=((time-offset)%48+48)%48;
  return horizontal?phase<33:phase>=35&&phase<46;
}

export const rideLength=(origin,route)=>route.reduce((sum,p,i)=>sum+distance(p,route[i-1]??origin),0);

// Along-route distances let candidate speeds share the exact same stop-line tests.
export function routeGates(origin,path,reach=Infinity){
  let p=origin,along=0;
  const gates=[];
  for(const q of path){
    if(along>reach)break;
    const length=distance(p,q);
    if(length>=.01){
      const ux=(q.x-p.x)/length,uy=(q.y-p.y)/length;
      const gate=gateAhead(p,ux,uy,length*metersPerUnit,1.03);
      if(gate)gates.push({j:gate.j,group:gate.a.group,along:along+gate.distance/metersPerUnit});
      along+=length;
    }
    if(q.turnSignal)gates.push({j:junctionById.get(q.turnSignal),group:q.turnGroup,along,box:true}); // 已經停在待轉格上（距離 0）也要算
    p=q;
  }
  return gates;
}

// 綠燈帶：把號誌 j 排成「eta 秒後、group 這個方向是綠燈」。號誌本身真的改相位（車流、行人、畫面上的燈都跟著），不是闖紅燈：
//   自己方向正在綠燈：綠燈留到通過之後（相位往回撥，對向多等幾秒）；自己方向剛進黃燈或全紅：退回綠燈；
//   對向正在綠燈：直接進對向的黃燈（黃燈 3 秒、全紅 2 秒照走），5 秒後輪到自己；對向已經在黃燈或全紅：不動。
// 夜間閃黃不處理。回傳要等幾秒才會是綠燈（0＝到的時候已經是綠燈）。
// hurry（自動前往，2026-12-10 起整趟只有 10–15 秒）：對向正在綠燈或黃燈、而我們不到 5 秒就到（出發旁邊的號誌、已經停在待轉格上）時，
// 對向不走完 3 秒黃燈，直接進 2 秒全紅；全紅照留，所以最多等 2 秒（原本最多 5 秒，待轉一次就吃掉 12 秒裡的 5.5 秒）
export function requestGreen(j,group,eta,clock,hour,hurry=false){
  if(!j||trafficFlashing(hour))return 0;
  const cycle=j.cycle,start=group?0:j.greenA+5,green=group?j.greenA:j.greenB,half=green+5,other=group?j.greenB:j.greenA;
  const rel=(((clock+j.offset-start)%cycle)+cycle)%cycle;
  let want=rel;
  if(rel<half)want=Math.min(rel,Math.max(0,green-2.5-eta));
  else if(rel<half+other)want=half+other;
  if(hurry&&rel>=half)want=Math.max(want,rel,j.cycle-Math.max(2,eta));
  if(want!==rel)j.offset=(((j.offset+want-rel)%cycle)+cycle)%cycle;
  return want<green?0:cycle-want;
}
