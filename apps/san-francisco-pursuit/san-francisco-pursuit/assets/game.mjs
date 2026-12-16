import { CITY } from './city.mjs';
import {
  ARMORY, VEHICLES, MISSIONS, POWER_GEAR, applyDecision, armoryAction, beginConversation, createWorld,
  directorContext, dispatchContext, districtAt, endConversation, fallbackDecision, gearAction, interact,
  missionAction, nearestInteraction, npcContext, queueBroadcast, serializeSave, stepWorld, vehicleFor, weaponState,
} from './simulation.mjs';
import { drawMap, makePainter } from './paint.mjs';
import { createSound } from './audio.mjs';
import { buildArmory } from './armory.mjs';
import { createOpening } from './intro.mjs';
import { createComms } from './communications.mjs';
import { buildGearBay } from './gear-bay.mjs';

const byId=id=>document.getElementById(id);
const stage=byId('stage'), canvas=byId('world'), modal=byId('modal');
const modalBody=byId('modal-body'), radio=byId('radio');
const conversation=byId('conversation'), intro=byId('intro');
const stars=[...byId('stars').children];
const painter=makePainter(canvas);
const sound=createSound();
const comms=createComms(document);
const settings={ai:false,reduced:matchMedia('(prefers-reduced-motion: reduce)').matches,muted:false,
  directorPace:'standard',musicVolume:.58,effectsVolume:.8,dialogueVolume:.92,
  musicMuted:false,effectsMuted:false,dialogueMuted:false};
const paceNames={quiet:'舒缓',standard:'均衡',lively:'密集'};
const audioChannels=[['music','配乐'],['effects','游戏音效'],['dialogue','本机语音']];
const opening=createOpening(stage,{reduced:settings.reduced});
const zoneNames=new Map(CITY.zones.map(zone=>[zone.id,zone.name]));
const phases={patrol:'自由活动',investigate:'调查',investigation:'调查',pursuit:'追击',chase:'追击',search:'搜查',cooldown:'降级'};
const keyboard=new Set();
const controlKeys=new Set(['KeyW','KeyA','KeyS','KeyD','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Space',
  'ShiftLeft','ShiftRight','KeyE','KeyJ','KeyM','KeyK','KeyZ','KeyX','KeyC','KeyV','KeyQ','Digit1','Digit2','Digit3','KeyR','KeyF','Escape']);
let world=createWorld(), started=false, saving=false, serverAvailable=true, saveDirty=false;
let saveLoaded=false;
let lastSave=0, lastAttempt=0, checkpointRevision=0, settingsRevision=0, firstLoad, inFlight=false, interactionsLocked=false;
let selectedNpc=null, conversationEpoch=0, queuedConversation=null, mouseDown=false, pointer=null, aim=null;
let turnAbort=null, turnActor=null;
let directorCalls=0;
let directorBudgetNotified=false;
const directorCallLimit=90;
let lastFrame=performance.now(), accumulated=0, lastHud=0, lastMini=0, lastDispatch=0;
const heardEffects=new WeakSet();
const audibleEffects=new Set(['punch','shot','turret','collision','blast','reload','launch','destruction','scenery-hit',
  'repair','armor','energy','boost','shield','signal','creature-cue','creature-hit','creature-strike','creature-fall',
  'enter','exit','land']);
const frameSamples=new Float32Array(600);
let sampleCount=0, sampleOffset=0;

