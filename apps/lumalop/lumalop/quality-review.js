"use strict";
// Compare registered edits at a common framing. All raster measurements stay on the device.
window.LumaQuality = (() => {
  const rounded = n => Math.round(n * 10) / 10;
  const panel = el("details", {id:"qualityReview", class:"quality-review"});
  const select = el("select", {"aria-label":"画质复核对照版本"});
  const body = el("div", {class:"quality-body"});
  const status = el("small", {}, "按当前画幅取样");
  const check = btn("请搭档复核", () => {
    if (!src()) return note("请先导入照片。");
    LumaAI.schedule("insight-review",true);
  });
  panel.append(el("summary", {}, el("strong",{},"成片复核"), status),body);
  const host = $("detailProof");
  host.before(panel);
  let cache=null, owner=null, painted=null;
  const contextKeys=["crop","rotation","straighten"];
  function compareState(state,live) {
    const next={...state};
    for(const key of contextKeys) next[key]=live[key];
    return next;
  }
  function baselines() {
    const book=E.book;
    return [
      {key:"original",label:"原片",state:null},
      ...(book.at>0?[{key:"previous",label:"上一步 · "+book.history[book.at-1].label,state:book.history[book.at-1].state}]:[]),
      ...book.versions.map(v=>({key:v.id,label:"版本 · "+v.name,state:v.state})),
    ];
  }
  // Measure gradient magnitude in the same local patch in both previews. It describes
  // edges at this preview scale, not pores, identity, or an aesthetic score.
  function measure(canvas,box) {
    const {width:w,height:h}=canvas;
    const x=Math.max(0,Math.floor(box.x*w)), y=Math.max(0,Math.floor(box.y*h));
    const width=Math.min(w-x,Math.max(1,Math.round(w*box.w)));
    const height=Math.min(h-y,Math.max(1,Math.round(h*box.h)));
    if(width<3 || height<3) return null;
    const data=D.ctx(canvas).getImageData(x,y,width,height).data;
    let sum=0, warm=0, edges=0, clipped=0, count=0, pairs=0;
    const luma=i=>.2126*data[i]+.7152*data[i+1]+.0722*data[i+2];
    for(let row=0;row<height;row++) for(let col=0;col<width;col++) {
      const i=(row*width+col)*4;
      if(data[i+3]<224) continue;
      const l=luma(i);
      sum+=l;warm+=data[i]-data[i+2];count++;
      if(l>=250) clipped++;
      if(col && row && data[i-1]>=224 && data[i-4*width+3]>=224) {
        edges+=(Math.abs(l-luma(i-4))+Math.abs(l-luma(i-4*width)))/2;pairs++;
      }
    }
    return count && pairs ? {luma:rounded(sum/count),warm:rounded(warm/count),edge:rounded(edges/pairs),clip:rounded(clipped/count*100)}:null;
  }
  function regions(before,state,prior) {
    const regions=[{id:"frame",label:"全图",x:0,y:0,w:1,h:1}];
    const scale=Math.max(before.width,before.height);
    for(const n of window.LumaNotes?.available() || []) {
      if(!["cheeks","lips","eyes","background"].includes(n.kind)) continue;
      const face=E.analysis.faces?.[state.face];
      if(n.kind!=="background" && (!face || [state,prior].some(v=>v &&
          (v.params.reshape || (v.gen && !(v.genProtectIdentity && ["face","subject"].includes(v.genProtectionScope))))))) continue;
      const radius=n.kind==="background"? .035*scale : Math.min(.025*scale,Math.max(2,.045*(face?.bbox.w || 0)*before.width));
      const w=2*radius/before.width,h=2*radius/before.height;
      const [u,v]=D.projectPoint(n.x,n.y,src().img.naturalWidth,src().img.naturalHeight,state);
      if(u<w/2 || v<h/2 || u>1-w/2 || v>1-h/2) continue;
      regions.push({id:n.kind,label:n.label,x:u-w/2,y:v-h/2,w,h});
    }
    return regions;
  }
  function snapshot() {
    if(!src()) return null;
    const book=E.book,s=book.state;
    if(owner!==book){owner=book;select.replaceChildren();cache=null;painted=null;}
    const list=baselines(), base=list.find(o=>o.key===select.value) || list[0];
    const key=[book.id,book.revision,base.key,s.face,E.analysis.faces?.length,
      Boolean(E.analysis.personMask),window.LumaNotes?.available().map(n=>n.kind).join()].join("|");
    if(cache?.key===key)return cache;
    const data=rawRender(560,false),after=data.edited;
    const before=base.state?rawRender(560,false,compareState(base.state,s)).edited:data.orig;
    const rows=regions(before,s,base.state).map(box=>({box,a:measure(before,box),b:measure(after,box)})).filter(r=>r.a && r.b);
    cache={key,before,after,rows,list,base};
    return cache;
  }
  function swatch(canvas,box) {
    const c=D.create(122,58),g=D.ctx(c);
    const w=canvas.width,h=canvas.height;
    const sx=box.x*w,sy=box.y*h,sw=box.w*w,sh=box.h*h;
    const scale=Math.min(c.width/sw,c.height/sh),dw=sw*scale,dh=sh*scale;
    g.drawImage(canvas,sx,sy,sw,sh,(c.width-dw)/2,(c.height-dh)/2,dw,dh);
    return c;
  }
  function draw() {
    if(!panel.open || !src())return;
    
    const current=snapshot();
    if(painted===current && body.childElementCount)return;
    const previous=select.value;
    select.replaceChildren(...baselines().map(b=>el("option",{value:b.key},b.label)));
    if([...select.options].some(o=>o.value===previous)) select.value=previous;
    const shot=snapshot();
    painted=shot;
    body.replaceChildren(el("div",{class:"quality-bar"},select,check));
    const strip=el("div",{class:"quality-regions"});
    for(const r of shot.rows) {
      const d=rounded(r.b.luma-r.a.luma);
      const delta=(d>0?"+":"")+d;
      const item=el("button",{type:"button","data-quality-region":r.box.id,title:r.box.label+" · 对照亮度 "+r.a.luma+" → 当前 "+r.b.luma,
        "aria-label":r.box.label+" · 比较亮度与细节",onclick:()=>{
          if(r.box.id!=="frame")window.LumaNotes?.select(r.box.id,false);
          detail.replaceChildren(swatch(shot.before,r.box),swatch(shot.after,r.box),
            el("small",{},shot.base.label+" → 当前 · 亮度 "+r.a.luma+" → "+r.b.luma+" · 红蓝差 "+r.a.warm+" → "+r.b.warm+" · 边缘 "+r.a.edge+" → "+r.b.edge));
        }},el("b",{},r.box.label),el("small",{},"亮度 "+delta));
      strip.append(item);
    }
    const detail=el("div",{class:"quality-detail"});
    body.append(strip,detail);
    strip.firstChild?.click();
    status.textContent="同画幅 · "+shot.rows.length+" 处";
  }
  panel.addEventListener("toggle",draw);
  select.addEventListener("change",()=>{LumaAI.invalidateInspection("insight-review");cache=null;draw();});
  let queued=0;
  function refresh(){if(!panel.open || queued)return;queued=requestAnimationFrame(()=>{queued=0;draw();});}
  function options({add,currentParams:p},existing) {
    const shot=snapshot();
    if(!shot)return existing;
    const facts=[], rows=shot.rows, region=rows.find(r=>r.box.id==="cheeks");
    for(const r of rows) {
      facts.push(add("proof_"+r.box.id,r.box.label+" · "+shot.base.label+" → 当前",
        "亮度 "+r.a.luma+"→"+r.b.luma+"，红蓝差 "+r.a.warm+"→"+r.b.warm+"，边缘 "+r.a.edge+"→"+r.b.edge+"，近白 "+r.a.clip+"%→"+r.b.clip+"%"));
    }
    const frame=rows.find(r=>r.box.id==="frame");
    if(!frame)return existing;
    const f=frame.b, b=frame.a, extra=[];
    const opt=(id,label,reason,where,edits)=>({id,label,reason,region:where,edits,evidence:[...facts]});
    const regionText=region?"脸颊取样亮度 "+region.a.luma+" → "+region.b.luma+"，边缘强度 "+region.a.edge+" → "+region.b.edge+"。":"";
    const clipText="全图近白比例 "+b.clip+"% → "+f.clip+"%。";
    if(region && !E.book.state.protectFace) {
      const edits={};
      for(const k of ["skinSmooth","toneEven","spotFade","underEye","faceFill","featureDetail","makeupTexture","lip","blush","eye"]) {
        const target=shot.base.state?.params[k] || 0;
        if(p[k] && Math.abs(p[k]-target)>1) edits[k]=rounded((p[k]+target)/2);
      }
      if(Object.keys(edits).length) extra.push(opt("qualityFace","回收一半局部修饰",regionText+"比较较轻的同区域修饰，检查细发丝、眼下过渡与原有纹路。","face · 面部",edits));
    }
    if(f.clip>b.clip+.2 || f.clip>1.5) extra.push(opt("qualityHighlights","比较亮部过渡",clipText+"预览收紧高光后亮部的层次。","亮部",{highlights:D.cap((p.highlights||0)-16,-100,100)}));
    const hold=opt("qualityKeep","保留当前版本",regionText+clipText+"保留本版，也可对照备选试片。","当前画面",{});
    // Every option sent to the role describes an actual prerender, including staying put.
    const all=[...extra,...existing].slice(0,5);
    const sample=region||frame;
    for(const c of all) {
      for(const key of LumaChat.activeLocks()) delete c.edits[key];
      const result=measure(LumaInsights.renderCandidate(c,560),sample.box);
      if(!result)continue;
      const id=add("trial_"+c.id,c.label+" · "+sample.box.label+"实测试片",
        "亮度 "+sample.b.luma+"→"+result.luma+"，边缘 "+sample.b.edge+"→"+result.edge);
      c.evidence=[...new Set([...c.evidence,...facts,id])];
    }
    for(const candidate of [...all,hold]) {
      // A face-only revision can leave the background identical. Give the second
      // role decision locations where this operation can actually be inspected.
      let eligible=rows;
      if(candidate.region.startsWith("face")) {
        const facial=rows.filter(r=>["eyes","lips","cheeks"].includes(r.box.id));
        if(facial.length) eligible=facial;
      }
      const changed=eligible.filter(({a,b})=>Math.abs(a.luma-b.luma)>=.5 || Math.abs(a.warm-b.warm)>=1 ||
        Math.abs(a.edge-b.edge)>=.2 || Math.abs(a.clip-b.clip)>=.3);
      candidate.reviewRegions=(changed.length?changed:eligible).map(r=>"proof_"+r.box.id);
    }
    return [...all,hold];
  }
  function inspect(factId){
    panel.open=true;draw();
    const control=[...body.querySelectorAll("[data-quality-region]")].find(b=>b.dataset.qualityRegion===factId.slice(6));
    control?.click();
    panel.scrollIntoView({block:"nearest"});
  }
  const retouchIntents=[
    ["underEye",/眼下|黑眼圈|under.?eye/i], ["faceFill",/面部补光|面光|脸部光线|脸部提亮|脸上补光|face light/i],
    ["toneEven",/匀净|肤色均匀|均匀肤色|uneven tone/i],["spotFade",/泛红|红点|斑点|痘印|blemish/i],
    ["featureDetail",/眉眼细节|眉毛细节|唇纹|眉毛清晰|眉眼清晰|brow detail/i],["hairDetail",/发丝|头发纹理|hair detail/i],
  ];
  function portraitIntent(text) {
    const clauses=String(text).split(/[，。；！？,;.!?]/).filter(c=>!/(?:保留|保持|不动|不改|不要|别动|protect|preserve|keep)/i.test(c));
    return retouchIntents.filter(([,pattern])=>clauses.some(c=>pattern.test(c))).map(([key])=>key);
  }
  function portraitOptions(text,add,p) {
    if(E.book.state.protectFace || !E.analysis.faces?.[E.book.state.face])return [];
    const keys=portraitIntent(text).filter(k=>(k!=="hairDetail" || E.analysis.personMask) && !LumaChat.activeLocks().includes(k));
    if(!keys.length)return [];
    const shot=snapshot(), face=shot.rows.find(r=>r.box.id==="cheeks") || shot.rows[0];
    const fact=add("portraitPatch",face.box.label+" · 当前实测亮度与边缘强度",face.b.luma+" / "+face.b.edge);
    const lighter=/减轻.{0,6}(力度|效果)|减弱.{0,4}(效果|修饰)|少一点|减半|调低.{0,5}(强度|参数)|lower.{0,8}(amount|strength)/i.test(text);
    const region=keys.map(k=>captions[k]).join("、");
    return [18,36].map((step,i)=>{
      const edits={};
      for(const k of keys) edits[k]=rounded(D.cap((p[k]||0)+(lighter?-step:step),0,100));
      return {id:i?"portraitDefined":"portraitGentle",label:region+(i?" · 明显":" · 轻量"),region:"face · "+region,edits,
        evidence:[fact,"faces","look"],reason:"按你的指令在选中人物局部试调"+region+"。"+face.box.label+
          "实测亮度 "+face.b.luma+"，请对比两档试片；可继续手调。"};
    });
  }
  return {options,refresh,inspect,portraitIntent,portraitOptions};
})();
