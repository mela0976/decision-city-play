import {carLength,carWidth,carParking,carTerrain,narrowLane,forwardCarSpace} from './drive-car.mjs?v=13a65466'; // A26
import {carriagewayAt,curbContact,laneTouchdown,pedestrianEntrance,surfaceAt} from './sidewalks.mjs?v=13a65466'; // A24
import {towerBlocksHop} from './tower-structures.mjs?v=13a65466'; // A23 towers: test aerial clearance only
import {venues,venuePoint,activeVenue,atVenueMouth} from './venue-entrances.mjs?v=13a65466'; // A27
import {nearOfficeDoor,officeDoor,officeLeaf} from './office-entrance.mjs?v=13a65466';
import {createFeaturedTraffic} from './featured-traffic.mjs?v=13a65466'; // A22 featured traffic
import {createImpact,impactTarget} from './impact.mjs?v=13a65466';
import {eveningPlazaWalks,marketColliders,nightMarketOpen} from './night-market.mjs?v=13a65466'; // A23 night
import {fixtureColliders} from './fixtures.mjs?v=13a65466';
import {neonDistrict} from './neon-districts.mjs?v=13a65466'; // A22 shopping-street foot traffic
import {entranceWindows,locationRadius,obstructsEntrance} from './actor-entrances.mjs?v=13a65466';
import {districtWalks,pedestrianTarget,walkScheduled} from './actor-streets.mjs?v=13a65466';
import {streetCrowds} from './crowds.mjs?v=13a65466';
import {occupancy,radius,colliderRadius,sweep} from './collision.mjs?v=13a65466';
import {crossings,crossingForNode,signalGroup,signalState,junctionById,gateAhead,waitSeconds} from './street-crossings.mjs?v=13a65466';
import { blocked, byId, inBuilding, buildingHeightAt, worldContact, toWorld, locations, metersPerUnit, nearestOnRoad, roadAt, random, scooterSpeed,roadNodes,roadOptions,roads } from './world.mjs?v=13a65466';
import {planRide,aroundObstacle,walkRoute,rightLane,rideLength,paceFor,arrivalLimit,rideAccel,rideBrake,rideCrawl,quoteRide,routeGates,requestGreen,autoRideTargetSeconds,autoRideGraceSeconds,autoWalkPace,autoWalkSeconds,turnBoxSeconds} from './navigation.js?v=13a65466';
import {planFlight} from './flight-path.mjs?v=13a65466';
import { touchControls } from './overlay.js?v=13a65466';
import {setLabels,placeLabel} from './labels.mjs?v=13a65466'; // i18n

const clamp=(n,min,max)=>Math.max(min,Math.min(max,n));
const angleDiff=(a,b)=>Math.atan2(Math.sin(a-b),Math.cos(a-b));
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
function corridorDistance(body,passage){
  let best=Infinity;
  for(const span of passage.spans)best=Math.min(best,nearestOnRoad(body.x,body.y,span).d);
  return best;
}
const keysForMove = new Map([
  ['ArrowUp',[0,-1]],['KeyW',[0,-1]],['ArrowDown',[0,1]],['KeyS',[0,1]],
  ['ArrowLeft',[-1,0]],['KeyA',[-1,0]],['ArrowRight',[1,0]],['KeyD',[1,0]],
]);
const actionKeys=new Set(['KeyF','KeyE','Enter','Space','KeyM','KeyG','KeyT','KeyC','KeyV']); // A26
const entranceObstacles=occupancy(); // A24 select accessible pedestrian endpoints once
for(const fixture of fixtureColliders())entranceObstacles.put(fixture,fixture.r,'static');
const entrances=new Map(locations.map(site=>[site.id,pedestrianEntrance(site,(x,y)=>
  !entranceObstacles.hit(x,y,radius.foot)&&!streetCrowds.some(p=>distance(p,{x,y})<radius.foot*2))]));
const shop=venues.get('convenience'),shopThreshold=venuePoint(shop); // A27
const nearest=(list,n)=>list.reduce((a,b)=>Math.abs(a-n)<Math.abs(b-n)?a:b);
const carColors=['#e2dfd6','#302f32','#9e9fa0','#56595c','#d1cbc2','#555a62','#793e38','#273c51'];
function localService(index,width){
  if(width>=8.5&&index%23===0)return 'bus';
  if(width>=5.7&&index%11===0)return 'delivery';
  return index%5===0?'taxi':null;
}

function serviceRoadWidth(car){
  if(car.service==='bus')return 8.5/metersPerUnit;
  if(car.service==='waste'||car.service==='recycling')return 6.4/metersPerUnit;
  if(car.service==='delivery')return 5.7/metersPerUnit;
  return 0;
}
const speedUnits=1/metersPerUnit;
const scooterReach=Math.hypot(radius.scooter,.37*speedUnits);
// Leave room for a following rider if the lead scooter stops at the junction.
const scooterStopReach=scooterReach+3.2*speedUnits;
const braking=7.1*speedUnits;
const isMajor=(kind,name)=>kind==='primary'||kind==='secondary'||name==='松仁路';
// A24 all participants read the same junction phase as the rendered head.
const signalForNode=crossingForNode;
function signalAt(car,node,hour,clock){
  const signal=signalForNode.get(node.index);
  if(!signal||signal===signalForNode.get(car.previous))return null;
  const light=signalState(signal,clock,hour)[signalGroup(signal,Math.cos(car.approach),Math.sin(car.approach))?'a':'b'];
  if(light==='yellow')return car.speed>0&&distance(car,car.end)-stopLine(car)<car.speed**2/(2*braking);
  return light!=='red';
}

function cruiseSpeed(car,{kind,name}){
  const variation=random(String(car.id).split('').reduce((sum,c)=>sum*31+c.charCodeAt(0),0)%997);
  const major=isMajor(kind,name);
  const low=major?59:kind==='tertiary'||kind==='unclassified'?35:20;
  return (low+variation*(major?7:10))/3.6*speedUnits;
}

function stopLine(car){
  const margin=car.stopMark!=null?car.stopMark+colliderRadius(car)*metersPerUnit+.25:
    Math.max(car.scooter?5.8:7,car.laneWidth*metersPerUnit*.5);
  return Math.min(margin*speedUnits,car.segmentLength*.76);
}

function nextTrafficEdge(car,junction){
  const eligible=junction.out.filter(e=>{
    if(e.w<Math.max(2.5*speedUnits,serviceRoadWidth(car)))return false;
    if(!car.scooter)return true;
    const dest=roadNodes[e.to],lane=trafficLane(junction,dest,e,car);
    const end={x:dest.x+lane.x,y:dest.y+lane.y};
    if(obstructsEntrance(end.x,end.y,scooterStopReach))return false;
    // A U-turn cuts diagonally across the oncoming lane. Keep that manoeuvre off an entrance.
    return e.to!==car.previous||!entranceWindows(car.end,end,scooterReach).length;
  });
  const through=eligible.filter(e=>e.to!==car.previous&&(e.way.kind!=='service'||e.way.name));
  // A24 a deterministic minority of scooters need a left turn on their commute.
  const incoming=car.turnEntry,j=crossingForNode.get(car.node);
  if(car.scooter&&j?.twoStage&&incoming?.turnBox&&random(car.node*19+(car.segments??0)*73)<.14){
    const left=through.find(e=>{
      const out=roadNodes[e.to];
      return crossingForNode.get(e.to)!==j&&
        ((out.x-junction.x)*incoming.dy-(out.y-junction.y)*incoming.dx)<-.65*e.d;
    });
    if(left)return left;
  }
  if(through.length&&isMajor(car.roadKind,car.roadName)){
    const straight=through.find(e=>{
      const dest=roadNodes[e.to];
      return Math.abs(angleDiff(Math.atan2(dest.y-junction.y,dest.x-junction.x),car.approach))<.3;
    });
    if(straight)return straight;
  }
  const forward=eligible.filter(e=>e.to!==car.previous);
  const choices=through.length?through:forward.length?forward:eligible;
  // Prefer smooth continuations at split OSM geometry, including one-way roads.
  const aligned=choices.filter(e=>{
    const dest=roadNodes[e.to];
    return Math.abs(angleDiff(Math.atan2(dest.y-junction.y,dest.x-junction.x),car.approach))<.42;
  });
  const sameStreet=aligned.filter(e=>car.roadName&&e.way.name===car.roadName);
  const pool=sameStreet.length?sameStreet:aligned.length?aligned:choices;
  return pool[Math.floor(random(car.node*19+car.previous*11+(car.segments??0)*73)*pool.length)];
}

function trafficLane(start,end,edge,car){
  if(car.queueColumn!=null&&edge.w*metersPerUnit>=5.8){
    const lane=edge.w*(edge.forward&&edge.reverse?.5:1);
    const center=edge.forward&&edge.reverse?lane*.5:0;
    const offset=center+car.queueColumn*Math.min(1.18*speedUnits,(lane-.88*speedUnits)*.43);
    const len=distance(start,end);
    return {x:-(end.y-start.y)*offset/len,y:(end.x-start.x)*offset/len};
  }
  if(!isMajor(edge.way.kind,edge.way.name))return rightLane(start,end,edge.w,car.scooter);
  const len=distance(start,end);
  // A mapped one-way carriageway already has its own centerline.
  const offset=(edge.forward&&edge.reverse?1.25:.35)*speedUnits;
  return {x:-(end.y-start.y)*offset/len,y:(end.x-start.x)*offset/len};
}

function driveSegment(car,edge) {
  const start=roadNodes[car.node],end=roadNodes[edge.to],lane=trafficLane(start,end,edge,car);
  car.laneWidth=edge.w;
  car.segmentLength=edge.d;
  car.roadEdge=edge;
  car.entranceWindows=null;
  const approach=crossingForNode.get(edge.to)?.approaches.find(a=>a.from===edge.to&&a.to===car.node&&a.reverse);
  car.stopMark=approach?(car.scooter?approach.box:approach.stop):null; // A24
  const incoming=crossingForNode.get(car.node),outgoing=crossingForNode.get(edge.to);
  car.turnEntry=approach??(incoming&&incoming===outgoing?car.turnEntry:null); // A24 retain the entry across a divided junction.
  car.entryArm=approach;
  car.roadKind=edge.way.kind;
  car.roadName=edge.way.name;
  car.cruise=cruiseSpeed(car,edge.way);
  car.approach=Math.atan2(end.y-start.y,end.x-start.x);
  car.nextEdge=null;
  car.bypass=null;
  car.exitBlocked=false;
  car.queuedAt=null;
  car.filter=null;
  car.committed=false;
  car.segments=(car.segments??0)+1;
  car.previous=car.node;
  car.node=edge.to;
  car.end={x:end.x+lane.x,y:end.y+lane.y};
  // 車道線起點（laneAim 沿 laneStart→end 這條線跟車道）。一律換新物件、不原地修改：addCar 只淺拷貝種子
  car.laneStart={x:start.x+lane.x,y:start.y+lane.y};
  car.dodge=null;car.rejoin=false;
  return car.laneStart;
}
// 平移整條車道線（單行道繞過障礙、單行道並排起步的機車隊伍：沿新的那一條走到路段終點）；換新物件，不影響共用的種子
function shiftLane(car,dx,dy){
  car.end={x:car.end.x+dx,y:car.end.y+dy};
  if(car.laneStart)car.laneStart={x:car.laneStart.x+dx,y:car.laneStart.y+dy};
}
// 車道跟隨（2026-11-25）：雙向道瞄準「車道線上前方幾公尺的點」，不再直接瞄準路段終點。
// 原本只瞄準終點，轉彎出口、迴轉、挪位、閃避造成的側向偏離要整段路（最長上百公尺）才慢慢消掉：
// 轉彎後沿著道路中線騎、迴轉後在對向車道騎半條街（逆向）。現在偏離後幾公尺內就回到自己的右側車道。
// car.dodge 是暫時的側移（閃避主角〔player:true，dodgePlayer 每幀更新 until／entry〕、雙向道繞過障礙、機車停等時挪到旁邊，
// 相對車道線、右側為正），開過 until 之後歸零；離路段終點不到 look 時逐漸收回。
// 閃避主角時還沒到 entry（主角後方）就直接瞄準側移那一條上的 entry 點，到主角旁邊之前就已經移好，不會斜斜卡在主角後面。
const aimPoint={x:0,y:0}; // 重複使用（呼叫端當下就讀完）
function laneAim(car){
  const s=car.laneStart,e=car.end;
  if(!s)return e;
  const dx=e.x-s.x,dy=e.y-s.y,len=Math.hypot(dx,dy);
  if(len<.5*speedUnits)return e;
  const ux=dx/len,uy=dy/len,along=(car.x-s.x)*ux+(car.y-s.y)*uy;
  if(car.dodge&&along>car.dodge.until)car.dodge=null;
  const look=(car.scooter?2.2:3)*speedUnits+car.speed*.4; // 慢速時看近一點、轉得急一點（路口起步要先閃開對向車頭），快的時候看遠一點、併得順
  // 單行道沒有對向車，沒有閃避時照舊直接瞄準終點（多車道的單行幹道上，轉彎進來的車會散在幾條車道上，不會全擠在同一條線）
  // 兩段式左轉離開待轉格（car.rejoin）：待轉格在路口遠端的右側角落，離下一段路的車道線可以有 5 公尺。單行道平常直接瞄準路段終點，
  // 從待轉格拉一條直線過去會貼著轉角的人行道走（捷運站旁 (1385,1499) 那個路口一路擦到路緣）；先併回車道線，回到線上才照平常的走法
  if(car.rejoin&&Math.abs(-(car.x-s.x)*uy+(car.y-s.y)*ux)<.3*speedUnits)car.rejoin=false;
  if(along+look>=len&&!car.dodge||!car.dodge&&!car.rejoin&&!(car.roadEdge?.forward&&car.roadEdge?.reverse))return e;
  // 閃避主角時，側移要在 entry 之前就移好：瞄準 entry 前 lead（最多 1.5 公尺）的那一點；離那一點不到 1 公尺之後，
  // 到 entry 為止都瞄準側移那一條上前方 1 公尺（不往前看 look 那麼遠），開過 entry 才改沿側移那一條往前看。
  // 原本瞄準 entry 本身、前 1.5 公尺就改成往前看，到主角旁邊時還差 0.1～0.2 公尺沒移到位，間隔比計畫的少；
  // 第三輪（2026-11-25）：改成瞄準 entry 前 lead 之後，離那一點 1 公尺內仍然切到往前看 look（2.2～5 公尺），
  // 剩下的側移要再開好幾公尺才移完：主角停住、側移空間剛好 1:2 時（例如原本跟在後面、主角停下才開始繞），
  // 車頭到主角車尾旁邊時還差 0.2～0.6 公尺，車身離主角只剩 0.03～0.3 公尺
  const entry=car.dodge?.entry,lead=entry!=null?clamp((entry-along)/3,0,1.5*speedUnits):0;
  const t=Math.min(entry!=null&&along<entry?along+Math.max(entry-lead-along,speedUnits):along+look,len);
  const offset=car.dodge?car.dodge.offset*clamp((len-along)/look,0,1):0;
  aimPoint.x=s.x+ux*t-uy*offset;aimPoint.y=s.y+uy*t+ux*offset;
  return aimPoint;
}
// 閃避主角（2026-11-25「路上騎士要自動閃避主角」）：主角（走路、騎機車、開車）擋在自己車道前方時，
// 先平順減速，再在自己這半邊道路內從主角旁邊繞過（左右取偏移較小、放得下的一邊，車身與主角至少留 0.45／0.6 公尺），
// 繞過後 laneAim 帶回原車道。兩邊都放不下就減速跟在主角後面（主角停著就停下來等），不借對向車道；主角同向騎得夠快就跟在後面。
// 原本 NPC 把主角當成停著的障礙：衝到 0.4 公尺前急停，卡 1.5 秒後往左橫移 2.15 公尺、整段路開在對向車道。
// 第二輪修正（同日）：主角在移動時（同向慢騎、迎面而來），側移的結束點 until 與側移完成點 entry 原本只在規劃當下依主角位置算一次，
// 主角往前騎就過期：NPC 還在主角旁邊就收回側移、切回主角那一條，下一幀找不到空位就在主角正前方急煞。
// 現在主角在附近時每幀都依主角「現在的位置與速度」重算：entry 用追上主角時主角會在的位置，until 是車尾領先主角車頭
// 1.2 公尺（同向前進的主角再多 0.4 秒車距）的位置，確實超過才切回；已經和主角並排時不煞停，留在現在這一條繼續超過。
// 回傳這一幀的速度上限（units/s，Infinity 表示不限）。只有主角附近的車會做到側向檢查，其餘車一兩個乘法就跳出。
const playerExtent={foot:[.29,.29],scooter:[1.03,.37],car:[carLength*metersPerUnit,carWidth*metersPerUnit]}; // 半長、半寬（公尺），同 space 裡主角的碰撞方框
// 主角車身沿 laneDir 方向的半長與橫向半寬（units）
function playerHalf(player,laneDir){
  const [halfLong,halfWide]=playerExtent[player.vehicle==='flyingTesla'?'car':player.mode]??playerExtent.foot;
  const rel=(player.mode==='foot'?0:player.heading)-laneDir; // 走路的碰撞方框不轉向
  const c=Math.abs(Math.cos(rel)),sn=Math.abs(Math.sin(rel));
  return [(c*halfLong+sn*halfWide)*speedUnits,(sn*halfLong+c*halfWide)*speedUnits];
}
function dodgePlayer(car,player,space,clock){
  car.yieldPlayer=false;
  const s=car.laneStart,e=car.end;
  if(!s||(player.altitude??0)>=1.2)return Infinity;
  const dx=e.x-s.x,dy=e.y-s.y,len=Math.hypot(dx,dy);
  if(len<.5*speedUnits)return Infinity;
  const ux=dx/len,uy=dy/len,r=colliderRadius(car);
  const px=player.x-s.x,py=player.y-s.y,pAlong=px*ux+py*uy,pLat=-px*uy+py*ux;
  const along=(car.x-s.x)*ux+(car.y-s.y)*uy,ahead=pAlong-along;
  // 遠處的主角一兩個乘法就跳出（後方 6.5 公尺：clearPast 最多 r+5.95 公尺，超過時這台車的側移已在上一幀收回）
  if(ahead>r+6*speedUnits+car.speed*1.6||ahead< -r-6.5*speedUnits)return Infinity;
  const laneDir=Math.atan2(uy,ux),[pLong,pWide]=playerHalf(player,laneDir);
  // 主角沿車道方向的速度（同向為正）
  const pSpeed=(player.speed??0)*Math.cos(player.heading-laneDir);
  // 超過主角之後，車尾要領先主角車頭 1.2 公尺（主角同向前進時再加 0.4 秒的距離，最多 2.4 公尺）才收回側移、切回車道
  const clearPast=r+pLong+1.2*speedUnits+.4*clamp(pSpeed,0,6*speedUnits);
  const until=pAlong+clearPast;
  // 追上（迎面遇到）主角要多久、那時主角在哪裡：側移要在那之前完成（entry），能用來側移的距離 room 也依此計算
  const closing=Math.max(car.speed-pSpeed,speedUnits),tMeet=Math.min(Math.max(0,ahead-r-pLong)/closing,4);
  const meet=pAlong+pSpeed*tMeet,entry=meet-pLong-r-.3*speedUnits;
  const halfWidth=(car.scooter?.37:car.service==='bus'?1.25:car.service?1.02:.95)*speedUnits;
  // 橫向間隔：至少 tight（機車 0.45、汽車 0.6 公尺），這時要放慢到繞行速度；留到 comfort 以上照常速度通過，中間線性內插。
  // 主角走路時 comfort 1.2 公尺、繞行速度 4／3.5 m/s（經過行人會放慢）；主角騎車、開車時留得出 tight 就照常速度，
  // 要側移到剛好 tight 才繞得過時放慢到 6 m/s
  const foot=player.mode==='foot'&&player.vehicle!=='flyingTesla',tight=(car.scooter?.45:.6)*speedUnits;
  const comfort=foot?1.2*speedUnits:tight+.01*speedUnits,body=pWide+halfWidth;
  // 每幀更新進行中的側移：閃避主角的側移跟著主角現在的位置走（超過主角之後也繼續，直到車尾領先 clearPast）；
  // 繞過障礙物的側移剛好也讓開了主角時，接近、並排的這段時間把 until 延到超過主角
  if(car.dodge?.player){car.dodge.until=until;car.dodge.entry=entry;}
  else if(car.dodge&&ahead>=-r-pLong&&Math.abs(pLat)-body<comfort)car.dodge.until=Math.max(car.dodge.until,until);
  // 整台車已經在主角前方（車尾在主角車頭前面）：主角在後面，不減速、不讓路，照自己的速度開走。
  // 第三輪修正（2026-11-25）：原本到車尾領先 clearPast 才放行，而且每台車都這樣，主角停在排隊的車後面 1 公尺內（紅燈時很常見）
  // 或貼著前車騎，前車會被限在主角的速度：綠燈後主角不動它就不走、主角跟車它就加速不了。
  // 現在只有正在閃避主角的側移會延長到 clearPast（laneAim 開過 until 才收回側移、切回車道），速度一律不限
  if(ahead< -r-pLong)return Infinity;
  // 同向騎得比這台車巡航速度六成還快：不開始超車（要超很久），跟在後面。
  // 原本這裡直接放行，前車探測只看得到正前方：主角偏一點點（車道線離主角不到 tight）時 NPC 會用巡航速度貼著主角身邊擦過去
  const overtake=pSpeed<=.6*(car.cruise??0);
  const passSpeed=Math.max((foot?car.scooter?4:3.5:6)*speedUnits,pSpeed+2.5*speedUnits);
  const approach=ahead-r-pLong-speedUnits+pSpeed*tMeet; // 到主角車尾之前還能減速的距離（主角同向前進時較長）
  const capFor=offset=>{
    const clear=Math.abs(pLat-offset)-body;
    if(clear>=comfort)return Infinity;
    const speed=passSpeed+((car.cruise??passSpeed)-passSpeed)*clamp((clear-tight)/(comfort-tight),0,1);
    return Math.sqrt(speed**2+2*2.5*speedUnits*Math.max(0,approach));
  };
  // 已經在側移中：主角沒有明顯擋進來（少於 tight 0.1 公尺以上）就不重找，避免在邊界上一下側移一下取消
  const planned=car.dodge?.offset??0,clear=Math.abs(pLat-planned)-body+(car.dodge?.1*speedUnits:0);
  if(clear>=comfort)return Infinity;
  // 現在的側向位置（相對車道線）；車頭已經到主角車尾旁邊、車尾還沒超過主角車頭（beside）就是並排中
  const lateral=-(car.x-s.x)*uy+(car.y-s.y)*ux,beside=Math.abs(ahead)<=r+pLong;
  // 來不及在追上主角之前移好（斜度超過約 1:2）就不繞。主角同向前進時，追上之前車子自己走的距離比眼前的間距長
  const room=ahead-r-pLong-.5*speedUnits+pSpeed*tMeet;
  // 整段超車：從車頭到主角車尾旁邊（first），到車尾領先主角車頭 clearPast（last，這段時間主角也在前進）
  const first=Math.max(meet-pLong-r,along);
  const tPass=Math.min((clearPast+Math.min(r+pLong,ahead))/closing,6),last=meet+pSpeed*tPass+clearPast;
  if((overtake||beside)&&last<len-speedUnits&&!(car.dodgeRetry>clock)){
    const A=roadNodes[car.previous],B=roadNodes[car.node],bx=B.x-A.x,by=B.y-A.y,bl=Math.hypot(bx,by);
    const twoWay=car.roadEdge?.forward&&car.roadEdge?.reverse;
    const steps=clamp(Math.ceil((last-first)/(2*r)),2,6);
    const legal=offset=>{
      const shift=Math.abs(offset-lateral);
      if(Math.abs(offset)>3.4*speedUnits||shift>.05*speedUnits&&room<2*shift)return false;
      // 側移途中（現在位置到 entry 的中點），以及整段超車路線上每隔約一個車身，都要放得下車身
      for(let k=-1;k<=steps;k++){
        const t=k<0?(along+entry)/2:first+(last-first)*k/steps,side=k<0?(lateral+offset)/2:offset;
        if(k<0&&(beside||shift<=.05*speedUnits))continue;
        const qx=s.x+ux*t-uy*side,qy=s.y+uy*t+ux*side;
        // 雙向道：繞過主角的那一段車身要整個在中線右側（不借對向車道）
        if(twoWay&&k>=0&&bl>0&&(-(qx-A.x)*by+(qy-A.y)*bx)/bl<halfWidth+.1*speedUnits)return false;
        if(!roadAt(qx,qy,halfWidth)||curbContact(qx,qy,r,halfWidth,laneDir)||worldContact(qx,qy,r,halfWidth,laneDir))return false;
        // 同向行駛中的車會自己開走，不算擋住；停著的車、人、對向來車都算
        const hit=space.hit(qx,qy,r,carProbe(car,laneDir));
        if(hit&&!(hit.kind==='vehicle'&&hit.body.speed>2*speedUnits&&Math.cos(hit.body.heading-laneDir)>.7))return false;
      }
      return true;
    };
    const near=(a,b)=>Math.abs(a)-Math.abs(b);
    // 先找留得出 1.2 公尺的位置（照常速度通過），再找最少間隔的位置（放慢通過）；已經在計畫中的側移不重找。
    // 車子現在的位置就繞得過（例如剛繞過別的障礙物、還沒回到車道）就先留在原地這一條，不要往主角那邊切回車道；
    // 已經並排時只能留在現在這一條（不能再往主角那邊切）
    const stay=Math.abs(pLat-lateral)-body>=tight?[lateral]:[];
    const snug=tight+.05*speedUnits; // 最少間隔的位置多留 5 公分，不要剛好卡在邊界上
    const choices=beside?stay:[...stay,...[[pLat+body+comfort,pLat-body-comfort].sort(near),[pLat+body+snug,pLat-body-snug].sort(near)].flat()];
    if(clear<tight||!car.dodge){
      for(const offset of clear<tight?choices:choices.slice(0,stay.length+2)){
        if(legal(offset)){car.dodge={offset,until,entry,player:true};return capFor(offset);}
      }
      // 放不下的車每 0.25 秒才重新找一次空位（排在主角後面的車不用每幀都做側向檢查）
      car.dodgeRetry=clock+.25;
    }
  }
  if(clear>=tight)return capFor(planned); // 不必側移（或已經在側移中）也繞得過：依間隔放慢
  // 已經和主角並排：煞停只會停在主角旁邊或正前方（主角同向前進時就是切到主角前面急煞）。
  // 現在這一條和主角之間還有空隙就留在這一條，用繞行速度繼續超過去
  if(beside&&Math.abs(pLat-lateral)-body>0){car.dodge={offset:lateral,until,entry,player:true};return passSpeed;}
  // 放不下：跟在主角後面（主角停著就停下來等；advanceCar 的前方探測會在主角前 0.4 公尺停住），這裡讓減速早一點、平順一點，
  // 主角同向前進時跟著主角的速度，保持 0.8 公尺加 0.5 秒的距離。
  // 停住 1.5 秒後 advanceCar 的繞行會以主角為障礙物，算剛好繞得過的側移量再試一次（雙向道可短暫越過中線，繞過就回來）
  car.dodge=null;car.yieldPlayer=true;
  const follow=Math.max(0,pSpeed);
  return Math.sqrt(follow**2+2*3*speedUnits*Math.max(0,ahead-r-pLong-.8*speedUnits-.5*follow));
}
function buildTraffic() {
  const roadEdges=roads.filter(r=>r[4]>35 && r[5].d>75 && r[5].way.kind!=='pedestrian'&&r[5].way.kind!=='service'&&r[5].way.layer===0);
  const business=byId.get('mrt');
  const rushHour=roadEdges.filter(r=>r[4]>66&&r[5].way.name&&
    Math.hypot(r[0]-business.x,r[1]-business.y)<710/metersPerUnit);
  return Array.from({length:1180},(_,i)=>{
    const candidates=i%3===0&&rushHour.length?rushHour:roadEdges;
    const e=candidates[Math.floor(random(i+872)*candidates.length)][5];
    const flip=e.reverse&&(!e.forward||i%2===0);
    const node=flip?e.b:e.a;
    const scooter=i%9!==0;
    const service=scooter?null:i%63===0?'waste':i%81===0?'recycling':i%45===0?'bus':i%36===0?'delivery':i%27===0?'taxi':null;
    const car={id:i,node,x:0,y:0,heading:0,color:service==='taxi'?'#e3b542':carColors[i%carColors.length],
      speed:0,scooter,service};
    const a=driveSegment(car,{...e,to:flip?e.a:e.b}),t=.16+.68*random(i+926);
    car.heading=Math.atan2(car.end.y-a.y,car.end.x-a.x);
    car.x=a.x+(car.end.x-a.x)*t;
    car.y=a.y+(car.end.y-a.y)*t;
    return car;
  });
}
// P2 perf：依路段中點建格子，只走訪半徑內可能符合的路段（索引由小到大，與逐一掃描全部 1 萬多段的順序相同）。
// 半徑判斷仍由原本的 Math.hypot 條件決定，所以挑出的路段與結果完全一樣。
const roadCell=60/metersPerUnit,roadMidCells=new Map();
roads.forEach(([ax,ay,bx,by],index)=>{
  const key=Math.floor((ax+bx)/2/roadCell)*65536+Math.floor((ay+by)/2/roadCell);
  let list=roadMidCells.get(key);
  if(!list)roadMidCells.set(key,list=[]);
  list.push(index);
});
function roadsNear(x,y,reach){
  const out=[];
  for(let i=Math.floor((x-reach)/roadCell)-1;i<=Math.floor((x+reach)/roadCell)+1;i++)
    for(let j=Math.floor((y-reach)/roadCell)-1;j<=Math.floor((y+reach)/roadCell)+1;j++){
      const list=roadMidCells.get(i*65536+j);
      if(list)for(const index of list)out.push(index);
    }
  return out.sort((a,b)=>a-b);
}
function nearbyStreetTraffic(player,peak=false){
  const result=[];
  const dx=Math.cos(player.heading),dy=Math.sin(player.heading);
  for(const index of roadsNear(player.x,player.y,(peak?315:130)/metersPerUnit)){
    const [ax,ay,bx,by,w,edge]=roads[index];
    if(!edge.way.name||peak&&!isMajor(edge.way.kind,edge.way.name)&&index%3!==0||edge.way.kind==='pedestrian'||edge.way.layer!==0||edge.d*metersPerUnit<9||
      Math.hypot((ax+bx)/2-player.x,(ay+by)/2-player.y)>(peak?315:130)/metersPerUnit)continue;
    for(const [node,to,permitted] of [[edge.a,edge.b,edge.forward],[edge.b,edge.a,edge.reverse]]){
      if(!permitted||peak&&!roadNodes[to].out.length)continue;
      const major=isMajor(edge.way.kind,edge.way.name);
      const count=peak&&major?Math.max(1,Math.ceil(edge.d*metersPerUnit/15)):
        edge.d*metersPerUnit>=50?3:edge.d*metersPerUnit>=30?2:1;
      for(let variant=0;variant<count;variant++){
        const scooter=w*metersPerUnit<=5||(index+variant)%3!==0;
        const look=index+variant;
        const service=scooter||peak?null:localService(look,w*metersPerUnit);
        const car={id:'local-'+index+'-'+node+'-'+variant,node,x:0,y:0,heading:0,
          scooter,service,color:service==='taxi'?'#eab62f':carColors[look%carColors.length],speed:0};
        const entry=driveSegment(car,{...edge,to}),t=peak&&major?(variant+.5)/count:count===3?(variant+1)/4:variant===0?.35:.67;
        car.x=entry.x+(car.end.x-entry.x)*t;car.y=entry.y+(car.end.y-entry.y)*t;
        car.heading=Math.atan2(car.end.y-entry.y,car.end.x-entry.x);
        const r=Math.hypot(car.x-player.x,car.y-player.y)*metersPerUnit;
        if(r<8||r>(peak?290:110))continue;
        const ahead=(car.x-player.x)*dx+(car.y-player.y)*dy;
        const inbound=(player.x-car.x)*Math.cos(car.heading)+(player.y-car.y)*Math.sin(car.heading)>0;
        const lateral=Math.abs((car.x-player.x)*Math.sin(car.heading)-(car.y-player.y)*Math.cos(car.heading))*metersPerUnit;
        const arterialPenalty=isMajor(edge.way.kind)?0:major?36:150;
        result.push({car,score:peak?Math.abs(r-100)+arterialPenalty+Math.min(lateral,135)+(inbound?0:75):Math.abs(r-22)+(ahead<0?75:0)});
      }
    }
  }
  return result.sort((a,b)=>a.score-b.score).slice(0,peak?360:95).map(item=>item.car);
}
function nearbySidewalks(player,evening=false){ // A22 keep short shopfront walks within the existing sidewalk system
  const paths=evening?eveningPlazaWalks(player):[]; // A23 night: routes through the pedestrian plaza
  for(const index of roadsNear(player.x,player.y,105/metersPerUnit)){ // P2 perf：只看附近路段，順序不變
    const [ax,ay,bx,by,w,edge]=roads[index];
    const length=edge.d*metersPerUnit;
    if(!edge.way.name||edge.way.layer!==0||length<5||Math.hypot((ax+bx)/2-player.x,(ay+by)/2-player.y)>105/metersPerUnit)continue;
    const ux=(bx-ax)/edge.d,uy=(by-ay)/edge.d,heading=Math.atan2(uy,ux);
    const dense=evening&&neonDistrict((ax+bx)/2,(ay+by)/2); // A22 only split paths on commercial blocks
    const sections=Math.max(1,Math.floor(length/(dense?9:16)));
    for(const side of [-1,1])for(let section=0;section<sections;section++){
      const start=(section+.18)/sections,span=.64/sections,phase=((index+section)%23)*1.83;
      const dx=(bx-ax)*span,dy=(by-ay)*span;
      for(const curb of [1.02,.60,1.43]){
        const offset=side*(w*.5+curb/metersPerUnit);
        const x=ax+(bx-ax)*start-uy*offset,y=ay+(by-ay)*start+ux*offset;
        const path={x,y,dx,dy},t=.5+.46*Math.sin(phase);
        const px=x+dx*t,py=y+dy*t,r=Math.hypot(px-player.x,py-player.y)*metersPerUnit;
        if(r<11||r>85||[0,.25,.5,.75,1].some(q=>worldContact(x+dx*q,y+dy*q,.26/metersPerUnit)||
          roadAt(x+dx*q,y+dy*q,-.16/metersPerUnit)))continue;
        const forward=(px-player.x)*Math.cos(player.heading)+(py-player.y)*Math.sin(player.heading);
        paths.push({walker:{x:px,y:py,path,heading,phase,localId:(dense?'evening:':'')+index+':'+side+':'+section, // A22 keep daytime identities stable
          skin:['npc_student','npc_colleague','npc_boss','npc_vendor'][(index+section)%4]},
          priority:Math.abs(r-26)+(forward<0?70:0)});
        break;
      }
    }
  }
  return paths.sort((a,b)=>a.priority-b.priority).map(entry=>entry.walker);
}
// Keep sparse approach descriptions in metre-sized cells. Materialize only an
// admitted approach's scooter rows, including the curbside cross-street wait.
const packCell=96*speedUnits,packGrid=new Map(),signalPacks=new Map();
function registerPack(pack){
  const key=Math.floor(pack.x/packCell)+','+Math.floor(pack.y/packCell);
  if(!packGrid.has(key))packGrid.set(key,[]);
  packGrid.get(key).push(pack);
  if(pack.signal){
    if(!signalPacks.has(pack.signal))signalPacks.set(pack.signal,[]);
    signalPacks.get(pack.signal).push(pack);
  }
}