const text=(node,content)=>{if(node.textContent!==String(content))node.textContent=content;};
function element(tag,content,className){
  const item=document.createElement(tag);
  if(content!=null)item.textContent=content;
  if(className)item.className=className;
  return item;
}
function button(content,action,className){
  const b=element('button',content,className);b.type='button';b.addEventListener('click',action);
  return b;
}
async function api(path,payload,timeout,controller=new AbortController()){
  const timer=setTimeout(()=>controller.abort(),timeout);
  try{
    const options=payload==null?{signal:controller.signal}:{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),signal:controller.signal,
    };
    const response=await fetch(path,options);
    if(!response.ok)throw new Error('本机请求未完成');
    return await response.json();
  }finally{clearTimeout(timer);}
}
function showRadio(title,mode,content){
  text(byId('radio-title'),title);text(byId('radio-mode'),mode);
  text(byId('radio-text'),content);radio.dataset.mode=mode;
  sound.radio();
}
function updateAudioSettings(){
  sound.settings({nextMuted:settings.muted,
    musicVolume:settings.musicMuted?0:settings.musicVolume,
    effectsVolume:settings.effectsMuted?0:settings.effectsVolume,
    dialogueVolume:settings.dialogueMuted?0:settings.dialogueVolume,
    voiceEnabled:!settings.muted&&!settings.dialogueMuted&&settings.dialogueVolume>0});
}
function settingsChanged(){
  settingsRevision++;saveDirty=true;
  if(started)void saveNow();
}
function closeConversation(){
  endConversation(world);
  conversation.hidden=true;selectedNpc=null;conversationEpoch++;interactionsLocked=false;queuedConversation=null;
  sound.cancelSpeech('npc');
  if(turnActor)turnAbort?.abort();
}
function finishDirectorBudget(){
  if(directorCalls<directorCallLimit||directorBudgetNotified)return;
  directorBudgetNotified=true;
  text(byId('broadcast-state'),'本局播报额度已用完，可在电台设置补充');
}
async function requestTurn(context){
  if(!context||inFlight)return;
  inFlight=true;
  const director=context.kind==='director';
  const title=director?'旧金山街区导演':context.npc?.name??'警队调度';
  const requestEpoch=conversationEpoch;
  turnActor=context.npc?.id??null;
  turnAbort=new AbortController();
  const askedForAi=settings.ai&&(!director||directorCalls<directorCallLimit);
  if(director&&askedForAi)directorCalls++;
  const show=(mode,message)=>{
    if(director)comms.broadcast(title,mode,message,settings.reduced);
    else if(context.kind==='npc'&&selectedNpc===context.npc.id){
      comms.npcLine(mode,message,settings.reduced);
      if(mode==='WorkSwarm'||mode==='本地')sound.radio();
    }else showRadio(title,mode,message);
  };
  if(askedForAi){
    if(director)comms.connecting(context.cadence,settings.reduced);
    else show('连接中','正在等待 WorkSwarm 回应。');
  }
  try{
    const speech=!(settings.muted||settings.dialogueMuted)&&settings.dialogueVolume>0;
    const decision=askedForAi?await api('/api/turn',{...context,enabled:true,speech},25000,turnAbort)
      .catch(()=>fallbackDecision(context)):fallbackDecision(context);
    const settled=decision.source==='workswarm'&&!settings.ai?fallbackDecision(context):decision;
    const relevant=context.kind!=='npc'||(selectedNpc===context.npc.id&&conversationEpoch===requestEpoch);
    const applied=relevant&&applyDecision(world,context,settled);
    if(applied){
      const reason=world.lastDecision?.outcome??'';
      const said=String(settled.dialogue??'').slice(0,160);
      show(settled.source==='workswarm'?'WorkSwarm':'本地',`${said}${reason&&reason!=='街区连线'?'  ·  '+reason:''}`);
      if(settled.source==='workswarm'&&settled.speechTicket&&(context.kind!=='director'||!selectedNpc)){
        sound.speak({channel:context.kind,role:context.npc?.personality??context.npc?.role,
          actorId:context.npc?.id,text:said,token:settled.speechTicket},
        (active,engine)=>comms.speech(context.kind,active,engine));
      }
    }else{
      if(relevant)show('已过期','现场情况已经变化，旧指令未生效。');
    }
  }finally{
    inFlight=false;interactionsLocked=false;turnActor=null;turnAbort=null;
    for(const b of byId('person-choices').querySelectorAll('button'))b.disabled=false;
    byId('person-send').disabled=false;
    if(director)finishDirectorBudget();
    const next=queuedConversation;
    queuedConversation=null;
    if(next&&selectedNpc&&next.epoch===conversationEpoch)sendConversation(next.intent,next.content);
  }
}
function talk(npcId){
  const npc=world.npcs.find(n=>n.id===npcId);
  if(!npc||!beginConversation(world,npcId))return;
  if(selectedNpc!==npcId){conversationEpoch++;if(turnActor)turnAbort?.abort();}
  selectedNpc=npcId;
  sound.cancelSpeech('director');
  releaseControls();
  comms.openNpc(npc);
  text(byId('person-name'),npc.name);
  text(byId('person-context'),settings.ai?'优先使用 WorkSwarm。回应可改变当前游戏状态。':'当前使用本地回应。可在设置中启用 WorkSwarm。');
  const roleChoices={
    civilian:['询问附近','请求帮助','打听骚动'],
    officer:['询问情况','说明来意','交涉'],
    military:['询问守卫','了解警戒','提出交涉'],
    contact:['打听消息','寻求支援','询问行动'],
  };
  const choices=byId('person-choices');
  choices.replaceChildren();
  for(const [i,label] of (roleChoices[npc.role]??roleChoices.civilian).entries()){
    choices.append(button(label,()=>sendConversation(['talk','help','challenge'][i])));
  }
  conversation.hidden=false;
}
function sendConversation(intent,content=''){
  if(!selectedNpc||interactionsLocked)return false;
  if(inFlight){
    queuedConversation={epoch:conversationEpoch,intent,content};
    interactionsLocked=true;
    for(const option of byId('person-choices').querySelectorAll('button'))option.disabled=true;
    byId('person-send').disabled=true;
    comms.npcLine('等待','话题已收到，当前传输结束后发送。',settings.reduced);
    return true;
  }
  const context=npcContext(world,selectedNpc,intent,content);
  if(!context){closeConversation();return false;}
  interactionsLocked=true;
  for(const b of byId('person-choices').querySelectorAll('button'))b.disabled=true;
  byId('person-send').disabled=true;
  void requestTurn(context);
  return true;
}
function readControls(){
  const help=element('dl',null,'keys');
  const rows=[
    ['WASD / 方向键','步行、驾驶或控制飞行方向'],['Shift','步行时加速'],['鼠标 / 左键','瞄准、拳击或射击'],
    ['1 / 2 / 3 · R','切换拳击、手枪、连发器或装填弹药'],['Z / X · K','循环已持有的武器，或打开武器装备'],
    ['E','交谈、进入军械店、使用设施、进入或离开载具'],
    ['S / ↓ · Space','减速后倒车。高速转向时用空格拉手刹，坦克用空格制动，飞行时减速。'],
    ['C / V','飞行时上升 / 下降。飞机需要沿跑道加速起飞。'],
    ['鼠标 / Q','瞄准坦克炮塔，按 Q 或左键发射'],['M / J / Esc','地图 / 行动清单 / 设置'],
    ['F','使用动力甲或车辆特技。步行机也可按 Q 释放脉冲。'],
  ];
  for(const [key,description] of rows){
    const k=element('dt');k.append(element('kbd',key));help.append(k,element('dd',description));
  }
  return help;
}
function openDialog(title,panel=''){
  modal.dataset.panel=panel;
  text(byId('modal-title'),title);modalBody.replaceChildren();keyboard.clear();mouseDown=false;
  closeConversation();
  if(!modal.open)modal.showModal();
}
function openOptions() {
  openDialog('设置与操作');
  const controls=element('div',null,'settings');
  for(const [key,name] of [['reduced','减少闪光和镜头移动'],['muted','关闭所有声音']]){
    const label=element('label');
    const check=element('input');check.type='checkbox';check.checked=settings[key];
    check.addEventListener('change',()=>{
      settings[key]=check.checked;
      updateAudioSettings();
      settingsChanged();
    });
    label.append(check,document.createTextNode(name));controls.append(label);
  }
  const mixer=element('fieldset',null,'audio-mixer');
  mixer.append(element('legend','声音混音'));
  for(const [channel,name] of audioChannels){
    const row=element('div',null,'audio-row');
    const volume=element('input');
    const meter=element('output',`${Math.round(settings[channel+'Volume']*100)}%`);
    volume.type='range';volume.min='0';volume.max='100';volume.step='1';
    volume.id=`volume-${channel}`;volume.value=Math.round(settings[channel+'Volume']*100);
    const label=element('label',name);label.htmlFor=volume.id;
    meter.setAttribute('for',volume.id);
    const mute=element('input');mute.type='checkbox';mute.checked=settings[channel+'Muted'];
    const muteLabel=element('label',null,'audio-mute');
    mute.setAttribute('aria-label',`${name}静音`);
    muteLabel.append(mute,document.createTextNode('静音'));
    volume.addEventListener('input',()=>{
      settings[channel+'Volume']=Number(volume.value)/100;meter.value=`${volume.value}%`;
      updateAudioSettings();
    });
    volume.addEventListener('change',settingsChanged);
    mute.addEventListener('change',()=>{
      settings[channel+'Muted']=mute.checked;
      updateAudioSettings();
      settingsChanged();
    });
    row.append(label,volume,meter,muteLabel);mixer.append(row);
  }
  controls.append(mixer);
  const cadence=element('label',null,'director-setting');
  const pace=element('select');pace.id='director-pace';
  for(const [id,name] of Object.entries(paceNames)){
    const item=element('option',name);item.value=id;pace.append(item);
  }
  pace.value=settings.directorPace;
  pace.addEventListener('change',()=>{settings.directorPace=pace.value;settingsChanged();});
  cadence.append(element('span','导演播报频率'),pace);controls.append(cadence);
  const ai=button(settings.ai?'关闭 WorkSwarm 互动':'启用 WorkSwarm 互动',()=>{
    if(settings.ai){
      settings.ai=false;turnAbort?.abort();sound.cancelSpeech();
      comms.broadcast('旧金山街区导演','本地','已关闭 WorkSwarm。游戏和场景提示可继续使用。',settings.reduced);
      openOptions();return;
    }
    openAiConfirmation();
  });
  controls.append(ai,element('small','当前状态：'+(settings.ai?'WorkSwarm 已启用':'本地回应')));
  if(settings.ai&&directorCalls>=directorCallLimit){
    controls.append(button('续开自动播报',()=>openAiConfirmation(false,true)));
  }
  if(sampleCount>=60){
    const samples=Array.from(frameSamples.subarray(0,sampleCount)).sort((a,b)=>a-b);
    const p95=samples[Math.ceil(samples.length*.95)-1];
    controls.append(element('small',
      `画面间隔 P95 · ${p95.toFixed(1)} ms · ${window.innerWidth} × ${window.innerHeight} · ${sampleCount} 帧`));
  }
  if(started)controls.append(button('保存当前位置',()=>{
    saveDirty=true;void saveNow(true);
  }));
  modalBody.append(controls,readControls());
}
function openAiConfirmation(startAfter=false,renewBudget=false){
  openDialog('启用 WorkSwarm 互动');
  modalBody.append(element('p','街区导演、交谈人物和警队调度将使用此项目配置的 WorkSwarm 模型。角色可收到您发送的一句对话，请勿输入个人资料。'));
  modalBody.append(element('p',`均衡频率每隔约 10–19 秒检查一次场景。导演每局最多 ${directorCallLimit} 次自动互动，每次最多两轮。若项目配置了收费模型，持续播报可能计费。`));
  modalBody.append(element('p','WorkSwarm 的回复可在此设备合成语音。安装本机神经语音后优先使用角色配音；如不可用，回退至 macOS 语音。您可随时调整频率、静音或关闭 WorkSwarm。'));
  const row=element('div',null,'choices');
  row.append(button('返回',openOptions),button('确认启用',()=>{
    settings.ai=true;
    if(renewBudget){directorCalls=0;directorBudgetNotified=false;}
    queueBroadcast(world,'welcome','欢迎来到旧金山。请介绍街区、装备和可参与的行动。');
    showRadio('港口电台','已启用','已允许向 WorkSwarm 请求街区播报与人物互动。');
    modal.close();
    if(startAfter)void start();
  },'primary'));
  modalBody.append(row);
}
function openMap(){
  openDialog('旧金山地图');
  const map=element('canvas');map.id='map-full';map.width=964;map.height=690;
  modalBody.append(map,element('p','浅色箭头为玩家。橙色标记为目标，红色边框为限制区。','reason'));
  drawMap(map,world,true);
}
function openJobs() {
  openDialog('行动清单');
  modalBody.append(element('p','自由行动或选择一项任务。车房可快速装填武器，码头附近有补给。'));
  const list=element('div',null,'action-list');
  for(const item of MISSIONS){
    const active=world.mission.status==='active';
    const row=element('div',null,'action-item');
    const copy=element('div');copy.append(element('strong',item.label),element('span',item.objective));
    const action=button(active&&world.mission.id===item.id?'取消':'开始',()=>{
      if(!started)return;
      const changed=missionAction(world,active?'cancel':'start',item.id);
      if(changed)modal.close();
    });
    action.disabled=!started||(active&&world.mission.id!==item.id);
    row.append(copy,action);list.append(row);
  }
  if(started){
    const supply=button('车房快速装填 · 免费',()=>{
      const changed=missionAction(world,'resupply');
      modal.close();
      if(changed)void saveNow();
    });
    const garage=CITY.landmarks.find(mark=>mark.id==='garage');
    supply.disabled=!garage||Boolean(world.wanted.level)||Math.hypot(world.player.x-garage.x,world.player.y-garage.y)>60;
    list.append(supply);
  }
  modalBody.append(list);
}

