import {metersPerUnit as unit} from './world.mjs?v=49a66a1c';

const cell=48;
export const radius={rider:1.03/unit,foot:.29/unit,scooter:1.02/unit,car:2.45/unit,truck:2.9/unit};
export function colliderRadius(car){
  return car.parked?car.r:car.scooter?radius.scooter:car.service==='bus'?5.4/unit:car.service&&car.service!=='taxi'?radius.truck:radius.car;
}
// P2 perf：box 直接寫進給定的物件（碰撞查詢每幀上千次，不再每次配置暫存物件）；數值與原本完全相同。
function box(x,y,r,body,out={}){
  const angle=body?.mode==='foot'?0:body?.heading??0;
  const narrow=body?.mode==='scooter'||body?.scooter;
  const long=narrow||body?.scooter===false;
  out.x=x;out.y=y;out.a=r;
  out.b=body?.width?body.width:long?Math.min(r,(narrow?.37:body.service==='bus'?1.25:body.service?1.02:.95)/unit):r;
  out.u=Math.cos(angle);out.v=Math.sin(angle);
  return out;
}
// P2 perf：外接圓半徑沿用 put/hit 已算好的值（同一個 Math.hypot 結果）；距離先用平方粗篩，
// 明顯分開（留 1e-6 的相對餘量，遠大於 hypot 的捨入誤差）才跳過，邊界附近仍用 Math.hypot 判斷，結果不變。
function overlap(a,b,aReach){
  const dx=b.x-a.x,dy=b.y-a.y,limit=aReach+b.reach,d2=dx*dx+dy*dy;
  if(d2>limit*limit*1.000001||Math.hypot(dx,dy)>limit)return false;
  const parallel=Math.abs(a.u*b.u+a.v*b.v),across=Math.abs(a.u*b.v-a.v*b.u);
  return Math.abs(dx*a.u+dy*a.v)<a.a+b.a*parallel+b.b*across-.03
    &&Math.abs(-dx*a.v+dy*a.u)<a.b+b.a*across+b.b*parallel-.03
    &&Math.abs(dx*b.u+dy*b.v)<b.a+a.a*parallel+a.b*across-.03
    &&Math.abs(-dx*b.v+dy*b.u)<b.b+a.a*across+a.b*parallel-.03;
}
const query={x:0,y:0,a:0,b:0,u:0,v:0};

