export const TECH_CREDIT = 410;
export const POWER_GEAR = Object.freeze({
  aegis: Object.freeze({name:'湾盾动力甲',color:'#86f4cc',price:125,hp:145,shield:60,resist:.76,speed:1.04,
    description:'穿戴后提高生命与防护。按 F 释放近距离电弧，命中异常生物并助于清障。'}),
  comet: Object.freeze({name:'彗尾推进甲',color:'#f9bb77',price:170,hp:122,shield:34,resist:.87,speed:1.20,
    description:'轻型动力甲提升移动速度。按 F 沿面朝方向爆发推进，点亮短暂能量尾迹。'}),
  foundry: Object.freeze({name:'熔芯步行机',color:'#ad9aff',price:215,vehicle:'mech',
    description:'在车房附近部署可驾驶机甲。按 E 进入，WASD 驱动步行机，按 Q 释放震荡场。'}),
});

export const CREATURES = Object.freeze({
  infected:{name:'冷潮尸群',hp:55,speed:56,radius:9,reach:19,cue:.47,damage:10,color:'#a9e675',reward:12},
  stalker:{name:'雾杉潜伏者',hp:82,speed:102,radius:11,reach:33,cue:.49,damage:15,color:'#76e8d4',reward:17},
  sentinel:{name:'断波畸变体',hp:127,speed:70,radius:13,reach:39,cue:.64,damage:22,color:'#f89190',reward:23},
  colossus:{name:'余波巨像',hp:410,speed:70,radius:20,reach:91,cue:1.0,damage:34,color:'#eea6fc',reward:125},
});

const distance = (a,b) => Math.hypot(a.x-b.x,a.y-b.y);
const safeTime = value => typeof value === 'number' && Number.isFinite(value);

export function restoreDistrictSystems(world, save, city) {
  if(save?.version!==1)save=null;
  const p=world.player, gear=save?.equipment;
  p.techCredit=Number.isSafeInteger(gear?.credit) ? Math.max(0,Math.min(TECH_CREDIT,gear.credit)) : TECH_CREDIT;
  p.gear=Object.fromEntries(Object.keys(POWER_GEAR).map(id=>[id,gear?.owned?.[id]===true]));
  p.suit=p.gear[gear?.suit]&&POWER_GEAR[gear.suit]?.hp?gear.suit:null;
  p.maxHp=POWER_GEAR[p.suit]?.hp??100;
  p.hp=p.maxHp;
  p.shield=POWER_GEAR[p.suit]?.shield??0;
  p.powerAfter=0;
  const sites=new Set((city.encounterZones??[]).map(site=>site.id));
  world.completedEncounters=new Set(Array.isArray(save?.encounters)?save.encounters.filter(id=>sites.has(id)):[]);
  world.encounters={};
  world.creatures=[];
  world.scenery={};
  // Only outstanding, bounded repairs survive a checkpoint. Physics remains authoritative.
  const known=new Map((city.breakables??[]).map(item=>[item.id,item]));
  if (Array.isArray(save?.scenery)) for (const entry of save.scenery.slice(0,180)) {
    if (!Array.isArray(entry)) continue;
    const [id,hp,delay]=entry, knownItem=known.get(id);
    if (!knownItem || !safeTime(hp) || !safeTime(delay) || hp<0 || hp>=knownItem.hp) continue;
    world.scenery[id]={hp,repairAt:Math.max(12,Math.min(180,delay))};
  }
}

export function saveDistrictSystems(world) {
  const p=world.player;
  return {
    equipment:{credit:p.techCredit,owned:{...p.gear},suit:p.suit},
    encounters:[...world.completedEncounters],
    scenery:Object.entries(world.scenery).slice(-180).map(([id,state])=>
      [id,state.hp,Math.max(0,Math.ceil(state.repairAt-world.time))]),
  };
}

export function queueBroadcast(world,type,detail) {
  const d=world.director;
  if (!d) return;
  const text=String(detail).trim().slice(0,100);
  if(!text)return;
  const spoken=d.spoken.get(type);
  if(type!=='welcome'&&spoken?.detail===text&&world.time-spoken.at<12)return;
  const previous=d.events.findIndex(item=>item.type===type);
  if(previous>=0)d.events.splice(previous,1);
  d.events.push({type,detail:text,at:world.time});
  if (d.events.length>6) {
    const index=d.events.findIndex(item=>item.type!=='welcome');
    d.events.splice(index<0?0:index,1);
  }
}

export function damageScenery(world,item,damage,fx) {
  const previous=world.scenery[item.id]?.hp??item.hp;
  if (previous<=0 || !(damage>0)) return false;
  const hp=Math.max(0,previous-damage);
  world.scenery[item.id]={hp,repairAt:world.time+(hp?90:(item.kind==='hut'?155:105))};
  fx(world,hp?'scenery-hit':'destruction',item.x,item.y,{
    material:item.kind,seed:++world.serial,strength:Math.min(1,item.w/42+.22),
    radius:Math.max(13,Math.min(55,Math.max(item.w,item.h)*.78)),duration:hp?.34:1.42,
  });
  if (!hp) {
    world.saveRevision++;
    queueBroadcast(world,'destruction','街区设施受损，现场通行路线发生变化。');
  }
  return !hp;
}