function useArmoryAction(action,id){
  if(!armoryAction(world,action,id))return false;
  sound.burst('equipment',id);
  saveDirty=true;
  void saveNow();
  return true;
}
function openArmory(shop=weaponState(world).shopAvailable){
  if(!started)return;
  openDialog(shop?'旧金山军械店':'武器装备','armory');
  const inventory=()=>({...weaponState(world),ammo:world.player.ammo});
  const tabs=element('div',null,'gear-tabs');
  const body=element('div');
  const weapons=button('街机武器',()=>show(false));
  const gear=button('动力装备',()=>show(true));
  tabs.append(weapons,gear);
  modalBody.append(tabs,body);
  function show(power){
    weapons.setAttribute('aria-pressed',String(!power));
    gear.setAttribute('aria-pressed',String(power));
    body.replaceChildren(power?buildGearBay(POWER_GEAR,()=>world.player,(action,id)=>{
      if(!gearAction(world,action,id))return false;
      sound.burst('equipment',id);
      saveDirty=true;void saveNow();return true;
    },shop):buildArmory(ARMORY,inventory,useArmoryAction,{shop,currentId:world.player.weapon}));
  }
  show(false);
}
function cycleWeapon(direction){
  const {id,owned}=weaponState(world);
  const i=owned.indexOf(id);
  if(i>=0&&owned.length>1)useArmoryAction('equip',owned[(i+direction+owned.length)%owned.length]);
}

