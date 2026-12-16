"use strict";
// Category-specific photographic contact sheets. Document edits still pass through
// the existing history, brush, framing and generation owners.
window.LumaCategory = (() => {
  const framingLabels = {square:"1:1 方形",portrait:"4:5 人像",vertical:"9:16 竖屏",wide:"16:9 横幅"};
  let guideBook = null;
  const action = (label,fn) => el("button",{type:"button",onclick:fn},label);
  const aiAction = (label,mode) => action(label,()=>LumaAI.schedule("insight-"+mode,true));
  function imageCard(photo,label,fn,value) {
    return el("button",{type:"button",class:"category-card",onclick:fn},
      photo,el("span",{},label),value ? el("small",{},value) : null);
  }
  function paletteRow(asset, name, fn) {
    const colors=el("span",{class:"color-samples"});
    for (const hex of asset.metrics.palette) {
      const swatch=el("i",{title:hex});
      swatch.style.backgroundColor=hex;
      colors.append(swatch);
    }
    return el("button",{type:"button",class:"category-palette",onclick:fn},
      el("span",{},name),colors,el("small",{},"Y "+asset.metrics.luma));
  }
  function color() {
    const refs=E.book.state.refs;
    const rows=el("div",{class:"category-palettes"});
    for (const r of refs) {
      const a=E.book.library.get(r.id);
      rows.append(paletteRow(a,a.name,()=>openBoard(r.id)));
    }
    if (!refs.length) {
      rows.append(paletteRow(src(),"原片",()=>openBoard()),action("添加参考并看光色",actions.addref));
    }
    const match=aiAction("参考配色试片","match");
    match.disabled=!refs.some(r=>r.weight>0 && ["all","color","light"].includes(r.role));
    return [heading("layers","参考调色盘"),rows,el("div",{class:"category-actions"},match,aiAction("光线方向","light"))];
  }
  function portrait() {
    const face=E.analysis.faces?.[E.book.state.face];
    const block=el("div",{class:"face-contact"});
    const asset=src(), img=asset.img;
    const b=face?.bbox;
    if (b) {
      const frame=D.create(88,70);
      const x=b.x*img.naturalWidth,y=b.y*img.naturalHeight,w=b.w*img.naturalWidth,h=b.h*img.naturalHeight;
      const g=D.ctx(frame), scale=Math.min(frame.width/w,frame.height/h);
      g.drawImage(img,x,y,w,h,(frame.width-w*scale)/2,(frame.height-h*scale)/2,w*scale,h*scale);
      block.append(frame);
    }
    const samples=el("div",{class:"category-actions"});
    if (face) {
      for (const [kind,label] of [["lips","唇部"],["eyes","眼部"],["cheeks","脸颊"]]) {
        const chip=action(label,()=>{
          window.LumaNotes?.select(kind);
        });
        chip.disabled=!window.LumaNotes?.available().some(n=>n.kind===kind);
        samples.append(chip);
      }
    }
    block.append(el("div",{},el("b",{},b ? "人物 "+(Number(E.book.state.face)+1)+" 的区域" : "等待可用面部地标"),samples));
    const trials=aiAction("搭档试妆","makeup");trials.disabled=!b || E.book.state.protectFace;
    return [heading("face","五官取样与试妆"),block,el("div",{class:"category-actions"},trials,
      action("查看局部保护",()=>selectToolTab("局部",true)))];
  }
  function local() {
    const s=E.book.state,base=D.resized(src().img,168);
    const grid=el("div",{class:"mask-contacts"});
    for(const [kind,name] of [["local","调整区"],["protect","保护区"]]) {
      const canvas=D.create(base.width,base.height),g=D.ctx(canvas);
      g.drawImage(base,0,0);
      const mask=kind==="local" ? D.paint(s.strokes,kind,base.width,base.height) : getRegionMask(base.width,base.height);
      let covered=0;
      if(mask) {
        const alpha=D.ctx(mask).getImageData(0,0,mask.width,mask.height).data;
        for(let j=3;j<alpha.length;j+=4)covered+=alpha[j]/255;
        const tint=D.create(mask.width,mask.height),tg=D.ctx(tint);
        tg.drawImage(mask,0,0);tg.globalCompositeOperation="source-in";
        tg.fillStyle=kind==="local"?"#55d8d2":"#e49ac4";tg.fillRect(0,0,tint.width,tint.height);
        g.globalAlpha=.68;g.drawImage(tint,0,0);
      }
      const show=()=>{E.brushMode=kind;E.showMask=true;window.lumaControls();scheduleRender();};
      const pct=100*covered/(base.width*base.height);
      grid.append(imageCard(canvas,name,show,(pct>0 && pct<.1 ? "<0.1" : pct.toFixed(1))+"%"));
    }
    return [heading("brush","蒙版校样"),grid,el("div",{class:"category-actions"},
      action("手选前后对照",()=>$("pickDetail").click()),aiAction("分析局部质感","detail"))];
  }
  function composition() {
    const s=E.book.state;
    const row=el("div",{class:"crop-contacts"});
    for(const [key,label] of Object.entries(framingLabels)) {
      const preview=LumaInsights.renderCandidate({framing:key,edits:{}},136);
      const card=imageCard(preview,label,()=>{
        if(E.book.state.crop===key)return;
        E.book.state.crop=key;
        commit("裁切画幅 · "+label,"crop");
      });
      card.setAttribute("aria-pressed",String(s.crop===key));row.append(card);
    }
    const guide=action("三分线",()=>{
      const on=$("sheet").classList.toggle("composition-grid");
      guide.setAttribute("aria-pressed",String(on));
    });
    guide.setAttribute("aria-pressed",String($("sheet").classList.contains("composition-grid")));
    return [heading("crop","发布画幅试片"),row,el("div",{class:"category-actions"},guide,aiAction("搭档检查构图","compose"))];
  }
  function generation() {
    const s=E.book.state, refs=s.refs.filter(r=>r.weight>0);
    const strip=el("div",{class:"generation-sources"});
    for(const r of refs) {
      const a=E.book.library.get(r.id);
      strip.append(imageCard(el("img",{src:a.thumb,alt:a.name}),roles[r.role],()=>openBoard(r.id),r.weight+"%"));
    }
    if(!refs.length)strip.append(action("添加生成参考",actions.addref));
    const directions=el("div",{class:"generation-sources"});
    for (const [label,style,edits,prompt] of [
      ["窗边柔光","soft",{sideLight:18,temperature:7,highlights:-12},"保留主体与面部细节，参考所选照片的光线，将背景和侧光调整为自然柔和的窗光。"],
      ["清冷夜色","cool",{backgroundTemp:-23,shadows:-7,highlights:-10},"保留人物和现有构图，参考所选照片的冷色，将背景调整为低饱和的夜色氛围。"],
    ]) {
      const preview=LumaInsights.renderCandidate({edits},160);
      const b=imageCard(preview,label,()=>generationDialog({style,prompt}));
      b.title="按这张调色草图打开本机指令生成设置";
      directions.append(b);
    }
    const result=[heading("spark","生成方向与参考"),el("p",{class:"category-caption"},"调色草图 · 点击设置生成"),directions,
      el("p",{class:"category-caption"},"本次参考"),strip];
    const generated=new Map();
    E.book.history.forEach((v,i)=>{if(v.state.gen && !generated.has(v.state.gen))generated.set(v.state.gen,i);});
    if(generated.size) {
      const history=el("div",{class:"generation-sources","aria-label":"生成图层历史"});
      for (const [id,i] of [...generated].slice(-3).reverse()) {
        const a=E.book.library.get(id);if(!a)continue;
        history.append(imageCard(el("img",{src:a.thumb,alt:""}),"回看生成",()=>historyMove(i-E.book.at)));
      }
      result.push(history);
    }
    return result;
  }
  function build(tab) {
    if(guideBook!==E.book || tab!=="构图")$("sheet").classList.remove("composition-grid");
    guideBook=E.book;
    return el("section",{class:"category-proof","data-category":tab},...({调色:color,人像:portrait,局部:local,构图:composition,生成:generation}[tab])());
  }
  return {build};
})();
