"use strict";

// Pins describe measured image samples. Each position lives on the original
// decoded photograph and is projected through the same crop as the renderer.
window.LumaNotes = (() => {
  const stage = $("stage"), panel = $("photoNoteDetail"), toggle = $("photoNotesToggle");
  const overlay = el("div", {id:"photoNotes", "aria-label":"可选摄影标注"});
  const NS = "http://www.w3.org/2000/svg";
  const lines = document.createElementNS(NS,"svg");
  lines.setAttribute("aria-hidden","true");
  overlay.append(lines); stage.append(overlay);
  const kinds = {
    lips:"唇部色样", eyes:"眼周光色", cheeks:"面颊色样", subject:"人物下部",
    background:"背景色样", light:"画面亮区", dark:"画面暗区"
  };
  const strategies = {
    lips:["lip","唇部妆色",19], eyes:["eye","眼周妆感",18], cheeks:["blush","面颊妆感",19],
    background:["backgroundTemp","背景冷暖",20], light:["highlights","全图高光",-13],
    dark:["shadows","全图阴影",15], subject:["vibrance","全图自然饱和度",10]
  };
  const maskKind = {lips:"lips",eyes:"eyes",cheeks:"cheeks"};
  const lum = c => .2126*c[0]+.7152*c[1]+.0722*c[2];
  const hex = c => "#" + c.map(v=>v.toString(16).padStart(2,"0")).join("").toUpperCase();
  const inside = (x,y) => x>=0 && x<=1 && y>=0 && y<=1;
  const deltaRGB=(a,b)=>a.reduce((acc,v,i)=>acc+Math.abs(v-b[i]),0);
  let book=null, image=null, measured=null, measuredFace=-1, anchors=[], painted=null, visible=[];
  let selected="", referenceId="", refKey="", refAnchor=null, refPending=false, selectionEpoch=0, layerFrame=0;
  let enabled=true;
  try {enabled=localStorage.getItem("lumalop-photographic-notes") !== "off";} catch {}
  const pinButtons = new Map();

  function sample(canvas, x, y, radius=0) {
    if (!inside(x,y) || !canvas.width || !canvas.height) return null;
    const cx=Math.min(canvas.width-1,Math.floor(x*canvas.width));
    const cy=Math.min(canvas.height-1,Math.floor(y*canvas.height));
    const r=Math.min(6,Math.round(radius*Math.min(canvas.width,canvas.height)));
    const l=Math.max(0,cx-r), t=Math.max(0,cy-r);
    const w=Math.min(canvas.width,cx+r+1)-l, h=Math.min(canvas.height,cy+r+1)-t;
    const data=D.ctx(canvas).getImageData(l,t,w,h).data, sum=[0,0,0];
    let n=0;
    for(let i=0;i<data.length;i+=4) if(data[i+3]>=192) {
      for(let k=0;k<3;k++) sum[k]+=data[i+k];
      n++;
    }
    return n ? sum.map(v=>Math.round(v/n)) : null;
  }
  function facialPoint(face,kind,w,h) {
    if(!face?.points || !face.bbox) return null;
    const {points,bbox:b}=face;
    const eye=points.leftEye?.length ? points.leftEye : points.rightEye;
    const pointsForAnchor=kind==="lips" ? points.outerLips : eye;
    if(!pointsForAnchor?.length || (kind==="cheeks" && !(points.leftEye?.length && points.rightEye?.length))) return null;
    const center=pointsForAnchor.reduce((a,p)=>[a[0]+p[0],a[1]+p[1]],[0,0]).map(v=>v/pointsForAnchor.length);
    if(kind==="cheeks") center[1]+=b.h*.23;
    if(kind==="eyes") center[1]-=b.h*.032;
    const mask=LumaEngine.regionMask(face,maskKind[kind],w,h);
    const g=D.ctx(mask);
    const l=Math.max(0,Math.floor((center[0]-.20*b.w)*w)), t=Math.max(0,Math.floor((center[1]-.12*b.h)*h));
    const W=Math.min(w-l,Math.max(1,Math.ceil(.40*b.w*w))), H=Math.min(h-t,Math.max(1,Math.ceil(.24*b.h*h)));
    if(W<=0 || H<=0) return null;
    const data=g.getImageData(l,t,W,H).data;
    let best=null, score=-Infinity;
    for(let y=0;y<H;y++) for(let x=0;x<W;x++) {
      const a=data[4*(x+y*W)+3];
      if(a<72) continue;
      const X=(x+l+.5)/w,Y=(y+t+.5)/h;
      const rank=a/255-Math.hypot((X-center[0])/b.w,(Y-center[1])/b.h)*1.7;
      if(rank>score){score=rank;best={x:X,y:Y,radius:Math.min(.005,b.h*.012)};}
    }
    return best;
  }
  function sampleGrid(img) {
    const nx=18,ny=18, cells=D.create(nx,ny),g=D.ctx(cells);
    g.drawImage(img,0,0,nx,ny);
    const pixels=g.getImageData(0,0,nx,ny).data, entries=[];
    for(let row=1;row<ny-1;row++) for(let col=1;col<nx-1;col++) {
      const i=4*(row*nx+col);
      if(pixels[i+3]<240)continue;
      entries.push({x:(col+.5)/nx,y:(row+.5)/ny,radius:.012,luma:lum(pixels.subarray(i,i+3)),row,col});
    }
    return entries.sort((a,b)=>a.luma-b.luma);
  }
  const quantile=(ordered,f)=>ordered[Math.floor((ordered.length-1)*f)];
  function tones(ordered) {
    const high=quantile(ordered,.92),low=quantile(ordered,.08);
    return high && low && high.luma-low.luma>5 ?
      [{...high,kind:"light",label:kinds.light},{...low,kind:"dark",label:kinds.dark}]:[];
  }
  function findSamples(img,analysis,faceIndex,withTones=true) {
    const reduced=D.resized(img,384), w=reduced.width,h=reduced.height;
    const face=analysis?.faces?.[faceIndex], result=[];
    const record=(kind,p)=>{if(p) result.push({kind,label:kinds[kind],...p});};
    for(const kind of Object.keys(maskKind)) record(kind,facialPoint(face,kind,w,h));
    // Select measured samples across the image. A matte class requires a
    // nearly uniform 3-by-3 neighborhood to exclude uncertain silhouettes.
    const m=analysis?.personMask, nx=18,ny=18;
    const mc=m && D.create(nx,ny);
    if(mc) D.ctx(mc).drawImage(m,0,0,nx,ny);
    const matte=mc && D.ctx(mc).getImageData(0,0,nx,ny).data;
    const light=sampleGrid(reduced),back=[],body=[];
    if(matte) for(const entry of light) {
      const {row,col,x,y}=entry;
      const values=[];
      for(let dy=-1;dy<=1;dy++) for(let dx=-1;dx<=1;dx++) values.push(matte[((row+dy)*nx+col+dx)*4]);
      if(Math.max(...values)<32) back.push(entry);
      if(Math.min(...values)>215 && face && y>face.bbox.y+face.bbox.h*1.15 &&
          Math.abs(x-(face.bbox.x+face.bbox.w/2))<Math.max(.18,face.bbox.w*.9)) body.push(entry);
    }
    record("background",quantile(back,.55));
    record("subject",quantile(body,.5));
    if(withTones) result.push(...tones(light));
    return result;
  }
  function projection(n,w,h,view) {
    const [x,y]=D.projectPoint(n.x,n.y,w,h,view);
    return { ...n, frameX:x,frameY:y };
  }
  function available() {return visible.map(n=>({...n}));}
  const visibleItem = () => visible.find(n=>n.kind===selected);
  const reference = () => E.book.state.refs.find(r=>r.id===referenceId);
  function classifyFrame() {
    const p=$("preview"), w=stage.clientWidth, h=stage.clientHeight;
    const aspect=p.width/p.height;
    stage.dataset.surround= !w || !h || E.zoom ? "fit" : w-h*aspect>=100 ? "sides" : h-w/aspect>=88 ? "horizontal" : "fit";
  }
  function read(data) {
    if(book!==E.book) {
      book=E.book;selected="";referenceId="";refKey="";refAnchor=null;selectionEpoch++;
    }
    painted=data ? {w:data.w,h:data.h,view:data.view} : null;
    if(!data || !src()) {
      image=null;anchors=[];visible=[];overlay.hidden=panel.hidden=true;toggle.disabled=true;
      return;
    }
    toggle.disabled=false;
    if(image!==src() || measured!==E.analysis || measuredFace!==E.book.state.face) {
      image=src(); measured=E.analysis;measuredFace=E.book.state.face;
      anchors=findSamples(image.img,measured,measuredFace,false);
    }
    // Intentional contour warping changes the correspondence within a face.
    // Keep environmental samples available and avoid claiming exact facial
    // positions while a nonzero warp is being mixed with the original.
    const s=E.book.state, changedFace=(E.draft?.edits?.reshape ?? s.params.reshape ?? 0)!==0 &&
      !s.protectFace && (E.draft?.edits?.styleIntensity ?? s.params.styleIntensity ?? 100)!==0;
    const gen=Boolean(s.gen && s.genOpacity>0);
    const protectedLandmarks=s.protectFace || (s.genProtectIdentity!==false && s.genProtectionScope!=="manual");
    visible=anchors.filter(n=>!(maskKind[n.kind] && (changedFace || (gen && !protectedLandmarks))))
      .map(n=>gen && n.kind==="background"?{...n,label:"原片背景处"}:
        gen && n.kind==="subject" && s.genProtectionScope!=="subject"?{...n,label:"原片人物下部"}:n)
      .map(n=>projection(n,data.w,data.h,data.view)).filter(n=>inside(n.frameX,n.frameY));
    // Light and dark areas can move after a grade, crop or generated edit.
    // Measure the actual current frame, then recover original brush coordinates.
    for(const n of tones(sampleGrid($("preview")))){
      const [x,y]=D.point(n.x,n.y,data.w,data.h,data.view);
      visible.push({...n,x,y,frameX:n.x,frameY:n.y});
    }
    if(!visibleItem()) {selected="";refAnchor=null;refKey="";selectionEpoch++;}
    syncDetail();
    layout();
  }
  function layout() {
    if(!layerFrame) layerFrame=requestAnimationFrame(position);
  }
  function position() {
    layerFrame=0;
    overlay.hidden=!enabled || !painted || E.compare || E.brushMode!=="none";
    toggle.setAttribute("aria-pressed",String(enabled));classifyFrame();
    if(overlay.hidden) return;
    const frame=$("preview").getBoundingClientRect(), rect=overlay.getBoundingClientRect(), w=rect.width,h=rect.height;
    if(w<1 || h<1) return;
    const narrow=w<280 || h<120;
    const plate=!narrow && ((w-frame.width)>=214 || (h-frame.height)>=140);
    const labelW=narrow?47:plate?100:74, labelH=narrow?20:plate?53:29;
    overlay.classList.toggle("pins-small",narrow);
    overlay.classList.toggle("pins-plates",plate);
    overlay.style.setProperty("--pin-w",labelW+"px");overlay.style.setProperty("--pin-h",labelH+"px");
    const p=visible.map(n=>({...n,px:frame.left-rect.left+n.frameX*frame.width,py:frame.top-rect.top+n.frameY*frame.height}))
      .filter(n=>n.px>=2 && n.px<=w-2 && n.py>=2 && n.py<=h-2);
    // Prioritize distinct actionable samples; the strip's selector exposes
    // all remaining samples without overlapping more labels on the portrait.
    const order=Array.from(new Set([selected,"lips","background","eyes","light","subject","dark","cheeks"]));
    const count=narrow?2:h<210?3:4;
    const display=order.map(k=>p.find(n=>n.kind===k)).filter(Boolean).slice(0,count);
    const shown=new Set(display.map(n=>n.kind));
    for(const [kind,parts] of pinButtons) if(!shown.has(kind)) {
      parts.btn.remove();parts.line.remove();parts.mark.remove();pinButtons.delete(kind);
    }
    const slots=[[],[]];
    // Spread the rail cards along opposite sides. Calculate on-screen marker
    // coordinates from the displayed sheet, including zoom pan translation.
    const ranked=[...display].sort((a,b)=>a.px-b.px);
    const topBottom=stage.dataset.surround==="horizontal";
    for(const [i,n] of ranked.entries()) slots[i<Math.ceil(ranked.length/2)?0:1].push(n);
    for(const [side,items] of slots.entries()) {
      items.sort((a,b)=>a.py-b.py);
      for(const [i,n] of items.entries()) {
        let parts=pinButtons.get(n.kind);
        if(!parts) {
          const mark=document.createElementNS(NS,"circle"), line=document.createElementNS(NS,"path");
          lines.append(line,mark);
          const pin=el("button",{type:"button",class:"photo-pin","data-note":n.kind,onclick:()=>select(n.kind)});
          pin.append(D.create(84,42),el("b",{},n.label),el("small"));
          overlay.append(pin);parts={btn:pin,line,mark};pinButtons.set(n.kind,parts);
        }
        const {btn:b,line,mark}=parts;
        if(plate) {
          const source=$("preview"), c=b.firstChild, sw=Math.min(source.width,source.height)*.16;
          const sh=Math.min(source.height,sw/2);
          const sx=D.cap(n.frameX*source.width-sw/2,0,source.width-sw);
          const sy=D.cap(n.frameY*source.height-sh/2,0,source.height-sh);
          D.ctx(c).drawImage(source,sx,sy,sw,sh,0,0,c.width,c.height);
        }
        const y0=labelH/2+5, y1=h-labelH/2-6;
        const y=topBottom ? (i===0?y0:y1) :
          D.cap(n.py, y0+(i/items.length)*(y1-y0), y0+((i+1)/items.length)*(y1-y0) - (i<items.length-1?labelH:0));
        const x=side?w-labelW-6:6, endX=side?x:x+labelW, bend=side?-10:10;
        b.style.transform="translate("+x+"px,"+(y-labelH/2)+"px)";
        b.setAttribute("aria-pressed",String(selected===n.kind));
        b.children[1].textContent=n.label;
        b.title=n.label+" · 查看原片、当前与参考采样，试调"+strategies[n.kind][1];
        const rgb=sample($("preview"),n.frameX,n.frameY,n.radius);
        b.lastChild.textContent=rgb?hex(rgb):"";
        b.style.setProperty("--ink",rgb?hex(rgb):"#eed8c4");
        line.setAttribute("d","M"+endX+" "+y+"h"+bend+"L"+n.px+" "+n.py);
        mark.setAttribute("cx",n.px);mark.setAttribute("cy",n.py);mark.setAttribute("r",selected===n.kind?4:2.7);
        line.classList.toggle("on",selected===n.kind);mark.classList.toggle("on",selected===n.kind);
      }
    }
  }

  const regionMenu=el("select",{"aria-label":"选择摄影标注"});
  const refMenu=el("select",{"aria-label":"标注对照参考"});
  const measurements=el("div",{class:"note-readings"});
  const trial=btn("搭档试调",()=>request(true),"note-role");
  const close=btn("×",()=>{selected="";selectionEpoch++;refAnchor=null;refKey="";LumaAI.invalidateInspection?.("insight-pin-");syncDetail();layout();},"note-close");
  close.setAttribute("aria-label","收起标注详情");
  panel.append(regionMenu,measurements,refMenu,trial,close);
  function menu(select,items,value) {
    const signature=JSON.stringify(items);
    if(select.dataset.items!==signature){
      select.replaceChildren(...items.map(([val,label])=>el("option",{value:val},label)));
      select.dataset.items=signature;
    }
    select.value=value;
  }
  function reading(label,c) {
    const chip=el("span",{class:"note-reading"},el("i"),el("small",{},label),el("b",{},hex(c)));
    chip.firstChild.style.background=hex(c);
    return chip;
  }
  function syncDetail() {
    const n=visibleItem();
    panel.hidden=!enabled || !n;
    if(panel.hidden) return;
    menu(regionMenu,visible.map(n=>[n.kind,n.label]),selected);
    const refs=E.book.state.refs, prior=referenceId;
    if(!refs.some(r=>r.id===referenceId)) referenceId=(refs.find(r=>maskKind[n.kind] && r.role==="makeup" && r.weight>0) || refs.find(r=>r.weight>0) || refs[0])?.id || "";
    menu(refMenu,refs.map((r,i)=>[r.id,(i+1)+" · "+E.book.library.get(r.id).name]),referenceId);
    refMenu.hidden=!refs.length;
    const current=sample($("preview"),n.frameX,n.frameY,n.radius);
    const orig=sample($("before"),n.frameX,n.frameY,n.radius);
    const ref=reference();
    const key=[E.book.id,selected,ref?.id||"none"].join("/");
    if(refKey!==key || prior!==referenceId) {
      refKey=key;refAnchor=null;refPending=!!ref;
      if(ref) measureReference(ref,n.kind,key);
    }
    const parts=[];
    if(orig) parts.push(reading("原片",orig));
    if(current) parts.push(reading("当前",current));
    if(refAnchor) parts.push(reading("参考同区",refAnchor.rgb));
    else if(ref) parts.push(el("small",{class:"note-reference-status"},refPending?"测量参考…":"参考无对应区域"));
    measurements.replaceChildren(...parts);
    trial.disabled=!current || Boolean(maskKind[n.kind] && E.book.state.protectFace);
    trial.textContent="试调"+strategies[n.kind][1];
    trial.title=trial.disabled?"当前区域受保护或没有可测像素":"让搭档根据实测像素提议"+strategies[n.kind][1];
  }
  async function measureReference(ref,kind,key) {
    const a=E.book.library.get(ref.id);
    try {
      const observations=["light","dark"].includes(kind)?{}:await referenceAnalysis(a);
      if(key!==refKey) return;
      const p=findSamples(a.img,observations,0).find(n=>n.kind===kind);
      if(p) {
        const rgb=sample(D.resized(a.img,384),p.x,p.y,p.radius);
        if(rgb) refAnchor={...p,rgb};
      }
    } catch {/* Missing Vision evidence leaves the corresponding reference chip unavailable. */}
    finally {if(key===refKey) {refPending=false;syncDetail();}}
  }
  function select(kind,auto=true) {
    const item=visible.find(n=>n.kind===kind);
    if(!item) return false;
    enabled=true;selected=kind;const epoch=++selectionEpoch;
    syncDetail();refreshChoices();layout();
    document.dispatchEvent(new CustomEvent("lumalop:sample-point",{detail:{x:item.frameX,y:item.frameY,label:item.label}}));
    if(auto) {
      // Coalesce rapid browsing. A pending landmark request may settle before
      // the existing project-role debounce computes the actual candidates.
      request(false,epoch);
    }
    return true;
  }
  function request(explicit,epoch=selectionEpoch) {
    const item=visibleItem();
    if(!item || epoch!==selectionEpoch || !enabled) return;
    const refIndex=E.book.state.refs.findIndex(r=>r.id===referenceId);
    const event="insight-pin-"+item.kind+(refIndex<0?"":"-r"+refIndex);
    const text="根据"+item.label+"的实测颜色和现有参考，比较可编辑的调整。";
    let turn=null;
    if(explicit) turn=LumaChat.append("user",text,event,"",null,LumaChat.activeLocks());
    LumaAI.schedule(event,explicit,text,turn);
  }
  regionMenu.onchange=()=>select(regionMenu.value);
  refMenu.onchange=()=>{referenceId=refMenu.value;refKey="";select(selected);};
  toggle.onclick=()=>{
    enabled=!enabled;try{localStorage.setItem("lumalop-photographic-notes",enabled?"on":"off");}catch{}
    if(!enabled) {LumaAI.invalidateInspection?.("insight-pin-");selected="";selectionEpoch++;refKey="";}
    else if(!visible.length) note("当前画幅内没有可可靠定位的标注，可用手动取样。");
    syncDetail();refreshChoices();layout();
  };
  const all=el("select",{id:"photoPointList","aria-label":"浏览摄影区域"});
  toggle.after(all);
  all.onchange=()=>{if(all.value)select(all.value);all.value="";};
  function refreshChoices() {
    menu(all,[["","选区"],...visible.map(n=>[n.kind,n.label])],"");
    all.disabled=!visible.length;all.hidden=!enabled || !visible.length;
  }
  function options(event,{nowCanvas,add,currentParams:p}) {
    const n=visibleItem(), [key,suffix]=event.slice("insight-pin-".length).split("-");
    const refIndex=E.book.state.refs.findIndex(r=>r.id===referenceId);
    if(!n || n.kind!==key || (suffix||"")!==(refIndex<0?"":"r"+refIndex) || !enabled || (maskKind[key] && E.book.state.protectFace))return [];
    const [param,scope,step]=strategies[key];
    const s=src(), [fx,fy]=D.projectPoint(n.x,n.y,s.img.naturalWidth,s.img.naturalHeight,E.book.state);
    const current=sample(nowCanvas,fx,fy,n.radius);
    if(!current)return [];
    const evidence=[add("pinArea","选中摄影区域",n.label),add("pinColor","区域采样 sRGB",hex(current)),
      add("pinLuma","该处亮度（0–255）",Math.round(lum(current)))];
    if(refAnchor) {
      evidence.push(add("pinRef","对照参考同区 sRGB",hex(refAnchor.rgb)));
      evidence.push(add("pinWeight","当前对照参考权重",reference()?.weight??0,"%"));
    }
    const target=reference()?.weight>0 && refAnchor?.rgb, out=[];
    for(const [i,size] of [.65,1.35].entries()){
      let direction=1;
      if(key==="background") direction=target ? Math.sign((target[0]-target[2])-(current[0]-current[2]))||1 : i?1:-1;
      const value=Math.round(D.cap((p[param]||0)+step*size*direction,maskKind[key]?0:-100,100));
      const edits={[param]:value};
      if(key==="lips" && target) edits.makeupShade=(target[0]-target[2]>current[0]-current[2])?65:-54;
      const candidate={id:"pin"+key+(i?"B":"A"),label:n.label+" · "+(i?"鲜明试片":"轻量试片"),region:scope,edits};
      const rendered=LumaInsights.renderCandidate(candidate,190);
      const after=sample(rendered,fx,fy,n.radius);
      if(!after || !deltaRGB(current,after) || out.some(c=>c.color===hex(after)))continue;
      const measured=add(i?"pinTrialB":"pinTrialA","候选试片区域 sRGB",hex(after));
      out.push({...candidate,color:hex(after),evidence:[...evidence,measured],
        reason:n.label+"从 "+hex(current)+" 试调至 "+hex(after)+"。"+(target?"参考同区为 "+hex(target)+"。":"")+"调整范围："+scope+"。"});
    }
    return out.map(({color,...option})=>option);
  }
  document.addEventListener("lumalop:assistant",({detail})=>{
    overlay.classList.toggle("note-thinking",detail.phase==="request" && detail.event?.startsWith("insight-pin-"));
    if(detail.phase==="reply" && detail.event?.startsWith("insight-pin-")) {
      panel.animate?.([{opacity:.65},{opacity:1}],{duration:E.reduce || matchMedia("(prefers-reduced-motion: reduce)").matches?0:260});
    }
  });
  const observer=new ResizeObserver(layout);
  observer.observe($("preview"));
  observer.observe(overlay);
  // The compact region chooser and rendered markers share one list.
  return {read(data){read(data);refreshChoices();},layout,available,select,options};
})();