function playerInteract(){
  const picked=interact(world);
  if(picked.kind==='npc')talk(picked.npcId);
  else if(picked.kind==='armory')openArmory(true);
  else if(picked.kind==='mission_board')openJobs();
  else if(picked.kind==='transit'&&picked.arrived){
    closeConversation();
    releaseControls();
    sound.burst('signal');
  }
  else if(picked.kind==='vehicle'||picked.kind==='vehicle_exit')closeConversation();
}
function press(event,down){
  if(opening.blocksInput()||!controlKeys.has(event.code))return;
  if((event.target instanceof HTMLInputElement||event.target instanceof HTMLSelectElement)&&event.code!=='Escape')return;
  if(modal.open&&event.code!=='Escape')return;
  if(event.target instanceof HTMLButtonElement&&event.code==='Space')return;
  event.preventDefault();
  if(!down){keyboard.delete(event.code);return;}
  keyboard.add(event.code);
  if(event.repeat)return;
  if(event.code==='Escape'){
    if(modal.open)modal.close();
    else if(!conversation.hidden)closeConversation();
    else openOptions();
  }
  if(!started||modal.open)return;
  if(event.code==='KeyE')playerInteract();
  if(event.code==='KeyM')openMap();
  if(event.code==='KeyJ')openJobs();
  if(event.code==='KeyK')openArmory();
  if(event.code==='KeyZ')cycleWeapon(-1);
  if(event.code==='KeyX')cycleWeapon(1);
}
function pressed(...codes){return codes.some(code=>keyboard.has(code));}
function input(){
  const pointing=pointer&&painter.point(pointer.x,pointer.y);
  aim=pointing||null;
  const chosen=pressed('Digit1')?'fists':pressed('Digit2')?'sidearm':pressed('Digit3')?'repeater':undefined;
  const up=pressed('KeyW','ArrowUp'),down=pressed('KeyS','ArrowDown');
  const left=pressed('KeyA','ArrowLeft'),right=pressed('KeyD','ArrowRight');
  const walking=painter.worldDirection(Number(right)-Number(left),Number(down)-Number(up));
  return {
    up,down,left,right,walkX:walking.x,walkY:walking.y,
    sprint:pressed('ShiftLeft','ShiftRight'),brake:pressed('Space'),attack:mouseDown,
    aimX:pointing?.x,aimY:pointing?.y,climb:pressed('KeyC'),descend:pressed('KeyV'),
    altFire:pressed('KeyQ'),power:pressed('KeyF'),reload:pressed('KeyR'),weapon:chosen,
  };
}

