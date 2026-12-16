const roles={
  civilian:['市民','#f4bd8e','#9adfc5','#368e93'],
  officer:['巡警','#e4b898','#a9d8ff','#4777ae'],
  military:['要塞人员','#d5ab80','#d0ec91','#637d47'],
  contact:['街区联络人','#edcda3','#ffc38c','#ad655c'],
  shopkeeper:['军械工坊','#e8ad87','#ffdc8c','#895ca5'],
};

function paintPortrait(canvas,npc){
  const skinRole=npc.personality==='shopkeeper'?'shopkeeper':npc.role;
  const [label,skin,light,coat]=roles[skinRole]??roles.civilian;
  const ctx=canvas.getContext('2d'), seed=[...npc.id].reduce((n,c)=>n+c.codePointAt(0),0);
  const box=(color,x,y,w,h)=>{ctx.fillStyle=color;ctx.fillRect(x,y,w,h);};
  ctx.clearRect(0,0,48,48);
  box('#132741',0,0,48,48);box('#1b354d',2,2,44,44);
  for(let i=0;i<14;i++)box(i%3===0?'#416479':'#284255',(i*17+seed)%44,4+(i*23)%39,2+i%4,1);
  box(light+'32',9,7,30,34);box('#172135',12,12,27,26);
  box('#111b2e',8,34,34,14);box(coat,10,35,30,13);
  box(light,11,35,7,3);box(light,31,35,7,3);box('#25314a',21,39,10,9);
  box('#141c31',16,11,18,24);box(skin,17,14,16,18);
  box('#88594e',17,21,2,8);box('#88594e',29,27,4,5);box(skin,21,30,8,6);
  box('#442c38',16,12,18,4);box('#694346',18,10,14,2);
  if(skinRole==='military'||skinRole==='officer'){
    box('#26334f',14,10,22,7);box(coat,16,8,18,6);box(light,22,10,4,2);
  }else if(seed%3===0){box('#6a444d',15,15,4,9);box('#6a444d',32,13,3,10);}
  if(skinRole==='shopkeeper'||seed%5===0){
    box('#25314a',17,20,16,4);box(light,19,21,4,1);box(light,27,21,4,1);
  }else{box('#18273a',20,21,2,2);box('#18273a',28,21,2,2);}
  box('#a26a61',24,27,4,1);box('#ffe7b8',21,18,7,1);
  return label;
}

export function createComms(doc){
  const byId=id=>doc.getElementById(id);
  const radio=byId('broadcast'), person=byId('conversation'), dispatch=byId('radio');
  let radioRevision=0, personRevision=0;
  const radioLabels={
    WorkSwarm:'已接收街区播报',本地:'本地频道',已过期:'等待新的现场消息',暂停:'本局自动播报已暂停',
  };
  function reveal(element,content,channel,reduced){
    // Screen readers receive a complete message. Only the visual reveal is animated.
    element.textContent=content;
    const revision=channel==='person'?++personRevision:++radioRevision;
    const surface=channel==='person'?person:radio;
    surface.dataset.line=String(revision%2);
    surface.dataset.reduced=String(reduced);
  }
  return {
    connecting(cadence,reduced){
      radio.dataset.reduced=String(reduced);
      radio.dataset.pending='true';
      byId('broadcast-state').textContent=cadence==='tour'?'WorkSwarm 正在查看附近':
        cadence==='welcome'?'WorkSwarm 正在准备开场':'WorkSwarm 正在整理现场消息';
    },
    broadcast(title,mode,message,reduced){
      radio.dataset.pending='false';
      radio.dataset.mode=mode;
      byId('broadcast-title').textContent=title;
      byId('broadcast-origin').textContent=mode;
      byId('broadcast-state').textContent=radioLabels[mode]??'街区电台';
      reveal(byId('broadcast-text'),message,'radio',reduced);
    },
    openNpc(npc){
      byId('person-rank').textContent=paintPortrait(byId('person-portrait'),npc);
      byId('person-message').textContent='对方注视着你，等待开口。';
      person.dataset.mode='在场';
      byId('person-source').textContent='在场';
      byId('person-input').value='';
      person.dataset.speaking='false';
    },
    npcLine(mode,message,reduced){
      person.dataset.mode=mode;
      byId('person-source').textContent=mode;
      reveal(byId('person-message'),message,'person',reduced);
    },
    speech(channel,active,engine){
      const surface=channel==='director'?radio:channel==='npc'?person:dispatch;
      surface.dataset.speaking=String(active);
      if(!active)return;
      const label=engine==='local-neural'?'本机神经语音':engine==='macos-system'?'系统语音':'';
      if(label){
        const badge=byId(channel==='director'?'broadcast-origin':channel==='npc'?'person-source':'radio-mode');
        if(badge.textContent==='WorkSwarm')badge.textContent=`WorkSwarm · ${label}`;
      }
    },
  };
}
