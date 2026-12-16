import { CREATURES,POWER_GEAR } from './district-systems.mjs';
import { ALTITUDE_OFFSET,pixelEllipse } from './pixel-view.mjs';

const box=(ctx,color,x,y,w,h)=>{ctx.fillStyle=color;ctx.fillRect(Math.round(x),Math.round(y),w,h);};
const turn=Math.PI*2;
const fraction=(seed,n)=>(Math.imul(seed+13,n*193829+1276357)>>>0)%8191/8191;
const hues={
  hut:['#84616c','#ffc184','#646279'],barrier:['#d99b68','#ffd394','#695968'],
  crate:['#846065','#f6c68e','#716174'],tree:['#4e8978','#b5c789','#426978'],
  light:['#68768d','#ffeab1','#a0a0a8'],container:['#5e7e9b','#e6b897','#635b74'],
};

function segmentedRing(ctx,x,y,radius,color,age,reduced){
  const pieces=reduced?14:29;
  for(let i=0;i<pieces;i++){
    const angle=i*turn/pieces+age*.36;
    const width=i%4===0?5:3;
    box(ctx,color,x+Math.cos(angle)*radius,y+Math.sin(angle)*radius,width,width);
  }
}

export function drawDistrictEffect(ctx,event,reduced){
  const kind=event.kind;
  if(!['destruction','scenery-hit','repair','boost','armor','shield','signal','energy',
    'creature-hit','creature-fall','creature-cue','creature-strike'].includes(kind))return false;
  const age=Math.min(1,Math.max(0,1-event.ttl/event.duration));
  const alpha=1-age,x=event.x,y=event.y-(event.z??0)*ALTITUDE_OFFSET;
  const radius=event.radius??26,color=event.color??'#81ffd1';
  ctx.save();
  if(kind==='destruction'||kind==='scenery-hit'){
    const [body,bright,smoke]=hues[event.material]??hues.crate;
    const seed=event.seed??13;
    if(kind==='destruction'&&!reduced){
      ctx.globalAlpha=alpha*.66;
      for(let i=0;i<9;i++){
        const a=i*turn/9;
        const size=radius*(.16+fraction(seed,i)*.16+age*.31);
        pixelEllipse(ctx,x+Math.cos(a)*radius*age*.82,y+Math.sin(a)*radius*age*.51-age*22,size,size*.66,smoke,3);
      }
    }
    const count=reduced?12:kind==='destruction'?29:10;
    for(let i=0;i<count;i++){
      const a=fraction(seed,i*4)*turn;
      const spread=age*radius*(.52+fraction(seed,i*5+2)*1.28);
      const dx=Math.cos(a)*spread,dy=Math.sin(a)*spread;
      const z=Math.sin(age*Math.PI)*(6+fraction(seed,i)*29);
      ctx.globalAlpha=alpha;
      box(ctx,i%3?body:bright,x+dx,y+dy-z,2+i%4,2+i%3);
      if(i%7===0&&!reduced)box(ctx,'#fff3be',x+dx*.9,y+dy*.9-z,2,2);
    }
    if(kind==='destruction'&&age<.37){
      ctx.globalAlpha=alpha*.42;
      segmentedRing(ctx,x,y,12+radius*age*1.85,bright,age,reduced);
    }
  }else{
    const isCue=kind==='creature-cue';
    const isBoost=kind==='boost';
    const visualRadius=isCue?radius:isBoost?radius*alpha:radius*(.31+age*.83);
    ctx.globalAlpha=isCue?.4+age*.42:alpha*.83;
    segmentedRing(ctx,x,y,Math.max(4,visualRadius),color,age,reduced);
    if(!reduced&&!isCue) {
      ctx.globalAlpha=alpha*.3;
      pixelEllipse(ctx,x,y,visualRadius,.77*visualRadius,color,4);
      ctx.globalAlpha=alpha*.74;
      for(let i=0;i<12;i++){
        const a=i*turn/12;
        const r=visualRadius*(.8+fraction(event.seed??9,i)*.48);
        box(ctx,i%3?'#fff2cb':color,x+Math.sin(a)*r,y+Math.cos(a)*r,1+i%4,3);
      }
    }
  }
  ctx.restore();
  return true;
}

export function drawCreature(ctx,actor,time,reduced){
  const spec=CREATURES[actor.type], r=spec.radius;
  const {x,y}=actor;
  const active=actor.hp>0, awoke=Boolean(actor.windupAt);
  const hit=time-actor.hitAt<.13;
  const swing=active&&!reduced&&!awoke?Math.round(Math.sin(time*(actor.type==='stalker'?21:12))*2):0;
  const body=actor.type==='infected'?'#555e63':actor.type==='stalker'?'#386774':
    actor.type==='colossus'?'#60436f':'#785666';
  ctx.save();
  ctx.translate(x,y);
  ctx.globalAlpha=active?1:.52;
  pixelEllipse(ctx,0,3,r+4,r*.51,'#121d32a9',2);
  if(!active){box(ctx,body,-r,0,r*2,5);box(ctx,spec.color,-1,-2,4,3);ctx.restore();return;}
  const ink='#172039', bright=hit?'#fff2d2':spec.color;
  box(ctx,ink,-r-3,-4+swing,r*2+6,12);
  box(ctx,ink,-r*.77,-r-10+swing,r*1.54,r+11);
  box(ctx,body,-r*.67,-r-8+swing,r*1.34,r+11);
  box(ctx,body,-r-2,-2+swing,r*2+4,6);
  box(ctx,bright,-r*.57,-r-6+swing,r*1.14,4);
  box(ctx,bright,-r*.53,-4+swing,r*1.03,2);
  const eye=Math.cos(actor.angle)*2.3;
  box(ctx,'#182137',eye-3,-r-2+swing,2,3);box(ctx,'#182137',eye+2,-r-2+swing,2,3);
  if(actor.type!=='infected'){
    box(ctx,bright,-r-1,-5+swing,4,5);box(ctx,bright,r-3,-5+swing,5,5);
  }
  if(actor.type==='colossus'){
    box(ctx,bright,-8,-r-12,4,5);box(ctx,bright,5,-r-12,4,5);
    box(ctx,'#eabba355',-r-4,-6,r*2+8,9);
  }
  box(ctx,'#141e34',-r-1,-r-16,r*2+2,3);
  box(ctx,bright,-r,-r-15,Math.max(1,Math.floor(r*2*actor.hp/actor.maxHp)),2);
  ctx.restore();
}

export function drawPoweredArmor(ctx,player,time,reduced){
  const spec=POWER_GEAR[player.suit];
  if(!spec||player.hp<=0)return;
  const x=player.x,y=player.y, stride=player.walking&&!reduced?Math.round(Math.sin(time*15)*2):0;
  const tone=spec.color;
  box(ctx,'#182136',x-10,y-9,20,14);
  box(ctx,'#3d5a6e',x-7,y-12+stride,14,17);
  box(ctx,tone,x-10,y-8+stride,4,7);box(ctx,tone,x+6,y-8+stride,4,7);
  box(ctx,'#243649',x-5,y-15+stride,10,7);box(ctx,tone,x-4,y-12+stride,8,2);
  box(ctx,'#e9ffd7',x-2,y-6+stride,4,3);
  if(!reduced&&player.shield>0){
    ctx.save();ctx.globalAlpha=.28+.17*Math.sin(time*5);
    segmentedRing(ctx,x,y,16,tone,time*.08,true);ctx.restore();
  }
}