async function loadSave(){
  try{
    const stored=await api('/api/save',null,1250);
    if(!stored || (stored.save!==null && stored.save?.version!==1))throw new Error('无法读取此版本的存档');
    if(stored.save){
      world=createWorld({save:stored.save});
      const savedSettings=stored.save.settings;
      for(const key of ['reduced','muted','musicMuted','effectsMuted','dialogueMuted']){
        if(typeof savedSettings?.[key]==='boolean')settings[key]=savedSettings[key];
      }
      for(const [name] of audioChannels){
        const key=name+'Volume';
        const value=savedSettings?.[key];
        if(Number.isFinite(value)&&value>=0&&value<=1)settings[key]=value;
      }
      if(Object.hasOwn(paceNames,savedSettings?.directorPace))settings.directorPace=savedSettings.directorPace;
      opening.setReduced(settings.reduced);
      updateAudioSettings();
      text(byId('start'),'本地继续');
    }
    saveLoaded=true;
  }catch{serverAvailable=false;}
}
function checkpoint(){
  if(!saveLoaded)return null;
  const save=serializeSave(world);
  if(!save)return null;
  const {ai,...preferences}=settings;
  return {...save,settings:preferences};
}
async function saveNow(explicit=false){
  if(!started||saving)return;
  if(!saveLoaded){
    if(explicit)showRadio('港口电台','存档保护','未能读取原存档，本局不会覆盖进度。请检查存档并重启应用。');
    return;
  }
  const snapshot=checkpoint();
  if(!snapshot)return;
  const revision=world.saveRevision, preferences=settingsRevision;
  saving=true;lastAttempt=world.time;
  try{
    const confirmation=await api('/api/save',{save:snapshot},2200);
    if(!confirmation?.saved)throw new Error('保存未确认');
    lastSave=world.time;saveDirty=world.saveRevision!==revision||settingsRevision!==preferences;serverAvailable=true;
    if(explicit)showRadio('港口电台','本地','检查点已经保存。');
  }catch{
    serverAvailable=false;
    if(explicit)showRadio('港口电台','保存未确认','本局依然可玩，本机保存暂不可用。');
  }finally{saving=false;}
}
async function start(){
  if(started)return;
  sound.start();
  await firstLoad;
  intro.hidden=true;
  started=true;stage.dataset.playing='true';
  canvas.focus();
  queueBroadcast(world,'welcome','欢迎来到旧金山，军械店、街区行动和异常区域等待探索。');
  updateAudioSettings();
  lastFrame=performance.now();
  if(!saveLoaded)showRadio('港口电台','存档保护','未能读取原存档。本局可继续游玩，进度不会写入。');
}