export function repairScenery(world,items,fx) {
  if (world.time<world.nextSceneryCheck) return;
  world.nextSceneryCheck=world.time+2;
  for (const item of items) {
    const state=world.scenery[item.id];
    if (!state || state.repairAt>world.time || distance(world.player,item)<280) continue;
    if ([...world.vehicles,...world.npcs,...world.creatures].some(actor=>actor.hp>0&&
      Math.abs(actor.x-item.x)<item.w/2+25&&Math.abs(actor.y-item.y)<item.h/2+25)) continue;
    delete world.scenery[item.id];
    world.saveRevision++;
    fx(world,'repair',item.x,item.y,{duration:.64,radius:item.w/2+8});
  }
}

export function damageCreature(world,creature,damage,fx) {
  if (creature.hp<=0 || !(damage>0)) return;
  creature.hp=Math.max(0,creature.hp-damage);
  creature.hitAt=world.time;
  const profile=CREATURES[creature.type];
  fx(world,creature.hp?'creature-hit':'creature-fall',creature.x,creature.y,{
    duration:creature.hp?.25:.85,color:profile.color,radius:profile.radius+7,seed:++world.serial,
  });
  if (!creature.hp) {
    world.player.cash+=profile.reward;
    world.saveRevision++;
  }
}

export function stepEncounters(world,sites,dt,ops) {
  const p=world.player;
  const nearby=sites.find(site=>distance(site,p)<site.radius);
  if (nearby && !world.encounters[nearby.id] && !world.completedEncounters.has(nearby.id)) {
    const kinds=nearby.intro?[nearby.kind,nearby.kind]:nearby.boss?
      [nearby.kind,'colossus',nearby.kind]:[nearby.kind,nearby.kind,'infected',nearby.kind];
    const actors=[];
    for (const [index,type] of kinds.entries()) {
      const spec=CREATURES[type];
      for(let attempt=0;attempt<12;attempt++) {
        const angle=(index/kinds.length+attempt/12)*Math.PI*2;
        const radius=attempt<8?48:30;
        const x=nearby.x+Math.cos(angle)*radius,y=nearby.y+Math.sin(angle)*radius;
        if (Math.hypot(p.x-x,p.y-y)<21||ops.blocked(world,x,y,0,spec.radius)||
          actors.some(other=>Math.hypot(other.x-x,other.y-y)<spec.radius+other.radius+4)) continue;
        actors.push({id:nearby.id+'-'+index,type,site:nearby.id,x,y,hp:spec.hp,maxHp:spec.hp,
          angle,windupAt:0,strikeAt:world.time+1.3+index*.23,hitAt:-1,radius:spec.radius});
        break;
      }
    }
    if (actors.length) {
      world.encounters[nearby.id]={site:nearby,actors};
      world.creatures.push(...actors);
      queueBroadcast(world,'encounter',`${nearby.name}出现异常生物。靠近后可清理并领取赏金。`);
      ops.notice(world,`${nearby.name} · ${nearby.boss?'首领警报':'异常生物'}`,'warning');
    }
  }
  for(const encounter of Object.values(world.encounters)) {
    const {site,actors}=encounter;
    if (!encounter.clear && actors.every(a=>a.hp<=0)) {
      encounter.clear=true;
      world.completedEncounters.add(site.id);
      world.player.cash+=site.boss?145:44;
      if(world.director.signal?.id===site.id&&world.director.signal.until>=world.time){
        world.player.cash+=65;
        world.director.signal=null;
        ops.notice(world,'导演挑战 · 额外赏金到账','success');
      }
      world.saveRevision++;
      queueBroadcast(world,'encounter',`${site.name}已清理，赏金到账。`);
      ops.notice(world,`${site.name} · 清除奖励已到账`,'success');
    }
    for(const a of actors) {
      if (a.hp<=0) continue;
      const spec=CREATURES[a.type], range=distance(a,p);
      if ((p.z??0)>16 || distance(p,site)>site.radius+86) {a.windupAt=0;continue;}
      a.angle=Math.atan2(p.y-a.y,p.x-a.x);
      if (a.windupAt && world.time>=a.windupAt) {
        a.windupAt=0;
        a.strikeAt=world.time+(a.type==='colossus'?2.9:1.28);
        ops.fx(world,'creature-strike',a.x,a.y,{color:spec.color,radius:spec.reach,duration:.42,
          angle:a.angle,seed:++world.serial});
        if (range<spec.reach+6 && ops.clear(world,a,p,3,1)) ops.hit(world,spec.damage);
      } else if (!a.windupAt && world.time>=a.strikeAt && range<spec.reach+12) {
        a.windupAt=world.time+spec.cue;
        ops.fx(world,'creature-cue',a.x,a.y,{color:spec.color,radius:spec.reach,duration:spec.cue,angle:a.angle});
      } else if (!a.windupAt && distance(a,site)<site.radius+46) {
        if (a.type==='sentinel' && world.time<a.strikeAt && range<spec.reach*.86) {
          const retreat=spec.speed*dt*.55;
          ops.move(world,a,-Math.cos(a.angle)*retreat,-Math.sin(a.angle)*retreat,spec.radius,0);
        } else if (range>spec.reach*.72) {
          const flanking=a.type==='stalker'&&range>71;
          const course=a.angle+(flanking?.53*Math.sin(a.strikeAt*17):0);
          const stride=spec.speed*dt*(a.type==='stalker'&&!flanking?1.58:1);
          ops.move(world,a,Math.cos(course)*stride,Math.sin(course)*stride,spec.radius,0);
        }
      }
    }
  }
}
