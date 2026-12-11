import {obstructsEntrance} from './actor-entrances.mjs?v=49a66a1c'; // A23 actors
import {occupancy,radius} from './collision.mjs?v=49a66a1c'; // A23 actors test the actual oriented pavement fixtures.
import {fixtureColliders} from './fixtures.mjs?v=49a66a1c';
import {byId,random,metersPerUnit as unit,roadAt,roads,worldContact} from './world.mjs?v=49a66a1c';
import {visitLandscapeTrees} from './3d/vegetation.js?v=49a66a1c';
import {breathe} from './data/baked.mjs?v=49a66a1c'; // R2 boot

// A23 actors: fixed neighbours use distinct pavement pockets, headings and stable identities.
const neighbours={
  home:['npc_elder','npc_colleague','creative','npc_student'],
  night_market:['npc_vendor','npc_grandma','media','npc_student','creative'],
  client_hq:['npc_client','planner','media','ae','creative'],
};
// R2 boot：固定物碰撞（五萬多件）是模組頂層最長的一段。行道樹與綠籬的位置有快取，先單獨算好，中間各讓出主執行緒一次。
await breathe();
visitLandscapeTrees(()=>{});
await breathe();
const props=fixtureColliders(),pedestrianReach=radius.foot*Math.SQRT2;
await breathe();
export const streetCrowds=[];
// R2 boot：下面兩處都要把五萬多個固定物各比一次距離。先用平方距離把明顯太遠的篩掉（留十億分之一的相對餘量），
// 靠近門檻的才照原本的 Math.hypot 判斷，結果相同。
let widest=0;
for(const prop of props){const reach=Math.hypot(prop.r,prop.width??prop.r);if(reach>widest)widest=reach;}
for(const [district,skins] of Object.entries(neighbours)){
  const site=byId.get(district),a=site.viewHeading;
  const nearby=occupancy();
  const far=(32/unit+widest)*(32/unit+widest)*1.000000001;
  for(const prop of props){
    const dx=prop.x-site.x,dy=prop.y-site.y;
    if(dx*dx+dy*dy>far)continue;
    if(Math.hypot(dx,dy)<32/unit+Math.hypot(prop.r,prop.width??prop.r))nearby.put(prop,prop.r,'static');
  }
  for(const [i,skin] of skins.entries()){
    for(let tryNo=0;tryNo<96;tryNo++){
      const seed=i*137+tryNo*31+district.length*11;
      const spread=tryNo<32?1:1.65;
      const side=(random(seed+1)-.5)*26*spread;
      const depth=(i%3===0||tryNo%4===3?-1:1)*(2.1+random(seed+3)*10.5)*spread;
      const x=site.x+(Math.sin(a)*side+Math.cos(a)*depth)/unit;
      const y=site.y+(-Math.cos(a)*side+Math.sin(a)*depth)/unit;
      if(obstructsEntrance(x,y,pedestrianReach)||worldContact(x,y,.34/unit)||roadAt(x,y,-.34/unit)||
        nearby.hit(x,y,.37/unit,{})||
        streetCrowds.some(p=>Math.hypot(p.x-x,p.y-y)<1.7/unit))continue;
      streetCrowds.push({x,y,skin,district,heading:a+Math.PI*(random(seed+7)*1.85-.93),
        standing:true,localId:'neighbour:'+district+':'+i});
      break;
    }
  }
}

await breathe();
// Residents on the two quieter lanes, including the forecourt at 忠孝東路五段236巷.
const residentialLanes=new Set(['忠孝東路五段236巷','信義路五段91巷15弄']);
for(const [ax,ay,bx,by,w,edge] of roads){
  if(!residentialLanes.has(edge.way.name)||edge.way.layer!==0||edge.d*unit<11)continue;
  const dx=(bx-ax)/edge.d,dy=(by-ay)/edge.d;
  for(const side of [-1,1]){
    const lateral=side*(w*.5+1.1/unit);
    const t=side===1?.25:.67;
    const x=ax+(bx-ax)*t-dy*lateral,y=ay+(by-ay)*t+dx*lateral;
    const farProp=(widest+.35/unit)*(widest+.35/unit)*1.000000001; // Math.max(p.r,p.width) 不會超過 widest
    if(obstructsEntrance(x,y,pedestrianReach)||worldContact(x,y,.35/unit)||roadAt(x,y,-.35/unit)||streetCrowds.some(p=>Math.hypot(p.x-x,p.y-y)<.9/unit)||
      props.some(p=>{
        const dx=p.x-x,dy=p.y-y;
        return !(dx*dx+dy*dy>farProp)&&Math.hypot(dx,dy)<Math.max(p.r,p.width)+.35/unit;
      }))continue;
    streetCrowds.push({x,y,skin:side===1?'npc_elder':'npc_colleague',
      heading:Math.atan2(-dx*side,dy*side),standing:true});
  }
}