function equipmentHud(vehicle){
  const {id,label,ammo,reloading,cash}=weaponState(world);
  const profile=VEHICLES[vehicle?.type];
  const currentLabel=profile?.ability==='turret'?'车载炮塔':profile?.ability==='shockwave'?'震荡脉冲':label;
  const isGun=!vehicle&&ARMORY[id].clip>0;
  const percentage=isGun?100*ammo/ARMORY[id].clip:0;
  const state=isGun&&percentage<=25?'low':'normal';
  const meter=byId('equipment-meter');
  text(byId('weapon'),currentLabel);
  text(byId('ammo'),vehicle?'':reloading?'装填中…':isGun?`${ammo} / ∞`:'近身');
  text(byId('balance'),`¥ ${cash}`);
  byId('equipment-readout').dataset.ammo=state;
  meter.dataset.ammo=state;
  meter.hidden=!isGun;
  meter.style.setProperty('--magazine-fill',`${percentage}%`);
  const p=world.player,suit=POWER_GEAR[p.suit],useMech=profile?.ability==='shockwave';
  byId('power-hud').hidden=!useMech&&(!suit||Boolean(vehicle));
  text(byId('power-name'),useMech?profile.name:suit?.name??'');
  text(byId('power-value'),useMech?vehicle.fireAfter>world.time?'充能中':'Q 可用':
    suit?`护盾 ${Math.floor(p.shield)} / ${suit.shield} · ${p.powerAfter>world.time?'充能':'F'}`:'');
}
function hud(promptState,vehicle){
  const p=world.player, phase=world.wanted.phase, level=world.wanted.level;
  const region=zoneNames.get(districtAt(p.x,p.y))??'旧金山';
  stars.forEach((star,i)=>star.classList.toggle('on',i<level));
  const tracker=byId('tracker');tracker.dataset.level=String(level);
  tracker.setAttribute('aria-label',`通缉等级 ${level} 星`);
  text(byId('area'),region);text(byId('mini-title'),region);
  text(byId('phase'),world.inFort?'要塞封锁 · 六星':level>0?(phases[phase]??'区域警戒'):phases.patrol);
  const condition=vehicle?vehicle.hp:p.hp;
  const maximum=vehicle?VEHICLES[vehicle.type].maxHp:p.maxHp;
  text(byId('health-title'),vehicle?'车况':'生命');
  text(byId('health-value'),Math.max(0,Math.ceil(condition)));
  byId('hp-bar').style.width=`${Math.max(0,Math.min(100,100*condition/maximum))}%`;
  equipmentHud(vehicle);
  const panel=byId('vehicle-panel');panel.hidden=!vehicle;
  if(vehicle){
    text(byId('vehicle-name'),VEHICLES[vehicle.type].name);
    text(byId('vehicle-speed'),`${Math.round(Math.abs(vehicle.speed)*.54)}`);
    const alt=Math.round(vehicle.z??0);
    const profile=VEHICLES[vehicle.type];
    const notes={plane:`高度 ${alt} · 跑道加速后按 C 起飞，V 下降`,helicopter:`高度 ${alt} · C 上升 / V 下降`,ufo:`高度 ${alt} · 四向平移 / C 上升 / V 下降`,tank:'鼠标转动炮塔 / 左键或 Q 发射',mech:'WASD 平移步行 · 鼠标面向 · Q 震荡脉冲'};
    const roadState=vehicle.skid>.34?'轮胎打滑 · 松开手刹恢复抓地':'Space 手刹 · 停稳后按 E 离车';
    text(byId('vehicle-note'),(notes[profile.kind]??roadState)+(profile.ability==='siren'?' · F 鸣笛':profile.ability==='turret'&&profile.kind!=='tank'?' · Q 炮塔':''));
  }
  byId('prompt').hidden=!started||promptState.kind==='none'||modal.open;
  text(byId('prompt-text'),promptState.label??'');
  const mission=world.mission;
  text(byId('mission-title'),mission.label??'自由活动');
  text(byId('mission-goal'),mission.objective??'车房附近可购买装备或接取任务。');
  const remaining=Number.isFinite(mission.timeRemaining)?` · ${Math.max(0,Math.ceil(mission.timeRemaining))} 秒`:'';
  text(byId('mission-progress'),mission.status==='active'?`${mission.progress} / ${mission.total}${remaining}`:'');
  const toasts=byId('toasts');
  const active=started?world.notices.slice(-2):[];
  const previous=toasts.dataset.ids;
  const ids=active.map(n=>n.id).join(',');
  if(previous!==ids){
    toasts.dataset.ids=ids;
    toasts.replaceChildren(...active.map(n=>element('div',n.text,'toast '+n.kind)));
  }
  if(selectedNpc&&world.conversation?.id!==selectedNpc){
    closeConversation();
  }
}
function frame(now){
  if(opening.draw(painter,now)){
    lastFrame=now;
    requestAnimationFrame(frame);
    return;
  }
  const interval=now-lastFrame;
  const dt=Math.min(.093,Math.max(0,interval/1000));lastFrame=now;
  const playable=started&&!modal.open&&!document.hidden;
  if(playable){
    if(interval>0&&interval<1000){
      frameSamples[sampleOffset]=interval;
      sampleOffset=(sampleOffset+1)%frameSamples.length;
      sampleCount=Math.min(frameSamples.length,sampleCount+1);
    }
    accumulated+=dt;
    const command=input();
    while(accumulated>=1/60){
      stepWorld(world,command,1/60);accumulated-=1/60;
    }
    if(world.saveRevision!==checkpointRevision){checkpointRevision=world.saveRevision;saveDirty=true;}
    if(saveLoaded&&((saveDirty&&world.time-lastAttempt>1.8)||world.time-lastSave>21&&world.time-lastAttempt>7))void saveNow();
    const requestedWelcome=world.director.events.some(item=>item.type==='welcome');
    if(!inFlight&&world.time-lastDispatch>.4&&(!settings.ai||document.hasFocus()||requestedWelcome)){
      lastDispatch=world.time;
      const dispatch=dispatchContext(world);
      if(dispatch)void requestTurn(dispatch);
      else if(!selectedNpc){
        const broadcast=directorContext(world,{pace:settings.directorPace,auto:settings.ai&&directorCalls<directorCallLimit});
        if(broadcast)void requestTurn(broadcast);
      }
    }
    if(!settings.muted){
      const listener=vehicleFor(world)??world.player;
      for(const event of world.effects){
        if(heardEffects.has(event)||!audibleEffects.has(event.kind))continue;
        heardEffects.add(event);
        sound.burst(event.kind,event.weapon,event.strength,event.material,event,listener);
      }
    }
  }else accumulated=0;
  const vehicle=vehicleFor(world);
  const promptState=started?nearestInteraction(world):{kind:'none'};
  painter.draw(world,dt,{reduced:settings.reduced,prompt:promptState,aim:playable?aim:null});
  if(now-lastHud>95){
    lastHud=now;hud(promptState,vehicle);
    const p=world.player;
    const encounter=Object.values(world.encounters).some(({site,actors})=>
      Math.hypot(p.x-site.x,p.y-site.y)<site.radius+64&&actors.some(actor=>actor.hp>0));
    const surface=CITY.parks.some(({x,y,w,h})=>p.x>=x&&p.x<x+w&&p.y>=y&&p.y<y+h)?'grass':'pavement';
    sound.update(vehicle,!playable,world.time,{pursuit:world.wanted.level,encounter,moving:p.walking,running:p.running,
      district:districtAt(p.x,p.y),surface,suit:p.suit});
  }
  if(now-lastMini>190){lastMini=now;drawMap(byId('minimap'),world);}
  requestAnimationFrame(frame);
}

