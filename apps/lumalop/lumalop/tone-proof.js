"use strict";

// Photograph the user's current framing into a small contact sheet. Keep the
// patch coordinates fixed through proposal selection, comparison and retry.
window.LumaToneProof = (() => {
  const cols = 6, rows = 4;
  const eventPattern = /^insight-tone-(\d{1,2})-(lift|lower)$/;
  const place = index => "第" + (Math.floor(index / cols) + 1) + "行第" + (index % cols + 1) + "列";
  const one = v => Math.round(v * 10) / 10;
  let owner = null, revision = -1, selected = -1, samples = [];
  let markerTimer = 0;
  const panel = $("toneProof");
  if (!panel) return;

  // Use the same integer pixel boundaries for measurements and thumbnails.
  function bounds(c, i) {
    const x = i % cols, y = Math.floor(i / cols);
    const left = Math.floor(x * c.width / cols), top = Math.floor(y * c.height / rows);
    return [left, top, Math.floor((x + 1) * c.width / cols) - left,
      Math.floor((y + 1) * c.height / rows) - top];
  }
  function readCell(c, i) {
    const [x,y,w,h] = bounds(c,i);
    if (!w || !h) return null;
    const pixels = D.ctx(c).getImageData(x,y,w,h).data;
    let n = 0, sum = 0;
    for (let j=0; j<pixels.length; j+=4) {
      if (pixels[j+3]<128) continue;
      sum += .2126*pixels[j] + .7152*pixels[j+1] + .0722*pixels[j+2];
      n++;
    }
    return n >= w*h*.65 ? one(sum/n) : null;
  }
  function representatives(c) {
    const cells = Array.from({length:cols*rows}, (_,i) => ({i,y:readCell(c,i)}))
      .filter(cell=>cell.y!==null).sort((a,b)=>a.y-b.y);
    if (!cells.length) return [];
    const dark=cells[0], mid=cells[Math.floor(cells.length/2)], bright=cells.at(-1);
    if (bright.y-dark.y < 4) return [{...mid, name:"均匀光区"}];
    const result=[{...dark,name:"较暗处"}];
    if (mid.y-dark.y>=2 && bright.y-mid.y>=2) result.push({...mid,name:"中间调"});
    result.push({...bright,name:"较亮处"});
    return result;
  }
  function options(event, {nowCanvas, add, currentParams}) {
    const match = eventPattern.exec(event);
    if (!match) return null;
    const i=Number(match[1]), sign=match[2]==="lift"?1:-1;
    const patch=representatives(nowCanvas).find(item=>item.i===i);
    if (!patch) return [];
    const param = patch.y<85 ? "shadows" : patch.y>170 ? "highlights" : "brightness";
    const paramName = {shadows:"阴影",highlights:"高光",brightness:"亮度"}[param];
    const facts=[
      add("toneCell","取样位置（4 行 × 6 列）",place(i)),
      add("toneBefore","取样平均亮度（0–255）",patch.y),
    ];
    const result=[], values=new Set();
    for (const [strength,delta] of [["柔和",11],["鲜明",24]]) {
      const target = D.cap((currentParams[param] || 0) + sign*delta, -100, 100);
      const edits = {[param]:target};
      const candidate={id:"tone"+i+match[2]+delta, label:patch.name+" · "+strength+(sign>0?"提亮":"压暗"),
        region:"全图光阶 · "+place(i),edits};
      const proposed = window.LumaInsights.renderCandidate(candidate,190);
      const after = readCell(proposed,i);
      if (after===null || (after-patch.y)*sign<.6 || values.has(after)) continue;
      values.add(after);
      const measured=add("toneAfter"+delta,strength+"方案取样亮度",after);
      result.push({...candidate, evidence:[...facts,measured,"lock"],
        reason:place(i)+"的取样亮度从 "+patch.y+" 变为 "+after+"（0–255）。这版将"+paramName+"调至 "+target+"；画面中其他相应光阶也会变化。"});
    }
    return result;
  }

  const heading=el("strong",{},el("span",{class:"tone-lens","aria-hidden":"true"}),"光阶试片台");
  const scale=el("span",{class:"tone-scale"},"取样亮度 / 255");
  const cards=el("div",{class:"tone-cards",role:"group","aria-label":"画面中的代表光区"});
  const up=btn("提亮试片",()=>request("lift"),"tone-action");
  const down=btn("压暗试片",()=>request("lower"),"tone-action");
  const actions=el("div",{class:"tone-actions"},up,down);
  const footer=el("div",{class:"tone-footer"},el("span",{class:"tone-scope"},"搭档比较全图光阶"),actions);
  const marker=el("span",{class:"tone-finder","aria-hidden":"true",hidden:""});
  $("sheet").append(marker);
  panel.append(el("header",{class:"tone-header"},heading,scale),cards,footer);
  panel.hidden=true;
  function focusPatch(i) {
    if (E.draft?.framing && E.draft.framing!==E.book.state.crop) return;
    const x=i%cols, y=Math.floor(i/cols);
    marker.style.left=(x/cols*100)+"%"; marker.style.top=(y/rows*100)+"%";
    marker.hidden=false;
    clearTimeout(markerTimer);
    markerTimer=setTimeout(()=>{marker.hidden=true;},1700);
    document.dispatchEvent(new CustomEvent("lumalop:sample-point",{
      detail:{x:(x+.5)/cols,y:(y+.5)/rows},
    }));
  }
  function currentPatch(i) {
    const previous=samples.find(p=>p.i===i);
    if (owner===E.book && revision===E.book.revision) return previous;
    // Painting the full canvas precedes the debounced thumbnail refresh. A click
    // during that interval must inspect the current revision before scheduling.
    const samePhoto=owner===E.book;
    read(src()?rawRender(190,false).edited:null);
    const measured=samples.find(p=>p.i===i && p.name===previous?.name);
    if (samePhoto && measured) return measured;
    note("画面已更新，请在新试片中选择要比较的光区。");
    return null;
  }
  function select(i, locate) {
    if (locate && !currentPatch(i)) return;
    if (owner!==E.book || revision!==E.book.revision || !samples.some(p=>p.i===i)) return;
    if (i!==selected && locate) LumaAI.invalidateTone();
    selected=i;
    for (const b of cards.children) b.setAttribute("aria-pressed",String(Number(b.dataset.patch)===i));
    if (locate) focusPatch(i);
  }
  function request(direction) {
    const patch=currentPatch(selected);
    if (!patch) return;
    select(patch.i,false);
    const event="insight-tone-"+selected+"-"+direction;
    const text="以"+place(selected)+"的"+patch.name+"为取样，比较"+(direction==="lift"?"提亮":"压暗")+"的效果。";
    const turn=LumaChat.append("user",text,event,"",null,LumaChat.activeLocks());
    focusPatch(selected);
    LumaAI.schedule(event,true,text,turn);
  }
  function read(current) {
    const retain=owner===E.book && revision===E.book.revision;
    if (!retain) marker.hidden=true;
    owner=E.book; revision=E.book.revision;
    samples=current?representatives(current):[];
    panel.hidden=!samples.length;
    const focused=cards.contains(document.activeElement)?document.activeElement.dataset.patch:null;
    const thumbs=samples.map(patch=>{
      const thumb=D.create(150,74);
      const [x,y,w,h]=bounds(current,patch.i);
      // Include the surrounding image and mark the exact measured aperture.
      const fit=Math.min(thumb.width/(w*1.45),thumb.height/(h*1.3));
      const tx=Math.min(0,Math.max(thumb.width-current.width*fit,thumb.width/2-(x+w/2)*fit));
      const ty=Math.min(0,Math.max(thumb.height-current.height*fit,thumb.height/2-(y+h/2)*fit));
      const g=D.ctx(thumb);
      g.drawImage(current,tx,ty,current.width*fit,current.height*fit);
      const bx=tx+x*fit,by=ty+y*fit;
      g.strokeStyle="rgba(32,22,32,.55)"; g.lineWidth=2.5;
      g.strokeRect(bx,by,w*fit,h*fit);
      g.strokeStyle="rgba(255,245,225,.9)"; g.lineWidth=1;
      g.strokeRect(bx,by,w*fit,h*fit);
      thumb.setAttribute("aria-hidden","true");
      const caption=el("span",{class:"tone-caption"},el("span",{},patch.name),el("b",{},String(Math.round(patch.y))));
      return el("button",{type:"button",class:"tone-chip","data-patch":patch.i,
        "aria-label":patch.name+" · "+place(patch.i)+" · 平均亮度 "+patch.y,
        onclick:()=>select(patch.i,true)},thumb,caption);
    });
    cards.replaceChildren(...thumbs);
    if (!samples.length) {selected=-1;return;}
    select(retain && samples.some(p=>p.i===selected)?selected:samples[Math.floor(samples.length/2)].i,false);
    if(focused!==null) [...cards.children].find(b=>b.dataset.patch===focused)?.focus({preventScroll:true});
  }
  document.addEventListener("lumalop:assistant",e=>{
    const match=eventPattern.exec(e.detail.event||"");
    if(e.detail.phase==="request" && match) {
      select(Number(match[1]),false);
      focusPatch(Number(match[1]));
      panel.dataset.working="true";
    } else if(e.detail.phase!=="request") delete panel.dataset.working;
  });
  return {read,options};
})();