// Index oriented boxes by an enclosing radius, then test the four separating axes.
// P2 perf：clear() 只清空這一輪用過的格子（Set 留著重用），插入順序與新建 Set 相同，所以 hit() 找到的仍是同一個物件。
// P3 memory：格子原本各有一個陣列。固定物的格子（約 27 萬格，從不清空）光是空陣列的預留空間就佔約 30 MB，
// 每幀清空的那幾個格子則是 length=0 之後 V8 把底層儲存丟掉、下一幀 push 又重新配置（騎乘中每秒約 5 MB 垃圾）。
// 現在所有格子共用一組節點（串列）：head/tail 記每格的頭尾、next 串起同一格的項目，都是預先配置好的整數陣列。
// 項目在格子裡的順序仍是放入的先後，hit() 找到的還是同一個物件。
export function occupancy(){
  // 格子鍵 → 格子編號。R2 boot：原本用 Map；固定物的佔位格有 27 萬格，光是建表（第一幀）在手機上就要數十毫秒。
  // 改成開放定址的整數雜湊表（鍵是 32 位元整數時；其餘的鍵仍放 Map）。只是查表的方式不同，格子編號與格內順序都不變。
  const far=new Map();
  let keys=new Int32Array(128),slots=new Int32Array(128),mask=127,filled=0; // slots：格子編號＋1，0 表示空位
  function find(k){
    if((k|0)!==k)return far.get(k);
    for(let i=Math.imul(k,0x9e3779b1)>>>0&mask;;i=i+1&mask){
      const slot=slots[i];
      if(slot===0)return undefined;
      if(keys[i]===k)return slot-1;
    }
  }
  function remember(k,c){
    if((k|0)!==k){far.set(k,c);return;}
    if(filled*2>=slots.length){
      const oldKeys=keys,oldSlots=slots;
      keys=new Int32Array(oldKeys.length*2);slots=new Int32Array(oldKeys.length*2);mask=keys.length-1;
      for(let n=0;n<oldSlots.length;n++)if(oldSlots[n]!==0){
        let i=Math.imul(oldKeys[n],0x9e3779b1)>>>0&mask;
        while(slots[i]!==0)i=i+1&mask;
        keys[i]=oldKeys[n];slots[i]=oldSlots[n];
      }
    }
    let i=Math.imul(k,0x9e3779b1)>>>0&mask;
    while(slots[i]!==0)i=i+1&mask;
    keys[i]=k;slots[i]=c+1;filled++;
  }
  let head=new Int32Array(64).fill(-1),tail=new Int32Array(64).fill(-1),cellCount=0;
  let next=new Int32Array(256),nodeCount=0,freeNode=-1;
  const nodeItem=[];
  const touched=[];let touchedCount=0;
  const pool=[];let used=0; // 每輪 clear() 之後重用 item，不再每幀新建數千個物件
  const lo=(v,r)=>Math.floor((v-r)/cell),hi=(v,r)=>Math.floor((v+r)/cell);
  function cellFor(k){
    let c=find(k);
    if(c===undefined){
      c=cellCount++;
      remember(k,c);
      if(c===head.length){
        const h=new Int32Array(c*2).fill(-1),t=new Int32Array(c*2).fill(-1);
        h.set(head);t.set(tail);head=h;tail=t;
      }
    }
    return c;
  }
  return {
    clear(){
      for(let i=0;i<touchedCount;i++){const c=touched[i];head[c]=tail[c]=-1;}
      touchedCount=0;
      for(let i=0;i<nodeCount;i++)nodeItem[i]=null;
      nodeCount=0;freeNode=-1;
      for(let i=0;i<used;i++)pool[i].body=null;
      used=0;
    },
    put(body,r,kind){
      let item=pool[used];
      if(!item)pool[used]=item={body:null,kind:null,x:0,y:0,a:0,b:0,u:0,v:0,reach:0};
      used++;item.body=body;item.kind=kind;
      box(body.x,body.y,r,body,item);
      item.reach=Math.hypot(item.a,item.b);
      const x=item.x,y=item.y,reach=item.reach;
      for(let iy=lo(y,reach),y1=hi(y,reach);iy<=y1;iy++)for(let ix=lo(x,reach),x1=hi(x,reach);ix<=x1;ix++){
        const c=cellFor(iy*65536+ix);
        let n=freeNode;
        if(n>=0)freeNode=next[n];
        else{
          n=nodeCount++;
          if(n===next.length){const grown=new Int32Array(n*2);grown.set(next);next=grown;}
        }
        nodeItem[n]=item;next[n]=-1;
        if(head[c]<0){head[c]=n;touched[touchedCount++]=c;}
        else next[tail[c]]=n;
        tail[c]=n;
      }
      return item;
    },
    remove(item,body=item?.body){
      if(!item||item.body!==body)return; // 舊幀的 handle 已被別人重用：不要誤刪
      item.body=null;
      const x=item.x,y=item.y,reach=item.reach;
      for(let iy=lo(y,reach),y1=hi(y,reach);iy<=y1;iy++)for(let ix=lo(x,reach),x1=hi(x,reach);ix<=x1;ix++){
        const c=find(iy*65536+ix);
        if(c===undefined)continue;
        for(let prev=-1,n=head[c];n>=0;prev=n,n=next[n]){
          if(nodeItem[n]!==item)continue;
          if(prev<0)head[c]=next[n];else next[prev]=next[n];
          if(tail[c]===n)tail[c]=prev;
          nodeItem[n]=null;next[n]=freeNode;freeNode=n;
          break;
        }
      }
    },
    // pass(item)：選填，傳回 true 的項目當作不存在（例如互卡解套時只穿過其他車，仍要撞得到玩家、行人與固定物）
    hit(x,y,r,ignore,pass){
      const bounds=box(x,y,r,ignore,query);
      const skip=ignore?.ignore??ignore,reach=Math.hypot(bounds.a,bounds.b);
      for(let iy=lo(y,reach),y1=hi(y,reach);iy<=y1;iy++)for(let ix=lo(x,reach),x1=hi(x,reach);ix<=x1;ix++){
        const c=find(iy*65536+ix);
        if(c===undefined)continue;
        for(let n=head[c];n>=0;n=next[n]){const item=nodeItem[n];if(item.body!==skip&&overlap(bounds,item,reach)&&!(pass&&pass(item)))return item;}
      }
      return null;
    },
  };
}

export function sweep(x,y,nx,ny,test,step=3.8){
  const count=Math.max(1,Math.ceil(Math.hypot(nx-x,ny-y)/step));
  for(let i=1;i<=count;i++){
    const px=x+(nx-x)*i/count,py=y+(ny-y)*i/count;
    if(test(px,py)){
      let lo=(i-1)/count,hi=i/count;
      if(step<3)for(let k=0;k<5;k++){
        const t=(lo+hi)/2;
        if(test(x+(nx-x)*t,y+(ny-y)*t))hi=t;else lo=t;
      }
      return {x:x+(nx-x)*lo,y:y+(ny-y)*lo};
    }
  }
  return {x:nx,y:ny};
}
