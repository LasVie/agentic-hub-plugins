function element(tag,className,text){
  const node=document.createElement(tag);
  if(className)node.className=className;
  if(text)node.textContent=text;
  return node;
}

function drawBlueprint(canvas,spec,id){
  const ctx=canvas.getContext('2d'), ink='#182137', dark='#34495c';
  const chest=id==='foundry'?40:id==='comet'?29:35;
  const box=(tone,x,y,w,h)=>{ctx.fillStyle=tone;ctx.fillRect(x,y,w,h);};
  box('#132640',0,0,124,73);
  for(let x=0;x<124;x+=7)box('#52748d34',x,0,1,73);
  for(let y=0;y<73;y+=7)box('#52748d34',0,y,124,1);
  box(spec.color+'44',18,15,88,43);
  box('#1c344a',19,16,86,41);
  box(dark,24,56,77,2);
  box(ink,53,9,19,18);box(dark,54,10,17,14);box(spec.color,55,16,15,3);
  box(ink,62-chest/2,24,chest,27);
  box(dark,65-chest/2,27,chest-6,19);
  box(spec.color,60,30,6,10);box('#f8edd4',62,33,2,3);
  for(const side of [-1,1]){
    const arm=62+side*(chest/2+4)-6;
    const leg=62+side*9-5;
    box(ink,arm,25,13,29);box(dark,arm+2,27,9,21);box(spec.color,arm+1,27,11,3);
    box(ink,leg,46,11,19);box(dark,leg+2,47,7,14);box(spec.color,leg+2,60,8,2);
    if(id==='comet')box('#f5cc9a88',arm+4,50,5,13);
    if(id==='foundry')box(spec.color,arm+3,37,7,4);
  }
  box(spec.color,20,19,7,1);box(spec.color,98,49,6,1);
}

export function buildGearBay(roster,read,submit,shop){
  const section=element('section','gear-bay');
  const ledger=element('p','gear-ledger');
  const rack=element('div','gear-rack');
  const result=element('p','gear-result');
  result.setAttribute('role','status');
  section.append(ledger,rack,result);
  const entries=Object.entries(roster).map(([id,spec])=>{
    const card=element('article','gear-card');
    card.style.setProperty('--gear-tone',spec.color);
    const paint=element('canvas','gear-art');
    paint.width=124;paint.height=73;paint.setAttribute('aria-hidden','true');
    drawBlueprint(paint,spec,id);
    const badge=element('small','gear-kind',spec.vehicle?'可驾驶机体':`生命 ${spec.hp} · 护盾 ${spec.shield}`);
    const action=element('button','primary gear-action');action.type='button';
    card.append(paint,badge,element('h3','',spec.name),element('p','',spec.description),action);
    rack.append(card);
    action.addEventListener('click',()=>{
      const ok=submit(action.dataset.action,id);
      result.textContent=ok?`${spec.name} · 操作完成`:'当前位置无法执行。请靠近军械店或移到四周开阔的位置。';
      render();
    });
    return {id,spec,action};
  });
  function render(){
    const p=read();
    ledger.textContent=`动力装备补助 ¥ ${p.techCredit}　现金 ¥ ${p.cash}`;
    for(const {id,spec,action} of entries){
      const owned=p.gear[id], fitted=id===p.suit;
      action.dataset.action=!owned?'buy':spec.vehicle?'deploy':fitted?'remove':'fit';
      action.textContent=!owned?`解锁 · ¥ ${spec.price}`:spec.vehicle?'部署或定位机体':fitted?'解除动力甲':'穿戴动力甲';
      action.disabled=!owned&&(!shop||p.techCredit+p.cash<spec.price)||Boolean(spec.vehicle&&owned&&!shop);
    }
  }
  render();
  return section;
}
