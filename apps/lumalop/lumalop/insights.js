"use strict";
// Source measurements, editable creative alternatives and their compact contact sheet.
window.LumaInsights = (() => {
  const cropNames = { original: "原比例", square: "方形", portrait: "4:5", vertical: "9:16", wide: "16:9" };
  const toolNames = {
    match: "参考匹配", light: "读光", explore: "风格试片", makeup: "试妆",
    compose: "构图", detail: "局部质感", review: "成片复核",
  };
  const rounded = (n) => Math.round(n * 10) / 10;
  const regionName = { light: "全图光线", color: "全图色彩", makeup: "面部妆感", skin: "面部肤感" };
  const zones = ["左上","上中","右上","左中","正中","右中","左下","下中","右下"];

  // Shared with the photographic assistant. Ranking changes reference influence,
  // and a single low-weight reference leaves part of the source unchanged.
  function referenceMix(refs, trait, field, base) {
    const contributions = [];
    let total = 0, weighted = 0;
    refs.forEach((ref, i) => {
      if (ref.role !== trait && ref.role !== "all") return;
      const a = E.book.library.get(ref.id);
      if (!a || !(ref.weight > 0)) return;
      const localized = trait === "makeup" || trait === "skin";
      const m = localized && a.region ? a.region : a.metrics;
      const coefficient = ref.weight / (100 * (1 + 0.12 * i));
      total += coefficient;
      weighted += coefficient * m[field];
      contributions.push({ id: ref.id, coefficient, localized: !!(localized && a.region) });
    });
    const influence = Math.min(total, 1);
    return {
      target: total ? base + (weighted / total - base) * influence : base,
      contributions: contributions.map(({ id, coefficient, localized }) =>
        ({ id, share: coefficient / total * influence, localized })),
    };
  }

  function referenceAxes(raw, now) {
    const refs = E.book.state.refs.filter((r) => r.weight > 0);
    return [["light","luma","亮度",255], ["color","warm","红蓝差",510], ["color","sat","饱和度",100]]
      .map(([trait, field, label, span]) => ({
        trait, field, label, span, current: now[field],
        ...referenceMix(refs, trait, field, raw[field]),
      }))
      .filter((axis) => axis.contributions.length);
  }

  function histogram(img) {
    const c = D.resized(img, 112), context = D.ctx(c);
    const data = context.getImageData(0, 0, c.width, c.height).data;
    const bins = Array(24).fill(0);
    const zoneSums=Array(9).fill(0), zoneCounts=Array(9).fill(0);
    let shadow = 0, light = 0, count = 0, left = 0, right = 0, nl = 0, nr = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 128) continue;
      const y = Math.round(data[i] * .2126 + data[i+1] * .7152 + data[i+2] * .0722);
      bins[Math.min(23, Math.floor(y * 24 / 256))]++;
      if (y < 64) shadow++;
      if (y >= 192) light++;
      const px=i/4%c.width, py=Math.floor(i/4/c.width);
      const zone=Math.floor(3*px/c.width)+3*Math.floor(3*py/c.height);
      zoneSums[zone]+=y; zoneCounts[zone]++;
      if (px < c.width / 2) { left += y; nl++; }
      else { right += y; nr++; }
      count++;
    }
    const means = zoneSums.map((value,i)=>zoneCounts[i] ? rounded(value/zoneCounts[i]) : null);
    const values = means.filter(x=>x!==null);
    const peak = values.length && Math.max(...values)-Math.min(...values)>=4 ? means.indexOf(Math.max(...values)) : -1;
    return { bins, count, means, peak, shadow: count ? rounded(100 * shadow/count) : 0,
      light: count ? rounded(100 * light/count) : 0, side: nl && nr ? rounded(left/nl-right/nr) : 0 };
  }

  function faceMargin(crop) {
    const asset = src(), w = asset.img.naturalWidth, h = asset.img.naturalHeight;
    const f = D.framing(w, h, { ...E.book.state, crop });
    let margin = Infinity;
    for (const { bbox: b } of E.analysis.faces || []) {
      for (const x of [b.x, b.x+b.w]) for (const y of [b.y, b.y+b.h]) {
        const [u,v] = D.projectPoint(x,y,w,h,{ ...E.book.state, crop });
        margin = Math.min(margin,u,v,1-u,1-v);
      }
    }
    return { ...f, margin: Number.isFinite(margin) ? margin : null };
  }

  function renderCandidate(option, edge = 180) {
    const prior = E.draft;
    try {
      E.draft = option;
      return rawRender(edge, true).edited;
    } finally { E.draft = prior; }
  }

  function applyFraming(candidate) {
    if (candidate?.framing && Object.hasOwn(cropNames, candidate.framing))
      E.book.state.crop = candidate.framing;
  }

  function extend(event, { nowCanvas, now, raw, add, currentParams: p, message = "" }) {
    if (!event.startsWith("insight-")) return null;
    if (event==="insight-portrait") return window.LumaQuality?.portraitOptions(message,add,p) || [];
    if (event.startsWith("insight-pin-"))
      return window.LumaNotes?.options(event,{nowCanvas,add,currentParams:p}) || [];
    if (event === "insight-refmeter" || event === "insight-refcolor")
      return window.LumaLightTable.candidates({now,raw,add,params:p},event === "insight-refcolor");
    if (event.startsWith("insight-tone-"))
      return window.LumaToneProof?.options(event,{nowCanvas,add,currentParams:p}) || [];
    const key = event.slice(8), state = E.book.state;
    const axes = referenceAxes(raw, now);
    const choice = (id, label, reason, region, edits, evidence, extras = {}) =>
      ({ id, label, reason, region, edits, evidence, ...extras });
    const delta = (k, d, max = 100, min = -100) =>
      rounded(D.cap((p[k] || 0) + d, min, max));
    const face = E.analysis.faces?.[state.face];
    const guard = face && p.gradeProtect == null ? { gradeProtect: 72 } : {};
    const h = histogram(nowCanvas);
    if (!h.count) return [];

    if (key === "light") {
      const left = add("lightSides", "当前画幅左半减右半平均亮度", h.side);
      const peak = add("lightPeakZone","按九宫格采样的相对亮区",h.peak<0?"无明显亮区":zones[h.peak]);
      const shadows = add("lowBand", "亮度低于 64 的像素", h.shadow, "%");
      const whites = add("highBand", "亮度至少 192 的像素", h.light, "%");
      const lightText = Math.abs(h.side) < 4 ? "两侧平均亮度接近" :
        (h.side > 0 ? "左" : "右") + "半幅平均更亮 " + Math.abs(h.side) + " 级";
      return [
        choice("meterTones","收亮部、提暗部",
          "当前画幅暗部占 " + h.shadow + "%，亮部占 " + h.light +
          "%。压一点高光、提起阴影，比较衣物与环境的层次。", "全图",
          { highlights: delta("highlights", -8-h.light*.18), shadows: delta("shadows", 6+h.shadow*.15) },
          [shadows,whites]),
        choice("meterSide","平衡两侧光线",lightText + (h.peak<0?"。":"；九宫格中"+zones[h.peak]+"最亮。") + "预览横向侧光，检查明暗过渡。",
          "光线 · 全图", { sideLight: delta("sideLight", Math.abs(h.side)<4 ? 9 : -Math.sign(h.side)*Math.min(28,8+Math.abs(h.side)*.32)) },
          [left,peak,"luma"]),
      ];
    }
    if (key === "explore" || key.startsWith("look-")) {
      const specs = [
        ["pearl","柔雾珠光","轻收高光、提暗部并保留柔和的局部反光。",
          { ...guard, glow:delta("glow",12,55,0), contrast:delta("contrast",-10), shadows:delta("shadows",8),
            highlights:delta("highlights",now.hi>1?-21:-12) }],
        ["film","琥珀胶片","暖色与可调颗粒，暗部仍保留层次。",
          { ...guard, temperature:delta("temperature",17), grain:delta("grain",16,65,0), curve:delta("curve",8),
            saturation:delta("saturation",-5) }],
        ["blue","青蓝夜色","冷色与更分明的明暗；识别到人物时让主要冷色落在背景。",
          { ...guard, [E.analysis.personMask?"backgroundTemp":"temperature"]:
            E.analysis.personMask ? delta("backgroundTemp",-45) : delta("temperature",-20),
            contrast:delta("contrast",12), vibrance:delta("vibrance",-7), shadows:delta("shadows",3) }],
      ];
      return specs.filter(([id]) => key === "explore" || key === "look-"+id)
        .map(([id,label,reason,edits]) => choice(id,label,reason+" 以当前亮度 "+now.luma+" 作为比较起点。",
          "全图",edits,["luma","hi","range","look"]));
    }
    if (key === "makeup") {
      if (!face || state.protectFace) return [];
      const makeupRefs = state.refs.filter(r=>r.weight>0 && r.role==="makeup" && E.book.library.get(r.id)?.region);
      const base = E.analysis.fields?.warm ?? raw.warm;
      const mix = referenceMix(makeupRefs, "makeup", "warm", base);
      const m = add("makeupRefCount", "已指派且测得面部区域的妆感参考数", makeupRefs.length);
      const t = add("makeupTone", "妆感参考加权区域红蓝差", rounded(mix.target));
      const requestedShade = text => /珊瑚|蜜桃|橘|暖|peach|coral|warm/i.test(text) ? 76 :
        /莓|梅|蓝|冷|plum|berry|cool/i.test(text) ? -74 : /玫瑰|rose/i.test(text) ? 0 : null;
      const userShade = requestedShade(message) ?? requestedShade(state.intent || "");
      const wantsLip = /口红|唇色|唇妆|唇部|lipstick|lips/i.test(message);
      const wantsCheek = /腮红|脸颊|双颊|blush|cheek/i.test(message);
      const lipOnly = wantsLip && !wantsCheek, cheekOnly = wantsCheek && !wantsLip;
      const canRetint = !(lipOnly && p.blush > 0) && !(cheekOnly && p.lip > 0);
      const shade = canRetint ? userShade ?? (makeupRefs.length ? D.cap((mix.target-base)*2.5,-76,76) : 0) : p.makeupShade || 0;
      const basis = makeupRefs.length ? "已采用 "+makeupRefs.length+" 张妆感参考的面部区域。" :
        "当前未使用带面部测量的妆感参考。";
      const region = lipOnly ? "唇部" : cheekOnly ? "双颊" : "唇颊";
      const description = canRetint ? "选中人物的"+region+"可预览两档强度。" :
        "为保留另一处现有妆色，仅改变"+region+"强度，共用妆色冷暖保持当前值。";
      const paletteName = shade>20 ? "蜜桃珊瑚" : shade< -20 ? "冷莓薄雾" : "柔玫瑰";
      return [1,.55].map((factor,i)=>{
        const edits = canRetint ? {makeupShade:rounded(shade)} : {};
        if (!cheekOnly) edits.lip = rounded((p.lip||0) + (Math.min(85,(p.lip||0)*.5+32)-(p.lip||0))*factor);
        if (!lipOnly) edits.blush = rounded((p.blush||0) + (Math.min(80,(p.blush||0)*.4+18)-(p.blush||0))*factor);
        return choice(i ? "makeupSoft" : "makeupTint",paletteName+(i?" · 轻透":" · 匀色"),
          basis+description,"face · "+region,edits,[m,t,"makeup","faces"]);
      });
    }
    if (key === "compose") {
      const list = [];
      for (const crop of ["portrait","square","wide","vertical","original"]) {
        if (crop === state.crop) continue;
        const f = faceMargin(crop);
        if (f.margin !== null && f.margin < .025) continue;
        const current = faceMargin(state.crop);
        if (f.w===current.w && f.h===current.h) continue;
        const stat = add("frame"+crop, "备选 "+cropNames[crop]+" 输出尺寸", f.w+" × "+f.h);
        const why = f.margin == null ? "未检测到人脸，请自行检查主体边缘。" :
          "所有已识别脸框距边缘至少 "+rounded(f.margin*100)+"%。";
        list.push(choice("crop"+crop,"试 "+cropNames[crop]+" 画幅", f.w+" × "+f.h+"。"+why,
          "构图 · 画框",{},[stat,"crop","faces"],{framing:crop}));
        if (list.length >= 3) break;
      }
      if (!list.length) list.push(choice("frameLight","保留画幅，轻收边缘",
        "其他候选画幅未通过脸框余量检查或尺寸相同。保留当前画幅，比较轻微暗角。", "边缘",
        {vignette:delta("vignette",10,55,0)},["faces","crop","luma"]));
      return list;
    }
    if (key === "detail") {
      if (!face || state.protectFace) return [];
      const id = add("brushface","当前选中脸框占原片比例",rounded(face.bbox.w*face.bbox.h*100),"%");
      return [
        choice("faceEye","提一点眼妆层次","仅在当前选中人物的眼妆区域增加少量浓度。可放大眼睑检查，或改用较轻强度。",
          "face · 眼部",{eye:delta("eye",18,70,0)},[id,"faces"]),
        choice("faceLight","比较面部冷暖","仅微调所选人物面部色温，可在肤色控件继续反向调整。",
          "face · 肤色",{skinTone:delta("skinTone",/冷|蓝/.test(state.intent)?-10:10)},[id,"faces","warm"]),
      ];
    }
    if (key === "match" || key === "review") {
      // Only return a reference correction if the measured preview improves the
      // same trait against its target. Small discrete samples have rounding noise.
      const result = [];
      for (const axis of axes) {
        const gap = axis.target - now[axis.field];
        if (Math.abs(gap) < .35) continue;
        const knob = {luma:"exposure",warm:"temperature",sat:"saturation"}[axis.field];
        const step = axis.field === "luma" ? D.cap(Math.log2((axis.target+20)/(now.luma+20)),-.7,.7) :
          D.cap(gap*(axis.field==="warm"?.9:1.5),-38,38);
        const ix = "target"+axis.field;
        const edit = axis.field==="luma" ? +D.cap((p.exposure||0)+step,-3,3).toFixed(2) : delta(knob,step);
        const op = choice("align"+axis.field,"靠近参考"+axis.label,"","全图",
          {[knob]:edit},[ix,axis.field]);
        const after = D.measure(renderCandidate(op,190))[axis.field];
        if (Math.abs(after-axis.target) >= Math.abs(gap)-.2) continue;
        add(ix,"分工加权目标"+axis.label,rounded(axis.target));
        const predicted=add("after"+axis.field,"当前备选实测"+axis.label,after);
        op.evidence.push(predicted);
        op.reason = axis.label+"由 "+now[axis.field]+" 变为 "+after+"，参考目标 "+rounded(axis.target)+"。";
        result.push(op);
      }
      if (key === "match") return result;
      const da = add("originalContrast","当前明暗跨度与原片差",rounded(now.range-raw.range));
      const ds = add("originalDetail","当前边缘细节与原片差",rounded(now.detail-raw.detail));
      if (state.params.skinSmooth > 0 && face && !state.protectFace) {
        result.push(choice("reviewTexture","回收肌理平滑",
          "本版肌理平滑为 "+p.skinSmooth+"。预览一半强度，放大对照所选人物的原始细节。","face · 肌理",
          {skinSmooth:rounded(p.skinSmooth*.5)},["smooth",ds]));
      } else {
        result.push(choice("reviewRange","复核明暗层次",
          "当前亮度跨度 "+now.range+"、原片 "+raw.range+"。小幅调整对比度后比较，保留原有构图。",
          "全图",{contrast:delta("contrast",now.range>raw.range+2?-5:5)},[da,"range"]));
      }
      return window.LumaQuality?.options({add,currentParams:p},result) || result;
    }
    return null;
  }

  const pendingMessages = {
    portrait:"请先取得可编辑的人像区域，或检查面部保护和已锁定的参数。",
    makeup:"这张照片没有可调整的已识别面部，或当前面部已受保护。可以选中人物或调整保护区。",
    detail:"当前没有可按面部地标调整的区域，请先选择可编辑的人物。",
    match:"当前没有亮度或色彩差能够通过实测预览缩小。可添加、启用或重新分配光线和色彩参考。",
  };
  function unavailable(event) {
    if (event === "insight-refmeter") return "在当前曝光范围、参考权重及保护设置下，试片未测出更接近参考的平均亮度。可更换参考或继续手动微调。";
    if (event === "insight-refcolor") return "在当前参考权重及保护设置下，试片未测出更接近参考的红蓝差。可保留此版，或更换参考。";
    if (event.startsWith("insight-tone-")) return "该光区在现有保护、画幅和参数下未测出所选方向的有效亮度变化。可改选光区或试另一方向。";
    return pendingMessages[event.replace("insight-", "")];
  }
  function start(key) {
    if (!src()) return note("先导入原片，再查看影像分析。");
    const event = "insight-"+key;
    LumaAI.schedule(event,true);
  }
  let activeKey = "", request = 0, wasOpen = false;
  function action(key, label, disabled=false) {
    const b = el("button", {type:"button", "data-insight":key,
      onclick:()=>start(key)}, label);
    b.disabled=disabled;
    return b;
  }

  function meter(summary) {
    const cvs = D.create(144,34), g = D.ctx(cvs);
    const max = Math.max(...summary.bins,1);
    const grad = g.createLinearGradient(0,0,cvs.width,0);
    grad.addColorStop(0,"#5d476d"); grad.addColorStop(.56,"#b5849b"); grad.addColorStop(1,"#e1b27f");
    g.fillStyle=grad;
    summary.bins.forEach((n,i)=>{
      if (n) {
        const bar=Math.max(1,Math.round(33*n/max));
        g.fillRect(i*6,34-bar,4,bar);
      }
    });
    cvs.setAttribute("role","img"); cvs.setAttribute("aria-label","亮度直方图，暗部占 "+summary.shadow+"%，亮部占 "+summary.light+"%");
    return cvs;
  }
  function renderPanel() {
    request=0;
    const panel=$("photoInsights"), a=src();
    if (!panel || !a) return;
    // Meter the committed photograph, never a transient AI preview or overlay.
    const current=rawRender(190,false).edited, now=D.measure(current), h=histogram(current);
    window.LumaToneProof?.read(current);
    const axes=referenceAxes(a.metrics,now);
    const summary=el("div",{class:"proof-meter"},
      el("div",{class:"proof-caption"},el("span",{class:"proof-mark","aria-hidden":"true"},"◒"),el("b",{},"影调分析")),
      meter(h),el("span",{class:"proof-metric"}, "暗部 "+h.shadow+"% · 亮部 "+h.light+"%"));
    const looks = el("div",{class:"proof-looks","aria-label":"同片风格试片"});
    const opts=extend("insight-explore",{nowCanvas:current,now,raw:a.metrics,add:()=>{},currentParams:E.book.state.params});
    const originalThumb=rawRender(190,false).edited;
    const pixelData=c=>D.ctx(c).getImageData(0,0,c.width,c.height).data;
    const before=pixelData(originalThumb);
    for (const op of opts) {
      const thumb=renderCandidate(op,190);
      thumb.setAttribute("aria-hidden","true");
      const button=el("button",{type:"button",class:"proof-look","data-insight":"look-"+op.id,
        "aria-label":"用搭档试"+op.label,onclick:()=>start("look-"+op.id)},thumb,el("span",{},op.label));
      button.disabled=!pixelData(thumb).some((value,i)=>value!==before[i]);
      if(button.disabled) button.title="当前保护设置或参数使这项试片没有可见变化";
      looks.append(button);
    }
    const details=el("details",{class:"proof-details"});
    details.open=wasOpen;
    details.addEventListener("toggle",()=>{ if (details.isConnected) wasOpen=details.open; });
    const selector=el("summary",{},el("span",{},"光位分布 · 参考贡献与配方"),el("span",{class:"proof-chev","aria-hidden":"true"},"⌄"));
    const basis=el("div",{class:"proof-contributions"});
    for (const axis of axes.filter(x=>x.field!=="sat")) {
      const row=el("div",{class:"proof-axis"},
        el("b",{},regionName[axis.trait]),el("span",{},axis.label+" "+axis.current+" → 目标 "+rounded(axis.target)));
      const bar=el("div",{class:"proof-bar","aria-hidden":"true"});
      const labels=[];
      axis.contributions.forEach(({id,share})=>{
        const i=E.book.state.refs.findIndex(r=>r.id===id);
        const slice=el("i",{"data-ref":i});
        slice.style.width=(100*share)+"%";
        bar.append(slice);
        const entry=E.book.library.get(id);
        labels.push(entry.name+" "+rounded(share*100)+"%");
      });
      const orig=1-axis.contributions.reduce((sum,r)=>sum+r.share,0);
      if(orig>.001) labels.push("原片 "+rounded(orig*100)+"%");
      row.append(bar,el("small",{},labels.join(" · "))); basis.append(row);
    }
    E.book.state.refs.filter(r=>r.role==="skin"||r.role==="makeup").forEach((r)=>{
      const ref=E.book.library.get(r.id);
      basis.append(el("div",{class:"proof-axis"},el("b",{},regionName[r.role]),
        el("span",{},ref.name+" · 设定权重 "+r.weight+"%"),
        el("small",{},ref.region?"已测量参考脸框":"尚无可定位的参考脸框")));
    });
    if (!basis.childNodes.length)
      basis.append(el("span",{class:"proof-metric"},"添加带权重的参考照片，可比较亮度与红蓝差。"));
    const heatmap=el("div",{class:"proof-grid",role:"img","aria-label":"九宫格亮度采样，"+h.means.map((v,i)=>zones[i]+" "+(v??"无样本")).join("，")});
    h.means.forEach((v,i)=>{
      const cell=el("i",{title:zones[i]+"平均亮度 "+(v??"无样本")});
      if(v!==null) cell.style.backgroundColor="hsl(324 12% "+rounded(14+v/255*78)+"%)";
      heatmap.append(cell);
    });
    const distribution=el("div",{class:"proof-distribution"},heatmap,
      el("div",{},el("b",{},"画面光位"),el("small",{},h.peak<0?"九个区域亮度接近":zones[h.peak]+"区域较亮，平均 "+h.means[h.peak]+" / 255")));
    basis.prepend(distribution);
    const recipe=el("div",{class:"proof-recipe"},
      el("button",{type:"button",onclick:()=>saveLook().catch(report)},"存当前配方"),
      el("button",{type:"button",onclick:()=>applyLook().catch(report)},"套用已存配方"));
    const footer=el("div",{class:"proof-tools","aria-label":"搭档工具"});
    const hasFace=!!E.analysis.faces?.[E.book.state.face]&&!E.book.state.protectFace;
    for (const [key,label] of Object.entries(toolNames)) {
      const disabled = (key==="match"&&!axes.length)||(["detail","makeup"].includes(key)&&!hasFace);
      footer.append(action(key,label,disabled));
    }
    details.append(selector,basis,recipe);
    const top=el("div",{class:"proof-top"},summary,looks);
    // Keep keyboard focus and expanded disclosure through committed microscope edits.
    const focusKey=document.activeElement?.dataset.insight;
    panel.replaceChildren(top,footer,details);
    window.LumaLightTable?.placeLooks(looks, top, axes);
    if(focusKey) Array.from(document.querySelectorAll("[data-insight]")).find(b=>b.dataset.insight===focusKey)?.focus({preventScroll:true});
  }
  function refresh() {
    const panel=$("photoInsights");
    if (!panel) return;
    const a=src();
    if (!a) {
      clearTimeout(request); request=0;
      if(activeKey!=="empty" || !panel.childNodes.length) {
        activeKey="empty";
        window.LumaToneProof?.read(null);
        panel.replaceChildren(el("div",{class:"proof-empty"},el("b",{},"影调分析"),el("span",{},"导入原片，即可看光线分布、试三种影调。")));
      }
      return;
    }
    const key=[E.book.id,E.book.revision,E.analysis.method,E.analysis.faces?.length,E.book.state.face,
      E.book.state.refs.map(r=>!!E.book.library.get(r.id)?.region).join()].join("|");
    if(key===activeKey) return;
    activeKey=key;
    clearTimeout(request);
    // Leave drawing, typing and brush input ahead of thumbnail work.
    request=setTimeout(renderPanel,140);
  }
  window.addEventListener("DOMContentLoaded", refresh);
  return {refresh,extend,referenceMix,renderCandidate,applyFraming,unavailable,toolNames,cropNames};
})();
