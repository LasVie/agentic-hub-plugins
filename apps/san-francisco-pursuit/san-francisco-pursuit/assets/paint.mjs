import { CITY } from './city.mjs';
import { createPixelCity } from './pixel-city.mjs';
import { makePixelActors } from './pixel-actors.mjs';
import { drawCombatEffect, drawHeldWeapon, drawProjectiles } from './combat-art.mjs';
import { ALTITUDE_OFFSET, pixelEllipse, topDownFrame } from './pixel-view.mjs';
import { drawCreature,drawDistrictEffect,drawPoweredArmor } from './district-art.mjs';

const PI2 = Math.PI * 2;
const rect = (ctx, x, y, w, h, color) => { ctx.fillStyle = color; ctx.fillRect(x, y, w, h); };
const path = (ctx, points, fill, stroke, width = 1) => {
  ctx.beginPath();
  for (const [i, point] of points.entries()) {
    if (i) ctx.lineTo(...point);
    else ctx.moveTo(...point);
  }
  if (fill) { ctx.closePath(); ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = width; ctx.stroke(); }
};
function oval(ctx, x, y, w, h, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.ellipse(x, y, w, h, 0, 0, PI2);
  ctx.fill();
}
function rounded(ctx, x, y, w, h, radius, fill, stroke) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1; ctx.stroke(); }
}
function light(ctx, x, y, radius, color) {
  const fill = ctx.createRadialGradient(x, y, 2, x, y, radius);
  fill.addColorStop(0, color);
  fill.addColorStop(1, 'transparent');
  ctx.fillStyle = fill;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}
const cap = (value, low, high) => Math.max(low, Math.min(value, high));
const direct = (x,y) => ({x,y});

function effects(ctx, entries, reduced) {
  for (const e of entries) {
    if (drawCombatEffect(ctx, e, reduced)||drawDistrictEffect(ctx,e,reduced)) continue;
    const alpha = cap(e.ttl / (e.duration || .2), 0, 1);
    const age = 1 - alpha;
    const y = e.y - (e.z || 0) * ALTITUDE_OFFSET;
    const heading = e.angle || 0;
    ctx.save();
    ctx.globalAlpha = alpha;
    if (e.kind === 'tireSmoke') {
      if (!reduced) for (let i = 0; i < 4; i++) {
        const travel = 3 + i * 3 + age * (9 + i * 5);
        const side = (i % 2 ? 1 : -1) * age * 8;
        const x = e.x - Math.cos(heading) * travel + Math.sin(heading) * side;
        const sy = y - Math.sin(heading) * travel - Math.cos(heading) * side;
        const radius = 2.8 + age * (7 + i * 1.8);
        pixelEllipse(ctx, x + 2, sy + 2, radius, radius * .69, '#4f66718f');
        pixelEllipse(ctx, x, sy, radius, radius * .66, i % 2 ? '#a1aebca8' : '#d0cbbbba');
      }
    } else if (e.kind === 'punch') {
      for (let i = 0; i < 6; i++) {
        const a = heading - .74 + i * .24 + age * .38;
        rect(ctx, e.x + Math.cos(a) * (16 + age * 5), y + Math.sin(a) * (16 + age * 5),
          i > 2 ? 4 : 2, 3, i > 1 ? '#ffe0ad' : '#b89577');
      }
    } else if (e.kind === 'enter' || e.kind === 'exit') {
      ctx.translate(e.x, y);
      ctx.rotate(heading);
      const opening = 9 * Math.sin(age * Math.PI);
      path(ctx, [[-6,5],[-5,5+opening],[5,5+opening]], null, '#f6cea1', 2);
      rect(ctx, 1, 7 + opening, 4, 4, '#efbc89');
    } else {
      const tones = {hit:'#ffc088',collision:'#ffde9f',land:'#a8c1be',spawn:'#8ecdf9',gate:'#f7a879'};
      const color = tones[e.kind] ?? '#cbdedc';
      const force = e.kind === 'collision' ? cap(e.strength ?? .55, .22, 1) : .4;
      for (let i = 0; i < (reduced ? 4 : 8); i++) {
        const a = i * PI2 / 8 + heading;
        const d = 6 + age * (16 + 28 * force) * (i % 2 ? .6 : 1);
        const x = e.x + Math.cos(a) * d;
        const py = y + Math.sin(a) * d;
        rect(ctx,x,py,2.4+2*alpha,2.4+alpha, i % 2 ? color : '#e98a64');
      }
    }
    ctx.restore();
  }
}