byId('start').addEventListener('click',()=>void start());
byId('start-controls').addEventListener('click',openOptions);
byId('start-ai').addEventListener('click',()=>openAiConfirmation(true));
byId('broadcast-settings').addEventListener('click',openOptions);
byId('opts-open').addEventListener('click',openOptions);
byId('map-open').addEventListener('click',openMap);
byId('jobs-open').addEventListener('click',openJobs);
byId('equipment-open').addEventListener('click',()=>openArmory());
byId('modal-close').addEventListener('click',()=>modal.close());
byId('person-close').addEventListener('click',closeConversation);
byId('person-input').addEventListener('focus',releaseControls);
byId('person-form').addEventListener('submit',event=>{
  event.preventDefault();
  const field=byId('person-input'), content=field.value.trim();
  if(!content||/(?:https?:\/\/|www\.|[<>`\u0000-\u001f])/i.test(content)){
    comms.npcLine('本地','请输入一句普通对话，去掉链接、符号标记或换行。',settings.reduced);
    return;
  }
  if(sendConversation('free',content))field.value='';
});
modal.addEventListener('close',()=>{keyboard.clear();if(started)canvas.focus();});
window.addEventListener('keydown',event=>press(event,true));
window.addEventListener('keyup',event=>press(event,false));
canvas.addEventListener('pointermove',event=>{
  const bounds=canvas.getBoundingClientRect();pointer={x:event.clientX-bounds.left,y:event.clientY-bounds.top};
});
canvas.addEventListener('pointerdown',event=>{
  if(event.button===0&&started&&!modal.open){
    canvas.focus();
    canvas.setPointerCapture(event.pointerId);
    const bounds=canvas.getBoundingClientRect();pointer={x:event.clientX-bounds.left,y:event.clientY-bounds.top};mouseDown=true;
  }
});
window.addEventListener('pointerup',()=>{mouseDown=false;});
canvas.addEventListener('lostpointercapture',()=>{mouseDown=false;});
function releaseControls(){keyboard.clear();mouseDown=false;}
window.addEventListener('blur',releaseControls);
document.addEventListener('visibilitychange',()=>{if(document.hidden)releaseControls();});
window.addEventListener('resize',painter.resize);
window.addEventListener('pagehide',()=>{
  if(started&&serverAvailable&&saveDirty){
    const save=checkpoint();
    if(save)void fetch('/api/save',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({save}),keepalive:true}).catch(()=>{});
  }
});
stage.dataset.version='1.0.0';
firstLoad=loadSave();
requestAnimationFrame(frame);