for(const [index,[,,,,w,e]] of roads.entries()){
  if(e.way.layer!==0||w*metersPerUnit<5.8||e.d*metersPerUnit<14)continue;
  for(const [origin,end,allowed] of [[e.a,e.b,e.forward],[e.b,e.a,e.reverse]]){
    const node=roadNodes[end],start=roadNodes[origin];
    const major=isMajor(e.way.kind,e.way.name);
    if(!allowed||node.around.length<3&&!major)continue;
    const signal=signalForNode.get(end);
    if(!signal&&!major&&e.way.name!=='吳興街')continue;
    const heading=Math.atan2(node.y-start.y,node.x-start.x);
    const cols=(e.forward&&e.reverse?w*.5:w)*metersPerUnit>=3.7?3:2;
    const slots=9+index%7,edge={...e,to:end};
    const guide={node:origin,scooter:true,id:'guide',queueColumn:0};
    driveSegment(guide,edge);
    const stop=stopLine(guide)*metersPerUnit+.20;
    const size=Math.min(slots,cols*Math.ceil((e.d*metersPerUnit-1.1-stop)/2.82));
    if(size<4)continue;
    const middle=Math.floor(size/2),column=middle%cols;
    const lane=trafficLane(start,node,edge,{scooter:true,queueColumn:column*2/(cols-1)-1});
    for(let upstream=0;upstream===0||upstream+24<e.d*metersPerUnit;upstream+=38){
      const back=(stop+upstream+Math.floor(middle/cols)*2.82+column*.16)*speedUnits;
      registerPack({x:node.x+lane.x-Math.cos(heading)*back,y:node.y+lane.y-Math.sin(heading)*back,
        heading,edge,origin,cols,size,stop,upstream,index,signal:upstream===0?signal:null});
    }
  }
}

function packScooter(pack,j,turnPocket=false,openCarriageway=false){
  const {edge,origin,stop,index,heading,upstream}=pack;
  const span=edge.w*metersPerUnit;
  // A free one-way carriageway can take a broad front row. During peak flow
  // leave the adjacent through lane free, and use the compact queue instead.
  const broad=openCarriageway&&!turnPocket&&edge.forward!==edge.reverse&&span>=6.15;
  const cols=broad?Math.min(12,Math.floor(span/.77)):pack.cols,col=j%cols,look=index*17+j;
  const id='q'+index+':'+edge.to+':'+j+(upstream?'@'+upstream:'')+(turnPocket?':turn':'');
  const car={id,node:origin,heading,scooter:true,service:null,speed:0,look,
    color:carColors[look%carColors.length],queueColumn:turnPocket?1:col*2/(cols-1)-1,turnPocket};
  driveSegment(car,edge);
  if(broad){
    const compact=Math.min(1.18,(span-.88)*.43);
    const extra=car.queueColumn*((span-.78)*.5-compact)*speedUnits;
    // Keep the waiting row parallel through the junction. driveSegment chooses
    // normal travelling lanes on the next edge.
    shiftLane(car,-Math.sin(heading)*extra,Math.cos(heading)*extra);
  }
  const back=(turnPocket?stop+j*2.62:stop+upstream+Math.floor(j/cols)*2.82+col*.16)*speedUnits;
  if(back+1.1*speedUnits>=edge.d)return null;
  car.x=car.end.x-Math.cos(heading)*back;
  car.y=car.end.y-Math.sin(heading)*back;
  const stopX=car.end.x-Math.cos(heading)*stop*speedUnits,stopY=car.end.y-Math.sin(heading)*stop*speedUnits;
  if(obstructsEntrance(car.x,car.y,scooterReach)||obstructsEntrance(stopX,stopY,scooterReach))return null;
  return car;
}

function localPacks(player){
  const ux=Math.cos(player.heading),uy=Math.sin(player.heading),ranked=[];
  const cx=Math.floor(player.x/packCell),cy=Math.floor(player.y/packCell);
  for(let ix=cx-3;ix<=cx+3;ix++)for(let iy=cy-3;iy<=cy+3;iy++){
    for(const pack of packGrid.get(ix+','+iy)??[]){
      const ahead=((pack.x-player.x)*ux+(pack.y-player.y)*uy)*metersPerUnit;
      const side=Math.abs((pack.y-player.y)*ux-(pack.x-player.x)*uy)*metersPerUnit;
      if(ahead< -48||ahead>240||side>110)continue;
      ranked.push({pack,score:Math.abs(ahead-16)+side*3+(ahead<8?80:0)+(pack.signal?0:4)});
    }
  }
  return ranked.sort((a,b)=>a.score-b.score||a.pack.index-b.pack.index).map(r=>r.pack);
}
function scooterWindows(car){
  if(!car.entranceWindows){
    // At turns the previous lane ends off the new centreline. Follow the actual trajectory.
    car.entranceWindows=entranceWindows(car,car.end,scooterReach);
  }
  return car.entranceWindows;
}
function clearWalkingPath(walker){
  let start=walker.path,end;
  if(start)end={x:start.x+start.dx,y:start.y+start.dy};
  else if(walker.crossing){
    const {x,y,dx,dy,width,crosswalk}=walker.crossing,side=(width+1.2*speedUnits)/2;
    const cx=x+dx*(crosswalk+1)*speedUnits,cy=y+dy*(crosswalk+1)*speedUnits;
    start={x:cx+dy*side,y:cy-dx*side};end={x:cx-dy*side,y:cy+dx*side};
  }else return true;
  const reach=Math.hypot(walker.r??radius.foot,walker.width??radius.foot);
  return entranceWindows(start,end,reach).length===0;
}
// P2 perf：碰撞查詢只讀 mode/heading/scooter/width/service/ignore，用同一個探針物件代替每次展開整台車（{...car}）。
// hit() 不會留住這個物件，所以重複使用不影響結果。
const probeBody={mode:undefined,heading:0,scooter:undefined,width:undefined,service:undefined,ignore:null};
// 車道上行駛或停等的車（不含停在路邊的車、撞翻的車）：自動前往的機車擠過去時不擋的對象
const laneVehicle=item=>item.kind==='vehicle'&&!item.body?.parked&&item.body?.type!=='parked'&&!item.body?.impact;
function carProbe(car,heading){
  probeBody.mode=car.mode;probeBody.heading=heading;probeBody.scooter=car.scooter;
  probeBody.width=car.width;probeBody.service=car.service;probeBody.ignore=car;
  return probeBody;
}
function advanceCar(car,dt,player,clock,space,passage,flow) {
  // 互卡解套：卡住超過 10 秒（不是在等紅燈）的車，接下來 3.5 秒穿過其他 NPC 車輛（不穿過玩家與固定物），
  // 讓「繞行的機車等待轉的機車、待轉的機車等繞行的機車」這種死結自己解開，不要整排車停在路口好幾分鐘。
  const solid=space; // 判斷能不能繞、能不能超車時要看得到所有車（互卡解套的穿車只用在實際移動）
  if(car.ghostUntil>clock){
    // 2026-11-25 修正：原本只看第一個碰到的東西，第一個是車就整個放行，同一個位置後面的玩家、行人、固定物也一起穿過去
    const real=space,pass=item=>item.kind==='vehicle'&&item.body!==player;
    space={hit:(x,y,rr,b)=>real.hit(x,y,rr,b,pass)};
  }
  // 先決定要不要側移繞過主角（會改 car.dodge），再沿車道線（含側移）算這一幀的行進方向；終點距離 gap 仍以 car.end 計
  const passCap=car.roadKind!=null&&!car.turnStage&&!car.bypass?dodgePlayer(car,player,solid,clock):Infinity;
  const aim=laneAim(car),{x,y}=car.end,heading=Math.atan2(aim.y-car.y,aim.x-car.x);
  const aheadX=player.x-car.x,aheadY=player.y-car.y;
  const ahead=aheadX*Math.cos(heading)+aheadY*Math.sin(heading);
  const across=aheadX*Math.sin(heading)-aheadY*Math.cos(heading);
  // 車讓行人：自動前往的步行段（走到上車點、下車走到門口，flow.walker）主角就在車前面時，車停下來等他走過去。
  // 原本只禮讓阿嬤；一般主角下車後，旁邊同向慢慢開的貨車一路擋在他和門口之間，他沿著車身繞了 8 秒才進門（datalab→studio 27.7 秒）
  const yielding=(player.skin==='grandma'||flow.walker)&&ahead>0&&ahead<124&&Math.abs(across)<37;
  const junction=roadNodes[car.node],gap=Math.hypot(x-car.x,y-car.y);
  const r=colliderRadius(car);
  if(car.roadKind==null){
    // Actor fixtures can supply a fixed heading and destination without a road route.
    const step=Math.min(gap,car.speed*dt);
    const end=sweep(car.x,car.y,car.x+Math.cos(heading)*step,car.y+Math.sin(heading)*step,
      (x,y)=>curbContact(x,y,r,.95*speedUnits,car.heading)||worldContact(x,y,r,.95*speedUnits,car.heading)||space.hit(x,y,r,car));
    car.x=end.x;car.y=end.y;
    return;
  }
  if(car.turnStage){ // A24 keep clearance and occupancy checks on both legs.
    const turn=car.turnStage;
    const len=distance(car,turn.box);
    if(len>.4*speedUnits){
      const step=Math.min(len,3*speedUnits*dt),yaw=Math.atan2(turn.box.y-car.y,turn.box.x-car.x);
      const moved=sweep(car.x,car.y,car.x+Math.cos(yaw)*step,car.y+Math.sin(yaw)*step,
        (x,y)=>worldContact(x,y,r,.37*speedUnits,yaw)||space.hit(x,y,r,car));
      car.heading=yaw;car.speed=dt?distance(car,moved)/dt:0;car.x=moved.x;car.y=moved.y;return;
    }
    if(waitSeconds(turn.j,turn.group,clock,flow.time)>0){car.speed=0;car.redWait=true;return;}
    car.turnStage=null;driveSegment(car,turn.next);car.rejoin=true;return;
  }
  // A25 stall clock: time since the car last made 0.5 m of progress, outside red-light waits.
  // Creeping a few millimetres per frame behind an obstacle still counts as stalled.
  if(dt>0&&(car.redWait||!car.anchor||distance(car,car.anchor)>.5*speedUnits)){
    // P2 perf：每輛車只有自己的 anchor（沒有別處共用），原地更新與換一個新物件結果相同
    if(car.anchor){car.anchor.x=car.x;car.anchor.y=car.y;car.anchor.t=clock;}
    else car.anchor={x:car.x,y:car.y,t:clock};
  }
  const stalled=dt>0?clock-car.anchor.t:0;
  if(stalled>10&&!car.redWait&&!(car.ghostUntil>clock-6))car.ghostUntil=clock+3.5;
  const windows=car.scooter?scooterWindows(car):[];
  let line=stopLine(car);
  for(const span of windows)if(line>=span.far&&line<=span.near)line=span.near+.1*speedUnits;
  const halfWidth=(car.scooter?.37:car.service==='bus'?1.25:car.service?1.02:.95)*speedUnits;
  // A25 inside a junction the lane runs through the wedge between two road rectangles, where a
  // crosswalk landing can sit; vehicles keep to their lane there instead of stopping for it.
  const inJunction=gap<14*speedUnits||distance(car,roadNodes[car.previous]??car)<10*speedUnits;
  const staticHit=(x,y)=>curbContact(x,y,r,halfWidth,car.heading,!inJunction)||worldContact(x,y,r,halfWidth,car.heading); // A24
  // A25 a body already pressed into a kerb corner (after a turn) may drive out of it.
  const embedded=staticHit(car.x,car.y);
  const contact=(x,y)=>(!embedded&&staticHit(x,y))||space.hit(x,y,r,car);
  if(car.bypass){
    const target=car.bypass.target,len=distance(car,target),step=Math.min(len,dt*3.2*speedUnits);
    if(step>0){
      const end=sweep(car.x,car.y,car.x+(target.x-car.x)*step/len,car.y+(target.y-car.y)*step/len,contact);
      if(distance(car,end)>.02){
        car.speed=distance(car,end)/dt;
        car.x=end.x;car.y=end.y;
        if(distance(end,target)<.02){
          const {dx,dy,until}=car.bypass,s=car.laneStart;
          if(until!=null&&s){
            // 雙向道：暫時側移，開過障礙物（until）就回到右側車道（側移量 0 表示已經回到自己車道）
            const len=distance(s,car.end),ux=(car.end.x-s.x)/len,uy=(car.end.y-s.y)/len;
            const offset=-(car.x-s.x)*uy+(car.y-s.y)*ux;
            car.dodge=Math.abs(offset)>.1*speedUnits?{offset,until}:null;
          }else{
            // 單行道：整條車道線平移到繞行的那一條，沿它開到路段終點（下一段路回到一般車道）
            shiftLane(car,dx,dy);car.dodge=null;
          }
          car.entranceWindows=null;car.bypass=null;car.stuck=0;
        }
        return;
      }
      car.bypass=null;
    }else return;
  }
  const green=signalAt(car,junction,flow.time,clock);
  const controlled=green!=null,red=green===false;
  const reservationKey=flow.key(car.node); // A24 one FIFO reservation for the merged flashing junction.
  const major=isMajor(car.roadKind,car.roadName);
  const internal=signalForNode.has(junction.index)&&signalForNode.get(junction.index)===signalForNode.get(car.previous);
  const intersection=junction.around.length>2&&!internal;
  car.redWait=false;
  car.exitBlocked=false;
  car.hold=null; // A25 why the car is holding (diagnostics)
  car.leadBody=null; // 擋住這台車的前車／人（繞行時用它的位置決定要繞多遠）
  let room=Infinity,creep=false,spill=false;
  if(!car.committed&&(controlled||intersection)){
    const remaining=gap-line;
    const decisionDistance=car.speed**2/(2*braking)+Math.max(2*speedUnits,car.speed*.12);
    if(red)room=Math.max(0,remaining);
    if(remaining<decisionDistance){
      room=Math.max(0,remaining);
      car.queuedAt??=clock;
      const queued=flow.queues.get(reservationKey);
      const active=flow.crossing.get(reservationKey);
      const next=car.nextEdge??=nextTrafficEdge(car,junction);
      let exit=false;
      if(next){
        const dest=roadNodes[next.to],lane=trafficLane(junction,dest,next,car);
        const h=Math.atan2(dest.y-junction.y,dest.x-junction.x);
        const probe=Math.min(next.d*.7,8*speedUnits);
        const occupied=space.hit(junction.x+lane.x+Math.cos(h)*probe,junction.y+lane.y+Math.sin(h)*probe,r+speedUnits,carProbe(car,h));
        exit=!occupied||occupied.kind==='vehicle'&&!occupied.body.impact&&occupied.body.speed>3*speedUnits&&
          Math.abs(angleDiff(occupied.body.heading,h))<.3;
        // A25 two queues waiting on each other's exit: after 2.5 s creep in; the physical sweep still guards contact.
        // (Also when the exit probe only touches a parked car, a person or a fixture beside the lane.)
        if(!exit&&stalled>=2.5&&!occupied?.body?.redWait){exit=true;creep=true;}
        // A queue held by the next red light that reaches back into this junction: a red-light wait too.
        if(!exit&&occupied?.body?.redWait)spill=true;
      }
      car.exitBlocked=!exit;
      const compatible=!active||Math.abs(angleDiff(active.approach,car.approach))<.32&&active.next===next?.to;
      const first=!queued||queued===car||Math.abs(angleDiff(queued.approach,car.approach))<.32||
        !controlled&&major&&!isMajor(queued.roadKind,queued.roadName)&&clock-queued.queuedAt<2.5;
      // A25 a reservation held by a car that is itself blocked must not lock the junction:
      // after a short, per-car staggered wait the physical sweep alone decides.
      const patient=(car.reserveWait??0)>2+(Math.abs(Math.round(car.look??0))%5)*.12;
      if(!red&&exit&&!(compatible&&first))car.reserveWait=(car.reserveWait??0)+dt;else car.reserveWait=0;
      if(!red&&exit&&(compatible&&first||patient)){
        room=Infinity;
        if(remaining<=speedUnits){
          car.committed=true;
          flow.crossing.set(reservationKey,{approach:car.approach,next:next.to});
        }
      }
      car.redWait=red&&remaining<2*speedUnits||spill&&room!==Infinity;
      if(room!==Infinity)car.hold=red?'red':!exit?'exit':!compatible?'reserve-active':!first?'reserve-queue':'approach';
    }
  }
  // close：主角身邊 29 公尺內（原本的範圍），在主角路線上的車會往旁邊讓。
  // near：再加上主角接下來約 2 秒會騎到的路段（passage 的範圍框）——還沒進到那條路線上的車先在外面等主角過去，見 update() 的 passage
  const close=passage&&Math.hypot(car.x-passage.x,car.y-passage.y)<280;
  const near=close||passage&&car.x>passage.x0&&car.x<passage.x1&&car.y>passage.y0&&car.y<passage.y1;
  const inPassage=near&&(car===passage.blocker||corridorDistance(car,passage)<3.2/metersPerUnit);
  if(car.yieldMove&&car.yieldMove.until<=clock)car.yieldMove=null;
  if(car.yieldMove&&car.yieldMove.until>clock&&close){
    const clear=corridorDistance(car,passage);
    if(clear>=3.4/metersPerUnit)return;
    const step=dt*27,move=car.yieldMove;
    const x=car.x+step*move.dx,y=car.y+step*move.dy;
    if(!blocked(x,y,16)&&!contact(x,y)){
      car.x=x;car.y=y;
      return;
    }
    car.yieldMove=null;
  }
  // Cars already occupying the player corridor keep advancing. Cars outside
  // it yield before entering, which stops new traffic from filling the gap.
  const priorHeading=car.heading;
  const ux=Math.cos(heading),uy=Math.sin(heading);
  // An elongated probe finds physical headway, including obstacles feeding in from A14.
  const look=Math.min(gap+2*speedUnits,(2.2*speedUnits)+car.speed*.65+car.speed**2/(2*braking));
  // Before entering a keep-clear area, look for a queue all the way to its exit.
  const reservation=windows.findLast(span=>gap>=span.near&&gap-span.near<look);
  const hitAhead=length=>space.hit(car.x+ux*length/2,car.y+uy*length/2,r+length/2,carProbe(car,heading));
  let holdingEntrance=false;
  if(reservation){
    const clearance=gap-reservation.far+2*r+speedUnits;
    // Check the entire swept lane, including static world geometry and the exit pocket.
    if(hitAhead(clearance)||worldContact(car.x+ux*clearance/2,car.y+uy*clearance/2,r+clearance/2,halfWidth,heading)){
      holdingEntrance=true;
      room=Math.min(room,Math.max(0,gap-reservation.near));
    }
  }
  let leadSpeed=0;
  if(look>0){
    let lead=hitAhead(look);
    // A25 a look-ahead probe that only overlaps another stalled car (head-on in a narrow street, or
    // two turning cars in each other's path) must not hold both forever: creep while the body is clear.
    if(lead&&stalled>=2&&lead.kind==='vehicle'&&!lead.body.redWait&&!lead.body.impact&&
      (lead.body.anchor?clock-lead.body.anchor.t>=1.5:true)&&!hitAhead(Math.min(look,.6*speedUnits))){lead=null;creep=true;}
    if(lead){
      let low=0,high=look;
      for(let i=0;i<4;i++){
        const mid=(low+high)/2;
        if(hitAhead(mid))high=mid;else low=mid;
      }
      if(lead.kind==='vehicle'&&Math.abs(angleDiff(heading,lead.body.heading))<.32){
        leadSpeed=lead.body.speed;
        car.redWait||=lead.body.redWait;
      }else if(lead.kind==='player'&&Math.abs(angleDiff(heading,lead.body.heading))<.32){
        // 主角騎車／開車在前面同向前進：跟著主角的速度，不要當成停著的障礙一下急停一下起步
        leadSpeed=lead.body.speed??0;
      }
      // Match the moving leader instead of braking as though it were stationary.
      const spacing=low-(.65*speedUnits+car.speed*.18);
      const safeSpeed=Math.sqrt(Math.max(0,leadSpeed**2+2*braking*spacing));
      leadSpeed=Math.min(leadSpeed,safeSpeed);
      room=Math.min(room,Math.max(0,low-.42*speedUnits));
      if(holdingEntrance)leadSpeed=0;
      if(room<.5*speedUnits){car.hold='lead:'+lead.kind+(lead.body?.id!=null?':'+lead.body.id:'');car.leadBody=lead.body;}
      // 機車被停著的前車擋住：往旁邊有空就慢慢挪約 1.1 公尺（跟真實機車一樣鑽到旁邊排），停紅燈時並排成好幾排。
      // 只在停下來時挪，轉彎路徑不變；路緣與車輛用同一個碰撞檢查，不會挪上人行道。
      // 雙向道只往右（路緣側）挪，不往中線、對向車道挪。單行道沒有對向車，維持原本往左挪（實測往右挪會讓幹道車速掉到 A15 下限以下）。
      if(car.scooter&&dt>0&&lead.kind==='vehicle'&&room<.5*speedUnits&&(lead.body.speed??0)<.3*speedUnits){
        // 挪位一律用嚴格的路緣檢查，並多留 0.6 公尺（路口附近一般行駛會放寬路緣，挪位不放寬）
        // 車身也要整個留在路面上（沒有人行道路緣的巷子，靠路緣側挪會挪出路面）
        const sideHit=(x,y)=>!roadAt(x,y,halfWidth)||curbContact(x,y,r+.6*speedUnits,halfWidth+.6*speedUnits,car.heading,true)||worldContact(x,y,r,halfWidth,car.heading)||space.hit(x,y,r,car);
        // (nx,ny) 是車頭方向的右側法向量（與 navigation.rightLane 相同）：side 1 往右、-1 往左。
        // 2026-11-25 修正：原本一律用 -1（註解寫往右，實際是往左），雙向道上會把機車挪到中線、對向車道
        const nx=-Math.sin(car.heading),ny=Math.cos(car.heading),fx=Math.cos(car.heading)*.9*speedUnits,fy=Math.sin(car.heading)*.9*speedUnits;
        if(car.filter==null){
          car.filter=false;
          for(const side of [car.roadEdge?.forward&&car.roadEdge?.reverse?1:-1]){
            const tx=car.x+nx*side*1.1*speedUnits,ty=car.y+ny*side*1.1*speedUnits;
            if(!sideHit(tx,ty)&&!sideHit(tx+fx,ty+fy)){car.filter={side,left:1.1*speedUnits};break;}
          }
        }
        if(car.filter&&car.filter.left>0){
          // 起步後：雙向道由 laneAim 帶回車道，單行道照舊朝路段終點斜斜併回
          const d=Math.min(car.filter.left,1.2*speedUnits*dt),tx=car.x+nx*car.filter.side*d,ty=car.y+ny*car.filter.side*d;
          if(!sideHit(tx,ty)){car.x=tx;car.y=ty;car.filter.left-=d;}else car.filter.left=0;
        }
        // 雙向道（第二輪 2026-11-25）：挪到旁邊之後就沿挪過去的那一條等、起步，開過前車才由 laneAim 帶回車道。
        // 原本 laneAim 一直瞄準車道線，停著的機車在原地把車頭轉向車道線（斜 20 度以上），前車探測就不把前車當成同向排隊的車，
        // 停等紅燈也一直累積「卡住」時間，1.5 秒後從排隊的位置直接開始下一段路（莊敬路上會在路中間迴轉，橫在對向車道 3.7 秒）
        const s=car.laneStart;
        if(car.filter&&s&&car.roadEdge?.forward&&car.roadEdge?.reverse){
          const len=distance(s,car.end),lx=(car.end.x-s.x)/len,ly=(car.end.y-s.y)/len,lb=lead.body;
          car.dodge={offset:-(car.x-s.x)*ly+(car.y-s.y)*lx,until:(lb.x-s.x)*lx+(lb.y-s.y)*ly+colliderRadius(lb)+r+speedUnits};
        }
      }
    }
  }
  const next=car.nextEdge??=nextTrafficEdge(car,junction)??false;
  const turn=next?Math.abs(angleDiff(Math.atan2(roadNodes[next.to].y-junction.y,roadNodes[next.to].x-junction.x),car.approach)):Math.PI;
  const cornerPace=(next?(turn<1.1?11:5):0)*speedUnits;
  const cornerSpeed=turn>.55&&gap<20*speedUnits?Math.sqrt(cornerPace**2+2*braking*gap):Infinity;
  if(!next&&gap<.35*speedUnits){
    car.terminal=true;car.speed=0;
    return;
  }
  const flashing=controlled&&(flow.time>=23||flow.time<6)&&gap<30*speedUnits; // A24
  const target=Math.min(car.cruise,flashing?6*speedUnits:Infinity,creep?2.2*speedUnits:Infinity,cornerSpeed,passCap,Math.sqrt(leadSpeed**2+2*braking*room))*
    (yielding?clamp((ahead-34)/90,0,1):1);
  const acceleration=(!major?(car.scooter?3.6:2.5):
    car.roadName==='松仁路'?(car.scooter?8.6:7.15):(car.scooter?8:6.6))*speedUnits;
  car.speed+=clamp(target-car.speed,-braking*dt,acceleration*dt);
  // A24 short OSM segments can put a painted stop line on the preceding edge.
  if(!car.committed&&room>0){
    const guard=gateAhead(car,ux,uy,Math.min(30,car.speed*dt*metersPerUnit+2),colliderRadius(car)*metersPerUnit);
    if(guard){
      const phase=signalState(guard.j,clock,flow.time)[guard.a.groupName];
      const extra=car.scooter?guard.a.stop-guard.a.box:0;
      if(phase==='red'||phase==='yellow'&&guard.distance*speedUnits>=car.speed**2/(2*braking)){
        room=Math.min(room,(guard.distance+extra)*speedUnits);
        car.redWait=room<2*speedUnits;
      }
    }
  }
  const step=Math.min(gap,room,car.speed*dt);
  car.heading=priorHeading+clamp(angleDiff(heading,priorHeading),-dt*2.6,dt*2.6);
  if(close&&inPassage&&passage.priority&&passage.blocker===car&&!car.yieldMove){
    car.heading=priorHeading;
    const base=corridorDistance(car,passage);
    let action=null,high=0;
    for(const offset of [Math.PI/2,-Math.PI/2,Math.PI*.32,-Math.PI*.32,Math.PI,0]){
      const angle=priorHeading+offset,dx=Math.cos(angle),dy=Math.sin(angle);
      const target={x:car.x+dx*34,y:car.y+dy*34};
      const end=sweep(car.x,car.y,target.x,target.y,(x,y)=>blocked(x,y,16)||contact(x,y));
      const gap=corridorDistance(end,passage)-base;
      if(gap>high&&distance(car,end)>10){high=gap;action={dx,dy,until:clock+3.1};}
    }
    if(action){car.yieldMove=action;return;}
    car.heading=priorHeading+clamp(angleDiff(heading,priorHeading),-dt*2.6,dt*2.6);
  }
  if(close&&inPassage&&passage.priority){
      const clearance=corridorDistance(car,passage);
      const ux=Math.cos(priorHeading),uy=Math.sin(priorHeading),step=dt*32;
      for(const [dx,dy] of [[-uy,ux],[uy,-ux],[-ux,-uy],[ux,uy]]){
        const ex=car.x+dx*step,ey=car.y+dy*step;
        const away=(ex-car.x)*(car.x-passage.x)+(ey-car.y)*(car.y-passage.y);
        if(!blocked(ex,ey,16)&&!contact(ex,ey)&&
          (corridorDistance({x:ex,y:ey},passage)>clearance+.005||away>.04)){
          car.heading=priorHeading;car.x=ex;car.y=ey;car.yieldMove={dx,dy,until:clock+3.1};return;
        }
      }
    }
  let blockedBy=null; // A25 what stopped this step: a vehicle, a person, a fixture, a kerb or the player corridor
  const moved=step>0?sweep(car.x,car.y,car.x+ux*step,car.y+uy*step,(x,y)=>{
    if(near&&!inPassage&&corridorDistance({x,y},passage)<3*speedUnits){blockedBy={kind:'corridor'};return true;}
    if(!embedded){const s=staticHit(x,y);if(s){blockedBy={kind:s===true?'curb':s};return true;}}
    const hit=space.hit(x,y,r,car);
    if(hit){blockedBy={kind:hit.kind,body:hit.body};return true;}
    return false;
  }):car;
  car.blockedBy=blockedBy;
  const progress=distance(car,moved);
  // 剛起步、只是速度還小的一步照走（第三輪 2026-11-25）：原本一步不到 0.02（約 2 毫米）就當成沒動、速度歸零。
  // 從停止起步時第一步是 加速度×dt²，每秒 60 幀時只有 0.7～1.8 毫米，速度每幀都被歸零、起步不了，
  // 要等卡住 3 秒倒車脫困（倒車把速度設成 1.3 m/s）才開走：綠燈、前車開走後，停著的車中位數 1.8 秒、最久 3.8 秒才走
  // （每秒 20 幀的無頭測試一步有 6 毫米以上，量不到）。被擋住、或被前方距離 room 限住的小步照舊當成沒動
  const accelerating=!blockedBy&&step>0&&step===car.speed*dt;
  if(progress>.02||accelerating){
    car.x=moved.x;car.y=moved.y;
    if(progress<step-.02||step===room)car.speed=progress/dt;
    car.stuck=stalled;
    if(stalled<1.5){car.replanned=false;car.reversed=0;}
    if(gap-progress<.02&&next){
      const reservation=car.committed?{node:car.node,approach:car.approach,next:next.to}:null;
      car.signal=Math.abs(turn)>.32&&Math.abs(turn)<2.75?
        Math.sign(angleDiff(Math.atan2(roadNodes[next.to].y-junction.y,roadNodes[next.to].x-junction.x),heading)):0;
      car.signalUntil=clock+1.15;
      const j=crossingForNode.get(car.node),a=car.turnEntry;
      const exit=roadNodes[next.to];
      const left=a&&((exit.x-junction.x)*a.dy-(exit.y-junction.y)*a.dx)<-.45*next.d;
      if(car.scooter&&j?.twoStage&&a?.turnBox&&left&&crossingForNode.get(next.to)!==j){
        car.turnStage={j,group:!a.group,next,box:{x:a.turnBox.x*speedUnits,y:a.turnBox.y*speedUnits}};
        car.committed=false;car.leaving=null;car.speed=0;
      }else driveSegment(car,next);
      if(reservation&&!car.turnStage)car.leaving=reservation;
      return;
    }
    if(stalled<1.5||holdingEntrance||car.redWait)return;
  }else{
    car.heading=priorHeading;
    if(dt===0)return;
    car.speed=0;
    car.stuck=car.redWait?0:stalled;
  }
  // A25 try a lateral bypass after 1.5 s. 雙向道上被建築角、路緣、固定物擋住（等也不會讓開）：0.3 秒就試著從旁邊繞
  const staticBlock=car.blockedBy&&car.blockedBy.kind!=='corridor'&&(car.blockedBy.kind==='static'||!car.blockedBy.body);
  if(holdingEntrance||car.stuck<(staticBlock&&car.roadEdge?.forward&&car.roadEdge?.reverse?.3:1.5))return;
  // A25 a kerb corner or a parked body right at the end of the lane: start the next segment
  // from here (the turn begins a little early) instead of waiting for the exact lane end.
  if(next&&!car.turnStage&&gap<4.5*speedUnits&&!(red&&gap>line)){
    const reservation=car.committed?{node:car.node,approach:car.approach,next:next.to}:null;
    driveSegment(car,next);
    if(reservation)car.leaving=reservation;
    car.anchor={x:car.x,y:car.y,t:clock-1};
    return;
  }

  // Move laterally to a clear strip and keep that strip until the next road edge.
  // (sideX,sideY) 是行進方向的右側法向量（offset 正值往右）。原本一律先試 -2.15（左側），而且繞過之後整段路（最長上百公尺）
  // 都留在那一條，雙向道就一路開在對向車道（逆向）。現在單行道照舊（先左後右，沿繞行的那一條開到路段終點）；
  // 雙向道（2026-11-25）先試回自己車道、再試右側（路緣側），最後左側由小到大試 0.6、1.1、2.15 公尺，改成暫時側移（car.dodge），
  // 開過擋路的車（或路邊凸出的建築角，約 8 公尺）就由 laneAim 帶回自己的右側車道。
  // 雙向道繞行前先看整段繞行路線沒有對向來車或其他車、障礙物後面的車道也有空位可以切回來（跟真的超車一樣），
  // 前面是一整排車就不繞（不會借對向車道超一整排車，也不會卡在中線上）。
  const sideX=-Math.sin(car.approach),sideY=Math.cos(car.approach);
  if(car.dodge&&car.stuck>=1.5)car.dodge=null; // 側移中又卡住：放棄側移，回自己車道
  if(gap>line+5*speedUnits&&!car.bypass){
    const twoWay=car.roadEdge?.forward&&car.roadEdge?.reverse,s=car.laneStart;
    const body=car.blockedBy?.body??car.leadBody??(car.yieldPlayer?player:null);
    // 擋路的是正在排隊的 NPC 車（等紅燈、等路口、跟著它前面的車），或剛停下來不到 4 秒（它自己會繞開或開走）：
    // 雙向道不借對向車道超車，只試右側。路邊停的車、人、主角、真的卡死的車才從左側繞
    const queue=body?.roadKind!==undefined&&!body.parked&&(body.redWait||body.hold!=null||clock-(body.anchor?.t??clock)<4);
    let until=null,ux=0,uy=0,along=0;
    if(twoWay&&s){
      const len=distance(s,car.end);
      ux=(car.end.x-s.x)/len;uy=(car.end.y-s.y)/len;along=(car.x-s.x)*ux+(car.y-s.y)*uy;
      until=along+r+8*speedUnits;
      if(body?.x!=null)until=Math.max(until,(body.x-s.x)*ux+(body.y-s.y)*uy+(body.r??colliderRadius(body))+r+1.5*speedUnits);
      else if(staticBlock){
        // 擋路的是建築角、路緣等固定物（第二輪 2026-11-25）：沿車道線往前找它在哪裡結束，車身開過去再 1 公尺就切回車道。
        // 原本一律側移 8 公尺，固定物離路段終點不到 8 公尺時就一路保留到路口（莊敬路239巷：建築角在 39 公尺路段的 25.6 公尺處，
        // 每台車騎在中線上 3～5 秒）
        const lineHit=(x,y)=>curbContact(x,y,r,halfWidth,car.approach,!inJunction)||worldContact(x,y,r,halfWidth,car.approach);
        let inside=false;
        for(let d=.5*speedUnits;d<=12*speedUnits;d+=.5*speedUnits){ // 只在卡住、要繞行的那幾幀檢查
          if(lineHit(s.x+ux*(along+d),s.y+uy*(along+d)))inside=true;
          else if(inside){until=along+d+speedUnits;break;}
        }
      }
      // 切回來的位置（自己車道上、障礙物後面）要是空的；障礙物就在路段尾端時，側移一路保留到路口（laneAim 接近終點會收回）
      const mx=s.x+ux*(until+r),my=s.y+uy*(until+r);
      if(until+r>=len-speedUnits)until=len;
      else if(staticHit(mx,my)||solid.hit(mx,my,r,carProbe(car,car.approach)))until=false;
    }
    // 雙向道的側移量以自己的車道線為準（轉彎出口、閃避中還沒回到車道時，先試直接回車道 0），單行道以目前位置為準
    const lane=until!=null?-(car.x-s.x)*uy+(car.y-s.y)*ux:0;
    // 擋路的是主角：先試依主角車身算出、剛好繞得過的左右側移量（公尺，相對車道線）
    let exact=[];
    if(body===player&&until){
      const [,pWide]=playerHalf(player,car.approach),pLat=-(player.x-s.x)*uy+(player.y-s.y)*ux;
      const need=pWide+halfWidth+(car.scooter?.45:.6)*speedUnits;
      exact=[pLat+need,pLat-need].sort((a,b)=>Math.abs(a)-Math.abs(b)).map(v=>v/speedUnits);
    }
    const offsets=until==null?[-2.15,2.15]:[...(Math.abs(lane)>.3*speedUnits?[0]:[]),...exact,2.15,...(queue?[]:[-.6,-1.1,-2.15])];
    // 前方 4 公尺的檢查用這段路的方向擺車身（停住的車 car.heading 還是上一段路的方向，轉彎後卡住時會斜斜地掃到旁邊的人車）
    const leaving=item=>item.kind==='vehicle'&&item.body.speed>2*speedUnits&&Math.cos(item.body.heading-car.approach)>.7;
    const aheadHit=(x,y)=>!embedded&&(curbContact(x,y,r,halfWidth,car.approach,!inJunction)||worldContact(x,y,r,halfWidth,car.approach))||
      space.hit(x,y,r,carProbe(car,car.approach));
    if(until!==false)for(const offset of offsets){
      const dx=sideX*(offset*speedUnits-lane),dy=sideY*(offset*speedUnits-lane);
      if(Math.hypot(dx,dy)<.1*speedUnits)continue; // 已經在這個位置（例如剛好就是避開主角的位置）：不是繞行
      const target={x:car.x+dx,y:car.y+dy};
      const ahead={x:target.x+Math.cos(car.approach)*4*speedUnits,y:target.y+Math.sin(car.approach)*4*speedUnits};
      if(car.scooter&&obstructsEntrance(target.x,target.y,scooterReach))continue;
      if(!roadAt(target.x,target.y,-halfWidth)||!roadAt(ahead.x,ahead.y,-halfWidth)||aheadHit(ahead.x,ahead.y))continue;
      if(until!=null){
        // 整段繞行路線（側移後的那一條，到 until 再往前 15 公尺，留給對向來車的距離）不能有車、人。
        // 前面同向開走的車（2 m/s 以上）不算（第二輪：巷子裡同一隊的機車先繞過建築角開走了，後面的汽車就找不到小的側移量，
        // 只能整台橫移 2.15 公尺騎在中線上）
        const reach=until-along+15*speedUnits;
        if(solid.hit(target.x+ux*reach/2,target.y+uy*reach/2,reach/2+r,carProbe(car,car.approach),leaving))continue;
      }
      const shift=sweep(car.x,car.y,target.x,target.y,(x,y)=>contact(x,y));
      if(distance(shift,target)>.02)continue;
      car.bypass={target,dx,dy,until};
      return;
    }
  }
  if(car.stuck<3)return; // A25 back up and re-plan from 3 s
  if(!car.replanned){car.replanned=true;car.nextEdge=null;}
  // A short reverse gives a car pinned against a corner space to turn again.
  const backX=car.x-Math.cos(car.heading)*dt*1.3*speedUnits;
  const backY=car.y-Math.sin(car.heading)*dt*1.3*speedUnits;
  if(car.scooter&&obstructsEntrance(backX,backY,scooterReach))return;
  if(!roadAt(backX,backY,-halfWidth)||contact(backX,backY)||car.reversed>=2.2*speedUnits)return;
  // 倒車不能更靠近擋住自己的車：路口兩車互卡時，倒車只會讓車頭朝外的那台退開（轉彎後車身還朝原方向的車倒退，會退進對向車的路線）
  const blocker=car.leadBody??car.blockedBy?.body;
  if(blocker?.x!=null&&distance({x:backX,y:backY},blocker)<distance(car,blocker))return;
  car.reversed=(car.reversed??0)+Math.hypot(backX-car.x,backY-car.y);
  car.x=backX;car.y=backY;
  car.speed=1.3*speedUnits;
}