function marker(ctx, x, y, color, label, time) {
  const bob = Math.round(Math.sin(time * 4) * 2);
  path(ctx, [[x-10,y],[x,y-6],[x+10,y],[x,y+6]], '#122a3caa', color, 1.6);
  const top = y - 14 - bob;
  path(ctx, [[x-4,top],[x+4,top],[x,top+5]], color);
  if (!label) return;
  ctx.save();
  ctx.translate(x,y);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '700 10px system-ui';
  const width = ctx.measureText(label).width + 14;
  rect(ctx, -width / 2, -30 - bob, width, 15, '#102536ef');
  rect(ctx, -width / 2, -16 - bob, width, 1, color);
  ctx.fillStyle = '#fff0ce';
  ctx.fillText(label, 0, -22 - bob);
  ctx.restore();
}

function paintRestrictedLine(ctx, area, x, y, width, height) {
  const right = area.x + area.w;
  const bottom = area.y + area.h;
  const edge = (ax, ay, bx, by) => {
    if (Math.max(ax,bx) < x || Math.min(ax,bx) > x+width ||
        Math.max(ay,by) < y || Math.min(ay,by) > y+height) return;
    path(ctx, [[ax,ay],[bx,by]], null, '#131d33c9', 6);
    ctx.setLineDash([11,7]);
    path(ctx, [[ax,ay],[bx,by]], null, '#ef947d', 2.8);
    ctx.setLineDash([]);
  };
  edge(area.x,area.y,right,area.y);
  edge(area.x,bottom,right,bottom);
  edge(area.x,area.y,area.x,bottom);
  edge(right,area.y,right,bottom);
}

function paintSkidMarks(ctx, marks, x, y, w, h){
  const groups=new Map();
  for(const mark of marks){
    if(mark.ax<x-10&&mark.bx<x-10||mark.ax>x+w+10&&mark.bx>x+w+10||
       mark.ay<y-10&&mark.by<y-10||mark.ay>y+h+10&&mark.by>y+h+10)continue;
    const width=Math.round(mark.width*2)*.5;
    const shade=Math.round(cap(mark.strength,0,1)*5);
    const key=width*10+shade;
    if(!groups.has(key))groups.set(key,{width,shade,marks:[]});
    groups.get(key).marks.push(mark);
  }
  ctx.save();
  ctx.lineCap='round';
  for(const {width,shade,marks} of groups.values()){
    ctx.beginPath();
    for(const {ax,ay,bx,by} of marks){ctx.moveTo(ax,ay);ctx.lineTo(bx,by);}
    ctx.strokeStyle=`rgba(12,17,29,${.52+shade*.081})`;
    ctx.lineWidth=width;
    ctx.stroke();
  }
  ctx.restore();
}

export function makePainter(canvas) {
  const art = createPixelCity(CITY);
  const sprite = makePixelActors();
  const view = canvas.getContext('2d', {alpha:false});
  const camera = {x:CITY.playerSpawn.x,y:CITY.playerSpawn.y,scale:1.55};
  let cameraTransit;
  let previousOpening = false;
  let width = 1;
  let height = 1;
  let frame = topDownFrame(width, height, camera.scale, camera.x, camera.y);
  function resize() {
    const box = canvas.getBoundingClientRect();
    width = Math.max(1,box.width);
    height = Math.max(1,box.height);
  }
  resize();

  function draw(world, dt, {reduced=false,prompt=null,aim=null,opening=null}={}) {
    const player = world.player;
    const t = world.time;
    const driven = world.vehicles.find(v=>v.id === player.vehicleId);
    const altitude = driven?.z || 0;
    const speed = Math.abs(driven?.speed || 0);
    const leadX = !reduced && driven ? cap(driven.vx * .25,-88,88) : 0;
    const leadY = !reduced && driven ? cap(driven.vy * .25,-88,88) : 0;
    const base = width < 560 ? 1.23 : width < 900 ? 1.47 : 1.65;
    const roamScale = base + (driven ? .05 : .17) - Math.min(.45,altitude*.0019)
      - Math.min(reduced ? .06 : .14, speed*.0004);
    const targetScale = opening ? opening.scale * (width < 650 ? .78 : 1) : roamScale;
    const transitJump=cameraTransit!==world.transitAt;
    cameraTransit=world.transitAt;
    const ease = reduced || opening || previousOpening || transitJump ? 1 : 1 - Math.exp(-Math.max(.001,dt)*5.5);
    camera.x += ((opening?.x ?? player.x + leadX)-camera.x) * ease;
    camera.y += ((opening?.y ?? player.y + leadY - altitude * ALTITUDE_OFFSET * .64)-camera.y) * ease;
    camera.scale += (targetScale-camera.scale) * ease;
    previousOpening = Boolean(opening);

    const impacts = world.effects ?? [];
    let rumble = 0;
    if (!reduced && !opening) for (const e of impacts) {
      const distance = Math.hypot(e.x-player.x,e.y-player.y);
      const alpha = e.ttl / (e.duration || .21);
      if (e.kind === 'collision' && distance < 110) {
        rumble = Math.max(rumble, alpha ** 2 * (4 + 7 * (e.strength ?? .45)));
      } else if (e.kind === 'blast') {
        const proximity = 1 - Math.min(1, distance/(e.radius*2.8));
        rumble = Math.max(rumble, alpha ** 5 * 12 * e.strength * proximity);
      } else if (['shot','launch','turret'].includes(e.kind) && distance < 24) {
        rumble = Math.max(rumble, alpha ** 3 * (e.strength ?? 0) * 4.8);
      }
    }
    frame = topDownFrame(width, height, camera.scale,
      camera.x + Math.sin(t*51)*rumble, camera.y + Math.sin(t*66)*rumble*.42);
    if (canvas.width !== frame.width || canvas.height !== frame.height) {
      canvas.width = frame.width;
      canvas.height = frame.height;
    }
    const {x:sx,y:sy} = frame.point(0,0);
    const w = width/camera.scale, h = height/camera.scale;
    const visible = o=>o.x>sx-114 && o.x<sx+w+114 && o.y>sy-110 && o.y<sy+h+155;
    view.setTransform(1,0,0,1,0,0);
    rect(view,0,0,frame.width,frame.height,'#223f5d');
    view.imageSmoothingEnabled = false;
    view.setTransform(camera.scale*frame.scaleX,0,0,camera.scale*frame.scaleY,frame.dx,frame.dy);
    art.ground(view,sx,sy,w,h);
    const spans = art.bridges(sx,sy,w,h);
    for (const span of spans) art.bridge(view,span,'rear');
    paintRestrictedLine(view,CITY.militaryZone,sx,sy,w,h);
    paintSkidMarks(view,world.skidMarks ?? [],sx,sy,w,h);
    for (const gate of CITY.gates) {
      if (!visible(gate)) continue;
      const active = Boolean(world.gates?.[gate.id] > t);
      rect(view,gate.x,gate.y,gate.w,gate.h,active?'#a76465':'#9a97744a');
      if (active) {
        for (let x=gate.x;x<gate.x+gate.w;x+=10)
          rect(view,x,gate.y,4,gate.h,'#ffc278');
        if (!reduced) light(view,gate.x+gate.w/2,gate.y,55,'#ff916261');
      }
    }
    const cars = world.vehicles.filter(visible);
    const people = world.npcs.filter(n=>!n.vehicleId && visible(n));
    const actorDraws = [
      ...art.buildings(sx,sy,w,h).map(b=>({b,y:art.buildingDepth(b)})),
      ...art.breakables(sx,sy,w,h).map(item=>({item,y:item.y+item.h/2})),
      ...cars.filter(v=>v.z<=28).map(v=>({v,y:v.y})),
      ...people.map(n=>({n,y:n.y})),
      ...world.creatures.filter(visible).map(foe=>({foe,y:foe.y})),
    ];
    if (!driven) actorDraws.push({n:player,y:player.y,isPlayer:true});
    for (const v of cars) if (v.z > 28) sprite.groundShadow?.(view,v,t,reduced);
    actorDraws.sort((a,b)=>a.y-b.y);
    for (const actor of actorDraws) {
      if (actor.b) {
        view.save();
        if (altitude<10 && actor.y>player.y && art.occludes(actor.b,player.x,player.y)) view.globalAlpha=.58;
        art.building(view,actor.b,camera.scale);
        view.restore();
      } else if(actor.item)art.breakable(view,actor.item,world.scenery);
      else if(actor.foe)drawCreature(view,actor.foe,t,reduced);
      else if (actor.v) {
        sprite.groundShadow(view,actor.v,t,reduced);
        sprite.vehicle(view,actor.v,t,reduced);
      }
      else {
        sprite.person(view,actor.n,t,actor.isPlayer,actor.n.id===prompt?.npcId,reduced);
        if(actor.isPlayer)drawPoweredArmor(view,actor.n,t,reduced);
        if (actor.n.hp > 0 && actor.n.weapon && actor.n.weapon !== 'fists') {
          view.save();
          view.translate(actor.n.x,actor.n.y);
          drawHeldWeapon(view,actor.n,t);
          view.restore();
        }
      }
    }
    for (const span of spans) art.bridge(view,span,'front');
    for (const car of cars) if (car.z > 28) sprite.vehicle(view,car,t,reduced);
    drawProjectiles(view,(world.projectiles ?? []).filter(visible),reduced);
    effects(view,impacts.filter(e=>visible(e)||(Number.isFinite(e.x2) && visible({x:e.x2,y:e.y2}))),reduced);
    const target = world.mission?.target;
    if (target && visible(target)) marker(view,target.x,target.y,'#ffd38a','任务目标',t);
    if (world.marker && visible(world.marker)) marker(view,world.marker.x,world.marker.y,'#8af8da',world.marker.label,t);
    if (!opening) {
      for(const stop of CITY.transit.stops)if(visible(stop)&&Math.hypot(stop.x-player.x,stop.y-player.y)<220)
        marker(view,stop.x,stop.y,'#83f3d3','断波快线',t);
      for (const item of CITY.landmarks) {
        if (item.id==='fort' || !visible(item) || (target && Math.hypot(item.x-target.x,item.y-target.y)<28)) continue;
        marker(view,item.x,item.y,'#deb681',Math.hypot(item.x-player.x,item.y-player.y)<126?item.name:null,t);
      }
      for (const site of CITY.landmarkSites ?? []) {
        if (visible(site) && Math.hypot(site.x-player.x,site.y-player.y)<154)
          marker(view,site.x,site.y,'#a1d2ed',site.name,t);
      }
    }
    if (aim && !driven && player.weapon!=='fists') {
      const {x,y} = aim;
      rect(view,x-9,y,5,1.6,'#ffedbdd8');
      rect(view,x+5,y,5,1.6,'#ffedbdd8');
      rect(view,x,y-9,1.6,5,'#ffedbdd8');
      rect(view,x,y+5,1.6,5,'#ffedbdd8');
    }
  }
  return {draw,resize,point:(x,y)=>frame.point(x,y),worldDirection:direct};
}