export function createSimulation(canvas,draw,minimapCanvas,options={}) {
  const home=byId.get('home');
  const facing=id=>(byId.get(id)?.viewHeading??Math.PI/2)+Math.PI;
  const player={x:home.x,y:home.y,heading:facing('home'),speed:0,mode:'foot',skin:'ae',locationId:null};
  const camera={x:home.x,y:home.y-22,zoom:1};
  const pool=buildTraffic();
  let packClock=0,primedPacks=false;
  const space=occupancy(),staticSpace=occupancy(),doorSpace=occupancy(),obstacleSpace=occupancy();
  const trafficSpace={hit(x,y,r,body,pass){return space.hit(x,y,r,body,pass)??staticSpace.hit(x,y,r,body,pass)??doorSpace.hit(x,y,r,body,pass);}};
  let hasTrafficObstacles=false;
  const npcTrafficSpace={hit(x,y,r,body,pass){return trafficSpace.hit(x,y,r,body,pass)??(hasTrafficObstacles?obstacleSpace.hit(x,y,r,body,pass):null);}};
  const fixtures=fixtureColliders();
  const eveningFixtures=fixtures.concat(marketColliders); // A23 night: physics and the camera read the same bodies.
  const doorLeaves=[-1,1].map(side=>({side,r:officeDoor.halfLeaf/metersPerUnit,
    width:.065/metersPerUnit,heading:officeDoor.heading,type:'officeDoor'}));
  const shopLeaves=[-1,1].map(side=>({side,r:shop.opening/(4*metersPerUnit), // A27
    width:.065/metersPerUnit,heading:shop.site.viewHeading-Math.PI/2,type:'shopDoor'}));
  let officeParking=false;
  let manualAvoidHeading=null,movedForward=0; // A25 last manual frame's actual forward speed
  let carWalk=false; // A26 require an entrance arrival after parking the car.
  let finalWalk=null,finalWalkSince=0,approachingEntrance=false; // A24 last metres of automatic navigation
  let doorstep=null; // A27 current intermediate goal outside the sliding doors
  let staticRegistry;
  // A14 impact
  const featured=createFeaturedTraffic(); // A22 curb cars share A14 occupancy.
  const impact=createImpact({avoidContact:(x,y,a,b,h)=>curbContact(x,y,a,b,h)||worldContact(x,y,a,b,h)}),parkedColliders=new Map(); // A25

  const params=new URLSearchParams(canvas.ownerDocument.defaultView?.location.search);
  const auditEnabled=params.has('collisionAudit'),rideDebug=auditEnabled||params.has('rideDebug');
  const noAccel=params.has('noAccel'); // 只供量測比較：關掉自動前往的加減速
  const audit={visibleDiscontinuities:0,visibleBirths:0,visibleRemovals:0,visibleJumps:0,frames:0,playerVehicle:0,playerPerson:0,playerStatic:0,carCar:0,personVehicle:0,camera:0,hiddenCars:0,hiddenPeople:0,blockedAutoFrames:0};
  const people=[];
  let streetTraffic=[],peakSeedOrigin=null,peakSeeds=[],nextTrafficRefresh=0,nextPedestrianRefresh=0;
  const presentCars=new Set(),pendingWalkers=[],crossingPaths=new Map(); // A24
  let previousView=new Map(),previousRoster=new Set(),previousAuditRevision=-1,priming=false;
  let trafficConfigured=false,trafficTarget=0,spawnCursor=0,waiting=0,nextReroute=0,nextNetworkReplan=0,rideWait=0;
  let paceNow=0; // 自動前往的實際速度：起步、紅燈後、轉彎後漸進加速，轉彎前先減速
  let bypassFrom=null,bounces=0; // 繞行來回彈跳偵測
  const congestion=[];
  let followedCar=null,followedSince=0,lastLeadContact=-Infinity;
  const followingDelay=()=>state.clock-lastLeadContact<.8?state.clock-followedSince:0;
  for(const [i,[ax,ay,bx,by,w,{way,d}]] of roads.entries()){
    if(i%9!==0||d*metersPerUnit<12||(!way.name&&way.kind!=='pedestrian'))continue;
    const ux=(bx-ax)/d,uy=(by-ay)/d;
    const side=(i%2?-1:1)*(w*.5+.78/metersPerUnit);
    const x=ax+(bx-ax)*.23-uy*side,y=ay+(by-ay)*.23+ux*side;
    const dx=(bx-ax)*.54,dy=(by-ay)*.54;
    if([0,.25,.5,.75,1].some(t=>inBuilding(x+dx*t,y+dy*t)||roadAt(x+dx*t,y+dy*t,.30/metersPerUnit)))continue;
    people.push({x,y,dx,dy});
  }
  const keys=new Set();
  const listeners=new Map();
  const reached=new Map();
  const joy={x:0,y:0};
  const state={featuredParked:featured.parked,player,camera,joy,staticColliders:fixtures,npcs:[],markers:[],speech:new Map(),cars:[],walkers:[],target:null,
    officeDoorProgress:0,shopDoorProgress:0,time:17.35,viewRevision:0,weather:'clear',filter:'none',clock:0,shake:0,touch:matchMedia('(pointer: coarse)').matches,largeMap:false};
  state.impact=impact; // A14 impact
  let enabled=true,paused=false,running=false,frame=0,last=null,crashCooldown=0;
  let vehicleHits=[],dodgeUntil=0; // 10 秒內撞車兩次：自動閃開並短暫穿過車流
  let joystick=null,waypoint=null,density=.55,velocityX=0,velocityY=0,flight=null;
  let teslaHop=null,teslaBody=player,teslaCollider=null; // A26 release the flight body before remounting.
  let hopFail=null,nextFlyHint=0; // 飛不過去的原因（'boundary' 地圖邊界、'tall' 建築太高、'landing' 沒有降落點）與提示的間隔
  let escapeAfter=0,rideAnchor=null,rideStarted=0;
  let route=null,cruise=0,rideRemaining=0,detour=null,blocker=null,manualUntil=0,inputMode='keyboard',context={action:null,targetId:null,targetName:null},resizer=null;
  function setInputMode(mode) {
    if(inputMode===mode) return;
    inputMode=mode;
    emit('input:mode',{mode});
  }
  function clearPose(x,y,mode,heading){
    if(mode==='car')return !(route&&narrowLane(x,y))&&!carTerrain(x,y,heading)&&!trafficSpace.hit(x,y,carLength,{width:carWidth,heading,ignore:player}); // A26
    const r=mode==='scooter'?radius.rider:radius.foot;
    const pose={mode,heading,ignore:player};
    if(mode==='scooter'&&curbContact(x,y,r,.37*speedUnits,heading))return false; // A24
    return !worldContact(x,y,r,mode==='scooter'?.37/metersPerUnit:r,mode==='scooter'?heading:0)&&
      !trafficSpace.hit(x,y,r,pose)&&
      (staticRegistry===state.staticColliders||!state.staticColliders?.some(prop=>
        distance(prop,{x,y})<Math.min(prop.r,prop.width??prop.r)+r));
  }
  function legalNear(point,mode,heading,onRoad=false,limit=360){
    const legal=(x,y)=>clearPose(x,y,mode,heading)&&(!onRoad||roadAt(x,y));
    if(legal(point.x,point.y))return {x:point.x,y:point.y};
    for(let step=3;step<=limit;step+=3)for(let i=0;i<24;i++){
      const angle=i*Math.PI/12,x=point.x+step*Math.cos(angle),y=point.y+step*Math.sin(angle);
      if(legal(x,y))return {x,y};
    }
    return null;
  }
  // 自動前往的步行段（走到上車點、下車走到門口）：先規劃一條繞開建築與固定物的路（navigation.js walkRoute）再沿路走。
  // 只看固定障礙（車流、行人會走開，真的擋住時 footDetour 另外繞）。規劃時身體放大 1.6 倍（多留約 17 公分）：
  // 路徑貼著牆角時，走的人只要偏一點就會被牆角卡住；窄到放大後過不去的地方再用 1.15 倍找一次
  const footPose={mode:'foot',heading:0};
  const footSolid=scale=>{const r=radius.foot*scale;return (x,y)=>Boolean(worldContact(x,y,r)||staticSpace.hit(x,y,r,footPose));};
  const footWide=footSolid(1.6),footTight=footSolid(1.15);
  const footPath=(from,to)=>walkRoute(from,to,footWide)??walkRoute(from,to,footTight);
  const footLengths=new Map(); // 步行段實際要走多遠（單位）；走不到是 Infinity
  let footRegistry=null;
  function footReach(from,to){
    if(footRegistry!==state.staticColliders){footRegistry=state.staticColliders;footLengths.clear();} // 固定物清單換了（街景載入）：量過的距離作廢
    const key=[from.x,from.y,to.x,to.y].map(v=>Math.round(v/4)).join(',');
    let length=footLengths.get(key);
    if(length===undefined){
      const path=footPath(from,to);
      length=path?rideLength(from,path):Infinity;
      if(footLengths.size>400)footLengths.clear();
      footLengths.set(key,length);
    }
    return length;
  }
  const footLength=(from,to)=>{const length=footReach(from,to);return Number.isFinite(length)?length:distance(from,to);}; // 估時用：走不到就當直線
  // 汽車挑上車點、停車點時量實際步行距離（drive-car.mjs carRoute）：上車是從人走到車道，下車是從停車點走到門口
  const carWalks={
    board:(from,mount)=>footReach(from,mount),
    arrive:(stop,site)=>{const venue=venues.get(site.id);return footReach(stop,venue?venuePoint(venue,0,-1.05):entrances.get(site.id)??site);},
  };
  // 走到一半被人、車擋住：連同眼前的人車一起避開，重新找一條到 to 的路；找不到回傳 null（原地等對方走開）
  function footDetour(to){
    const pose={mode:'foot',heading:0,ignore:player};
    const solid=scale=>{const r=radius.foot*scale;return (x,y)=>Boolean(worldContact(x,y,r)||trafficSpace.hit(x,y,r,pose));};
    if(!clearPose(to.x,to.y,'foot',0))return null;
    const options={margin:30*speedUnits,limit:6000};
    return walkRoute(player,to,solid(1.6),options)??walkRoute(player,to,solid(1.15),options);
  }
  const teslaLength=2.4*speedUnits,teslaWidth=1.06*speedUnits;
  function teslaContact(x,y,heading){
    const pose={width:teslaWidth,heading,ignore:teslaBody};
    return curbContact(x,y,teslaLength,teslaWidth,heading)||worldContact(x,y,teslaLength,teslaWidth,heading)||trafficSpace.hit(x,y,teslaLength,pose);
  }
  function incidentGuard(body,heading=body.heading){
    const fx=Math.cos(heading),fy=Math.sin(heading);
    const edge=body.roadEdge;
    const street=edge?[roadNodes[edge.a].x,roadNodes[edge.a].y,roadNodes[edge.b].x,roadNodes[edge.b].y,edge.w,edge]:
      roadOptions(body.x,body.y,4).find(({r,d})=>d<r[4]*.5&&
        Math.abs((r[2]-r[0])*fx+(r[3]-r[1])*fy)>r[5].d*.88)?.r;
    if(!street)return ()=>false;
    const [ax,ay,bx,by,w,e]=street;
    const positive=(bx-ax)*fx+(by-ay)*fy>=0;
    if(!(positive?e.forward:e.reverse))return ()=>false;
    const dx=(bx-ax)/e.d*(positive?1:-1),dy=(by-ay)/e.d*(positive?1:-1);
    const x0=positive?ax:bx,y0=positive?ay:by,to=positive?e.b:e.a,from=positive?e.a:e.b;
    const junction=crossingForNode.get(to),mark=junction?.approaches.find(a=>a.to===from);
    const red=junction&&signalState(junction,state.clock,state.time)[signalGroup(junction,dx,dy)?'a':'b']==='red';
    return (x,y,length,width,yaw)=>{
      const lateral=(y-y0)*dx-(x-x0)*dy,along=(x-x0)*dx+(y-y0)*dy;
      const parallel=Math.cos(yaw)*dx+Math.sin(yaw)*dy,cross=Math.sin(yaw)*dx-Math.cos(yaw)*dy;
      const side=Math.abs(cross)*length+Math.abs(parallel)*width;
      const front=Math.abs(parallel)*length+Math.abs(cross)*width;
      const bound=e.forward&&e.reverse?0:-w/2;
      return lateral-side>=bound&&lateral+side<=w/2&&along>=0&&
        along+front<=e.d-(red?(mark?.stop??6.2)*speedUnits:0);
    };
  }
  // A26 only the parked-car registry is eligible. A queued traffic car stays an NPC.
  const nearestParked=()=>state.carUnlocked&&player.mode==='foot'&&!player.vehicle&&
    featured.parked.find(car=>!car.hidden&&!car.retired&&!car.impact&&distance(car,player)<4.5*speedUnits);
  function switchCar(parked=null){
    if(!state.carUnlocked){emit('curb:hint',{kind:'carLocked'});return false;}
    if(player.vehicle||flight)return false;
    if(player.mode==='car'){
      setRide(false);setMode('scooter');manualUntil=state.clock+3;
      if(player.mode==='car')emit('curb:hint',{kind:'carSpace'});
      return player.mode==='scooter';
    }
    if(parked&&parked!==nearestParked())return false;
    const clear=(x,y,heading)=>!trafficSpace.hit(x,y,carLength,{width:carWidth,heading,ignore:player});
    if(parked)space.remove(parked.collider,parked);
    const spot=parked&&!carTerrain(parked.x,parked.y,parked.heading)&&clear(parked.x,parked.y,parked.heading)?
      {x:parked.x,y:parked.y,heading:parked.heading}:
      (parked||carriagewayAt(player.x,player.y))&&(carParking(parked||player,clear)??
        (!parked&&clearPose(player.x,player.y,'car',player.heading)?{x:player.x,y:player.y,heading:player.heading}:
          carParking(parked||player,clear,12,0))); // A26 manual parking only needs physical clearance.
    if(!spot){
      if(parked)parked.collider=space.put(parked,radius.car,'vehicle');
      emit('curb:hint',{kind:'carSpace'});return false;
    }
    setRide(false);walkSelected=false;
    if(parked)parked.hidden=parked.retired=true;
    Object.assign(player,spot,{featuredStyle:parked?.featuredStyle??3,color:parked?.color??'#bed6dd'});
    setMode('car');updateLocation();updateContext();refresh();
    emit('curb:hint',{kind:inputMode==='touch'?'carDrivingTouch':'carDriving'});return true;
  }
  function setFlyingTesla(active){
    if(Boolean(active)===(player.vehicle==='flyingTesla'))return true;
    if(teslaHop)return false;
    if(active){
      const fromCar=player.mode==='car'; // A26 retain the same body, pose and livery in flight.
      let parking=fromCar?{x:player.x,y:player.y,heading:player.heading}:null;
      for(const site of roadOptions(player.x,player.y,5)){
        if(parking)break;
        const {r}=site,axis=Math.atan2(r[3]-r[1],r[2]-r[0]);
        if(distance(player,site)>18*speedUnits||r[4]<3*speedUnits)continue;
        const heading=r[5].forward&&(!r[5].reverse||Math.abs(angleDiff(axis,player.heading))<Math.PI/2)?axis:axis+Math.PI;
        const offset=r[5].forward&&r[5].reverse?Math.min(r[4]*.25,1.5*speedUnits):0;
        const x=site.x-Math.sin(heading)*offset,y=site.y+Math.cos(heading)*offset;
        if(!teslaContact(x,y,heading)){parking={x,y,heading};break;}
      }
      if(!parking)return false;
      setRide(false);
      Object.assign(player,parking,{vehicle:'flyingTesla',altitude:0});
      state.viewRevision++;
      if(!fromCar)setMode('foot');
      else { // A26 take off from the car the player already occupies.
        state.cockpit=false;
        teslaHop=planTeslaHop(player.heading,0)??{...parking,fromX:player.x,fromY:player.y,clearance:3,time:0,travel:.4};
      }
    }else{
      if(player.mode==='car'&&carTerrain(player.x,player.y,player.heading))return false; // A26
      if(route)setRide(false); // 自動飛行中自己按 T 降落：取消自動前往
      space.remove(teslaCollider,teslaBody);teslaCollider=null;teslaBody=player; // A26
      delete player.vehicle;
      delete player.altitude;
    }
    velocityX=velocityY=player.speed=0;
    updateLocation();updateContext();refresh();
    return true;
  }
  function planTeslaHop(heading,obstacleAt){
    const fx=Math.cos(heading),fy=Math.sin(heading);
    hopFail=null;
    let clearance=5.5;
    for(let meters=1;meters<=36;meters++){
      const x=player.x+fx*meters*speedUnits,y=player.y+fy*meters*speedUnits;
      const obstruction=worldContact(x,y,teslaLength,teslaWidth,heading);
      if(obstruction==='boundary'){hopFail='boundary';return null;}
      if(obstruction==='building'){
        clearance=Math.max(clearance,buildingHeightAt(x,y,teslaLength,teslaWidth,heading)+1.8);
        if(clearance>20){hopFail='tall';return null;}
      }
      const pose={width:teslaWidth,heading,ignore:teslaBody};
      const traffic=trafficSpace.hit(x,y,teslaLength,pose)?.body;
      if(traffic?.service==='bus')clearance=Math.max(clearance,6.5);
      if(meters>=obstacleAt+5&&!obstruction&&!traffic){
        // A24 choose the nearest clear lane when the projected touchdown is on paving.
        const landing=laneTouchdown(x,y,heading,teslaLength,teslaWidth,(cx,cy)=>!teslaContact(cx,cy,heading));
        if(!landing||player.mode==='car'&&carTerrain(landing.x,landing.y,heading)||towerBlocksHop(player.x,player.y,landing.x,landing.y,teslaLength,teslaWidth,heading,clearance))continue; // A23 towers / A24 projected landing // A26
        return {x:landing.x,y:landing.y,fromX:player.x,fromY:player.y,clearance,time:0,travel:meters/14};
      }
    }
    hopFail='landing';
    return null;
  }
  // 飛不過去：每 4 秒提示一次原因，不要默默卡住
  function reportFlyBlocked(){
    if(state.clock<nextFlyHint)return;
    nextFlyHint=state.clock+4;
    emit('curb:hint',{kind:'flyBlocked-'+(hopFail??'landing')});
  }
  // 飛天車自動前往：拉高到巡航高度（12 公尺，高過車輛、路燈、路樹），沿汽車路線的街道飛過去，所以前面不管有什麼車都是直接飛過；
  // 接近終點時降到路面，降落在路邊再自動走到門口。手動飛行才是「遇到障礙才跳」。
  const CRUISE_ALTITUDE=12;
  // 公司配車（就是那台飛行電動車）自動前往時被車流擋住、兩側又沒有車道可以超：直接離地，沿原本的路線飛過去，到了降落。
  // 單線道上汽車超不了車，只能跟著車流每秒十公尺走，到不了 20–30 秒的目標（改前量測 42–240 秒）。
  // setFlyingTesla 會取消自動前往、而且從車上起飛要先跳一段，所以這裡自己切換；路線、配速、抵達流程都照舊。
  function liftOff(){
    Object.assign(player,{vehicle:'flyingTesla',altitude:0});
    state.cockpit=false;state.viewRevision++;
    carSignal=null;carItinerary=null;detour=null;blocker=null;gateHold=null;liftDelay=0;
    touchdown=null;flownFrom={x:player.x,y:player.y};landingChecked=false;landingMoves=0;
    if(waitSignal)notifySignal(null,0);
    velocityX=velocityY=0;
  }
  // 落點被占住時另找：20 公尺內的空車道，用「從現在位置飛過去」的車頭方向檢查放不放得下，越近、越在前方越好。
  // 第二次以後（chase）：占住落點的常是正前方同向在開的車，再往前找只會一直追著它（datalab→studio 追了 3 秒），改成避開正前方
  function landingSpot(next,chase=false){
    let best=null,cost=Infinity;
    for(let reach=1.5*speedUnits;reach<=20*speedUnits;reach+=1.5*speedUnits)for(let i=0;i<16;i++){
      const x=next.x+reach*Math.cos(i*Math.PI/8),y=next.y+reach*Math.sin(i*Math.PI/8);
      const heading=distance(player,{x,y})>2*speedUnits?Math.atan2(y-player.y,x-player.x):player.heading;
      const turn=Math.abs(angleDiff(heading,player.heading));
      const c=reach+(chase?turn+(turn<.6?12:0):turn*4)*speedUnits;
      if(c>=cost||!carriagewayAt(x,y)||teslaContact(x,y,heading)||player.mode==='car'&&carTerrain(x,y,heading))continue;
      best={x,y};cost=c;
    }
    return best;
  }
  function cruiseAlong(dt){
    if(touchdown){ // 公司配車落地前的對正（見下面 touchdown 的說明）：貼著路面滑到定點、車頭轉順車道，放得下車身就落地
      touchdown.time+=dt;
      const gap=distance(player,touchdown),step=Math.min(gap,4*speedUnits*dt);
      if(gap>0){player.x+=(touchdown.x-player.x)*step/gap;player.y+=(touchdown.y-player.y)*step/gap;}
      player.heading+=clamp(angleDiff(touchdown.heading,player.heading),-3*dt,3*dt);
      player.speed=dt?step/dt:0;
      if(!carTerrain(player.x,player.y,player.heading)||touchdown.time>2.5){touchdown=null;arriveFlying();}
      return;
    }
    // 路線點算「飛過了」：離它 5 公尺內（飛得快時放寬到一格多的距離），或已經越過它（沿上一段的方向看，點在後面、橫向 12 公尺內）。
    // 原本只看 5 公尺：每秒兩百多公尺時一格就飛過頭，回頭又因為迴轉半徑 6 公尺繞不進 5 公尺內，會繞著同一點一直轉圈到不了
    const reach=Math.max(5*speedUnits,paceNow*dt*1.2);
    while(route.length>1){
      const point=route[0];
      let passed=distance(player,point)<reach;
      if(!passed&&flownFrom){
        const sx=point.x-flownFrom.x,sy=point.y-flownFrom.y,sl=Math.hypot(sx,sy);
        passed=sl>0&&(player.x-point.x)*sx+(player.y-point.y)*sy>0&&Math.abs((player.y-point.y)*sx-(player.x-point.x)*sy)<sl*Math.max(12*speedUnits,reach*2);
      }
      if(!passed)break;
      flownFrom=route.shift();
    }
    // 終點就在前面不遠、路線卻還要先飛過頭再折回來（汽車路線要開到下一個路口迴轉，才能停在門口那一側的車道）：
    // 飛的不必迴轉，中間沒有建築就直接飛向終點。原本照著飛過頭、原地用每秒 2 公尺掉頭、再飛回來，多花 2–3 秒
    //（公司配車 tvstation→breakfast 降落前在 (1169,3222) 折返）
    // 只有公司配車這樣做：它落地前會把車頭轉順車道（touchdown）；飛行模式照原路線飛，從車道的方向進場才落得下去
    if(route.length>1&&player.mode==='car'){
      const end=route.at(-1),direct=distance(player,end);
      let along=distance(player,route[0]);for(let i=1;i<route.length;i++)along+=distance(route[i-1],route[i]);
      if(direct<60*speedUnits&&along>direct*1.3+10*speedUnits){
        let clear=true;
        for(let d=0;d<=direct&&clear;d+=2*speedUnits)clear=worldContact(player.x+(end.x-player.x)*d/direct,player.y+(end.y-player.y)*d/direct,teslaWidth)!=='building';
        if(clear){flownFrom={x:player.x,y:player.y};route=[end];}
      }
    }
    const next=route[0],toNext=distance(player,next),last=route.length<=1;
    let remaining=toNext;for(let i=1;i<route.length;i++)remaining+=distance(route[i-1],route[i]);
    const altitude=player.altitude??0;
    // 配速和地面的自動前往同一套（navigation.js）：依剩餘距離與剩餘秒數算巡航速度，最慢是原本的每秒 14 公尺
    const base=14*speedUnits;
    // 公司配車時間還很多時可以飛得比每秒 14 公尺慢（最慢 8）：抄近路之後剩下的路變短，照 14 飛會早到，整趟不到 20 秒。
    // 飛行模式維持 14：進場太慢的話，落點旁有桌椅這類路邊物件時會被當成「落點被占住」懸停 1.2 秒再另找落點（office→rechao 多 4.7 秒）
    const least=(player.mode==='car'?8:14)*speedUnits;
    const planned=paceFor(remaining,Math.max(1.5,rideDue-state.clock),least,paceNow,8*speedUnits);
    if(!cruiseCap)cruiseCap=Math.max(planned*1.5,base);
    const must=paceFor(remaining,Math.max(1.5,rideDue-state.clock+autoRideGraceSeconds),least,paceNow,8*speedUnits); // 硬期限，見地面的自動前往
    if(must>cruiseCap)cruiseCap=must;
    cruise=Math.min(planned,cruiseCap);
    const limit=arrivalLimit(remaining,cruiseCap,base);
    // 高度：平常巡航；離終點 4 公尺內降到 0，之間依斜率下降。飛得越快越早開始降（至少 27 公尺，約最後 1.5 秒）
    const descent=Math.max(27,Math.min(cruise,limit)*metersPerUnit*.9);
    let aim=Math.min(CRUISE_ALTITUDE,Math.max(0,(remaining*metersPerUnit-4)*CRUISE_ALTITUDE/descent));
    // 第三輪（2026-12-10，整趟 10–15 秒）：離落點 40 公尺時先看落點有沒有被占住，占住就先換到 20 公尺內、偏前方的空車道。
    // 原本飛到落點上空才發現，懸停 1.2 秒、再用每秒 2 公尺掉頭飛去旁邊的空位，office→rechao 多 3.3 秒
    if(last&&!landingChecked&&remaining<40*speedUnits){
      landingChecked=true;
      if(teslaContact(next.x,next.y,player.heading)){const spot=landingSpot(next);if(spot)route=[spot];}
    }
    if(aim<1.8&&teslaContact(player.x,player.y,player.heading)){ // 落點有車或障礙：先在上面等，別落在別人身上
      aim=2;hoverTime+=dt;
      // 等了 1.2 秒還是被占住（停著的車、攤位、人群不會自己走開）：改降在 20 公尺內最近一處空著的車道，不要一直懸在上面
      // 第三輪（2026-12-10）：等 0.6 秒（原本 1.2），另找的落點偏向前方、用飛過去時的車頭方向檢查（landingSpot），不再挑到身後又得掉頭
      if(last&&hoverTime>.6){
        hoverTime=0;
        const spot=landingSpot(next,landingMoves++>0);
        if(spot)route=[spot];
      }
    }else hoverTime=0;
    const rate=aim>altitude?Math.max(6,cruise*metersPerUnit*.2):10;
    player.altitude=aim>altitude?Math.min(aim,altitude+rate*dt):Math.max(aim,altitude-rate*dt);
    // 方向與速度：轉彎角度越大越慢；剛離地（高度不到 1 公尺）先不動；終點前放慢
    const want=Math.atan2(next.y-player.y,next.x-player.x),diff=angleDiff(want,player.heading);
    // 轉向：飛得越快轉得越快，迴轉半徑維持約 6 公尺，不會在街角甩出去飛進建築
    const turnRate=Math.max(2.2,paceNow*metersPerUnit/6);
    player.heading+=clamp(diff,-turnRate*dt,turnRate*dt);
    const finalApproach=remaining*metersPerUnit<15; // 最後一段已經在降落，不能再因為高度低就停住
    const lift=finalApproach?1:clamp((player.altitude-.8)/1.5,0,1),slow=finalApproach?.5:1;
    // 收尾：照 arrivalLimit 減速；還沒降到地面就不能先到終點（剩餘距離／落地還要幾秒）
    let pace=Math.min(cruise,limit)*lift*clamp(1.1-Math.abs(diff)*.6,.35,1);
    if(finalApproach)pace=Math.min(pace,Math.max(base*.5,remaining/Math.max(.05,player.altitude/10)));
    if(last&&remaining<20*speedUnits&&Math.abs(diff)>1)pace=Math.min(pace,2*speedUnits); // 終點在側後方：先慢下來把車頭轉過去，不繞著終點轉圈
    else if(player.altitude>aim+1)pace=Math.min(pace,Math.max(base,remaining/Math.max(.05,(player.altitude-aim)/10)));
    paceNow=pace>paceNow?Math.min(pace,paceNow+rideAccel(cruise,8*speedUnits)*dt):Math.max(pace,paceNow-rideBrake(cruiseCap)*1.3*dt);
    const speed=paceNow;
    player.x+=Math.cos(player.heading)*speed*dt;player.y+=Math.sin(player.heading)*speed*dt;
    player.speed=speed;
    if(last&&toNext<3*speedUnits&&player.altitude<.3){
      // 公司配車飛過來（liftOff）要落回車道上：終點是貼著路緣的停車位置，車身得順著車道才放得下。
      // 飛的時候轉彎會切角，到終點時車頭常還斜著，車身壓到路緣就落不了地（原本就這樣懸著結束，人也沒下車）。
      // 先找一個放得下的姿勢——終點順著最後一段路的方向，不行就在 12 公尺內另找——滑過去、轉正再落地。
      if(player.mode==='car'&&carTerrain(player.x,player.y,player.heading)){
        const along=flownFrom?Math.atan2(next.y-flownFrom.y,next.x-flownFrom.x):player.heading;
        const spot=!carTerrain(next.x,next.y,along)?{x:next.x,y:next.y,heading:along}:
          carParking({x:next.x,y:next.y,heading:along},(x,y,a)=>!teslaContact(x,y,a),12);
        if(spot){touchdown={...spot,time:0};return;}
      }
      arriveFlying();
    }
  }
  function arriveFlying(){
    route=null;
    if(!setFlyingTesla(false)){route=[];setRide(false,'arrived');return;} // 降落在最近的車道
    // 離入口 15 公尺內：下車、自動走到門口（和一般自動前往的最後一段一樣）
    if(parkAtCurb(true)){carWalk=true;return;} // 走到入口就算抵達（不必剛好站在鋪面上，原本常要等 8–12 秒的逾時）
    // 降落點離入口比較遠（例如降在大馬路邊）：照樣下車走過去
    const site=state.target,venue=venues.get(site?.id),entrance=entrances.get(site?.id);
    if(venue||entrance){
      walkSelected=true;setMode('foot');state.standingPoint=null;
      carWalk=true; // 降落點離入口遠：和汽車停路邊一樣，走到入口就算抵達（不必剛好站在鋪面上），走得動就不啟動 12 秒的移位
      if(venue)startEntryWalk(venue);
      else{finalWalk=entrance;finalWalkSince=state.clock;route=[entrance];detour=null;blocker=null;nextReroute=0;}
      emit('curb:hint',{kind:'parked'});
      return;
    }
    // 沒有建築入口的地點（河濱、公園）：下車走到地點本身。公司配車飛過來的（liftOff）和在地面開到時一樣，一定下車走過去
    if(site&&(player.mode==='car'||distance(player,site)>locationRadius*.5)){
      if(player.mode==='car')carWalk=true;
      walkSelected=true;setMode('foot');state.standingPoint=null;
      const spot={x:site.x,y:site.y};
      finalWalk=spot;finalWalkSince=state.clock;route=[spot];detour=null;blocker=null;nextReroute=0;
      emit('curb:hint',{kind:'parked'});
      return;
    }
    route=[];setRide(false,'arrived');
  }
  function steerTesla(dt,dx,dy){
    const hop=teslaHop;
    if(hop){
      const rise=.72,fall=.8,end=rise+hop.travel;
      const easing=t=>t*t*(3-2*t);
      hop.time+=dt;
      const fraction=clamp((hop.time-rise)/hop.travel,0,1);
      const blockedLanding=hop.time>=end&&teslaContact(hop.x,hop.y,player.heading);
      if(blockedLanding){
        hop.time=end;
        player.altitude=hop.clearance;
      }else{
        player.altitude=hop.clearance*(hop.time<rise?easing(hop.time/rise):1-easing(clamp((hop.time-end)/fall,0,1)));
      }
      player.x=hop.fromX+(hop.x-hop.fromX)*fraction;
      player.y=hop.fromY+(hop.y-hop.fromY)*fraction;
      player.speed=fraction>0&&fraction<1?14*speedUnits:0;
      if(hop.time>=end+fall)teslaHop=null;
      return;
    }
    player.speed=0;
    const input=Math.min(1,Math.hypot(dx,dy));
    if(input<.035)return;
    // A25 rider-relative: left/right turn the car, up drives forward, down backs up.
    const throttle=clamp(-dy,-1,1),steer=clamp(dx,-1,1);
    const heading=player.heading+steer*1.9*dt;
    if(Math.abs(steer)>.05&&!teslaContact(player.x,player.y,heading))player.heading=heading;
    const fx=Math.cos(player.heading),fy=Math.sin(player.heading);
    if(throttle>.05){
      for(let meters=1;meters<=9;meters++){
        const x=player.x+fx*meters*speedUnits,y=player.y+fy*meters*speedUnits;
        if(!teslaContact(x,y,player.heading))continue;
        teslaHop=planTeslaHop(player.heading,meters);
        if(teslaHop)return;
        reportFlyBlocked();
        break;
      }
    }
    if(Math.abs(throttle)<=.05)return;
    const step=(throttle>0?10.5:3.5)*throttle*speedUnits*dt;
    const next=sweep(player.x,player.y,player.x+fx*step,player.y+fy*step,(x,y)=>
      teslaContact(x,y,player.heading),1.9);
    player.speed=dt?distance(player,next)/dt:0;
    Object.assign(player,next);
  }
  const ridingSpeed=()=>scooterSpeed*(player.skin==='grandma'?.4:1);
  const routeTo=(p,q,avoid=[])=>planRide(p,q,avoid,{clock:state.clock,hour:state.time,speed:ridingSpeed(),car:player.mode==='car',walk:carWalks}); // A24 // A26
  let carItinerary=null; // A26 preserve forward progress across traffic detours.
  let carSignal=null; // A26 keep the specific approach while stopped at its line.
  let waitStarted=0,waitSignal=null;
  // 自動前往的配速（navigation.js）：rideDue 是「騎乘段該結束」的時刻＝按下自動前往＋目標秒數－下車後走到門口的時間
  let rideDue=0,cruiseCap=0,nextGreenBand=0,gateHold=null,nextStopScan=0,stopAhead=null,finalPace=0,finalPaceFor=null,walkBest=Infinity,liftDelay=0,hoverTime=0,landingChecked=false,landingMoves=0;
  let touchdown=null,flownFrom=null; // 飛行落地前的對正姿勢、剛飛過的上一個路線點（cruiseAlong）
  let curbDelay=0; // 公司配車被路緣卡住的累計秒數
  // 機車、代步車自動前往的退路（公司配車的退路是離地飛越）。見 update() 裡 squeezePast 的說明
  let squeezeUntil=0,squeezeAll=false; // 這個時刻之前可以從擋路的車旁邊擠過去（車身可以和 squeezeSet 裡的車重疊）；squeezeAll：連人與路邊物件也不擋
  const squeezeSet=new Set();          // 正在擠過去的那幾台車：只有它們不擋機車，其他車照樣要閃
  let hopUntil=0;                      // 這個時刻之前可以壓過路緣
  let heldBack=0;                      // 跟在慢車後面、找不到空隙超車的累計秒數
  let stallAnchor=null;                // 最近一次「離開原地 6 公尺」的位置與時刻：在兩個繞行點之間來回也算沒前進
  let pinned=0;                        // 被車道上的車頂住的累計秒數（貼著慢車一格一格往前挪也算）
  let walkOverdue=Infinity,walkPushed=false; // 下車後的步行段：預計走完的時刻＋2 秒；超過之後不再讓車與人
  const turnsAhead=()=>{let n=0;for(const p of route)if(p.turnSignal)n++;return n;};
  const lastStretch=left=>left<=45*speedUnits; // 路線剩不到 45 公尺：已經在往門口的最後一小段
  // 下車後還要走多遠：有門廳的地點走進門口，有路緣入口的走到入口，其餘就在車道旁
  function arrivalWalk(site,stop){
    const venue=venues.get(site.id),entrance=entrances.get(site.id);
    if(venue)return footLength(stop,venuePoint(venue,0,-1.05))+2.5*speedUnits;
    return entrance&&player.mode==='car'?footLength(stop,entrance):0;
  }
  // 綠燈帶：路線上 9 秒內會到的號誌，提前排成到的時候是綠燈（requestGreen）。lead 是還沒上車的秒數
  function greenBand(from,lead=0){
    gateHold=null;
    if(!route?.length||finalWalk)return;
    const speed=Math.max(cruise,paceNow,ridingSpeed()),seen=new Set();
    for(const gate of routeGates(from,route,speed*9)){
      if(seen.has(gate.j))continue; // 兩段式左轉：先讓進路口的方向綠燈，進了待轉格再換
      seen.add(gate.j);
      const eta=lead+gate.along/speed;
      if(eta>9)break;
      const wait=requestGreen(gate.j,gate.group,eta,state.clock,state.time,true); // 自動前往趕時間：近的號誌對向不走黃燈直接全紅（navigation.js）
      if(!gateHold&&wait>eta)gateHold={j:gate.j,until:state.clock+wait,along:gate.along,from:{x:from.x,y:from.y}};
    }
  }
  function notifySignal(j,seconds){
    if(waitSignal?.id===j?.id)return;
    const previous=waitSignal;
    waitSignal=j;waitStarted=state.clock;
    const payload={junctionId:(j??previous).id,seconds};
    emit('signal:wait',payload); // A24 public event and hint refresh use one transition.
    if(canvas.dispatchEvent&&typeof CustomEvent==='function')canvas.dispatchEvent(new CustomEvent('signal:wait',{bubbles:true,detail:payload}));
    emit('context:change',{...context,signalWait:j?payload:null});
  }
  // A24 quote the route from the same legal mounting position used at departure.
  function planDeparture(target){
    if(player.mode==='car'){ // A26 route from the actual wheels and park near the entrance.
      const plan=routeTo(player,target);
      return {mount:plan?.mount??{x:player.x,y:player.y},plan};
    }
    let mount=null;
    const tries=[];
    for(const reach of [33,90,200])tries.push([player.heading,false,reach]);
    for(let k=0;k<4;k++)tries.push([player.heading+k*Math.PI/2,true,300]);
    for(const [heading,onRoad,reach] of tries){
      const spot=legalNear(player,'scooter',heading,onRoad,reach);
      if(!spot)continue;
      mount??=spot;
      const plan=routeTo(spot,target);
      if(plan?.length)return {mount:spot,plan};
    }
    // roadAt 也接受沒接上主路網的孤立服務道路（例如街廓中庭的停車道），上車點全落在那裡就規劃不出路線：
    // 改從最近的主路網路段上找上車點
    for(const option of roadOptions(player.x,player.y,8)){
      const [ax,ay,bx,by,,edge]=option.r;
      const heading=Math.atan2(by-ay,bx-ax)+(edge.forward?0:Math.PI);
      const spot=legalNear(option,'scooter',heading,true,60);
      if(!spot)continue;
      const plan=routeTo({...spot,heading},target);
      if(plan?.length)return {mount:{...spot,heading},plan};
    }
    return {mount,plan:null};
  }
  // A25 autoride never fails silently: it either starts moving (walking to the nearest lane
  // first when the player stands on paving) or reports why on the hint bar.
  function rideFailed(reason){
    state.rideFail=reason;
    emit('autoride:fail',{reason});
    emit('curb:hint',{kind:'auto-'+reason});
  }
  let boarding=null;
  function setRide(on,reason=on?'started':'cancelled') {
    if(on) {
      if(route){state.rideFail='busy';emit('autoride:change',{on:true,reason:'busy'});return;}
      if(!state.target){rideFailed('target');return;}
      if(player.locationId===state.target.id||!venues.has(state.target.id)&&distance(player,state.target)<2){rideFailed('here');return;}
      if(player.vehicle==='flyingTesla'){
        // 跳到一半先等落地；之後保持飛天，沿汽車路線飛過去（遇到擋路的車自己飛過去），不再降落改成地面行駛
        if(teslaHop){pendingRide=true;rideFailed('landing');return;}
        const flight=planRide(player,state.target,[],{clock:state.clock,hour:state.time,speed:ridingSpeed(),car:true,walk:carWalks});
        if(!flight?.length){rideFailed('route');return;}
        // 不管道路：只取汽車路線的降落點（終點旁的車道），從現在位置找繞開建築的最短航線
        // 沿道路的最短路線飛（汽車路線），不直接飛越建築（2026-11-24 依使用者要求改回）
        route=[...flight];
        state.rideFail=null;rideStarted=state.clock;paceNow=0;
        cruiseCap=0;liftDelay=0;touchdown=null;flownFrom=null;landingChecked=false;landingMoves=0;
        rideDue=state.clock+autoRideTargetSeconds-1.5-autoWalkSeconds(footLength(flight.at(-1),entrances.get(state.target.id)??state.target));
        emit('autoride:change',{on:true,reason:'started'});
        return;
      }
      // 偏好開車、而且已解鎖：步行或騎機車時按自動前往，也用車。在車道上直接上車；站在人行道、廣場上就先當作車來規劃，走到最近的車道再上車。
      // 規劃不出車的路線（例如目的地只有窄巷）就退回用機車。
      let fakedCar=false;
      if(preferCar&&state.carUnlocked&&!player.vehicle&&player.mode!=='car'){
        const onLane=carriagewayAt(player.x,player.y)&&!surfaceAt(player.x,player.y);
        if(onLane)switchCar();
        else if(player.mode==='foot'){player.mode='car';fakedCar=true;} // 只為了規劃；規劃完下面會依結果還原或進入上車流程
      }
      let departure=planDeparture(state.target);
      // 車走不了、或規劃出來沒有「先走到車道」這一步（站在人行道上不能直接變成車）：退回機車
      if(fakedCar&&(!departure.mount||!departure.plan||!departure.plan.mount)){player.mode='foot';fakedCar=false;departure=planDeparture(state.target);}
      // 身邊被停放的機車或路邊物件擋住、或某個上車點規劃不出路線時，換更遠的點與不同方向再試，不要讓 G 默默失效
      const {mount,plan}=departure;
      if(!mount||!plan){rideFailed(mount?'route':'mount');return;}
      route=plan;
      if(player.mode==='car'){ // A26 keep the lane plan even when a traffic bypass rewrites the working route.
        const points=[mount,...plan];
        carItinerary={points,next:1,indices:new Map(points.map((point,i)=>[point,i]))};
      }
      state.rideFail=null;
      rideRemaining=rideLength(mount,route);
      cruise=route.cruise??ridingSpeed();
      rideDue=state.clock+autoRideTargetSeconds-.8-autoWalkSeconds(arrivalWalk(state.target,route.at(-1)));
      followedCar=null;lastLeadContact=-Infinity;
      waiting=0;escapeAfter=0;nextReroute=0;nextNetworkReplan=0;rideWait=0;paceNow=0;congestion.length=0;bypassFrom=null;bounces=0;
      const gap=distance(player,mount);
      if(player.mode==='car'&&plan.mount){ // A26 park and walk to the first connected lane.
        boarding={...mount,since:state.clock,car:{featuredStyle:player.featuredStyle,color:player.color}};
        walkSelected=true;setMode('foot');state.standingPoint=null;
        emit('curb:hint',{kind:'carBoard'});
      }else if(player.mode==='foot'&&gap>.5*speedUnits){ // 不管多遠都用走的（原本 40 公尺以上直接換位到車道）
        // Walk to the lane before mounting (standing on a sidewalk, under an arcade or beside parked bikes).
        boarding={x:mount.x,y:mount.y,heading:mount.heading??player.heading,since:state.clock};
      }else{
        Object.assign(player,mount);
        if(player.mode!=='car')setMode('scooter'); // A26
      }
      rideStarted=state.clock;nextGreenBand=0;cruiseCap=0;nextStopScan=0;stopAhead=null;
      liftDelay=0;curbDelay=0;squeezeUntil=0;squeezeAll=false;squeezeSet.clear();hopUntil=0;heldBack=0;stallAnchor=null;pinned=0;
      if(boarding){
        boarding.path=footPath(player,mount)??[mount]; // 繞開建築走到上車點
        const length=rideLength(player,boarding.path);
        boarding.pace=autoWalkPace(length);
        rideDue=Math.max(rideDue,state.clock+length/boarding.pace+6); // 光走到上車點就很久的地點：騎乘段至少留 6 秒
        greenBand(mount,length/boarding.pace);
      }else greenBand(mount);
      rideAnchor={goal:distance(player,state.target),time:state.clock};
    } else {
      pendingRide=false;carSignal=null;carItinerary=null; // A26
      if(!route)return;
      route=null;detour=null;blocker=null;finalWalk=null;carWalk=false;doorstep=null;approachingEntrance=false;boarding=null; // A24 / A25 / A26 / A27
      touchdown=null;
      if(waitSignal)notifySignal(null,0); // A24
      state.rideBoost=0;
      velocityX=velocityY=0;
      player.speed=0;
    }
    emit('autoride:change',{on,reason});
  }
  let pendingRide=false;
  // 玩家偏好開公司車：任務結束回到街上、或抵達後下車，玩家都會變成步行（車就不見了）；之後按自動前往仍然用車，
  // 不要莫名其妙變成機車。自己按 F 騎機車就改成偏好機車。
  let preferCar=false;
  // A25 the foot leg from a sidewalk or arcade to the scooter's lane position.
  function updateBoarding(dt){
    const goal=boarding,gap=distance(player,goal);
    if(goal.car&&gap<.3*speedUnits){ // A26 wait for a legal vehicle-sized pose at the lane.
      // 先用路線規劃時選的上車點本身（車道中線、車頭朝第一個路線點，carRoute 已確認放得下車身）；被車占住才在 12 公尺內另找。
      // 原本一律另找：常落在偏一邊或隔壁車道，車頭轉向第一個路線點就擦到路緣，卡 4 秒後被脫困機制往前移 20 公尺
      const spot=clearPose(goal.x,goal.y,'car',goal.heading)?{x:goal.x,y:goal.y,heading:goal.heading}:carParking(goal,(x,y,a)=>clearPose(x,y,'car',a),12);
      if(!spot){setRide(false);rideFailed('mount');return;}
      // 另找的位置離這裡超過 1.5 公尺：走過去再上車，不要人一閃就坐進幾公尺外的車裡（mrt→office 單格移了 9.3 公尺）
      if(distance(player,spot)>1.5*speedUnits){boarding={...goal,...spot,path:footPath(player,spot)??[spot]};return;}
      boarding=null;Object.assign(player,spot,goal.car);setMode('car');
      rideRemaining=rideLength(player,route);rideStarted=state.clock;
      rideAnchor={goal:distance(player,state.target),time:state.clock};
      return;
    }
    const mount=()=>{
      boarding=null;
      if(!clearPose(goal.x,goal.y,'scooter',goal.heading)){
        // Someone stepped into the spot: choose again from here.
        const {mount:spot,plan}=planDeparture(state.target);
        if(!spot||!plan){setRide(false,'cancelled');rideFailed('mount');return;}
        route=plan;Object.assign(player,spot);
      }else Object.assign(player,{x:goal.x,y:goal.y,heading:goal.heading});
      velocityX=velocityY=0;
      setMode('scooter');
      if(player.mode!=='scooter'){player.mode='scooter';emit('mode:change',{mode:'scooter'});}
      rideRemaining=rideLength(player,route);rideStarted=state.clock;
      rideAnchor={goal:distance(player,state.target),time:state.clock};
    };
    if(gap<.15*speedUnits){mount();return;}
    const walkPace=goal.pace??autoWalkPace(gap); // 自動前往的步行段用小跑步，遠的用衝刺（navigation.js autoWalkPace）
    // 沿 goal.path 走（繞開建築的路徑，最後一點就是上車點）
    const path=goal.path??=[goal];
    while(path.length>1&&distance(player,path[0])<.05*speedUnits)path.shift(); // 路徑點要踩準：偏一點下一段就可能擦到牆角
    const next=path[0],left=rideLength(player,path),reach=distance(player,next);
    if(state.clock>=nextGreenBand){nextGreenBand=state.clock+.15;greenBand(goal,left/walkPace);}
    const heading=Math.atan2(next.y-player.y,next.x-player.x),step=Math.min(reach,walkPace*dt);
    const blockedFoot=(x,y)=>!clearPose(x,y,'foot',heading);
    const pos=sweep(player.x,player.y,player.x+Math.cos(heading)*step,player.y+Math.sin(heading)*step,blockedFoot,2);
    player.speed=dt?distance(player,pos)/dt:0;
    Object.assign(player,pos,{heading});
    // 有在接近上車點（沿路徑剩下的距離變短）才算還在走；被人車擋住 0.4 秒就連同人車一起避開、重找一條路
    if(left<(goal.best??Infinity)-.3*speedUnits){goal.best=left;goal.since=state.clock;}
    if(state.clock-goal.since>.4&&state.clock>=(goal.retry??0)){
      goal.retry=state.clock+.6;
      const around=footDetour(goal);
      if(around){goal.path=around;goal.best=rideLength(player,around);} // 計時不重設：新路也走不動的話照樣啟動最後手段
    }
    // 最後手段：繞了 6 秒還是走不到（上車點被整個圍住）才直接換到車道上，不讓自動前往卡死
    if(goal.car){ // A26
      if(state.clock-goal.since>6){ // A25's foot recovery, used only when this walk is genuinely blocked.
        const near=legalNear(goal,'foot',goal.heading,false,20);
        if(near){Object.assign(player,near);state.viewRevision++;}
        goal.since=state.clock;goal.best=Infinity;goal.path=[goal];
      }
      return;
    }
    if(state.clock-goal.since>6)mount();
  }
  const emit=(event,payload)=>{for (const handler of [...listeners.get(event)??[]]) handler(payload);};
  const refresh=()=>{if (running && !paused) draw(state);};
  function clearInput() {
    keys.clear();
    joy.x=0;
    joy.y=0;
    if (joystick!==null && canvas.hasPointerCapture(joystick)) canvas.releasePointerCapture(joystick);
    joystick=null;
  }
  function updateTarget() {
    const previous=state.target;
    state.target=byId.get(state.markers.find(m=>m.id===waypoint)?.locationId)??null;
    if(state.target!==previous){
      curbWalkHint=null; // A24 a newly selected destination can give its own curb prompt.
      if(route)setRide(false);
    }
  }
  function updateOfficeDoor(dt){
    const want=nearOfficeDoor(player,5)?1:0;
    const position=state.officeDoorProgress;
    const progress=position+clamp(want-position,-dt/officeDoor.seconds,dt/officeDoor.seconds);
    const wantShop=distance(player,shopThreshold)*metersPerUnit<=5?1:0; // A27
    const shopProgress=state.shopDoorProgress+clamp(wantShop-state.shopDoorProgress,-dt/.55,dt/.55);
    if(progress===position&&shopProgress===state.shopDoorProgress&&doorLeaves[0].x!==undefined)return;
    state.shopDoorProgress=shopProgress;
    state.officeDoorProgress=progress;
    doorSpace.clear();
    for(const leaf of shopLeaves){ // A27 slide the collision panels with the rendered glass
      Object.assign(leaf,venuePoint(shop,leaf.side*(shop.opening/4+(shop.opening/2+.08)*shopProgress)));
      doorSpace.put(leaf,leaf.r,'static');
    }
    for(const leaf of doorLeaves){
      Object.assign(leaf,officeLeaf(leaf.side,progress));
      doorSpace.put(leaf,leaf.r,'static');
    }
  }
  updateOfficeDoor(0);
  function updateLocation() {
    const goal=entrances.get(state.target?.id); // A24 wait for the actual pedestrian arrival before notifying the game
    const pending=goal&&!player.vehicle&&(player.mode==='scooter'||player.mode==='car'||finalWalk&&(distance(player,goal)>=.06*speedUnits||!surfaceAt(player.x,player.y))); // A26
    const atGoal=goal&&!pending&&player.mode==='foot'&&distance(player,goal)<.16*speedUnits; // A24 prefer the active entrance in overlapping location radii
    const venue=activeVenue(player); // A27 only the recessed lobby emits indoor arrival
    const next=venue?.id??(atGoal&&!venues.has(state.target.id)?state.target.id:
      locations.find(location=>!venues.has(location.id)&&(!pending||location!==state.target)&&distance(location,player)<=locationRadius)?.id??null);
    if (next!==player.locationId) {
      const previous=player.locationId;
      player.locationId=next;
      reached.clear();
      if (previous) emit('location:leave',{locationId:previous});
      if (next) emit('location:enter',{locationId:next});
    }
    if (player.locationId!==next) return;
    for (const marker of state.markers) if (next===marker.locationId && reached.get(marker.id)!==next) {
      reached.set(marker.id,next);
      emit('marker:reach',{markerId:marker.id,locationId:next});
      if (player.locationId!==next) break;
    }
  }
  let curbWalkHint=null; // A24 show the manual dismount hint once per destination and contact.
  function besideCurb(heading){ // A24 street furniture can cover the last metre of the lip.
    return curbContact(player.x,player.y,radius.rider+1.3*speedUnits,1.67*speedUnits,heading);
  }
  function curbDistance(site,entrance){ // A24 both coordinates are valid arrival points.
    return Math.min(distance(player,site),entrance?distance(player,entrance):Infinity);
  }
  function startEntryWalk(venue){ // A27 head through the mouth first, including approaches from behind
    walkSelected=true;setMode('foot');state.standingPoint=null;
    finalWalk=venuePoint(venue,0,1.45);finalWalkSince=state.clock;
    doorstep=venuePoint(venue,0,-1.05);
    route=[doorstep,finalWalk];detour=null;blocker=null;nextReroute=0;
  }
  // reach：離地點或入口幾公尺內可以停車改用走的。平常 15 公尺；自動前往騎到路線最後一小段（lastStretch）時放寬到 40 公尺：
  // 門口退在人行道、廣場後面的地點（例如便利商店），最後的接線有十幾公尺都在鋪面上，原本離入口超過 15 公尺就不能停車，
  // 車頂著路緣找路繞，繞不過去就卡住
  function parkAtCurb(auto,reach=15){
    const sites=state.target?[state.target]:state.markers.map(m=>byId.get(m.locationId));
    let goal=null,nearest=Infinity;
    for(const site of sites){
      const entrance=entrances.get(site?.id)??(venues.has(site?.id)?site:null); // A27 unpaved plazas
      if(!entrance)continue;
      const gap=curbDistance(site,entrance);
      if(gap<=reach*speedUnits&&gap<nearest){nearest=gap;goal=entrance;}
    }
    if(!goal)return false;
    carWalk=auto&&player.mode==='car'; // A26
    walkSelected=true;setMode('foot');state.standingPoint=null;
    if(auto&&venues.has(state.target?.id))startEntryWalk(venues.get(state.target.id)); // A27
    else if(auto){finalWalk=goal;finalWalkSince=state.clock;route=[goal];detour=null;blocker=null;nextReroute=0;}
    emit('curb:hint',{kind:'parked'});
    return true;
  }
  function manualCurb(){ // A24 one hint per contact with the selected destination nearby.
    if(parkAtCurb(false))return;
    const site=state.target;
    if(!site||curbWalkHint===site.id||curbDistance(site,entrances.get(site.id))>25*speedUnits)return;
    curbWalkHint=site.id;
    emit('curb:hint',{kind:'walk'});
  }
  function sidewalkStand(){
    if(state.roadReturn||!player.locationId||!roadAt(player.x,player.y,-.22/metersPerUnit))return;
    const site=byId.get(player.locationId),a=site.viewHeading;
    const others=[...state.npcs,...streetCrowds,...state.walkers];
    for(const depth of [1,2,3,4,5,6,7,8])for(const side of [0,1.3,-1.3,2.6,-2.6,3.9,-3.9]){
      const x=site.x+(Math.cos(a)*depth+Math.sin(a)*side)/metersPerUnit;
      const y=site.y+(Math.sin(a)*depth-Math.cos(a)*side)/metersPerUnit;
      if(distance(player,{x,y})>9/metersPerUnit||roadAt(x,y,-.28/metersPerUnit)||inBuilding(x,y)||
        others.some(person=>distance(person,{x,y})<.9/metersPerUnit)||
        state.staticColliders?.some(prop=>distance(prop,{x,y})<prop.r+radius.foot))continue;
      return {x,y};
    }
  }
  function setMode(mode) {
    if(player.mode===mode)return;
    if(mode==='scooter'&&!clearPose(player.x,player.y,mode,player.heading))return;
    if(mode==='car'||player.mode==='car'){ // A26 keep the collision index and velocity aligned with the new body.
      velocityX=velocityY=player.speed=movedForward=0;
      state.cockpit=false;state.viewRevision++;
      if(mode==='car')player.width=carWidth;
      else {delete player.width;delete player.featuredStyle;delete player.color;}
    }
    player.mode=mode;
    if(mode==='car')preferCar=true;else if(mode==='scooter')preferCar=false; // 記住玩家最後選的是車還是機車（見 setRide）
    if(mode==='scooter')state.roadReturn=false;
    if (player.mode==='foot') {
      velocityX=0;
      velocityY=0;
      player.speed=0;
      state.standingPoint=sidewalkStand();
    }
    emit('mode:change',{mode:player.mode});
  }
  function updateContext() {
    let next={action:null,targetId:null,targetName:null}, gap=67;
    const parked=nearestParked(); // A26
    const venue=parked?null:activeVenue(player); // A27
    if(parked)next={action:'drive',targetId:parked.id,targetName:null};
    else if(venue){
      const mark=state.markers.find(m=>m.locationId===venue.id);
      next={action:'enter',targetId:venue.id==='office'?'office':mark?.id??venue.id,targetName:placeLabel(venue.site)};
      if(venue.id!=='office')next.entrance=true; // i18n
    }
    for (const npc of next.action?[]:state.npcs) {
      const d=distance(player,npc);
      if(d<=gap){gap=d;next={action:'talk',targetId:npc.id,targetName:npc.name};}
    }
    if(!next.action&&!venues.has(player.locationId)) { // A27 indoor markers require the live doorway check
      const mark=state.markers.find(m=>m.locationId===player.locationId);
      if(mark) next={action:'enter',targetId:mark.id,targetName:mark.label??placeLabel(byId.get(mark.locationId))}; // i18n
    }
    if(next.action!==context.action || next.targetId!==context.targetId || next.targetName!==context.targetName) {
      context=next;
      emit('context:change',{...next});
    }
  }
  function interact() {
    updateContext();
    if(context.action==='drive'){switchCar(nearestParked());return;} // A26
    const venue=activeVenue(player); // A27
    if(context.action==='enter'&&venue){
      const mark=state.markers.find(m=>m.locationId===venue.id);
      emit('interact',{kind:'marker',id:mark?.id??null,locationId:venue.id,entrance:true});
      return;
    }
    if(context.action) emit('interact',{kind:context.action==='talk'?'npc':'marker',id:context.targetId});
  }
  function resize() {
    const styles=canvas.ownerDocument.defaultView.getComputedStyle(canvas);
    state.insets=['top','right','bottom','left'].map(side=>parseFloat(styles.getPropertyValue('--dc-safe-'+side))||0);
    if(running) draw(state);
  }
  function mapClick(event) {
    if(!enabled || paused)return;
    if(event.pointerType==='touch') setInputMode('touch');
    toggleMap();
  }
  function toggleMap(){
    if(flight)return;
    state.largeMap=!state.largeMap;
    clearInput();
    refresh();
    emit('map:change',{open:state.largeMap}); // E3 大地圖開關一律從這裡發事件
  }
  const actionKeysOnly=new Set(['KeyE','Space','Enter']);
  function finishFlight(){
    if(!flight)return;
    const {location,skipped,resolve}=flight;
    flight=null;
    state.flyover=null;
    emit('flyover:end',{locationId:location.id,skipped});
    resolve();
  }
  function beginFlightReturn(skipped){
    if(!flight||flight.returnAt!==null)return;
    flight.skipped=skipped;
    flight.returnAt=state.clock;
  }
  function updateFlight(){
    if(!flight)return;
    const elapsed=state.clock-flight.start;
    if(elapsed>=flight.seconds)beginFlightReturn(false);
    const retreat=flight.returnAt===null?0:Math.min(1,(state.clock-flight.returnAt)/.65);
    state.flyover={location:flight.location,angle:elapsed*.43,retreat};
    if(retreat===1)finishFlight();
  }
  let walkSelected=false;
  function keyDown(event) {
    const {code,target}=event;
    // E3 大地圖開著時 Esc 只收地圖（遊戲層這時不開選單）
    if(code==='Escape'&&state.largeMap&&!flight&&enabled&&!paused&&!event.defaultPrevented){event.preventDefault();toggleMap();return;}
    if ((!enabled&&!flight) || paused || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey ||
      target?.isContentEditable || /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(target?.tagName??'') ||
      (!keysForMove.has(code) && !actionKeys.has(code))) return;
    event.preventDefault();
    setInputMode('keyboard');
    if(flight){
      if(actionKeysOnly.has(code))beginFlightReturn(true);
      return;
    }
    if(state.largeMap && code!=='KeyM')return;
    if (keysForMove.has(code)) {
      setRide(false);
      keys.add(code);
    }
    if (event.repeat) return;
    if(code==='KeyC'){switchCar();return;} // A26
    if(code==='KeyV'&&player.mode==='car'&&!player.vehicle){state.cockpit=!state.cockpit;state.viewRevision++;refresh();return;}
    if(code==='KeyT'){setFlyingTesla(player.vehicle!=='flyingTesla');return;}
    if(player.vehicle==='flyingTesla'&&(code==='KeyF'||teslaHop&&actionKeys.has(code)))return;
    if (code==='KeyF') {
      // 在車上按 F：停車後直接下車走路（原本 F 沒反應，要先按 C 換機車再按 F）
      if(player.mode==='car'&&!switchCar())return; // A26
      if(player.mode==='foot'&&(!carriagewayAt(player.x,player.y)||surfaceAt(player.x,player.y))){ // A24
        emit('curb:hint',{kind:'road'});return;
      }
      if(finalWalk)setRide(false); // A24 explicit mount cancels the walking leg
      if(player.mode==='foot'){
        // 站在路緣邊、車頭朝著走路方向（垂直路緣）時機車放不下：先試著把車頭轉成沿最近那條路的方向（挑跟目前朝向接近的那邊）；
        // 都放不下才提示「先回到車道」（原本是默默什麼都不做）
        let pose=clearPose(player.x,player.y,'scooter',player.heading)?player.heading:null;
        for(const site of pose===null?roadOptions(player.x,player.y,1):[]){ // 只看最近的那一條路（玩家就站在它的車道邊上），不要被附近垂直的巷子牽著走
          const axis=Math.atan2(site.r[3]-site.r[1],site.r[2]-site.r[0]);
          // 只轉到跟目前朝向差 100 度以內的方向：垂直路緣（90 度）可以轉成沿路，但不會把玩家整個掉頭、背對眼前的障礙物上車
          const options=[axis,axis+Math.PI].filter(h=>Math.abs(angleDiff(h,player.heading))<=1.75)
            .sort((a,b)=>Math.abs(angleDiff(a,player.heading))-Math.abs(angleDiff(b,player.heading)));
          pose=options.find(h=>clearPose(player.x,player.y,'scooter',h))??null;
          if(pose!==null)break;
        }
        if(pose===null){emit('curb:hint',{kind:'road'});return;}
        player.heading=pose;
      }
      manualUntil=state.clock+3;
      walkSelected=player.mode!=='foot';
      setMode(walkSelected?'foot':'scooter');
    }
    if (code==='KeyG') setRide(!route);
    if (code==='KeyE' || code==='Space' || code==='Enter') interact();
    if (code==='KeyM') toggleMap();
  }
  function keyUp(event) {keys.delete(event.code);}
  function setJoy(x,y,control) {
    const dx=x-control.x,dy=y-control.y;
    const divisor=Math.max(control.radius,Math.hypot(dx,dy));
    joy.x=dx/divisor;
    joy.y=dy/divisor;
  }
  function pointer(event) {
    if (event.pointerType!=='touch' || (!enabled&&!flight) || paused) return;
    const rect=canvas.getBoundingClientRect();
    const x=event.clientX-rect.left,y=event.clientY-rect.top;
    const control=touchControls(rect.width,rect.height,state.insets,state.googleInset);
    state.touch=true;
    setInputMode('touch');
    if(flight||state.largeMap){
      if(event.type==='pointerdown'&&Math.hypot(x-control.interact,y-control.y)<control.big+4){
        if(flight)beginFlightReturn(true);else toggleMap();
      }
      return;
    }
    if (event.type==='pointerdown') {
      if (Math.hypot(x-control.x,y-control.y)<51 && joystick===null) {
        setRide(false);
        joystick=event.pointerId;
        canvas.setPointerCapture(joystick);
        setJoy(x,y,control);
      } else if(Math.hypot(x-control.interact,y-control.carY)<=control.carRadius)switchCar(); // A26 解鎖前點了會提示
      else if(Math.hypot(x-control.auto,y-control.flightY)<control.small+4)setFlyingTesla(player.vehicle!=='flyingTesla');
      else if (Math.hypot(x-control.auto,y-control.y)<control.small+4) setRide(!route);
      else if (Math.hypot(x-control.interact,y-control.y)<control.big+4) interact();
    }
    if (event.pointerId!==joystick) return;
    if (event.type==='pointermove') setJoy(x,y,control);
    if (['pointerup','pointercancel','lostpointercapture'].includes(event.type)) {
      joystick=null;
      joy.x=0;
      joy.y=0;
    }
  }
  function resetTiming() {
    last=null;
    clearInput();
  }
  const pointerEvents=['pointerdown','pointermove','pointerup','pointercancel','lostpointercapture'];
  const originalTouch=canvas.style.touchAction;
  function bind() {
    canvas.style.touchAction='none';
    window.addEventListener('keydown',keyDown);
    window.addEventListener('keyup',keyUp);
    window.addEventListener('blur',resetTiming);
    canvas.ownerDocument.addEventListener('visibilitychange',resetTiming);
    for (const name of pointerEvents) canvas.addEventListener(name,pointer);
    minimapCanvas.addEventListener('click',mapClick);
    resizer=new ResizeObserver(resize);
    resizer.observe(canvas);
    resizer.observe(minimapCanvas);
    canvas.ownerDocument.addEventListener('fullscreenchange',resize);
  }
  function unbind() {
    canvas.style.touchAction=originalTouch;
    window.removeEventListener('keydown',keyDown);
    window.removeEventListener('keyup',keyUp);
    window.removeEventListener('blur',resetTiming);
    canvas.ownerDocument.removeEventListener('visibilitychange',resetTiming);
    for (const name of pointerEvents) canvas.removeEventListener(name,pointer);
    resizer?.disconnect();
    minimapCanvas.removeEventListener('click',mapClick);
    canvas.ownerDocument.removeEventListener('fullscreenchange',resize);
    resetTiming();
  }
  function followMap(dt) {
    const chase=1-Math.exp(-dt*6);
    camera.x+=(player.x+velocityX*.48-camera.x)*chase;
    camera.y+=(player.y+velocityY*.48-19-camera.y)*chase;
    camera.zoom+=(1-.19*Math.min(1,player.speed/scooterSpeed)-(state.rideBoost??0)*.055-camera.zoom)*chase;
  }
  function trafficLookahead(meters=190){
    if(!route?.length)return null;
    let remaining=meters/metersPerUnit,previous=player;
    for(const point of route){
      const length=distance(point,previous);
      if(length>remaining){
        const t=remaining/length;
        return {x:previous.x+(point.x-previous.x)*t,y:previous.y+(point.y-previous.y)*t,
          heading:Math.atan2(point.y-previous.y,point.x-previous.x)};
      }
      remaining-=length;previous=point;
    }
    return null;
  }
  // A25 a glancing contact slides the scooter along the curb (or wall) and turns it with the
  // edge instead of stopping it. Try directions fanned out from the travel direction; keep
  // the one that preserves the most forward progress with a clear rotated footprint.
  function glide(ox,oy,mx,my,wall){
    const length=Math.hypot(mx,my);
    if(length<1e-6)return false;
    const travel=Math.atan2(my,mx),heading=player.heading,forward=Math.cos(angleDiff(travel,heading))>=0;
    let best=null;
    // 1.3（約 75°）：轉角擦到建築時還能貼著牆滑過去，不會整台停住
    for(const delta of [.18,-.18,.36,-.36,.55,-.55,.78,-.78,1.05,-1.05,1.3,-1.3])for(const yaw of forward?[heading+clamp(delta,-.12,.12),heading]:[heading]){
      const a=travel+delta,reach=length*Math.cos(delta);
      player.heading=yaw;
      const end=yaw!==heading&&wall(ox,oy)?{x:ox,y:oy}:sweep(ox,oy,ox+Math.cos(a)*reach,oy+Math.sin(a)*reach,wall,1.9);
      player.heading=heading;
      const moved=Math.hypot(end.x-ox,end.y-oy),progress=moved*Math.cos(delta);
      if(moved>.02&&(!best||progress>best.progress+1e-6))best={end,delta,yaw,progress,moved};
    }
    if(!best)return false;
    player.heading=best.yaw;
    if(wall(best.end.x,best.end.y)){player.heading=heading;return false;}
    Object.assign(player,best.end);
    const keep=Math.abs(best.delta)<=.56?.97:Math.cos(best.delta),turn=best.delta;
    const c=Math.cos(turn),sn=Math.sin(turn);
    [velocityX,velocityY]=[(velocityX*c-velocityY*sn)*keep,(velocityX*sn+velocityY*c)*keep];
    return true;
  }
  // A25 never leave the player trapped. While the player (or autoride) is trying to move and
  // nothing changes for 2 s, check whether any manoeuvre (forward, back, turning either way)
  // is still possible; if none is, move the player to the nearest legal lane position.
  let stallTime=0,stallPose=null;
  function canManoeuvre(){
    const h=player.heading,fx=Math.cos(h),fy=Math.sin(h),d=.3*speedUnits;
    const test=player.vehicle==='flyingTesla'?(x,y,a)=>!teslaContact(x,y,a):(x,y,a)=>clearPose(x,y,player.mode,a);
    // Only manoeuvres reachable from the current pose count: a footprint already pressed into
    // geometry, or one that can neither drive, back up nor start turning, is trapped.
    if(!test(player.x,player.y,h))return false;
    if(player.mode==='car'&&!player.vehicle){ // A26 a stationary car cannot free itself by turning in place.
      return [-1,1].some(sign=>[.15,.35,.65].every(m=>test(player.x+fx*m*sign*speedUnits,player.y+fy*m*sign*speedUnits,h)));
    }
    return [d,-d].some(m=>test(player.x+fx*m,player.y+fy*m,h))||[.06,-.06].some(t=>test(player.x,player.y,h+t));
  }
  function rescuePlayer(){
    const scooterLike=player.mode==='scooter'||player.vehicle==='flyingTesla';
    let spot=null;
    if(player.vehicle==='flyingTesla'){
      for(const site of roadOptions(player.x,player.y,8)){
        const axis=Math.atan2(site.r[3]-site.r[1],site.r[2]-site.r[0]);
        for(const heading of [axis,axis+Math.PI])if(!spot&&!teslaContact(site.x,site.y,heading))spot={x:site.x,y:site.y,heading};
        if(spot)break;
      }
    }else if(player.mode==='car'){ // A26
      spot=carParking(player,(x,y,a)=>distance(player,{x,y})>.75*speedUnits&&clearPose(x,y,'car',a),25);
    }else{
      const found=legalNear(player,scooterLike?'scooter':'foot',player.heading,true,240);
      if(found&&(!scooterLike||carriagewayAt(found.x,found.y)))spot={...found,heading:player.heading};
      if(!spot)for(const site of roadOptions(player.x,player.y,8)){
        const axis=Math.atan2(site.r[3]-site.r[1],site.r[2]-site.r[0]);
        for(const heading of [axis,axis+Math.PI])if(!spot&&clearPose(site.x,site.y,scooterLike?'scooter':'foot',heading))spot={x:site.x,y:site.y,heading};
        if(spot)break;
      }
    }
    if(!spot)return false;
    impact.cancelAvoid(player);
    Object.assign(player,spot,{speed:0});
    velocityX=velocityY=0;movedForward=0;
    state.viewRevision++;
    emit('player:rescue',{x:player.x,y:player.y});
    emit('curb:hint',{kind:'rescued'});
    if(route&&state.target&&!finalWalk){
      const plan=routeTo(player,state.target);
      if(plan?.length&&!plan.mount){route=plan;detour=null;blocker=null;waiting=0;rideRemaining=rideLength(player,route);
        rideAnchor={goal:distance(player,state.target),time:state.clock};}
    }
    return true;
  }
  function watchStall(dt,input){
    const trying=route?!waitSignal&&!finalWalk&&!teslaHop:input>.035&&!teslaHop;
    if(player.mode==='car'&&!player.vehicle&&!route){ // A26 measure net travel; twitching between two kerbs is still a stall.
      if(!trying||!stallPose||distance(player,stallPose)>.5*speedUnits){stallPose={...player};stallTime=0;return;}
      stallTime+=dt;
      if(stallTime>=2&&!canManoeuvre()){rescuePlayer();stallPose=null;stallTime=0;}
      return;
    }
    const pose=stallPose;
    stallPose={x:player.x,y:player.y,heading:player.heading};
    if(!trying||!pose){stallTime=0;return;}
    const moved=distance(player,pose)>.02*speedUnits; // turning in place alone does not free a trapped player
    stallTime=moved?0:stallTime+dt;
    // 手動騎機車頂著轉角（還能倒車所以不算受困）：1.2 秒沒前進就把車頭轉成沿最近那條路的方向，讓玩家能順勢騎出去
    if(!route&&player.mode==='scooter'&&!player.vehicle&&stallTime>=1.2&&!curbContact(player.x,player.y,radius.rider+.15*speedUnits,.52*speedUnits,player.heading)){ // 頂著路緣是規則（要下車或倒車），不自動轉
      for(const site of roadOptions(player.x,player.y,1)){
        const axis=Math.atan2(site.r[3]-site.r[1],site.r[2]-site.r[0]);
        const best=[axis,axis+Math.PI].sort((a,b)=>Math.abs(angleDiff(a,player.heading))-Math.abs(angleDiff(b,player.heading)))[0];
        if(Math.abs(angleDiff(best,player.heading))>.05&&Math.abs(angleDiff(best,player.heading))<1.75&&clearPose(player.x,player.y,'scooter',best)){
          player.heading=best;velocityX=0;velocityY=0;stallTime=0;return;
        }
      }
    }
    if(stallTime<2)return;
    if(!canManoeuvre()||route&&stallTime>=4){
      if(route&&(player.mode==='car'||canManoeuvre())){ // A26 recover along the planned lane instead of oscillating between two parking poses.
        escapeAfter=0;waiting=Math.max(waiting,7);stallTime=1;return;
      }
      stallTime=0;
      rescuePlayer();
    }
  }
  function update(dt) {
    state.clock+=dt;
    if(flight){updateFlight();return;}
    if(state.largeMap)return;
    updateOfficeDoor(dt);
    if(!nearOfficeDoor(player,6))officeParking=false;
    if(!route&&player.mode==='scooter'&&(nearOfficeDoor(player,3)||[...venues.values()].some(v=>atVenueMouth(v,player)&&Math.cos(player.heading)*v.cos+Math.sin(player.heading)*v.sin>.2))){ // A27 plazas may have a flush curb；只在車頭朝向門口時才停車，從家門口騎出去不會被拉下車
      officeParking=true;walkSelected=true; // A27 stay on foot after parking
      setMode('foot');emit('curb:hint',{kind:'parked'}); // A24
    }
    crashCooldown=Math.max(0,crashCooldown-dt);
    state.shake=Math.max(0,state.shake-dt*2.9);
    for (const [id,bubble] of state.speech) if (bubble.until<=state.clock) state.speech.delete(id);
    space.clear();
    const activeCars=[];
    const playerRadius=player.mode==='car'?carLength:player.mode==='scooter'?radius.rider:radius.foot;
    if((player.altitude??0)<1.2){
      if(player.vehicle==='flyingTesla'){
        teslaBody={...player,mode:undefined,width:teslaWidth};
        teslaCollider=space.put(teslaBody,teslaLength,'player'); // A26
      }
      else space.put(player,playerRadius,'player');
    }
    for(const person of state.npcs)space.put(person,radius.foot,'person');
    for(const person of streetCrowds)space.put(person,radius.foot,'person');
    if(staticRegistry!==state.staticColliders){
      staticRegistry=state.staticColliders;staticSpace.clear();
      // A14 impact
      parkedColliders.clear();
      for(const prop of staticRegistry??[]){
        if(impact.skipFixture(prop))continue;
        const item=staticSpace.put(prop,prop.r,'static');
        if(prop.type==='parked')parkedColliders.set(prop,item);
      }
    }
    const outsideView=body=>distance(body,player)>165/metersPerUnit&&
      !state.inActorView?.(body,true);
    featured.indexParked(state,space,staticSpace,radius,impact,outsideView); // A22
    for(const walker of state.walkers){
      walker.nearby=distance(walker,player)<300/metersPerUnit;
      walker.collider=space.put(walker,walker.r??radius.foot,'person');
    }
    obstacleSpace.clear();
    const obstacles=[...(options.extraObstacles?.()??[]),...impact.obstacles()];
    hasTrafficObstacles=obstacles.length>0;
    for(const obstacle of obstacles)obstacleSpace.put(obstacle,obstacle.r,'obstacle');
    const flash=state.time>=23||state.time<6;
    const flow={time:state.time,queues:new Map(),crossing:new Map(),walker:Boolean(route&&(finalWalk||boarding)&&player.mode==='foot'&&!player.vehicle),
      key:node=>flash?(crossingForNode.get(node)?.node??node):node}; // A24
    const target=!route&&density>=.95?Math.min(trafficTarget,110):trafficTarget;
    let excess=state.cars.length-target;
    state.cars=state.cars.filter(car=>{
      // A14 impact
      if(car.impact){
        if(!impact.retire(car,outsideView(car)))return true;
        presentCars.delete(car.id);
        return false;
      }
      // A25 a dead end with no way out (the map edge of a divided road): leave there instead of
      // parking in the lane; only far from the player so nothing vanishes next to them.
      if(car.terminal&&(outsideView(car)||distance(car,player)>60/metersPerUnit)){
        presentCars.delete(car.id);
        return false;
      }
      // A25 an off-view car that has not progressed for 2.2 s is respawned elsewhere (never in view).
      if(car.stuck>2.2&&car!==blocker&&(state.inActorView?!state.inActorView(car,true):outsideView(car))){
        state.trafficRecycles=(state.trafficRecycles??0)+1;
        presentCars.delete(car.id);
        return false;
      }
      if(!outsideView(car)||(excess<=0&&distance(car,player)<300/metersPerUnit))return true;
      excess--;
      presentCars.delete(car.id);
      return false;
    });
    for(const car of state.cars)activeCars.push([car,space.put(car,colliderRadius(car),'vehicle')]);
    const canSpawn=body=>priming||outsideView(body);
    const offCamera=body=>{
      const dx=body.x-player.x,dy=body.y-player.y;
      if(Math.hypot(dx,dy)<55*speedUnits)return false;
      if(state.inActorView)return !state.inActorView(body,true);
      return dx*Math.cos(player.heading)+dy*Math.sin(player.heading)<-35*speedUnits;
    };
    const addCar=(seed,headway,local=false)=>{
      const car={...seed};
      // An ambient scooter needs a safe waiting point at the next junction.
      if(car.scooter&&(obstructsEntrance(car.x,car.y,scooterReach)||
        obstructsEntrance(car.end.x,car.end.y,scooterStopReach)))return;
      const quietSide=local&&offCamera(car);
      if(car.scooter&&!String(car.id).startsWith('q')&&state.cars.some(other=>other.scooter&&
        other.previous===car.previous&&other.node===car.node&&distance(other,car)<11*speedUnits))return;
      if(roadNodes[car.node].around.length>2&&distance(car,car.end)<stopLine(car)||
        roadNodes[car.previous].around.length>2&&distance(car,roadNodes[car.previous])<Math.min(5*speedUnits,car.segmentLength*.2)||
        presentCars.has(car.id)||car.laneWidth<serviceRoadWidth(car)||distance(car,player)>(local?315:275)/metersPerUnit||
        curbContact(car.x,car.y,colliderRadius(car),(car.scooter?.37:car.service==='bus'?1.25:car.service?1.02:.95)*speedUnits,car.heading)|| // A24
        !(canSpawn(car)||quietSide)||worldContact(car.x,car.y,colliderRadius(car),(car.scooter?.37:car.service?1.02:.95)/metersPerUnit,car.heading)||
        npcTrafficSpace.hit(car.x,car.y,colliderRadius(car)+headway,car))return;
      featured.dressArrival(car,state.clock); // A22 skin an admitted traffic body.
      presentCars.add(car.id);state.cars.push(car);
      activeCars.push([car,space.put(car,colliderRadius(car),'vehicle')]);
    };
    if(density>=.45&&(priming?!primedPacks:state.clock>=packClock)){
      primedPacks=priming;
      packClock=state.clock+4;
      for(const pack of state.cars.length<target?localPacks(player):[]){
        if(!priming&&(!pack.signal||!outsideView(pack)))continue;
        if(density>=.95&&!pack.signal)continue;
        const limit=Math.min(target,state.cars.length+Math.max(8,Math.round(pack.size*density)));
        const initial=state.cars.length;
        for(let j=0;j<pack.size&&state.cars.length<limit;j++){
          const seed=packScooter(pack,j,false,density<.95);
          if(!seed)continue;
          if(priming&&distance(seed,player)<6*speedUnits)continue;
          addCar(seed,.08*speedUnits);
        }
        if(state.cars.length-initial<4)continue;
        // Riders that finished the first stage wait at the outer edge of the
        // perpendicular approach and depart on its own ordinary signal phase.
        const turn=(signalPacks.get(pack.signal)??[]).find(arm=>
          Math.abs(angleDiff(arm.heading,pack.heading)+Math.PI/2)<.36&&
          arm.signal?.twoStage&&waitSeconds(arm.signal,signalGroup(arm.signal,Math.cos(arm.heading),Math.sin(arm.heading)),state.clock,state.time)>0);
        if(turn)for(let j=0;j<3&&state.cars.length<target;j++){
          const seed=packScooter(turn,j,true);
          if(seed&&distance(seed,player)>6*speedUnits)addCar(seed,.08*speedUnits);
        }
        break;
      }
    }
    if(priming&&density>=.40)for(const seed of streetTraffic){
      if(state.cars.length>=Math.ceil(target*(density>=.95?.77:.57)))break;
      addCar(seed,8);
    }
    if(!priming&&!route&&density>=.95&&state.clock>=nextTrafficRefresh){
      nextTrafficRefresh=state.clock+.8;
      const goal=Math.min(target,state.cars.length+9);
      if(!peakSeedOrigin||distance(peakSeedOrigin,player)>16*speedUnits||
        Math.abs(angleDiff(player.heading,peakSeedOrigin.heading))>.45){
        peakSeedOrigin={x:player.x,y:player.y,heading:player.heading};
        peakSeeds=nearbyStreetTraffic(player,true);
      }
      for(const seed of peakSeeds){
        if(state.cars.length>=goal)break;
        addCar(seed,1.5*speedUnits,true);
      }
    }
    if(!priming&&density>=.40&&density<.95&&state.clock>=nextTrafficRefresh){
      nextTrafficRefresh=state.clock+1.45;
      const focuses=route?[112,202,265].map(m=>trafficLookahead(m)).filter(Boolean):[player];
      for(const focus of focuses){
        const close=state.cars.filter(car=>distance(car,focus)<46/metersPerUnit).length;
        const goal=Math.min(trafficTarget+12,state.cars.length+Math.min(3,7-close));
        if(state.cars.length>=goal)continue;
        for(const seed of nearbyStreetTraffic(focus)){
          if(state.cars.length>=goal)break;
          addCar(seed,8,true);
        }
      }
    }
    for(let attempts=0;attempts<32&&state.cars.length<target;attempts++)addCar(pool[spawnCursor++%pool.length],1.5*speedUnits);
    const neonEvening=(state.time>=18||state.time<5)&&neonDistrict(player.x,player.y); // A22 night crowd
    if(density>0)featured.approach(state,metersPerUnit); // A22 service the cadence in stable queues.
    if(density>=.2&&(priming?state.clock===0:state.inActorView&&state.clock>=nextPedestrianRefresh)){
      nextPedestrianRefresh=state.clock+1.55;
      if(!priming&&state.inActorView){
        state.walkers=state.walkers.filter(walker=>{
          // A22 retire extra evening routes after dawn or district exit once out of view.
          if(walker.zone&&!walkScheduled(walker,state.time))return state.inActorView(walker,true);
          if(!neonEvening&&walker.localId?.startsWith('evening:'))return state.inActorView(walker,true);
          return !walker.localId||distance(walker,player)<425/metersPerUnit||state.inActorView(walker,true);
        });
      }
      const focuses=priming?[0,52,105].map(m=>({
        x:player.x+Math.cos(player.heading)*m/metersPerUnit,
        y:player.y+Math.sin(player.heading)*m/metersPerUnit,heading:player.heading,
      })):route?[56,117,178,242].map(m=>trafficLookahead(m)).filter(Boolean):[player];
      const localIds=new Set(state.walkers.map(walker=>walker.localId));
      for(const focus of focuses){
        const promenades=districtWalks(focus,state.time);
        const target=pedestrianTarget(focus,state.time,neonEvening&&neonDistrict(focus.x,focus.y));
        let remaining=target-state.walkers.filter(walker=>distance(walker,focus)<41/metersPerUnit).length;
        if(remaining<=0)continue;
        const sidewalk=density>=.4&&(density<.95||neonEvening||target>7)?nearbySidewalks(focus,neonEvening):[];
        for(const seed of [...promenades,...sidewalk]){
          const walker={...seed};
          if(priming&&distance(walker,player)<6*speedUnits)continue;
          if(!remaining)break;
          if(localIds.has(walker.localId)||(!priming&&(distance(walker,player)<40/metersPerUnit||
              !state.inActorView||state.inActorView(walker,true)))||trafficSpace.hit(walker.x,walker.y,(walker.r??radius.foot)+2,walker))continue;
          if(!clearWalkingPath(walker))continue;
          walker.collider=space.put(walker,walker.r??radius.foot,'person');
          state.walkers.push(walker);localIds.add(walker.localId);remaining--;
        }
      }
    }
    for(let i=pendingWalkers.length-1;i>=0;i--){
      const walker=pendingWalkers[i];
      if(walker.crossing&&!walker.arm){ // A24 find a clear start at either real curb.
        if(distance(walker.crossing,player)>320*speedUnits||!canSpawn(walker))continue;
        let paths=crossingPaths.get(walker.crossing);
        if(!paths){
          paths=[];
          for(const a of walker.crossing.approaches.filter(a=>a.walk)){
            const w=a.walk,side=w.span/2+.55;
            for(const shift of [0,.45,-.45]){
              const cx=w.x+w.dx*shift,cy=w.y+w.dy*shift;
              const point=s=>({x:(cx-w.dy*s)*speedUnits,y:(cy+w.dx*s)*speedUnits});
              const legal=s=>{const p=point(s);return !worldContact(p.x,p.y,radius.foot)&&!staticSpace.hit(p.x,p.y,radius.foot);};
              if(![-side,-side+.5,0,side-.5,side].every(legal))continue;
              for(const sign of [-1,1])paths.push({...point(sign*side),shift,arm:a,toSide:-sign});
              break;
            }
          }
          crossingPaths.set(walker.crossing,paths);
        }
        const path=paths.find(p=>canSpawn(p)&&!trafficSpace.hit(p.x,p.y,radius.foot+2,walker));
        if(!path)continue;
        Object.assign(walker,path);
      }
      if(!canSpawn(walker)||worldContact(walker.x,walker.y,radius.foot)||trafficSpace.hit(walker.x,walker.y,(walker.r??radius.foot)+2,walker))continue;
      pendingWalkers.splice(i,1);
      walker.collider=space.put(walker,walker.r??radius.foot,'person');
      state.walkers.push(walker);
    }
    let passage=null;
    if(route){
      // 讓道的範圍：主角接下來的路線。原本固定 22 公尺、最多 5 小段，配速每秒一兩百公尺時 0.15 秒就騎完了，
      // 橫向的車照樣開進路線，主角一頭頂上它的車門、兩邊互等（breakfast→office 在 (1273,3133) 的巷口）。
      // 現在涵蓋接下來約 2 秒會騎到的路段（最多 45 小段）：還沒進到路線上的車在外面等主角過去，已經在路線上的車照常開
      // 飛在空中時底下的車不必讓（只留原本的 22 公尺，降落時用得到）
      const spans=[],reach=player.vehicle==='flyingTesla'?210:Math.max(210,Math.max(paceNow,cruise)*2);
      let previous=player,left=reach,x0=player.x,x1=player.x,y0=player.y,y1=player.y;
      for(const next of detour?[detour,...route]:route){
        const gap=distance(previous,next);
        if(gap<.1)continue;
        const part=Math.min(gap,left)/gap,ex=previous.x+(next.x-previous.x)*part,ey=previous.y+(next.y-previous.y)*part;
        spans.push([previous.x,previous.y,ex,ey]);
        x0=Math.min(x0,ex);x1=Math.max(x1,ex);y0=Math.min(y0,ey);y1=Math.max(y1,ey);
        left-=gap;
        if(left<=0||spans.length>=(reach>210?45:5))break;
        previous=next;
      }
      if(spans.length){
        const slowLead=rideWait>4&&followingDelay()>2,pad=70;
        passage={x:player.x,y:player.y,priority:waiting>=1.2||slowLead,spans,blocker:slowLead?followedCar:blocker,x0:x0-pad,x1:x1+pad,y0:y0-pad,y1:y1+pad};
      }
    }
    for(const [car] of activeCars){
      if(car.leaving&&distance(car,roadNodes[car.leaving.node])>9*speedUnits)car.leaving=null;
      if(car.leaving)flow.crossing.set(flow.key(car.leaving.node),car.leaving);
      if(car.committed)flow.crossing.set(flow.key(car.node),{approach:car.approach,next:car.nextEdge?.to});
      if(car.queuedAt==null||car.committed||car.exitBlocked||signalAt(car,roadNodes[car.node],state.time,state.clock)===false)continue;
      const oldest=flow.queues.get(flow.key(car.node));
      if(!oldest||car.queuedAt<oldest.queuedAt)flow.queues.set(flow.key(car.node),car);
    }
    // A14 impact
    const impactColliders=new Map();
    const indexImpact=car=>{
      space.remove(impactColliders.get(car),car);
      if(car.impact.air>=1){impactColliders.delete(car);return;}
      impactColliders.set(car,space.put(car,colliderRadius(car),'vehicle'));
    };
    for(const [car,c] of activeCars){
      impactColliders.set(car,c);
      if(car.impact)indexImpact(car);
    }
    for(const car of featured.parked)if(car.impact)impactColliders.set(car,car.collider); // A22
    for(const car of impact.parkedVehicles()){
      if(car.impact&&!impact.retire(car,outsideView(car)))indexImpact(car);
    }
    impact.advance(dt,{hit:(x,y,r,car,p,heading)=>p.air>=1?null:
      space.hit(x,y,r,carProbe(car,heading)),moveCollider:indexImpact});
    for(const [car,c] of activeCars){
      if(car.impact){
        space.remove(c);
        if(impactColliders.get(car)===c&&car.impact.air<1)indexImpact(car);
        continue;
      }
      space.remove(c);
      const x=car.x,y=car.y;
      // A14 impact：先讓車避開翻覆的車，避不開才照 A15 的車流規則行駛
      if(!impact.avoid(car,dt,npcTrafficSpace,car.roadEdge&&impact.hasWrecks()?{guard:incidentGuard(car,car.approach)}:undefined))advanceCar(car,dt,player,state.clock,npcTrafficSpace,passage,flow);
      // A24 enforce the stop plane on the final sweep, including A14 bypass and yield.
      const moved=Math.hypot(car.x-x,car.y-y);
      if(moved>.001){
        const ux=(car.x-x)/moved,uy=(car.y-y)/moved;
        const front=colliderRadius(car)*metersPerUnit-(car.scooter?.825:0);
        const gate=gateAhead({x,y},ux,uy,moved*metersPerUnit+.015,front);
        if(gate&&signalState(gate.j,state.clock,state.time)[gate.a.groupName]==='red'&&gate.distance<moved*metersPerUnit){
          const step=Math.max(0,gate.distance-.025)*speedUnits;
          car.x=x+ux*step;car.y=y+uy*step;car.speed=0;car.redWait=true;
        }
      }
      car.trafficVX=dt>0?(car.x-x)/dt:0;
      car.trafficVY=dt>0?(car.y-y)/dt:0;
      space.put(car,colliderRadius(car),'vehicle');
    }
    const moveWalker=(walker,x,y)=>{
      if(walker.collider)space.remove(walker.collider,walker);
      walker.movingSpeed=0;
      const step=dt*(walker.role==='cyclist'?4.6:walker.role==='runner'?2.8:1.45)/metersPerUnit,len=Math.hypot(x-walker.x,y-walker.y);
      if(step===0){x=walker.x;y=walker.y;} // A24 keep priming stationary
      else if(len>step){x=walker.x+(x-walker.x)*step/len;y=walker.y+(y-walker.y)*step/len;}
      if(!worldContact(x,y,walker.r??radius.foot,walker.width??radius.foot,walker.heading)&&!trafficSpace.hit(x,y,walker.r??radius.foot,walker)){
        walker.movingSpeed=dt>0?Math.min(2.2,Math.hypot(x-walker.x,y-walker.y)*metersPerUnit/dt):0;
        walker.x=x;walker.y=y;
      }
      space.put(walker,walker.r??radius.foot,'person');
    };
    for (const walker of state.walkers) {
      if(!walker.nearby)continue;
      const photo=!walker.crossing&&featured.photoTarget(walker,state.clock,metersPerUnit); // A22
      walker.takingPhoto=Boolean(photo);
      if(photo){
        walker.heading=Math.atan2(photo.y-walker.y,photo.x-walker.x);
        walker.movingSpeed=0;
        continue;
      }
      if(walker.crossing) {
        // A24 persist the trip once a foot steps onto the zebra.
        const {walk,groupName}=walker.arm,side=(walk.span/2+.55)/metersPerUnit;
        const lights=signalState(walker.crossing,state.clock,state.time);
        const allowed=lights[groupName==='a'?'b':'a']==='green';
        if(!walker.onZebra&&!allowed)continue;
        const sign=walker.toSide??1;
        const x=(walk.x+walk.dx*walker.shift)*speedUnits-walk.dy*side*sign;
        const y=(walk.y+walk.dy*walker.shift)*speedUnits+walk.dx*side*sign;
        moveWalker(walker,x,y);
        if(walker.movingSpeed>0)walker.onZebra=true;
        if(Math.hypot(x-walker.x,y-walker.y)<.1){walker.onZebra=false;walker.toSide=-sign;}
        walker.heading=Math.atan2(walk.dx*sign,-walk.dy*sign);
        continue;
      }
      const {x,y,dx,dy}=walker.path;
      const pace=walker.role==='cyclist'?4.2:walker.role==='runner'?2.6:1.3;
      const phase=state.clock*pace/(Math.max(4,Math.hypot(dx,dy)*metersPerUnit)*.46)+walker.phase;
      const travel=.5+.46*Math.sin(phase);
      moveWalker(walker,x+dx*travel,y+dy*travel);
      walker.heading=Math.atan2(dy,dx)+(Math.cos(phase)<0?Math.PI:0);
    }
    let dx=enabled?joy.x:0,dy=enabled?joy.y:0;
    for (const key of keys) {
      const [mx,my]=keysForMove.get(key);
      dx+=mx;
      dy+=my;
    }
    if(enabled&&dt>0)watchStall(dt,Math.min(1,Math.hypot(dx,dy))); // A25
    if(pendingRide&&!teslaHop&&player.vehicle==='flyingTesla'){pendingRide=false;setRide(true);} // A25 resume after landing
    if(player.vehicle==='flyingTesla'){
      if(route&&enabled&&!teslaHop){cruiseAlong(dt);followMap(dt);if(player.vehicle==='flyingTesla'||!route){updateLocation();updateContext();}return;} // 自動前往
      if(enabled||teslaHop)steerTesla(dt,dx,dy);
      followMap(dt);
      if(!teslaHop){updateLocation();updateContext();}
      return;
    }
    const magnitude=Math.hypot(dx,dy);
    const input=Math.min(1,magnitude);
    if(input>.035&&!route&&!walkSelected&&!officeParking&&player.mode==='foot'&&!activeVenue(player)){ // A27 stay on foot in a lobby
      const mount={...player,mode:'scooter',ignore:player};
      if(!worldContact(mount.x,mount.y,radius.rider,.37/metersPerUnit,mount.heading)&&
        !trafficSpace.hit(mount.x,mount.y,radius.rider,mount))setMode('scooter');
    }
    if(boarding&&route&&enabled){updateBoarding(dt);followMap(dt);updateLocation();updateContext();return;} // A25
    if(finalWalk&&route&&enabled){ // A24 foot-only final leg, retaining autoride cancellation and arrival events
      const goal=finalWalk, next=route[0]??goal, gap=distance(player,next);
      if(finalPaceFor!==finalWalk){
        finalPaceFor=finalWalk;walkBest=Infinity;walkPushed=false;
        // 第一段（走到門口前或入口）先規劃一條繞開建築的路，沿路走過去，不再直線走到被擋住才換位
        const first=route[0],path=first&&distance(player,first)>3*speedUnits?footPath(player,first):null;
        if(path)route.splice(0,1,...path);
        finalPace=autoWalkPace(rideLength(player,route)); // 自動前往的步行段用小跑步，遠的用衝刺
        walkOverdue=state.clock+rideLength(player,route)/finalPace+2; // 這段路照理幾秒走完，再給 2 秒
      }
      const heading=Math.atan2(next.y-player.y,next.x-player.x),step=Math.min(gap,finalPace*dt);
      // 走得比預計久 2 秒以上（被車、人擋著繞不過去）：剩下的路不再讓車與人，只避開建築、路邊物件與門，照固定障礙的路徑直接走過去。
      // 這是連續的移動；整個人換位（下面的 legalNear）仍留作最後手段
      const pushing=state.clock>walkOverdue;
      if(pushing&&!walkPushed){
        walkPushed=true;
        const to=route[0]??goal,path=distance(player,to)>speedUnits?footPath(player,to):null;
        if(path)route.splice(0,1,...path);
        if(rideDebug){const t=state.rideStats??={};t.walkPush=(t.walkPush??0)+1;}
      }
      const clear=pushing?(x,y)=>Boolean(worldContact(x,y,radius.foot)||trafficSpace.hit(x,y,radius.foot,{mode:'foot',heading,ignore:player},item=>item.kind==='vehicle'||item.kind==='person')):
        (x,y)=>!clearPose(x,y,'foot',heading);
      const pos=sweep(player.x,player.y,player.x+Math.cos(heading)*step,player.y+Math.sin(heading)*step,clear,2);
      player.speed=dt?distance(player,pos)/dt:0;
      Object.assign(player,pos,{heading});
      // A26 finish longer walks from car-accessible curb parking：有在接近終點才算「還在走」。原本只看有沒有在動，
      // 在門口被擋住、左右來回換路線（每 0.6 秒動一下）時計時器一直被重設，永遠走不到也不會啟動脫困
      // 「接近」看的是沿路徑剩下的距離：繞過建築時離終點的直線距離會先變遠
      const walkLeft=rideLength(player,route);
      if(carWalk&&walkLeft<walkBest-.3*speedUnits){walkBest=walkLeft;finalWalkSince=state.clock;}
      if(distance(player,next)<(route.length>1&&next!==doorstep?.05:.12)*speedUnits)route.shift(); // 中途的路徑點要踩準：偏一點下一段就可能擦到牆角
      if(doorstep&&distance(player,doorstep)<.15*speedUnits)doorstep=null; // A27 approach the sensor before planning through a closed door
      const venue=venues.get(state.target?.id); // A27 finish inside the doorway and never skip through a wall
      if(venue&&activeVenue(player)===venue||!venue&&distance(player,goal)<.06*speedUnits&&(carWalk||surfaceAt(player.x,player.y)))setRide(false,'arrived');
      // 終點被人或物件占住時不要一直走：步行 8 秒後已在地點範圍內就算抵達
      else if(!venue&&!carWalk&&state.clock-finalWalkSince>8&&state.target&&distance(player,state.target)<=locationRadius)setRide(false,'arrived');
      // A25 never park forever on a blocked final walk: step to the entrance and finish.
      else if(!venue&&state.clock-finalWalkSince>(carWalk?2.5:12)){ // 停車點離得遠（carWalk）時 finalWalkSince 只在走不動時才累計：2.5 秒走不動就是真的被擋住，不用站 12 秒
        const spot=legalNear(goal,'foot',heading,false,60);
        if(spot){Object.assign(player,spot);state.viewRevision++;}
        updateLocation();
        setRide(false,'arrived');
      }
      else if(venue&&doorstep&&state.clock-finalWalkSince>(carWalk?2.5:12)){ // A26+A27 a long walk from curb parking can stall on a detour: step to the spot outside the doors, then walk in through the doorway
        const spot=legalNear(doorstep,'foot',heading,false,30);
        if(spot){Object.assign(player,spot);state.viewRevision++;doorstep=null;route=[finalWalk];finalWalkSince=state.clock;}
        else{setRide(false,'cancelled');rideFailed('route');}
      }
      else if(venue&&state.clock-finalWalkSince>45){ // A27 report an occupied approach without moving the avatar through it
        setRide(false,'cancelled');rideFailed('route');
      }
      else if(step>0&&player.speed<.1*speedUnits&&state.clock>=nextReroute){
        nextReroute=state.clock+.6;
        const clearPath=(a,b)=>{
          const end=sweep(a.x,a.y,b.x,b.y,clear,1.5);
          return distance(end,b)<.01;
        };
        // A27 a person can occupy the middle of a wide doorway. Route to an accessible point inside.
        const endpoints=doorstep?[doorstep]:venue?[goal,...[-1,1].map(s=>venuePoint(venue,s*(venue.opening/2-.48),1.42))]:[goal];
        let rerouted=false;
        for(const endpoint of endpoints){
          if(clear(endpoint.x,endpoint.y))continue;
          const path=aroundObstacle(player,endpoint,clearPath,Boolean(venue));
          if(path){route=doorstep?[...path,goal]:path;rerouted=true;break;}
        }
        // 離得還遠（停車點到門口幾十公尺）：小範圍繞不過去，就連同眼前的人車一起避開、重找整條路
        if(!rerouted){
          const to=doorstep??goal,path=distance(player,to)>6*speedUnits?footDetour(to):null;
          if(path){route=doorstep?[...path,goal]:path;rerouted=true;}
        }
        if(rerouted)walkBest=rideLength(player,route); // 計時不重設：換了路還是走不動，照樣啟動下面的最後手段
      }
      followMap(dt);updateLocation();updateContext();return;
    }
    const driving=player.mode==='car',scooter=driving||player.mode==='scooter'; // A26
    const bodyMode=driving?'car':'scooter';
    const r=driving?carLength:scooter?radius.rider:radius.foot;
    const maxSpeed=scooter?ridingSpeed():1.39/metersPerUnit;
    // A25 rider-relative controls: up/down are throttle and brake/reverse, left/right steer from the current heading.
    const throttle=clamp(-dy,-1,1),steer=clamp(dx,-1,1);
    if(driving)state.carSteer=steer; // A26
    const forwardSpeed=Math.min(velocityX*Math.cos(player.heading)+velocityY*Math.sin(player.heading),movedForward+.3*speedUnits);
    let brakingInput=false;
    if(input>.035&&!route){
      if(Math.abs(steer)>.05){
        const metres=Math.abs(forwardSpeed)*metersPerUnit;
        const rate=scooter?Math.min(1.2+metres*.9,Math.max(.9,4.6-Math.abs(forwardSpeed)*.018)):3.2;
        const yawRate=driving?clamp(forwardSpeed*metersPerUnit/5.8,-.9,1.25):rate; // A26 bicycle-model turning radius
        const angle=player.heading+steer*yawRate*dt;
        const free=(x,y)=>driving?clearPose(x,y,'car',angle):!curbContact(x,y,r,.37*speedUnits,angle)&& // A24 rotating scooter footprint
          !worldContact(x,y,r,.37/metersPerUnit,angle)&&
          !trafficSpace.hit(x,y,r,{...player,heading:angle,ignore:player});
        if(!scooter)player.heading=angle;
        else{
          // A25 a nose pressed against a kerb can still swing away: pivot about the rear wheel
          // by easing the centre back a few centimetres when the in-place rotation is blocked.
          const bx=-Math.cos(player.heading),by=-Math.sin(player.heading);
          const spot=[0,.06,.12,.2,.3].map(m=>({x:player.x+bx*m*speedUnits,y:player.y+by*m*speedUnits})).find(p=>free(p.x,p.y));
          if(spot){
            // Keep the travelling velocity aligned with the new heading.
            const delta=angle-player.heading,c=Math.cos(delta),s=Math.sin(delta);
            [velocityX,velocityY]=[velocityX*c-velocityY*s,velocityX*s+velocityY*c];
            player.heading=angle;player.x=spot.x;player.y=spot.y;
          }
        }
      }
      if(throttle<-.05){
        if(scooter&&forwardSpeed>.6*speedUnits){brakingInput=true;state.reversing=false;}
        else{
          state.reversing=true;
          // Drop stale forward velocity left over from a blocked frame.
          const fx=Math.cos(player.heading),fy=Math.sin(player.heading),vf=velocityX*fx+velocityY*fy;
          const excess=vf-Math.max(0,movedForward);
          if(excess>0){velocityX-=fx*excess;velocityY-=fy*excess;}
        }
      }else state.reversing=false;
    }
    if(input<=.035||route)state.reversing=false;
    const drive=Math.max(0,throttle);
    let targetSpeed=input>.035&&!route?(state.reversing?-(scooter?1.35:.8)/metersPerUnit*Math.abs(throttle):brakingInput?0:maxSpeed*drive):0;
    if(scooter&&!driving&&!route&&targetSpeed>0){ // A26 car impacts use the actual swept contact.
      const fx=Math.cos(player.heading),fy=Math.sin(player.heading);
      let lead=null,clearance=Infinity;
      for(const car of state.cars){
        const x=car.x-player.x,y=car.y-player.y;
        const along=x*fx+y*fy;
        if(along<=0||along>30*speedUnits||Math.abs(y*fx-x*fy)>(car.scooter?.85:1.45)*speedUnits)continue;
        const gap=along-colliderRadius(car)-radius.rider;
        if(gap<clearance){clearance=gap;lead=car;}
      }
      if(lead){
        const leadSpeed=Math.max(0,lead.speed*Math.cos(lead.heading-player.heading));
        const safe=Math.max(0,clearance-1.65*speedUnits);
        const cap=Math.min(leadSpeed+safe*1.9,Math.sqrt(leadSpeed**2+2*braking*safe));
        targetSpeed=Math.min(targetSpeed,cap);
        // A25 rider-relative controls: the rider steers past a slow leader; only the speed is capped here.
        const current=Math.hypot(velocityX,velocityY);
        if(current>cap){velocityX*=cap/current;velocityY*=cap/current;}
      }
    }
    const blend=scooter?1-Math.exp(-dt*(brakingInput?7.5:input>0?4.9:3.4)):1;
    velocityX+=(Math.cos(player.heading)*targetSpeed-velocityX)*blend;
    velocityY+=(Math.sin(player.heading)*targetSpeed-velocityY)*blend;
    const squeezing=Boolean(route)&&squeezeUntil>state.clock,hopping=Boolean(route)&&hopUntil>state.clock;
    if(!squeezing&&squeezeSet.size)squeezeSet.clear();
    const squeezed=item=>item.kind==='vehicle'&&squeezeSet.has(item.body);
    const contact=(x,y)=>{
      if(squeezing)return squeezeAll?null:trafficSpace.hit(x,y,r,player,squeezed); // 擠過去：只有正在擠的那幾台車不擋，其他車、人、路邊物件照擋
      const item=trafficSpace.hit(x,y,r,player);
      return dodgeUntil>state.clock&&item?.kind==='vehicle'&&!item.body?.parked&&item.body?.type!=='parked'&&!(item.body?.speed<=0)?null:item; // 閃開只穿過行駛中的車流，停著的車不能穿
    };
    const terrain=(x,y)=>driving?(route&&narrowLane(x,y)?'curb':carTerrain(x,y,player.heading)):scooter&&!hopping&&curbContact(x,y,r,.37*speedUnits,player.heading)?'curb':worldContact(x,y,r,scooter?.37/metersPerUnit:r,scooter?player.heading:0); // A26
    const wall=(x,y)=>Boolean(terrain(x,y)||contact(x,y));
    // 車身朝 a→b 的方向，從 a 走到 b 會不會碰到東西（test 預設是 wall；每 0.2 公尺取樣，和實際移動相同）
    const segmentFree=(ax,ay,bx,by,test=wall,step=2)=>{
      const keep=player.heading;
      player.heading=Math.atan2(by-ay,bx-ax);
      const end=sweep(ax,ay,bx,by,test,step);
      player.heading=keep;
      return end.x===bx&&end.y===by;
    };
    // 機車、代步車自動前往的退路——從擋路的車旁邊擠過去（鑽車縫）。
    // 平常的超車要旁邊有放得下整個車身的空隙；巷子裡前車停著、或一路跟著慢車時沒有這種空隙，原本就一直等：
    // 等 7 秒後整台車被「脫困移位」往前換位 18–30 公尺（瞬間移動），或者乾脆卡到超時。
    // 現在被車擋住 0.5 秒、或跟在慢車後面超不過去累計 0.8 秒（另外兩種算法見下面觸發的地方），就改成擠過去：
    // 接下來 2.5 秒「擋路的那台車」不擋機車（squeezeSet；途中又被別台車擋住 0.5 秒，那一台也加進來），
    // 並在它旁邊找一條貼著它過去的路——先找完全不重疊的（車身間留 0.15 公尺），放不下就讓車身和它重疊 0.1、0.35、0.6 公尺，
    // 都不行才直接從它的位置過去。先找連其他車也碰不到的路，沒有才找只避開固定障礙的。
    // 路緣、建築、行人、停在路邊的車、沒擋到路的其他車照樣要閃，所以是連續的移動，不是換位。
    const squeezePast=(body,to)=>{
      if(!(squeezeUntil>state.clock))squeezeSet.clear();
      if(body)squeezeSet.add(body);
      squeezeUntil=state.clock+2.5;squeezeAll=false;heldBack=0;pinned=0;detour=null;
      if(rideDebug){const t=state.rideStats??={};t.squeeze=(t.squeeze??0)+1;}
      const gap=distance(player,to);
      if(!body||body.x==null||gap<1.5*speedUnits)return;
      const ux=(to.x-player.x)/gap,uy=(to.y-player.y)/gap;
      const along=(body.x-player.x)*ux+(body.y-player.y)*uy,lateral=(body.x-player.x)*uy-(body.y-player.y)*ux;
      // 擋路那台車沿我們行進方向的半長與橫向的半寬（它可能橫在路口：車頭方向和我們差 90 度時，橫向占的是車長）
      const turn=(body.heading??0)-Math.atan2(uy,ux),c=Math.abs(Math.cos(turn)),sn=Math.abs(Math.sin(turn));
      const long=colliderRadius(body),wide=(body.scooter?.37:body.service==='bus'?1.25:body.service?1.02:.95)*speedUnits;
      // 它同向在走的話，超過它要多留它這 1.2 秒會往前開的距離：不然切回車道時它已經開到那個位置，車身又疊在一起
      const ahead=Math.max(0,(body.speed??0)*Math.cos(turn))*1.2;
      const past=Math.max(0,along)+c*long+sn*wide+r+1.2*speedUnits+ahead,half=sn*long+c*wide;
      if(past+speedUnits>=gap)return; // 前面馬上就是轉彎或路線點：沒有地方側移
      const apart=(x,y)=>Boolean(terrain(x,y)||trafficSpace.hit(x,y,r,player,squeezed)); // 除了正在擠的車，別的車、人、路邊物件都碰不到
      const fixed=(x,y)=>Boolean(terrain(x,y)||trafficSpace.hit(x,y,r,player,laneVehicle)); // 只避開固定障礙、人、停在路邊的車（車道上別的車擋到再說）
      // 先試離它車身中心比較遠的那一邊；它正在橫越時先試它的車尾那一邊（從後面繞，不搶它前面）
      const drift=(body.speed??0)*(Math.cos(body.heading??0)*uy-Math.sin(body.heading??0)*ux);
      const away=Math.abs(drift)>speedUnits?(drift>0?-1:1):lateral>=0?-1:1;
      // 擠過去之後接回路線的那一點：往 to 的路上第一個在 past 之後的路線點
      let join=0;
      while(route[join]!==to&&join<route.length-1&&(route[join].x-player.x)*ux+(route[join].y-player.y)*uy<past+speedUnits)join++;
      const back=route[join];
      // 側移要在車頭到它車尾之前移好（room 是現在離它車尾的距離）；已經貼著它就只能用 0.8 公尺斜出去
      const room=along-c*long-sn*wide-r;
      for(const still of [apart,fixed])for(const clear of [.15,-.1,-.35,-.6])for(const sign of [away,-away]){
        const side=lateral+sign*(half+(.37+clear)*speedUnits),enter=Math.max(.8*speedUnits,Math.min(Math.abs(side)*1.2+.5*speedUnits,room-.2*speedUnits,past-speedUnits));
        const x1=player.x+ux*enter+uy*side,y1=player.y+uy*enter-ux*side;
        const x2=player.x+ux*past+uy*side,y2=player.y+uy*past-ux*side;
        // 第一段從現在的位置出發：車頭轉向那一段的方向會擦到旁邊的路緣時，實際移動會維持原本的車頭方向斜著出去，兩種有一種過得去就行
        const out=segmentFree(player.x,player.y,x1,y1,still)||(()=>{const end=sweep(player.x,player.y,x1,y1,still,2);return end.x===x1&&end.y===y1;})();
        if(!out||!segmentFree(x1,y1,x2,y2,still)||!segmentFree(x2,y2,back.x,back.y,(x,y)=>Boolean(terrain(x,y))))continue;
        route.splice(0,join,{x:x1,y:y1,pass:true},{x:x2,y:y2,pass:true});
        if(rideDebug&&clear<0)state.rideStats.overlap=(state.rideStats.overlap??0)+1;
        return;
      }
      if(rideDebug)state.rideStats.through=(state.rideStats.through??0)+1;
    };
    if(scooter&&!driving&&enabled&&impact.hasWrecks()&&(route||input>.035&&!state.reversing)){
      const next=route?.find(point=>distance(player,point)>2*speedUnits);
      // A25 a manual bypass keeps the lane heading the rider had when it began.
      const heading=next?Math.atan2(next.y-player.y,next.x-player.x):manualAvoidHeading??player.heading;
      const target={x:player.x+Math.cos(heading)*18*speedUnits,y:player.y+Math.sin(heading)*18*speedUnits};
      if(impact.avoid(player,dt,trafficSpace,{target,manual:true,guard:incidentGuard(player,heading)})){
        if(!route)manualAvoidHeading=heading;
        if(route){
          const index=route.findIndex(point=>distance(player,point)<1.2*speedUnits);
          if(index>=0&&index<route.length-1)route.splice(0,index+1);
          rideRemaining=rideLength(player,route);
        }
        waiting=0;
        velocityX=Math.cos(player.heading)*player.speed;velocityY=Math.sin(player.heading)*player.speed;
        followMap(dt);updateLocation();updateContext();
        return;
      }
      if(manualAvoidHeading!==null){
        if(!route&&clearPose(player.x,player.y,'scooter',manualAvoidHeading)){
          player.heading=manualAvoidHeading;
          velocityX=Math.cos(player.heading)*player.speed;velocityY=Math.sin(player.heading)*player.speed;
        }
        manualAvoidHeading=null;
      }
    }else{impact.cancelAvoid(player);manualAvoidHeading=null;}
    if(route && enabled) {
      if(driving&&carSignal){ // A26 do not reproject the nose onto a different approach on the next frame.
        if(waitSeconds(carSignal.j,carSignal.a.group,state.clock,state.time)>0){
          player.speed=velocityX=velocityY=0;
          if(rideAnchor)rideAnchor.time=state.clock;
          followMap(dt);updateLocation();updateContext();return;
        }
        carSignal=null;
        if(waitSignal)notifySignal(null,0);
      }
      if(!driving&&!venues.has(state.target?.id)&&!entrances.get(state.target?.id)&&state.clock-rideStarted>75&&distance(player,state.target)<locationRadius*.90&& // A26
        clearPose(player.x,player.y,'foot',player.heading)){
        setRide(false,'arrived');
        setMode('foot');followMap(dt);updateLocation();updateContext();
        return;
      }
      // 有沒有在前進：離目的地的直線距離近了 15 公尺，或沿路線的剩餘距離少了 15 公尺（路線先往反方向繞時直線距離不會變近，
      // 原本會被當成 7 秒沒進展，一被擋住就觸發脫困移位）
      if(!rideAnchor||distance(player,state.target)<rideAnchor.goal-145||Math.abs(rideRemaining-(rideAnchor.left??Infinity))>145)
        rideAnchor={goal:Math.min(distance(player,state.target),rideAnchor?.goal??Infinity),left:rideRemaining,time:state.clock};
      if(!driving&&!approachingEntrance&&state.target&&distance(player,state.target)<310&&route.length>1){
        const goal=state.target,heading=Math.atan2(goal.y-player.y,goal.x-player.x);
        if(clearPose(player.x,player.y,'scooter',heading)&&clearPose(goal.x,goal.y,'scooter',heading)){
          const path=sweep(player.x,player.y,goal.x,goal.y,(x,y)=>!clearPose(x,y,'scooter',heading),2.5);
          if(path.x===goal.x&&path.y===goal.y){
            route=[goal];detour=null;rideRemaining=distance(player,goal);
          }
        }
      }
      // 配速：依剩餘距離與剩餘秒數重算巡航速度（被車流、紅燈耽擱之後會自己補回來），接近終點照 arrivalLimit 減速收尾
      const accelFloor=(driving?8:12)*speedUnits;
      rideRemaining=rideLength(player,route); // 每格照實際路線量（超車、繞行、略過路線點都會改變剩餘距離），收尾減速才準
      if(state.clock>=nextGreenBand){nextGreenBand=state.clock+.15;greenBand(player);}
      const timeLeft=rideDue-state.clock-turnsAhead()*turnBoxSeconds;
      const want=paceFor(rideRemaining,Math.max(1.5,timeLeft),maxSpeed,paceNow,accelFloor);
      if(!cruiseCap)cruiseCap=Math.max(want*1.5,maxSpeed); // 耽擱之後最多補到原訂巡航的 1.5 倍，不在終點前暴衝
      // 硬期限：照 1.5 倍補還是會比目標晚 autoRideGraceSeconds 秒以上，就把上限放寬到剛好趕上「目標＋寬限」需要的速度
      const must=paceFor(rideRemaining,Math.max(1.5,timeLeft+autoRideGraceSeconds),maxSpeed,paceNow,accelFloor);
      if(must>cruiseCap)cruiseCap=must;
      cruise=Math.min(want,cruiseCap);
      // 收尾減速：整趟用同一條減速曲線（依配速上限），煞車力道才跟得上；真正停車的地方常在路線終點之前
      //（門口在人行道或廣場上，車騎到路緣就停、下車用走的），所以最後 160 公尺先沿路線找出車身第一個碰到路緣或建築的位置；
      // 只看離地點或入口 15 公尺內的（parkAtCurb 在這個範圍才會停車），半路上擦到路緣的路線點由繞行處理，不用為它減速
      let stopIn=rideRemaining;
      if(rideRemaining<160*speedUnits){
        if(state.clock>=nextStopScan){
          nextStopScan=state.clock+.2;
          const keep=player.heading,site=state.target,door=entrances.get(site?.id);
          const entrance=!driving&&!approachingEntrance&&!venues.has(site?.id)&&door;
          const reach=(x,y)=>site?Math.min(Math.hypot(x-site.x,y-site.y),door?Math.hypot(x-door.x,y-door.y):Infinity):Infinity;
          // 機車騎到路線最後一小段（lastStretch）、離入口 15–40 公尺就上了鋪面，而且從那裡到終點一路都在鋪面上：那裡就是停車的地方（early）。
          // 只擦到一小段又回到車道的不算（廟口前 33 公尺處擦到 2 公尺路緣：當成停車點會提早慢下來，最後 35 公尺用每秒 6 公尺爬）
          let from=player,along=0,found=Infinity,early=Infinity;
          scan:for(let i=0;i<=route.length;i++){
            const to=route[i]??entrance;
            if(!to)break;
            const len=distance(from,to);
            if(len>.01){
              player.heading=Math.atan2(to.y-from.y,to.x-from.x);
              for(let d=Math.max(0,.8*speedUnits-along);d<=len;d+=.5*speedUnits){
                const x=from.x+(to.x-from.x)*d/len,y=from.y+(to.y-from.y)*d/len;
                const near=reach(x,y),hit=near<=40*speedUnits&&terrain(x,y);
                if(hit&&near<=15*speedUnits){found=Math.min(early,along+d);break scan;}
                if(hit&&!driving&&lastStretch(rideRemaining-along-d))early=Math.min(early,along+d);else early=Infinity;
              }
              along+=len;
            }
            from=to;
          }
          player.heading=keep;
          stopAhead={x:player.x,y:player.y,d:Math.min(found,early,along)};
        }
        if(stopAhead)stopIn=Math.max(0,stopAhead.d-distance(player,stopAhead));
      }
      if(!stallAnchor||distance(player,stallAnchor)>6*speedUnits)stallAnchor={x:player.x,y:player.y,t:state.clock};
      let pace=Math.min(cruise,arrivalLimit(stopIn,cruiseCap,maxSpeed));
      // 綠波配速：下一個號誌還要幾秒才綠燈，就放慢到剛好綠燈時到，不衝到停止線前急停
      if(gateHold){
        const left=gateHold.along-distance(player,gateHold.from),wait=gateHold.until-state.clock;
        if(left>0&&wait>.05)pace=Math.min(pace,Math.max(rideCrawl(maxSpeed),left/wait));
      }
      // 轉彎前減速：下一個路線點在轉彎視窗內、而且轉角超過約 35 度，越接近、轉越急就越慢（最低約 8 m/s）
      if(!noAccel&&route.length>1){
        const p0=route[0],p1=route[1],near=distance(player,p0)*metersPerUnit,window=Math.max(20,paceNow*metersPerUnit*.3);
        if(near<window){
          const turn=Math.abs(angleDiff(Math.atan2(p1.y-p0.y,p1.x-p0.x),Math.atan2(p0.y-player.y,p0.x-player.x)));
          if(turn>.6){
            const corner=clamp((1-turn/Math.PI)*pace,Math.min(pace,Math.max(8*speedUnits,pace*.4)),pace);
            pace=Math.min(pace,corner+(pace-corner)*near/window);
          }
        }
      }
      // 超車：前方有車或人擋在路線上，先找旁邊放得下車身的空隙繞過去（機車鑽車縫、汽車借隔壁車道）；
      // 沒有空隙就照前車的速度放慢跟著，不衝到車尾才急停。原本要撞上、停住 2 秒才找路繞，配速快了之後整趟都在急停。
      heldBack=Math.max(0,heldBack-dt);pinned=Math.max(0,pinned-dt*.5); // 被壓著的那一格另外加 2dt／1.5dt：持續被壓著才會累計
      if(!detour&&route.length&&paceNow>8*speedUnits){
        const probe=2*speedUnits,reach=clamp(paceNow*.7,12*speedUnits,120*speedUnits);

        // 走廊：從車往前拉一條直線到 route[last]，中間的路線點離這條線都不到 1.2 公尺（OSM 把直路切成很多小段，
        // 繞行也會留下很近的點）；待轉點、路緣轉折點是走廊的終點，不能跨過
        let last=-1,ux=0,uy=0,span=0;
        for(let k=0;k<route.length&&k<24;k++){
          const q=route[k],len=distance(player,q);
          if(len>=.5*speedUnits){
            const vx=(q.x-player.x)/len,vy=(q.y-player.y)/len;
            let straight=true;
            for(let m=0;m<k&&straight;m++){
              const a=route[m];
              straight=Math.abs((a.x-player.x)*vy-(a.y-player.y)*vx)<=1.2*speedUnits&&(a.x-player.x)*vx+(a.y-player.y)*vy>-speedUnits;
            }
            if(!straight)break;
            last=k;ux=vx;uy=vy;span=len;
          }
          if(span>=reach||q.turnSignal||q.curbPivot)break;
        }
        if(last>=0){
          let hit=null,at=0;
          for(let d=probe;d<=Math.min(span,reach);d+=probe){
            hit=contact(player.x+ux*d,player.y+uy*d);
            if(hit){at=d;break;}
          }
          if(hit){
            const past=at+2*r+2*(hit.a??r)+1.5*speedUnits;
            // 每一小段都用那一段的車頭方向檢查車身（路緣、建築、車、人）
            // 先用每公尺一個取樣點粗篩，選中的那一條再用實際移動的取樣間距（0.2 公尺）確認一次：原本只有粗篩，
            // 擦過路緣角、分隔島尖端的超車路線會通過檢查，實際騎過去才頂住路緣（home→office 在 (1612,2800) 卡 4 秒）
            const open=(ax,ay,bx,by,step=9.5)=>{
              const keep=player.heading;
              player.heading=Math.atan2(by-ay,bx-ax);
              const end=sweep(ax,ay,bx,by,wall,step);
              player.heading=keep;
              return end.x===bx&&end.y===by;
            };
            let passed=false;
            if(past+2*speedUnits<span)for(const metres of driving?[3.1,-3.1,2.2,-2.2]:[1.2,-1.2,2.2,-2.2,3.3,-3.3]){
              const side=metres*speedUnits,taper=clamp(Math.abs(side)*2.5,3*speedUnits,8*speedUnits),enter=Math.max(at-taper,at*.35);
              const x1=player.x+ux*enter+uy*side,y1=player.y+uy*enter-ux*side;
              const x2=player.x+ux*past+uy*side,y2=player.y+uy*past-ux*side;
              if(!open(player.x,player.y,x1,y1)||!open(x1,y1,x2,y2)||!open(player.x,player.y,x1,y1,2)||!open(x1,y1,x2,y2,2))continue;
              // 超過之後回到原本的車道線；回不去（前面還有車）就先留在旁邊，下一格再看
              const back=past+taper,x3=player.x+ux*back,y3=player.y+uy*back;
              const rejoin=back+2*speedUnits<span&&open(x2,y2,x3,y3)&&open(x2,y2,x3,y3,2),done=rejoin?back:past;
              // 超過之後接回路線的那一點：走廊上第一個在 done 之後的路線點（走廊終點一定留著）；上一次超車留下、還沒走到的輔助點（pass）一併拿掉。
              // 原本新的超車點直接接在舊的後面，「新超車的最後一點→舊超車的切回點」這一段沒檢查過，車尾一甩就頂到路緣
              //（home→office 在 (1612,2800)：0.2 秒內疊了五次超車，卡 4 秒後被脫困移位）。現在接回去的那一段也要放得下車身
              //（只看路緣與建築；車流會動，下一格重看）
              let join=0;
              while(join<last&&(route[join].x-player.x)*ux+(route[join].y-player.y)*uy<done+speedUnits)join++;
              while(join<route.length-1&&route[join].pass)join++;
              {
                const keep=player.heading,to=route[join],fx=rejoin?x3:x2,fy=rejoin?y3:y2;
                player.heading=Math.atan2(to.y-fy,to.x-fx);
                const end=sweep(fx,fy,to.x,to.y,(x,y)=>Boolean(terrain(x,y)),2);
                player.heading=keep;
                if(end.x!==to.x||end.y!==to.y)continue;
              }
              for(let n=0;n<join;n++){
                const point=route.shift(),i=driving&&carItinerary?carItinerary.indices.get(point):undefined;
                if(i!==undefined)carItinerary.next=Math.max(carItinerary.next,i+1);
              }
              if(rejoin)route.unshift({x:x3,y:y3,pass:true});
              route.unshift({x:x1,y:y1,pass:true},{x:x2,y:y2,pass:true});
              passed=true;break;
            }
            if(rideDebug){const t=state.passStats??={hit:0,passed:0,short:0,blocked:0};t.hit++;if(passed)t.passed++;else if(past+2*speedUnits>=span)t.short++;else t.blocked++;}
            if(!passed&&driving&&hit.kind==='vehicle'&&(liftDelay+=dt)>.35){liftOff();followMap(dt);updateLocation();updateContext();return;}
            if(!passed&&hit.kind!=='static'){
              const body=hit.body,along=Math.max(0,(body?.speed??0)*Math.cos((body?.heading??0)-Math.atan2(uy,ux)));
              // 擋路的是人、停在路邊的車（還有公司配車遇到的任何東西）：停著不動的就用每秒 3 公尺靠上去——真的碰到才會累計「被擋住」的時間、
              // 啟動繞行；一路減速到零會停在它後面，既沒碰到也不算被擋住，就永遠不動了。
              // 機車遇到車道上的車（lane）不靠上去：停在它後面 1.5 公尺——貼著車尾就沒有空間把車頭轉出去；
              // 橫越中的車（crossing：車頭方向和我們差 45 度以上、還在動）停在 2.5 公尺外等它過去，車頭不去頂它的車門。
              // 被壓到不到原訂速度的一半累計 0.8 秒、還是找不到空隙超車，就擠過去（squeezePast），所以不必真的碰到才算被擋住
              const crossing=!driving&&laneVehicle(hit)&&(body.speed??0)>speedUnits&&Math.abs(Math.cos(body.heading-Math.atan2(uy,ux)))<.7;
              const lane=!driving&&laneVehicle(hit);
              const cap=Math.sqrt(along*along+2*rideBrake(cruiseCap)*Math.max(0,at-probe-(crossing?2.5:lane?1.5:0)*speedUnits));
              if(lane&&cap<pace*.5&&(heldBack+=dt*2)>.8+dt)squeezePast(body,route[last]);
              else pace=Math.min(pace,along<1.5*speedUnits&&!lane?Math.max(cap,3*speedUnits):cap);
            }
          }
        }
      }
      // 擠過車旁時車身還和車重疊就不結束這個狀態（不然會卡在車身裡）；不另外限速——被擠過的車常常同向在走，
      // 限在每秒 10 公尺的話要並排重疊 0.7 秒才過得去，照配速加速 0.1–0.2 秒就過了。壓過路緣時慢慢過（每秒 6 公尺）
      if(squeezing){
        const over=trafficSpace.hit(player.x,player.y,r,player);
        if(over&&(squeezeAll||squeezed(over))){
          squeezeUntil=Math.max(squeezeUntil,state.clock+.3);
          if(rideDebug){const t=state.rideStats??={};t.overlapSeconds=+((t.overlapSeconds??0)+dt).toFixed(3);}
        }
      }
      if(hopping&&curbContact(player.x,player.y,r,.37*speedUnits,player.heading)){
        pace=Math.min(pace,6*speedUnits);hopUntil=Math.max(hopUntil,state.clock+.3);
        if(rideDebug){const t=state.rideStats??={};t.curbSeconds=+((t.curbSeconds??0)+dt).toFixed(3);}
      }
      // 漸進加減速：機車至少 12 m/s²、汽車至少 8 m/s²；巡航越快加減速越大（約 1.2 秒到巡航），見 navigation.js 的 rideAccel／rideBrake
      const accel=rideAccel(cruise,accelFloor)*dt,brake=rideBrake(cruiseCap)*1.3*dt;
      paceNow=pace>paceNow?Math.min(pace,paceNow+accel):Math.max(pace,paceNow-brake);
      if(!noAccel)pace=Math.max(paceNow,.8*speedUnits);
      let budget=pace*dt;
      let travelled=0,heldAtSignal=false; // A24
      while(route.length && budget>0){
        // 路線點剛好落在路緣上（窄路邊、出發接線）：機車車身朝哪個方向都放不上去，會在兩個繞行點之間來回跳。
        // 只看固定障礙（路緣、建築），車流不算；放不上去就跳過這一點，直接往下一點走。
        if(!detour&&player.mode==='scooter'&&route.length>1&&!route[0].turnSignal&&!route[0].curbPivot&&distance(player,route[0])<6*speedUnits){ // 只跳過身邊 6 公尺內到不了的點；遠處的路線點不能丟
          const p0=route[0],p1=route[1],r=radius.rider;
          const stuckOn=a=>curbContact(p0.x,p0.y,r,.37*speedUnits,a)||worldContact(p0.x,p0.y,r,.37/metersPerUnit,a);
          if(stuckOn(Math.atan2(p1.y-p0.y,p1.x-p0.x))&&stuckOn(Math.atan2(p0.y-player.y,p0.x-player.x))){if(rideDebug)(state.navSkips??=[]).push({k:'near',x:p0.x,y:p0.y,t:state.clock});route.shift();continue;}
        }
        // 已經沿路線開過下一個點（點在車後方、離 8 公尺內、橫向 3 公尺內）：算到達，往下一點開，不要倒回去碰它。
        // 加減速後車速較慢，過彎時容易剛好錯過這一點，原本會在點的前後來回不前進。
        if(!detour&&route.length>1&&!route[0].turnSignal&&!route[0].via){
          const p0=route[0],p1=route[1],sx=p1.x-p0.x,sy=p1.y-p0.y,sl=Math.hypot(sx,sy);
          if(sl>0){
            const along=((player.x-p0.x)*sx+(player.y-p0.y)*sy)/sl,across=Math.abs((player.y-p0.y)*sx-(player.x-p0.x)*sy)/sl;
            if(along>0&&along<8*speedUnits&&across<3*speedUnits){
              if(rideDebug)(state.navSkips??=[]).push({k:'passed',x:p0.x,y:p0.y,t:state.clock});
              const point=route.shift(),i=driving&&carItinerary?carItinerary.indices.get(point):undefined;
              if(i!==undefined)carItinerary.next=Math.max(carItinerary.next,i+1);
              continue;
            }
          }
        }
        const next=detour??route[0],gap=distance(player,next);
        let step=Math.min(gap,budget);
        if(gap>.001){
          const ux=(next.x-player.x)/gap,uy=(next.y-player.y)/gap;
          const flash=state.time>=23||state.time<6;
          const g=gateAhead(player,ux,uy,flash?30:step*metersPerUnit+.05,driving?2.35:1.03); // A26
          if(flash&&g){
            budget=Math.min(budget,6*speedUnits*dt);
            step=Math.min(step,budget);
            const crossTraffic=state.cars.some(car=>!car.impact&&
              (car.committed&&crossingForNode.get(car.node)===g.j||
               car.leaving&&crossingForNode.get(car.leaving.node)===g.j)&&
              Math.abs(ux*Math.cos(car.approach)+uy*Math.sin(car.approach))<.7);
            if(crossTraffic&&g.distance<=step*metersPerUnit){
              step=Math.min(step,g.distance*speedUnits);budget=step;
            }
          }
          if(g){
            const delay=waitSeconds(g.j,g.a.group,state.clock,state.time);
            if(delay>0){
              if(waitSignal===g.j&&state.clock-waitStarted>2*g.j.cycle){
                congestion.push({x:g.x*speedUnits,y:g.y*speedUnits});
                const alternate=routeTo(player,state.target,congestion);
                if(alternate&&!alternate.mount){route=alternate;detour=null;rideRemaining=rideLength(player,route);cruise=route.cruise;} // A26
                waitStarted=state.clock;
              }
              if(driving&&g.distance<=step*metersPerUnit+.001)carSignal=g; // A26
              step=Math.min(step,g.distance*speedUnits);
              heldAtSignal=!driving||Boolean(carSignal); // A26 announce a stop only after the car reaches the red line.
              if(heldAtSignal)notifySignal(g.j,delay);
              budget=step;
            }
          }
        }
        if(gap>.001){
          const previousHeading=player.heading;
          const angle=Math.atan2(next.y-player.y,next.x-player.x);
          player.heading=angle;
          if(wall(player.x,player.y))player.heading=previousHeading;
          const nx=player.x+(next.x-player.x)*step/gap,ny=player.y+(next.y-player.y)*step/gap;
          let obstruction,hitBody;
          const allowed=sweep(player.x,player.y,nx,ny,(x,y)=>{
            const hit=contact(x,y),kind=hit?.kind??terrain(x,y);
            if(!kind)return false;
            hitBody=hit;obstruction=kind;
            return true;
          },2);
          if(allowed.x!==nx||allowed.y!==ny||contact(player.x,player.y)){
            // A24 parked street furniture can occupy the last metre beside the lip.
            // 窄巷口：路線貼著路緣轉彎，車身會擦到路緣卡住、原地亂轉。
            // 在附近 8 公尺內找一個轉折點：從這裡過得去、從那裡也到得了下一個路線點，插進路線（同一個點只補一次）。
            if(obstruction==='curb'&&!next.curbPivot){
              const blocked=(x,y)=>Boolean(contact(x,y)?.kind??terrain(x,y));
              // 車身已經貼著路緣：起點 0.6 公尺內的接觸不算，只看離開之後的路段
              const reach=(a,b)=>{const end=sweep(a.x,a.y,b.x,b.y,(x,y)=>distance({x,y},a)>.6*speedUnits&&blocked(x,y),2);return end.x===b.x&&end.y===b.y;};
              let pivot=null,best=Infinity;
              for(let i=-10;i<=10;i++)for(let j=-10;j<=10;j++){
                const q={x:player.x+i*.8*speedUnits,y:player.y+j*.8*speedUnits};
                const cost=distance(player,q)+distance(q,next);
                if(cost>=best||blocked(q.x,q.y)||!carriagewayAt(q.x,q.y)||!reach(player,q)||!reach(q,next))continue;
                pivot=q;best=cost;
              }
              if(pivot){route.unshift({...pivot,curbPivot:true});next.curbPivot=true;followMap(dt);updateLocation();updateContext();return;}
            }
            if((obstruction==='curb'||approachingEntrance&&besideCurb(angle)||venues.has(state.target.id)&&distance(player,state.target)<7*speedUnits)&&parkAtCurb(true,!driving&&obstruction==='curb'&&lastStretch(rideRemaining)?40:15)){ // A27 stop beside an occupied plaza
              followMap(dt);updateLocation();updateContext();return;
            }
            // 公司配車在路口轉彎時車身擦到路緣卡住（車走車道中線，轉角一切就壓到路緣）：原本要卡 4 秒，再被脫困機制整台往前移 20 公尺。
            // 和被車流擋住一樣處理：卡住累計 0.8 秒就離地，沿原路線飛過去（liftOff）。快到終點的路緣由上面的 parkAtCurb 處理，不會走到這裡
            if(driving&&obstruction==='curb'&&!hitBody&&(curbDelay+=dt)>.8){player.heading=previousHeading;liftOff();followMap(dt);updateLocation();updateContext();return;}
            const obstacle=hitBody??contact(player.x,player.y);
            // 跟在移動中的車後面：前進到接觸前的位置，不要整格停住。原本整格不動、下一格又全速補上，
            // 速度在 0 與全速之間跳（窄巷超不了車時最明顯，看起來像卡頓）。
            if(!driving&&hitBody?.kind==='vehicle'&&!hitBody.body.impact&&(hitBody.body.speed??0)>.5*speedUnits&&
              !contact(player.x,player.y)&&!wall(allowed.x,allowed.y)){
              const moved=distance(player,allowed);
              player.x=allowed.x;player.y=allowed.y;travelled+=moved;
            }
            if(driving&&obstacle?.kind==='vehicle'&&(liftDelay+=dt)>.35){player.heading=previousHeading;liftOff();followMap(dt);updateLocation();updateContext();return;}
            // 公司配車被人、路邊物件擋住 1 秒（繞行還沒繞開）：一樣離地飛過去，不等 5 秒後的往前移位
            if(driving&&obstacle&&obstacle.kind!=='vehicle'&&waiting>=1){player.heading=previousHeading;liftOff();followMap(dt);updateLocation();updateContext();return;}
            // 機車、代步車的退路（原本是等 7 秒後整台車往前換位）：
            //   被車道上的車擋住 0.5 秒 → 從旁邊擠過去（squeezePast）；
            //   被路緣擋住 1.5 秒（轉折點、繞行、重新規劃都沒繞開）→ 接下來 3 秒可以慢慢壓過路緣；
            //   被其他東西（人、路邊物件、撞翻的車）擋住 2.5 秒 → 接下來 1.5 秒直接從旁邊擠過去。建築不能穿。
            // 「擋住幾秒」有三種算法取其一：連續停著的秒數（waiting）；沒離開原地 6 公尺的秒數（stagnant，門檻較長）——
            // 抓在兩個繞行點之間來回、每次只停 0.3 秒的情況（office→convenience 在 (2004,2000) 被貨車擋住來回 7 秒）；
            // 被車頂住的累計秒數（pinned）——抓貼著慢車、用每秒兩三公尺一路跟的情況（阿嬤在夜市口跟了 7 秒，整趟 30.0 秒）
            if(!driving){
              const stagnant=state.clock-stallAnchor.t;
              if(obstacle&&laneVehicle(obstacle))pinned+=dt*1.5;
              if(obstacle&&laneVehicle(obstacle)&&(waiting>=.5||stagnant>=1.2||pinned>=.7)&&!(squeezing&&squeezeSet.has(obstacle.body))){player.heading=previousHeading;squeezePast(obstacle.body,route[0]);break;}
              if(obstruction==='curb'&&!obstacle&&(waiting>=1.5||stagnant>=2.5)&&!hopping){
                hopUntil=state.clock+3;player.heading=previousHeading;
                if(rideDebug){const t=state.rideStats??={};t.hop=(t.hop??0)+1;(t.hopAt??=[]).push([Math.round(player.x*metersPerUnit),Math.round(player.y*metersPerUnit)]);}
                break;
              }
              if((waiting>=2.5||stagnant>=4)&&!(squeezing&&squeezeAll)&&(obstacle||obstruction==='curb')){
                squeezeUntil=state.clock+1.5;squeezeAll=true;player.heading=previousHeading;
                if(rideDebug){const t=state.rideStats??={};t.pushAll=(t.pushAll??0)+1;(t.pushAt??=[]).push([Math.round(player.x*metersPerUnit),Math.round(player.y*metersPerUnit),obstacle?.kind??obstruction]);}
                break;
              }
            }
            if(obstacle?.kind==='vehicle'&&!obstacle.body.impact){
              blocker=obstacle.body;
              // A slowly moving leader repeatedly releases and catches the rider.
              // Preserve its identity across those brief gaps so it can yield.
              if(blocker!==followedCar||state.clock-lastLeadContact>=.8)followedSince=state.clock;
              followedCar=blocker;lastLeadContact=state.clock;
            }
            if(rideDebug){
              const body=obstacle?.body;
              state.blockedRide={kind:obstruction??contact(player.x,player.y)?.kind,next:{x:next.x,y:next.y},
                body:body&&{id:body.id,x:body.x,y:body.y,service:body.service??null,scooter:body.scooter,heading:body.heading}};
            }
            if(!approachingEntrance&&state.target&&waiting>=2&&distance(player,state.target)<48){
              route.length=0;break;
            }
            player.heading=previousHeading;
            if(driving&&carItinerary&&!heldAtSignal&&waiting>=5&&state.clock>=escapeAfter){ // A26
              const red=(from,fx,fy,reach)=>{
                const gate=gateAhead(from,fx,fy,reach,2.35);
                return gate&&waitSeconds(gate.j,gate.a.group,state.clock,state.time)>0;
              };
              const ahead=forwardCarSpace(player,carItinerary,(x,y,yaw)=>clearPose(x,y,'car',yaw),red);
              if(ahead){
                Object.assign(player,{x:ahead.x,y:ahead.y,heading:ahead.heading,speed:0});
                carItinerary.next=ahead.next;route=carItinerary.points.slice(ahead.next);
                detour=null;blocker=null;waiting=0;escapeAfter=state.clock+3;
                rideAnchor={goal:distance(player,state.target),time:state.clock};
                rideRemaining=rideLength(player,route);state.viewRevision++;
                break;
              }
            }
            if(auditEnabled)audit.blockedAutoFrames++;
            if(obstacle?.body?.impact||obstacle?.body?.body?.impact){
              if(waiting>=3&&state.clock>=nextNetworkReplan&&state.target){
                nextNetworkReplan=state.clock+5;
                congestion.push({x:next.x,y:next.y});
                if(congestion.length>4)congestion.shift();
                const alternate=routeTo(player,state.target,congestion);
                if(alternate?.length&&!alternate.mount&&distance(alternate[0],next)>13){ // A26
                  route=alternate;detour=null;
                  rideRemaining=rideLength(player,route);
                }
              }
              break;
            }
            if((waiting>=7||state.clock-rideAnchor.time>=7)&&state.clock>=escapeAfter&&state.target){
              escapeAfter=state.clock+2.8;
              const start={x:player.x,y:player.y};
              const options=route.slice(0,48).map((point,i)=>({point,i}))
                .filter(({point})=>distance(start,point)>57&&distance(start,point)<286).reverse();
              const direction=Math.atan2(next.y-start.y,next.x-start.x);
              const goal=Math.atan2(state.target.y-start.y,state.target.x-start.x);
              if(distance(start,state.target)<260)options.unshift({i:-2,point:state.target});
              for(const yaw of [goal,direction,goal+.65,goal-.65])for(const distance of [246,188,130,78])
                options.push({i:-1,point:{x:start.x+Math.cos(yaw)*distance,y:start.y+Math.sin(yaw)*distance}});

              if(rideDebug)state.recoveryChecks=(state.recoveryChecks??0)+1;
              let recovery=null;
              for(const {point,i} of options){
                const heading=Math.atan2(point.y-start.y,point.x-start.x);
                const landing=legalNear(point,bodyMode,heading,true,65);
                if(!landing||distance(start,landing)<50||distance(start,landing)>330)continue;
                const arrived=i===-2&&distance(landing,state.target)<locationRadius;
                const remaining=arrived?[]:i<0?routeTo(landing,state.target,congestion):route.slice(i+1);
                if(!arrived&&(!remaining?.length||remaining.mount))continue; // A26 reboarding can only start at departure.
                recovery={landing,heading,remaining};
                break;
              }
              if(recovery){
                if(rideDebug){state.recoveryMoves=(state.recoveryMoves??0)+1;const t=state.rideStats??={};t.recovery=(t.recovery??0)+1;}
                Object.assign(player,recovery.landing,{heading:recovery.heading,speed:0});
                route=recovery.remaining;
                detour=null;blocker=null;waiting=0;state.viewRevision++;
                rideAnchor={goal:distance(player,state.target),time:state.clock};
                rideRemaining=rideLength(player,route);
                break;
              }
            }
            if((waiting>=(driving?2:.4)||rideWait>6&&followingDelay()>3)&&state.clock>=nextReroute&&!detour){ // 機車被擋住 0.4 秒就找路繞（原本 2 秒）；汽車車身寬，維持 2 秒
              nextReroute=state.clock+.65;
              const original=route[0],len=distance(player,original);
              const candidate=len>105?{x:player.x+(original.x-player.x)*105/len,
                y:player.y+(original.y-player.y)*105/len}:original;
              // 繞行路線的每一小段都用那一段的車頭方向檢查車身（原本整條都用現在的車頭方向，照著騎過去一轉向就又頂住）；
              // 從現在的位置出發的那一段，車頭還沒轉過去也能走（移動時轉不過去會維持原方向），兩種方向有一種過得去就行
              const safe=(a,b)=>segmentFree(a.x,a.y,b.x,b.y,wall,3.8)||a.x===player.x&&a.y===player.y&&(()=>{
                const result=sweep(a.x,a.y,b.x,b.y,wall);
                return result.x===b.x&&result.y===b.y;
              })();
              let chosen=null;
              for(const offset of [0,-22,22,-42,42]){
                const lane=offset?{x:candidate.x-Math.sin(angle)*offset,y:candidate.y+Math.cos(angle)*offset}:candidate;
                if(wall(lane.x,lane.y))continue;
                const bypass=aroundObstacle(player,lane,safe);
                if(bypass){chosen={bypass,skip:!offset&&candidate===original};break;}
              }
              if(chosen){
                // 來回彈跳：這次繞行又把車帶回上一次繞行出發的地方（兩個繞行點之間無限來回），
                // 第二次就從目前位置重新規劃整條路線，不再死守那個過不去的路線點
                const back=bypassFrom&&distance(chosen.bypass[0],bypassFrom)<.6*speedUnits;
                bounces=back?bounces+1:0;
                bypassFrom={x:player.x,y:player.y};
                if(bounces>=2&&state.target){
                  const fresh=routeTo(player,state.target,congestion);
                  bounces=0;bypassFrom=null;
                  if(fresh?.length&&!fresh.mount){route=fresh;detour=null;rideRemaining=rideLength(player,route);break;}
                  route.shift(); // 規劃不出新路線：至少丟掉卡住的那一點
                  break;
                }
                if(chosen.skip)route.shift();
                // 繞行點要真的騎到（via）：它常在車的側後方，會被「已經開過這一點」的判斷當成開過了而丟掉，結果永遠繞不出去
                route.unshift(...chosen.bypass.map((q,i,a)=>i<a.length-1||!chosen.skip?{x:q.x,y:q.y,via:true}:q));
                break;
              }
            }
            if(waiting>=(driving?4:1.2)&&state.clock>=nextNetworkReplan&&state.target){ // 機車卡 1.2 秒繞不開就整條重新規劃（原本 4 秒）
              nextNetworkReplan=state.clock+6;
              congestion.push({x:next.x,y:next.y});
              if(congestion.length>4)congestion.shift();
              const alternate=routeTo(player,state.target,congestion);
              if(alternate?.length&&!alternate.mount&&distance(alternate[0],next)>13){ // A26
                route=alternate;detour=null;
                rideRemaining=rideLength(player,route);
                break;
              }
            }
            if(detour)detour=null;
            else{
              // OSM splits paths into many tiny links. A blocked intermediate
              // sample need not hold the whole trip if the next link is clear.
              for(let i=1;i<Math.min(9,route.length);i++){
                const future=route[i],length=distance(player,future);
                if(length>92)break;
                const facing=Math.atan2(future.y-player.y,future.x-player.x);
                player.heading=facing;
                const clear=sweep(player.x,player.y,future.x,future.y,wall);
                if(clear.x===future.x&&clear.y===future.y&&!contact(player.x,player.y)){
                  if(rideDebug)(state.navSkips??=[]).push({k:'splice',n:i,x:route[0].x,y:route[0].y,px:player.x,py:player.y,t:state.clock});
                  route.splice(0,i);break;
                }
              }
              if(route[0]===next)for(const delta of [.78,-.78,1.12,-1.12,1.48,-1.48]){
                const a=angle+delta;
                const choice={x:player.x+Math.cos(a)*32,y:player.y+Math.sin(a)*32};
                player.heading=a;
                const clear=sweep(player.x,player.y,choice.x,choice.y,wall);
                if(clear.x!==choice.x||clear.y!==choice.y||contact(player.x,player.y))continue;
                const resume=route.findIndex(future=>distance(choice,future)<56&&
                  distance(player,future)>gap+12&&!wall(future.x,future.y));
                if(resume>=1){detour={...choice,resume};break;}
              }
              player.heading=previousHeading;
            }
            break;
          }
          player.x=nx;
          player.y=ny;
        }
        budget-=step;
        if(step>=gap){
          if(next.turnSignal){
            const j=junctionById.get(next.turnSignal);
            requestGreen(j,next.turnGroup,0,state.clock,state.time,true); // 停進待轉格：對向（原本的行進方向）直接進全紅，最多等 2 秒
            const delay=waitSeconds(j,next.turnGroup,state.clock,state.time);
            if(delay>0){
              heldAtSignal=true;notifySignal(j,delay);break;
            }
          }
          if(detour){if(rideDebug)(state.navSkips??=[]).push({k:'detour',n:detour.resume,x:route[0].x,y:route[0].y,t:state.clock});route.splice(0,detour.resume);detour=null;}
          else { // A26 only mark a lane point passed when the car actually reaches it.
            const point=route.shift(),i=driving&&carItinerary?carItinerary.indices.get(point):undefined;
            if(i!==undefined)carItinerary.next=Math.max(carItinerary.next,i+1);
          }
        }
        travelled+=step;
      }
      if(!heldAtSignal&&waitSignal){
        notifySignal(null,0);
      }
      if(heldAtSignal&&rideAnchor)rideAnchor.time=state.clock;
      if(heldAtSignal&&stallAnchor)stallAnchor.t=state.clock;
      const congested=!heldAtSignal&&travelled<pace*dt*.42;
      if(!congested)blocker=null;
      if(congested)rideWait+=dt;
      waiting=congested?waiting+dt:Math.max(0,waiting-dt*3);
      rideRemaining=Math.max(0,rideRemaining-travelled);
      if(dt>0&&heldAtSignal)paceNow=Math.min(paceNow,travelled/dt); // 紅燈停下後從零漸進起步；被路緣、車輛短暫擋住不重設速度，避免每次都要重新加速
      if(!route.length&&driving&&venues.has(state.target?.id)){ // A26 + A27 park, then walk in through the doorway
        carWalk=true;startEntryWalk(venues.get(state.target.id));
        emit('curb:hint',{kind:'parked'});
      }else if(!route.length&&driving){ // A26 complete the final approach as a pedestrian, including venues without raised paving.
        carWalk=true;
        const goal=entrances.get(state.target.id)??state.target;
        walkSelected=true;setMode('foot');state.standingPoint=null;
        finalWalk=goal;finalWalkSince=state.clock;route=[goal];detour=null;blocker=null;
        emit('curb:hint',{kind:'parked'});
      }else if(!route.length&&venues.has(state.target?.id)){ // A27 dismount at the lane anchor even where there is no raised curb
        startEntryWalk(venues.get(state.target.id));
      }else if(!route.length&&!approachingEntrance&&entrances.get(state.target?.id)){ // A24 continue from the lane anchor to the lip
        const entrance=entrances.get(state.target.id);
        approachingEntrance=true;route=[entrance];rideRemaining=distance(player,entrance);
      }else if(!route.length){
        setRide(false,'arrived');
        setMode('foot');
      }else{
        player.speed=dt>0?travelled/dt:0;
        state.rideBoost=clamp((pace/maxSpeed-1)/3,0,1);
        velocityX=Math.cos(player.heading)*player.speed;
        velocityY=Math.sin(player.heading)*player.speed;
      }
      followMap(dt);
      updateLocation();
      updateContext();
      return;
    }
    // 自己騎也有綠燈帶：有導航點時，車頭正前方幾秒內會到的號誌提前排成綠燈（requestGreen，和自動前往同一套）。
    // 自己騎本來就不攔紅燈；這樣守規矩的玩家也不用每個路口等 20 秒，橫向的車也會先停下來。
    if(scooter&&state.target&&player.speed>3*speedUnits&&state.clock>=nextGreenBand){
      nextGreenBand=state.clock+.2;
      const gate=gateAhead(player,Math.cos(player.heading),Math.sin(player.heading),Math.max(40,player.speed*metersPerUnit*7),driving?2.35:1.03);
      if(gate)requestGreen(gate.j,gate.a.group,gate.distance*speedUnits/Math.max(player.speed,5*speedUnits),state.clock,state.time);
    }
    const lastSpeed=player.speed;
    const fromX=player.x,fromY=player.y;
    const nx=player.x+velocityX*dt,ny=player.y+velocityY*dt;
    const speed=Math.hypot(velocityX,velocityY);
    // A14 impact
    let crash=false,hitAtContact,terrainAtContact,reaction;
    const first=sweep(player.x,player.y,nx,ny,(x,y)=>{
      const surface=terrain(x,y),hit=contact(x,y);
      if(!surface&&!hit)return false;
      terrainAtContact=surface;hitAtContact=hit;
      return true;
    },1.9);
    player.x=first.x;player.y=first.y;
    if(first.x!==nx||first.y!==ny){
      // A14 impact
      const body=hitAtContact?.body;
      if(scooter&&!terrainAtContact&&(hitAtContact?.kind==='vehicle'||body?.type==='parked')){
        reaction=impact.strike(player,body,velocityX,velocityY);
        if(reaction&&body.type==='parked'){
          staticSpace.remove(parkedColliders.get(body),body);
          parkedColliders.delete(body);
          indexImpact(impact.parked.get(body));
        }
      }
      if(reaction){
        velocityX*=reaction.response;velocityY*=reaction.response;
      }else{
        const ox=player.x,oy=player.y;
        const glided=scooter&&glide(ox,oy,nx-ox,ny-oy,wall);
        if(!glided){
          const sideX=sweep(ox,oy,nx,oy,wall,1.9),sideY=sweep(ox,oy,ox,ny,wall,1.9);
          const xSlide=Math.abs(sideX.x-ox)>Math.abs(sideY.y-oy);
          Object.assign(player,xSlide?sideX:sideY);
          if(xSlide){velocityY*=-.12;velocityX*=.59;}
          else{velocityX*=-.12;velocityY*=.59;}
        }
      }
      if(terrainAtContact==='curb'){if(!driving)manualCurb();} // A26 explicit car dismount // A24 slide and damp without a building crash
      else{
        const curbsideFixture=scooter&&!driving&&state.target&&hitAtContact?.kind==='static'&&body?.type!=='parked'&&besideCurb(player.heading);
        crash=!(curbsideFixture&&parkAtCurb(false)); // A24 same curbside furniture as the autoride approach.
      }
    }
    // A24 allow a fresh hint after the rider backs away from the lip.
    if(curbWalkHint&&(player.mode!=='scooter'||!curbContact(player.x,player.y,r+.15*speedUnits,.52*speedUnits,player.heading)))curbWalkHint=null;
    // A14 impact
    if(crash&&(reaction||speed>8)&&crashCooldown===0){
      if(!reaction){velocityX*=.36;velocityY*=.36;}
      crashCooldown=.42;
      state.shake=Math.max(state.shake,clamp(speed/maxSpeed,.15,.85));
      const body=hitAtContact?.body;
      const target=reaction?.target??(!terrainAtContact&&(hitAtContact?.kind==='vehicle'||body?.type==='parked')?
        impactTarget(body):'building');
      emit('crash',{speed,target,launched:reaction?.launched??false});
      // 只有撞到「行駛中」的車才算進 10 秒內撞兩次；停著的車倒退就能離開，不觸發閃開與移位
      if(!terrainAtContact&&hitAtContact?.kind==='vehicle'&&body?.type!=='parked'&&!body?.parked&&(body?.speed??0)>.5*speedUnits){
        vehicleHits=vehicleHits.filter(t=>state.clock-t<10);vehicleHits.push(state.clock);
        if(vehicleHits.length>=2){
          vehicleHits=[];dodgeUntil=state.clock+3;
          rescuePlayer();
          emit('player:dodge',{x:player.x,y:player.y});
          emit('curb:hint',{kind:'dodged'});
        }
      }
    }
    player.speed=Math.hypot(velocityX,velocityY);
    // A25 measured travel along the heading: a rider pinned against an obstacle can reverse at once.
    movedForward=dt>0?((player.x-fromX)*Math.cos(player.heading)+(player.y-fromY)*Math.sin(player.heading))/dt:0;
    state.acceleration=dt>0?(player.speed-lastSpeed)*metersPerUnit/dt:0;
    followMap(dt);
    updateLocation();
    updateContext();
    if(!driving && input<=.035 && state.clock>=manualUntil && player.speed<1.8 && (player.locationId || context.action==='talk')) setMode('foot'); // A26
  }
  function recordAudit(){
    const sample=occupancy();
    for(const walker of [...state.walkers,...state.npcs,...streetCrowds]){
      if(!walker.hidden)sample.put(walker,walker.r??radius.foot,'person');else audit.hiddenPeople++;
    }
    for(const car of state.cars){
      if(car.impact?.air>=1)continue; // A14 impact
      if(car.hidden){audit.hiddenCars++;continue;}
      const r=colliderRadius(car),hit=sample.hit(car.x,car.y,r,car);
      if(hit?.kind==='vehicle')audit.carCar++;
      if(hit?.kind==='person')audit.personVehicle++;
      sample.put(car,r,'vehicle');
    }
    const size=player.mode==='car'?carLength:player.mode==='scooter'?radius.rider:radius.foot; // A26
    const hit=sample.hit(player.x,player.y,size,player)??staticSpace.hit(player.x,player.y,size,player)??doorSpace.hit(player.x,player.y,size,player);
    if(hit?.kind==='vehicle')audit.playerVehicle++;
    if(hit?.kind==='person')audit.playerPerson++;
    if(hit?.kind==='static'||(player.mode==='car'?carTerrain(player.x,player.y,player.heading):worldContact(player.x,player.y,size,player.mode==='scooter'?.37/metersPerUnit:size,player.mode==='scooter'?player.heading:0)))audit.playerStatic++;
    if(state.cameraInside)audit.camera++;
    const current=new Map(),roster=new Set([...state.cars,...state.walkers]);
    for(const object of roster){
      if(object.hidden||state.inActorView&&!state.inActorView(object))continue;
      current.set(object,{x:object.x,y:object.y});
      const last=previousView.get(object);
      if(previousAuditRevision===state.viewRevision){
        if(!previousRoster.has(object)&&state.inActorView?.(object)){audit.visibleBirths++;audit.lastBirth={kind:object.id==null?'walker':'vehicle',id:object.id??null,x:object.x,y:object.y,frame:audit.frames};}
        if(last&&distance(last,object)>1.6/metersPerUnit)audit.visibleJumps++;
      }
    }
    if(previousAuditRevision===state.viewRevision)for(const [body,point] of previousView){
      if(!current.has(body)&&state.inActorView?.(point)&&(body.hidden||!roster.has(body)))audit.visibleRemovals++;
    }
    audit.visibleDiscontinuities=audit.visibleBirths+audit.visibleRemovals+audit.visibleJumps;
    previousView=current;previousRoster=roster;previousAuditRevision=state.viewRevision;
    audit.frames++;
    if(audit.frames%30===0)canvas.dataset.collisionAudit=JSON.stringify(audit);
  }
  function loop(now) {
    if (!running) return;
    const dt=last===null?0:Math.min(.05,(now-last)/1000);
    last=now;
    if (!paused && !canvas.ownerDocument.hidden) {
      if(rideDebug){const t0=performance.now();update(dt);const t1=performance.now();draw(state);state.frameCost={update:t1-t0,draw:performance.now()-t1};}
      else{update(dt);draw(state);}
      if(auditEnabled)recordAudit();
    }
    if (running) frame=requestAnimationFrame(loop);
  }
  function relocate(location,heading,roadReturn=false){
    setRide(false);
    manualUntil=0;walkSelected=false;officeParking=false;curbWalkHint=null; // A24
    teslaHop=null;teslaBody=player;impact.cancelAvoid(player);
    delete player.vehicle;delete player.altitude;
    const position=legalNear(location,'foot',heading,roadReturn);
    if(!position)return;
    Object.assign(player,position,{speed:0,heading});
    state.viewRevision++;
    state.roadReturn=roadReturn;
    Object.assign(camera,{x:location.x,y:location.y-19,zoom:1});
    velocityX=0;
    velocityY=0;
    setMode('foot'); // A27 indoor location sensors require a pedestrian on arrival
    updateLocation();
    state.standingPoint=sidewalkStand();
    updateContext();
    refresh();
  }
  const engine={
    ...(options.capture ? {captureFrame(id,time,weather,traffic) {
      engine.setTimeOfDay(time);
      engine.setWeather(weather);
      engine.setTrafficDensity(traffic);
      engine.teleportTo(id);
      priming=true;
      if(traffic>=.40)streetTraffic=nearbyStreetTraffic(player,traffic>=.95);
      for(let i=0;i<8;i++)update(0);
      priming=false;
      return state;
    }} : {}),
    start() {
      if (running) return;
      if(!trafficConfigured)engine.setTrafficDensity(density);
      const page=canvas.ownerDocument.defaultView?.location;
      const position=page?.pathname?.endsWith('/engine/demo.html')&&params.get('streetPreview');
      if(position&&state.clock===0){
        const [lat,lon,bearing]=position.split(',').map(Number);
        if(Number.isFinite(lat)&&Number.isFinite(lon)&&Number.isFinite(bearing)){
          const heading=(bearing-90)*Math.PI/180;
          const point=toWorld(lat,lon),road=roadOptions(point.x,point.y,1)[0];
          const lane=road?Math.min(road.r[4]*.21,1.65/metersPerUnit):0;
          const anchor=road?{x:road.x-Math.sin(heading)*lane,y:road.y+Math.cos(heading)*lane}:point;
          const spawn=legalNear(anchor,'scooter',heading,true,150);
          if(spawn){relocate(spawn,heading,true);setMode('scooter');manualUntil=state.clock+12;}
        }
      }
      running=true;
      bind();
      const start=legalNear(player,'foot',player.heading);
      if(start)Object.assign(player,start);
      updateLocation();
      state.standingPoint=sidewalkStand();
      updateContext();
      if (running) {
        draw(state);
        if(state.clock===0){
          priming=true;
          if(density>=.40)streetTraffic=nearbyStreetTraffic(player,density>=.95);
          for(let i=0;i<8;i++)update(0);
          streetTraffic=[];
          priming=false;
          draw(state);
        }
        frame=requestAnimationFrame(loop);
      }
    },
    stop() {
      if (!running) return;
      running=false;
      cancelAnimationFrame(frame);
      unbind();
      if(flight){flight.skipped=true;finishFlight();}
      if (state.largeMap) toggleMap();
    },
    setPaused(value) {
      paused=Boolean(value);
      resetTiming();
    },
    setInputEnabled(value) {
      enabled=Boolean(value);
      clearInput();
      if (!enabled) {
        velocityX=0;
        velocityY=0;
        player.speed=0;
      }
    },
    setAutoRide(value) {
      // A25 keep a stale HUD toggle in sync: report the actual state instead of doing nothing.
      if(!value&&!route){pendingRide=false;emit('autoride:change',{on:false,reason:'cancelled'});return;}
      setRide(Boolean(value));
    },
    get aerial(){return Boolean(flight||state.largeMap);},
    flyover(locationId,{seconds=4}={}){
      const location=byId.get(locationId);
      if(!location||!running)return Promise.resolve();
      if(flight){flight.skipped=true;finishFlight();}
      if(state.largeMap)toggleMap();
      clearInput();
      setRide(false);
      velocityX=velocityY=player.speed=0;
      const duration=Number.isFinite(seconds)?Math.max(.15,seconds):4;
      return new Promise(resolve=>{
        flight={location,start:state.clock,seconds:duration,returnAt:null,skipped:false,resolve};
        updateFlight();refresh();
      });
    },
    setCarUnlocked(on){ // A26
      state.carUnlocked=Boolean(on);
      if(!on&&player.mode==='car'){teslaHop=null;delete player.vehicle;delete player.altitude;teslaBody=player;setRide(false);setMode('foot');}
      updateContext();
    },
    setFlyingTesla,
    // A24 debug API returns copies, so callers cannot mutate the signal network.
    junctions(){return crossings.map(j=>({id:j.id,x:j.x,y:j.y,members:[...j.members],cycle:j.cycle,
      twoStage:j.twoStage,names:[...new Set(j.approaches.map(a=>a.way.name).filter(Boolean))]}));},
    signalAt(id){const j=junctionById.get(id);return j?signalState(j,state.clock,state.time):null;},
    get autoRide() {return Boolean(route);},
    get rideDebugState(){return rideDebug?state:null;}, // ?rideDebug probes read blockedRide/rideFail/frameCost
    get rideDebugRoute(){return rideDebug&&route?{points:route.map(p=>({x:p.x,y:p.y,t:p.turnSignal?1:0,c:p.curbPivot?1:0})),detour:detour&&{x:detour.x,y:detour.y}}:null;}, // probe-turn 讀路線點
    get rideDebugPace(){return rideDebug&&route?{waiting,rideWait,paceNow,cruise,cruiseCap,due:rideDue-state.clock,remaining:rideRemaining,detour:Boolean(detour),gateHold:gateHold&&{until:gateHold.until-state.clock,along:gateHold.along}}:null;}, // leg-times --trace 讀配速狀態
    get inputMode() {return inputMode;},
    get player() {return Object.freeze({...player});},
    setPlayerSkin(skin) {
      if (typeof skin==='string') player.skin=skin;
      refresh();
    },
    estimateRideSeconds(id) {
      const target=byId.get(id);
      if(!target)return null;
      if(distance(player,target)<2)return 0;
      const {plan,mount}=planDeparture(target);
      if(!plan)return null;
      // 整趟＝走到上車點＋騎乘（配速到目標秒數，見 navigation.js）＋下車後走到門口；車流再留一點餘裕
      const start=plan.mount??mount;
      const walkSeconds=autoWalkSeconds(distance(player,start))+autoWalkSeconds(arrivalWalk(target,plan.at(-1)));
      const quote=quoteRide(rideLength(start,plan),ridingSpeed(),{walkSeconds:walkSeconds+.8,turns:plan.turns??0,accelFloor:(player.mode==='car'?8:12)*speedUnits});
      return quote.seconds+walkSeconds+.8+density*2;
    },
    // 自己騎（不用自動前往）大約要幾秒：最短路線照平常的極速騎，轉彎、起步抓一成半，每個號誌 2 秒
    //（自己騎時前方的號誌也會提前變綠，見 greenAhead），再加上車、下車各幾秒。遊戲層用它訂限時前往的倒數。
    estimateManualSeconds(id) {
      const target=byId.get(id);
      if(!target)return null;
      if(distance(player,target)<2)return 0;
      const {plan,mount}=planDeparture(target);
      if(!plan)return null;
      const start=plan.mount??mount;
      // 自己騎沒有人攔兩段式左轉，走的是最短路線（自動前往的路線會為了不待轉多繞一點）
      const path=player.mode==='car'?plan:planRide(start,target)??plan;
      const walk=(distance(player,start)+arrivalWalk(target,path.at(-1)))*metersPerUnit/1.39;
      return rideLength(start,path)/(ridingSpeed()*.85)+routeGates(start,path).length*2+walk+4;
    },
    nearestRoadTeleport() {
      let best=null;
      for(const road of roads){
        if(road[5].way.kind==='pedestrian'||road[5].way.layer!==0)continue;
        const point=nearestOnRoad(player.x,player.y,road);
        if(point.d>=(best?.d??Infinity)||blocked(point.x,point.y))continue;
        best={...point,road};
      }
      if(!best)return;
      const [ax,ay,bx,by,,{forward,reverse}]=best.road;
      let direction=Math.atan2(by-ay,bx-ax);
      if(!forward || (reverse&&Math.cos(direction-player.heading)<0))direction+=Math.PI;
      relocate(best,direction,true);
    },
    teleportTo(id) {
      const location=byId.get(id);
      if(!location)return;
      vehicleHits=[];dodgeUntil=0; // 瞬間移動（新任務、讀檔）後重新計算「10 秒內撞車兩次」
      if(venues.has(id)){ // A27 explicit location teleports arrive in the accessible lobby
        relocate(venuePoint(venues.get(id),0,1.4),location.viewHeading+Math.PI);
      }else relocate(location,facing(id));
    },
    setTimeOfDay(hours) {
      if (Number.isFinite(hours)){
        state.time=clamp(hours,0,24);
        // A23 night: preserve custom fixture registries supplied by other simulations.
        if(state.staticColliders===fixtures||state.staticColliders===eveningFixtures)
          state.staticColliders=nightMarketOpen(state.time)?eveningFixtures:fixtures;
      }
      refresh();
    },
    setWeather(kind) {
      if (kind==='clear' || kind==='rain') state.weather=kind;
      refresh();
    },
    setTrafficDensity(n) {
      trafficConfigured=true;
      if (Number.isFinite(n)) density=clamp(n,0,1);
      trafficTarget=Math.round(128*density**1.35);
      if(state.clock===0){
        pendingWalkers.length=0;
        const choices=people.filter((_,i)=>random(i*31+12)<density).map((path,i)=>({
          path,x:path.x,y:path.y,phase:i*1.93,skin:['npc_elder','npc_student','npc_boss','npc_colleague'][i%4],
        }));
        for(const [i,crossing] of crossings.entries()){
          if(random(i*561+16)>=density*.75)continue;
          choices.push({x:crossing.x,y:crossing.y,crossing,heading:0,skin:'npc_student'});
        }
        if(density>0)choices.push(...featured.photoWalkers(metersPerUnit)); // A22 use ordinary sidewalk walkers.
        pendingWalkers.push(...choices.filter(clearWalkingPath));
      }
      refresh();
    },
    setMarkers(list) {
      state.markers=list.filter(m=>byId.has(m.locationId)).map(m=>({...m}));
      for (const id of reached.keys()) if (!state.markers.some(m=>m.id===id && m.locationId===reached.get(id))) reached.delete(id);
      updateTarget();
      updateContext();
      refresh();
    },
    setWaypoint(id) {
      waypoint=id;
      updateTarget();
      refresh();
    },
    setNpcs(list) {
      const counts=new Map(),ids=new Set(),placed=[];
      // 同一批人物彼此也要隔開（至少 0.9 公尺），不然同一個地點的人會落在同一個備用位置、疊在一起
      const crowded=(x,y)=>streetCrowds.some(p=>distance(p,{x,y})<.9/metersPerUnit)||placed.some(p=>distance(p,{x,y})<.9/metersPerUnit);
      const place=npc=>{placed.push(npc);return npc;};
      state.npcs=list.filter(n=>{
        if(!byId.has(n.locationId)||n.id!=null&&ids.has(n.id))return false;
        ids.add(n.id);
        return true;
      }).map(n=>{
        const loc=byId.get(n.locationId);
        const slot=counts.get(loc.id)??0;
        counts.set(loc.id,slot+1);
        const side=(slot%2?-1:1)*(1.9+Math.floor(slot/2)*1.6),a=loc.viewHeading;
        for(const depth of [3.1,3.8,4.5,5.2,2.6]){
          const d=depth+(slot?random(slot+41)*2.8:0);
          const x=loc.x+(Math.cos(a)*d+Math.sin(a)*side)/metersPerUnit;
          const y=loc.y+(Math.sin(a)*d-Math.cos(a)*side)/metersPerUnit;
          if(!atVenueMouth(venues.get(loc.id),{x,y},15)&&!entranceObstacles.hit(x,y,radius.foot)&& // A27 keep the lobby and nearby fixtures clear
            !inBuilding(x,y)&&!roadAt(x,y,-.34/metersPerUnit)&&
            !crowded(x,y))return place({...n,x,y,heading:a+Math.PI+slot*.93});
        }
        for(let ring=1;ring<=24;ring++)for(let step=0;step<16;step++){ // ring：不要蓋掉外面的 radius（碰撞半徑表）
          const angle=a+step*Math.PI/8;
          const x=loc.x+Math.cos(angle)*ring/metersPerUnit,y=loc.y+Math.sin(angle)*ring/metersPerUnit;
          if(!atVenueMouth(venues.get(loc.id),{x,y},15)&&!entranceObstacles.hit(x,y,radius.foot)&& // A27 fallback placement shares doorway clearance
            !inBuilding(x,y)&&!roadAt(x,y,-.34/metersPerUnit)&&
            !crowded(x,y))return place({...n,x,y,heading:a+Math.PI+slot*.93});
        }
        return place({...n,x:loc.x,y:loc.y});
      });
      updateContext();
      for (const id of state.speech.keys()) if (!state.npcs.some(n=>n.id===id)) state.speech.delete(id);
      refresh();
    },
    say(id,text,ms=2500) {
      if (state.npcs.some(n=>n.id===id)) state.speech.set(id,{text:String(text),until:state.clock+Math.max(0,ms)/1000});
      refresh();
    },
    setFilter(name) {
      if (['none','grandma','flashback'].includes(name)) state.filter=name;
      refresh();
    },
    shake(strength) {
      if (Number.isFinite(strength)) state.shake=clamp(strength,0,1);
    },
    getLocations() {return locations.map(location=>({...location}));},
    /** i18n：地圖標籤的譯名 { places:{locationId:名}, landmarks:{shape:名}, player:'◆ …' }；世界資料不變。 */
    setLabels(next) {setLabels(next);refresh();}, // i18n
    on(event,handler) {
      if (!listeners.has(event)) listeners.set(event,new Set());
      listeners.get(event).add(handler);
    },
    off(event,handler) {listeners.get(event)?.delete(handler);},
  };
  engine.setTrafficDensity(density);
  return engine;
}