function mapPolygon(ctx,rings,fill) {
  ctx.beginPath();
  for (const ring of rings) {
    ctx.moveTo(...ring[0]);
    for (let i=1;i<ring.length;i++) ctx.lineTo(...ring[i]);
    ctx.closePath();
  }
  ctx.fillStyle=fill;
  ctx.fill('evenodd');
}

let mapArtwork;
function getMapArtwork(){
  if(mapArtwork)return mapArtwork;
  const image=document.createElement('canvas');
  const size=1840, scale=size/CITY.width;
  image.width=size;image.height=Math.ceil(CITY.height*scale);
  const ctx=image.getContext('2d',{alpha:false});
  ctx.scale(scale,scale);
  rect(ctx,0,0,CITY.width,CITY.height,'#33415b');
  if(CITY.shorelines?.length){
    for(const points of CITY.shorelines)path(ctx,points,'#214256');
  }
  for(const park of CITY.parks){
    if(park.rings)mapPolygon(ctx,park.rings,'#376052');
    else rect(ctx,park.x,park.y,park.w,park.h,'#376052');
  }
  for(const b of CITY.buildings){
    if(b.rings)mapPolygon(ctx,b.rings,'#40595a');
    else rect(ctx,b.x,b.y,b.w,b.h,'#40595a');
  }
  for(const [,,points] of CITY.pedestrianWays)path(ctx,points,null,'#a8a093',2);
  ctx.lineCap='round';
  for(const r of CITY.roads){
    if(r.grade<0)continue;
    const major=r.kind==='arterial'||r.kind==='quay'||r.grade>0;
    path(ctx,[[r.x,r.y],[r.x2,r.y2]],null,major?'#d7c7a6':'#829f96',Math.max(2,r.width*(major?.33:.28)));
  }
  mapArtwork=image;
  return image;
}

export function drawMap(canvas,world,full=false){
  const ctx=canvas.getContext('2d'),w=canvas.width,h=canvas.height;
  const player=world.player;
  const s=full?Math.min((w-22)/CITY.width,(h-22)/CITY.height):Math.max(w,h)/1020;
  const ox=full?(w-CITY.width*s)/2:w/2-player.x*s;
  const oy=full?(h-CITY.height*s)/2:h/2-player.y*s;
  const px=o=>ox+o.x*s, py=o=>oy+o.y*s;
  rect(ctx,0,0,w,h,'#16333e');
  ctx.drawImage(getMapArtwork(),ox,oy,CITY.width*s,CITY.height*s);
  const f=CITY.militaryZone;
  rect(ctx,px(f),py(f),f.w*s,f.h*s,'#a6664f61');
  ctx.strokeStyle='#cc7c67ad';ctx.lineWidth=1;
  ctx.setLineDash([3,3]);ctx.strokeRect(px(f),py(f),f.w*s,f.h*s);ctx.setLineDash([]);
  for(const v of world.vehicles){
    if(v.driver||v.wrecked||v.id===player.vehicleId)continue;
    const color=v.type==='ufo'?'#b2ffe3':['tank','helicopter','plane','carrier'].includes(v.type)?'#f6b784':'#84bcb7';
    if(full||Math.hypot(v.x-player.x,v.y-player.y)<430)rect(ctx,px(v)-1.5,py(v)-1.5,3,3,color);
  }
  if(world.wanted.searchSector){
    const search=CITY.zones.find(z=>z.id===world.wanted.searchSector);
    if(search){
      ctx.strokeStyle='#76c3f6c9';ctx.setLineDash([5,3]);
      ctx.strokeRect(px(search)+1,py(search)+1,search.w*s-2,search.h*s-2);ctx.setLineDash([]);
    }
  }
  if(world.wanted.level>0)for(const n of world.npcs.filter(n=>n.role==='officer'||n.role==='military')){
    if(n.hp>0)oval(ctx,px(n),py(n),n.role==='military'?2.8:2.1,2.1,n.role==='military'?'#f99c76':'#6ebaef');
  }
  for(const p of [world.marker,world.mission?.target].filter(Boolean))oval(ctx,px(p),py(p),4,4,'#ffdc9c');
  for(const p of CITY.transit.stops) if(full||Math.hypot(p.x-player.x,p.y-player.y)<490){
    rect(ctx,px(p)-3,py(p)-3,6,6,'#8df5d5');
    rect(ctx,px(p)-1,py(p)-1,2,2,'#174246');
  }
  if(full){
    const signBoxes=[];
    const sign=(name,x,y,tone,font)=>{
      ctx.textAlign='left';ctx.textBaseline='top';ctx.font=font;
      const labelWidth=ctx.measureText(name).width+6,labelHeight=13;
      for(const [left,top] of [[x+4,y-14],[x+4,y+3],[x-labelWidth-4,y-14],[x-labelWidth-4,y+3]]){
        if(left<2||top<2||left+labelWidth>w-2||top+labelHeight>h-2)continue;
        if(signBoxes.some(b=>left<b.left+b.w&&left+labelWidth>b.left&&top<b.top+b.h&&top+labelHeight>b.top))continue;
        rounded(ctx,left,top,labelWidth,labelHeight,2,'#132c38da');
        ctx.fillStyle=tone;
        ctx.fillText(name,left+3,top+1);
        signBoxes.push({left,top,w:labelWidth,h:labelHeight});
        break;
      }
    };
    for(const site of CITY.landmarkSites??[]){
      const x=px(site),y=py(site);
      if(site.kind!=='transit')oval(ctx,x,y,2.4,2.4,'#f0c888');
      sign(site.name,x,y,site.kind==='transit'?'#8df5d5':'#e8d2a6','600 9px system-ui');
    }
    for(const site of CITY.encounterZones??[]){
      const x=px(site),y=py(site),done=world.completedEncounters.has(site.id);
      oval(ctx,x,y,3.3,3.3,done?'#8fcfba':'#f18f9b');
      sign(site.name,x,y,done?'#93d9b7':'#f9b3bb','bold 9px system-ui');
    }
    for(const label of CITY.paintLabels){
      sign(label.name,px(label),py(label),label.color,'bold 11px system-ui');
    }
  }
  const x=px(player),y=py(player);
  const vehicle=world.vehicles.find(v=>v.id===player.vehicleId);
  ctx.save();ctx.translate(x,y);ctx.rotate(vehicle?.angle??player.angle??0);
  path(ctx,[[6,0],[-4,4],[-2,0],[-4,-4]],'#ffe6b1','#1d3b42',1.2);ctx.restore();
}
