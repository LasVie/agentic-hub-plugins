"use strict";
window.LumaAI = (() => {
  let timer = 0,
    run = null,
    seq = 0,
    lastStart = 0,
    lastKey = "",
    current = null;
  const fix = (v, d = 0) => Number(v.toFixed(d));
  function chooseTargets(refs, trait, field, base) {
    return LumaInsights.referenceMix(refs, trait, field, base).target;
  }
  function context(event, message = "") {
    const a = src(),
      s = E.book.state,
      raw = a.metrics;
    const evidence = [],
      add = (id, label, value, unit = "") => {
        evidence.push({ id, label, value, unit });
        return id;
      };
    const nowCanvas = rawRender(190, false)?.edited || a.img,
      now = D.measure(nowCanvas);
    for (const [k, l] of [
      ["luma", "当前画面亮度"],
      ["warm", "当前红蓝差"],
      ["detail", "当前边缘细节"],
      ["hi", "当前高光溢出"],
      ["sat", "当前饱和度"],
      ["range", "当前明暗跨度"],
    ])
      add(k, l, now[k]);
    add("faces", "选中的人像编号", E.analysis.faces?.length ? s.face + 1 : 0);
    add(
      "lock",
      "保护笔画数",
      s.strokes.filter((t) => t.kind === "protect" && !t.erase).length,
    );
    add("look", "当前风格", s.look);
    add(
      "local",
      "局部笔画数",
      s.strokes.filter((t) => t.kind === "local" && !t.erase).length,
    );
    add("crop", "画幅", s.crop);
    add("side", "原片左右亮度差", raw.side);
    const faceBox = E.analysis.faces?.[s.face]?.bbox;
    if (faceBox) {
      const w = a.img.naturalWidth,
        h = a.img.naturalHeight;
      const px = [faceBox.x, faceBox.x + faceBox.w],
        py = [faceBox.y, faceBox.y + faceBox.h];
      let margin = 1;
      for (const x of px)
        for (const y of py) {
          const [u,v] = D.projectPoint(x,y,w,h,s);
          margin = Math.min(margin, u, 1 - u, v, 1 - v);
        }
      add(
        "cropMargin",
        "所选脸框至裁剪边缘的最小余量",
        fix(100 * margin, 1),
        "%",
      );
    }
    if (event === "version" && E.comparedMetrics) {
      add(
        "versionL",
        "相对刚离开版本的亮度变化",
        fix(now.luma - E.comparedMetrics.luma, 1),
      );
      add(
        "versionW",
        "相对刚离开版本的冷暖变化",
        fix(now.warm - E.comparedMetrics.warm, 1),
      );
    }
    add("intensity", "当前风格强度", s.params.styleIntensity ?? 100, "%");
    add("makeup", "唇色强度", s.params.lip || 0);
    add("smooth", "肌理平滑强度", s.params.skinSmooth || 0);
    if (E.analysis.fields)
      add("skinDetail", "原片选中人像区域细节", E.analysis.fields.detail);
    const keys = [];
    for (const [i, r] of s.refs.entries()) {
      const v = E.book.library.get(r.id).metrics;
      keys.push(
        add(
          "r" + i,
          "参考" + (i + 1) + " " + roles[r.role] + " 权重" + r.weight + "%",
          "亮度 " + v.luma + "，红蓝差 " + v.warm + "，饱和度 " + v.sat,
        ),
      );
    }
    const ranked = s.refs.filter((r) => r.weight > 0),
      light = chooseTargets(ranked, "light", "luma", raw.luma),
      warm = chooseTargets(ranked, "color", "warm", raw.warm),
      saturation = chooseTargets(ranked, "color", "sat", raw.sat),
      range = chooseTargets(ranked, "light", "range", raw.range);
    const p = s.params,
      L = E.analysis.faces?.length > 0;
    const limit = (v, min = -90, max = 90) => Math.round(D.cap(v, min, max));
    const edits = {
      exposure: fix(
        D.cap(Math.log2((light + 18) / (raw.luma + 18)) * 0.78, -1.6, 1.6),
        2,
      ),
      temperature: limit((warm - raw.warm) * 0.76, -55, 55),
      contrast: limit((range - raw.range) * 0.35, -45, 45),
      sideLight: limit(
        (chooseTargets(ranked, "light", "side", raw.side) - raw.side) * 0.7,
        -40,
        40,
      ),
      saturation: limit((saturation - raw.sat) * 0.7, -45, 45),
    };
    if (L && ranked.length && !ranked.some((r) => r.role === "skin")) {
      // Lighting references may be still lifes. Keep the existing complexion unless the user assigns skin.
      edits.gradeProtect = p.gradeProtect ?? 72;
    }
    if (ranked.some((r) => r.role === "all")) {
      const detail = chooseTargets(ranked, "all", "detail", raw.detail);
      edits.softness = limit((raw.detail - detail) * 2, 0, 24);
      edits.grain = limit((detail - raw.detail) * 1.4, 0, 18);
    }
    if (ranked.some((r) => r.role === "skin") && L) {
      const baseDetail = E.analysis.fields?.detail ?? raw.detail;
      const t = chooseTargets(ranked, "skin", "detail", baseDetail);
      edits.skinSmooth = limit((baseDetail - t) * 3, 0, 35);
    }
    if (ranked.some((r) => r.role === "makeup") && L) {
      edits.blush = limit(
        chooseTargets(ranked, "makeup", "sat", raw.sat) * 0.55,
        0,
        45,
      );
      edits.lip = limit(
        chooseTargets(ranked, "makeup", "warm", raw.warm) * 0.48 + 8,
        0,
        50,
      );
    }
    const choices = [];
    const opt = (id, label, reason, region, edits, ids) =>
      choices.push({ id, label, reason, region, edits, evidence: ids });
    if (ranked.length)
      opt(
        "match",
        "融合指定参考",
        "按参考分工微调光色：亮度目标 " +
          fix(light) +
          "，色温偏移 " +
          edits.temperature +
          "。",
        "全图",
        edits,
        ["luma", "warm", ...keys],
      );
    if (ranked.length > 1) {
      const all = ranked.map((r) => E.book.library.get(r.id).metrics.warm);
      if (Math.max(...all) - Math.min(...all) > 18) {
        for (const [i, r] of ranked.entries()) {
          if (i > 2) break;
          const m = E.book.library.get(r.id).metrics;
          opt(
            "direction" + i,
            "偏向参考 " + (i + 1),
            "参考间冷暖差异明显。这个版本优先保留「" +
              E.book.library.get(r.id).name.slice(0, 30) +
              "」的色调。",
            "背景",
            {
              ...edits,
              backgroundTemp: limit((m.warm - raw.warm) * 0.8, -55, 55),
              temperature: limit(edits.temperature * 0.45),
            },
            ["warm", ...keys],
          );
        }
      }
    }
    const intent = message || s.intent || "",
      id = event.toLowerCase();
    const adjusted = event.startsWith("manual-") ? event.slice(7) : null;
    if (adjusted && Object.hasOwn(captions, adjusted)) {
      const value = p[adjusted] ?? (adjusted === "styleIntensity" ? 100 : 0);
      const sid = add("adjusted", "刚调节的" + captions[adjusted], value);
      const change = add(
        "deltaL",
        "相对原片亮度差",
        fix(now.luma - raw.luma, 1),
      );
      const delta = add(
        "deltaDetail",
        "相对原片细节差",
        fix(now.detail - raw.detail, 1),
      );
      const affected = faceControls.has(adjusted)
        ? "face 选中人物"
        : "全图";
      const center = adjusted === "styleIntensity" ? 100 : 0;
      let less = fix(
        center + (value - center) * 0.7,
        adjusted === "exposure" ? 2 : 0,
      );
      if (less === value && value !== center) less = center;
      opt(
        "fineControl",
        "减轻" + captions[adjusted],
        "刚调整了" +
          captions[adjusted] +
          "，当前为 " +
          value +
          "。可保留方向并减至 " +
          less +
          "，检查局部细节。",
        affected,
        { [adjusted]: less },
        [sid, change, delta],
      );
    } else if (adjusted === "hsl" || adjusted === "curve") {
      add("diffSat", "相对原片饱和度差", fix(now.sat - raw.sat, 1));
      opt(
        "toneBalance",
        "平衡局部色彩",
        "当前分色或曲线已生效，可小幅回收整体饱和度，保留已有曲线。",
        "全图",
        { vibrance: limit((p.vibrance || 0) - 5) },
        ["diffSat", "range"],
      );
    }
    if (adjusted) {
      const field = now.hi > 1 ? "highlights" : "shadows";
      const step = now.hi > 1 ? -6 : 5;
      const basis = evidence.some((f) => f.id === "adjusted")
        ? ["adjusted", "deltaL", "deltaDetail"]
        : ["diffSat", "range"];
      const subject =
        captions[adjusted] || (adjusted === "curve" ? "曲线" : "分色");
      if (basis.every((key) => evidence.some((f) => f.id === key))) {
        opt(
          "manualBalance",
          "配合" + subject + "微调光线",
          "保留刚调好的" +
            subject +
            "。当前亮度为 " +
            now.luma +
            "，接近上限的高光占 " +
            now.hi +
            "%。可用少量" +
            captions[field] +
            "变化比较细节。",
          "当前画面",
          { [field]: limit((p[field] || 0) + step) },
          [...basis, "hi", "luma"],
        );
      }
    }

    const clauses=intent.split(/[，。；、,;.!！]|并且|同时|(?=保留|保持|保护|不要改|不动|\bkeep\b|\bpreserve\b)/i);
    const keepClause=/保留|保持|保护|不动|不变|不要改|别动|keep|preserve|protect/i;
    const requests=clauses.filter(clause=>!keepClause.test(clause));
    const requested=requests.join("，");
    const keeps=clauses.filter(clause=>keepClause.test(clause)).join("，");
    if (
      /暖|冷|蓝|凉|柔|软|自然|浓|淡|纹理|皮肤|滤镜|保留|轻|暗|亮/.test(
        intent,
      ) ||
      id.startsWith("ask")
    ) {
      const e = {};
      if (/纯欲|日系奶油|奶油感|soft cream|delicate/i.test(requested)) {
        e.highlights = limit((p.highlights || 0) - 8);
        e.glow = limit((p.glow || 0) + 6, 0, 22);
        e.contrast = limit((p.contrast || 0) - 5, -30, 80);
      }
      if (/胶片|复古|film|vintage/i.test(requested)) {
        e.grain = limit((p.grain || 0) + 12, 0, 42);
        e.curve = limit((p.curve || 0) + 7, -30, 50);
      }
      if (/水光|glossy|dewy/i.test(requested)) {
        e.glow = limit((p.glow || 0) + 10, 0, 35);
        if (L) e.blush = limit((p.blush || 0) + 4, 0, 45);
      }
      if (
        /像参考|参考图|参考照片|closer to|like (these|the) referenc/i.test(
          requested,
        ) &&
        ranked.length
      )
        Object.assign(e, edits);
      if (/更柔|更软|softer|soft light/i.test(requested)) {
        e.highlights = limit((p.highlights || 0) - 12);
        e.glow = limit((p.glow || 0) + 8, 0, 38);
      }
      if (
        /lighter makeup|natural makeup|reduce the filter|less filter/i.test(
          requested,
        )
      ) {
        e.styleIntensity = limit((p.styleIntensity ?? 100) * 0.78, 0, 100);
        if (L && /makeup/i.test(requested)) {
          e.eye = limit((p.eye || 0) * 0.65, 0, 100);
          e.blush = limit((p.blush || 0) * 0.65, 0, 100);
        }
      }
      const personTone=/肤色|脸颊|面部|脸部|皮肤|skin|cheek|face/i;
      const backdrop=/背景|室内|房间|墙面|环境|background|room|wall/i;
      for(const clause of requests) {
        const cool=/冷|蓝|凉|cool/i.test(clause) && !/不(?:要|想|用)?(?:偏|太)?冷|avoid cool/i.test(clause);
        const warm=/暖|金黄|warm/i.test(clause) && !/不(?:要|想|用)?(?:偏|太)?暖|avoid warm/i.test(clause);
        if(cool===warm) continue;
        let key="temperature";
        if(personTone.test(clause) || (backdrop.test(keeps) && !backdrop.test(clause))) key="skinTone";
        else if(backdrop.test(clause) || personTone.test(keeps) || /头发|发丝|发梢|hair/i.test(keeps)) key="backgroundTemp";
        // Region-specific grades require the matching detection. A missing mask
        // must never turn a local request into a global cast.
        if((key==="skinTone" && (!L || s.protectFace)) || (key==="backgroundTemp" && !E.analysis.personMask)) continue;
        e[key]=limit((p[key] || 0)+(cool?-16:12));
      }
      if (/柔|软/.test(requested)) {
        e.highlights = limit((p.highlights || 0) - 12);
        e.glow = limit((p.glow || 0) + 8, 0, 30);
      }
      if (/轻|淡|自然|降低|减弱/.test(requested)) {
        e.styleIntensity = limit((p.styleIntensity ?? 100) * 0.78, 0, 100);
        if (L && /妆/.test(requested)) {
          e.blush = limit((p.blush || 0) * 0.65, 0, 80);
          e.eye = limit((p.eye || 0) * 0.62, 0, 80);
        }
      }
      if (/纹理|毛孔|原生/.test(requested)) e.skinSmooth = 0;
      if (
        L &&
        /调整五官|调整轮廓|改变轮廓|reshape/i.test(requested) &&
        !/不.{0,5}(?:五官|轮廓)/.test(requested)
      )
        e.reshape = limit((p.reshape || 0) + 12, -40, 40);
      if (/更亮|提亮/.test(requested))
        e.exposure = fix(D.cap((p.exposure || 0) + 0.18, -3, 3), 2);
      if (/暗一|压暗/.test(requested))
        e.exposure = fix(D.cap((p.exposure || 0) - 0.18, -3, 3), 2);
      for (const clause of requests) {
        const down=/降低|减(?:少|弱|低)|调低|压低|压一点|收回|淡一点|低一|少一|less|reduce|decrease|lower/i.test(clause);
        const up=/增加|加一点|提(?:高|升)|调高|增强|加大|多一|高一|more|increase|raise/i.test(clause);
        if (down===up) continue;
        for (const [k, name] of Object.entries(captions)) {
          if (!clause.includes(name) || k==="reshape" || (["skinSmooth","lip","eye","blush","makeupShade","skinTone"].includes(k) && !L)) continue;
          const previous=p[k] ?? (k==="styleIntensity"?100:0);
          const amount=k==="exposure"?0.15:8;
          const bound=k==="exposure"?3:100;
          e[k]=fix(D.cap(previous+(up?amount:-amount),positive.has(k)?0:-bound,bound),2);
        }
      }
      if (Object.keys(e).length)
        opt(
          "intent",
          "按你的指令细调",
          "仅调整这条指令涉及的参数，可在当前画面上逐项撤回。",
          L ? "face 选中区域" : "全图",
          e,
          ["warm", "intensity", "makeup", "smooth", ...keys],
        );
    }
    if (id === "style" || id === "generation") {
      const dl = fix(now.luma - raw.luma, 1),
        ds = fix(now.sat - raw.sat, 1);
      add("styleDelta", "相对原片的亮度变化", dl);
      add("styleSat", "相对原片的饱和度变化", ds);
      const source = id === "style" ? "「" + s.look + "」" : "当前生成版本";
      opt(
        "styleBalance",
        "微调此版光色",
        source +
          " 相对原片亮度变化 " +
          dl +
          "，饱和度变化 " +
          ds +
          "。可以按实测差值微调，保留刚选的效果。",
        "全图",
        {
          brightness: limit((p.brightness || 0) + (dl > 1 ? -4 : 4)),
          vibrance: limit((p.vibrance || 0) + (ds > 1 ? -4 : 3)),
        },
        ["styleDelta", "styleSat", "look"],
      );
    }
    if (
      L &&
      (/skin|heal|lip|eye|blush|reshape|makeup|局部|mask|portrait/.test(id) ||
        p.skinSmooth > 15)
    )
      opt(
        "texture",
        "保留原生肌理",
        "保留所选面部的原始细节，比较毛孔与面妆边缘。",
        "face 选中人像",
        {
          skinSmooth: limit((p.skinSmooth || 0) * 0.55, 0, 50),
          clarity: limit((p.clarity || 0) + 3, -10, 18),
        },
        [E.analysis.fields ? "skinDetail" : "detail", "smooth", "faces"],
      );
    if (/mask|brush|crop|compose|version|compare|export|history/.test(id)) {
      const basis = ["lock", "local", "crop", "intensity"];
      let explanation =
        "当前画幅的亮度是 " +
        now.luma +
        "，饱和度是 " +
        now.sat +
        "。可减轻风格强度，保留局部对比。";
      if (/mask|brush/.test(id)) {
        const mask = getRegionMask(96, 96);
        let coverage = 0;
        if (mask) {
          const pixels = D.ctx(mask).getImageData(0, 0, 96, 96).data;
          for (let i = 3; i < pixels.length; i += 4)
            coverage += pixels[i] / 255;
        }
        const percent = fix((100 * coverage) / (96 * 96), 1);
        basis.push(add("protectedArea", "原片保护区面积占比", percent, "%"));
        explanation =
          "原片坐标中约 " +
          percent +
          "% 的区域受保护。可在其余区域降低整体效果，放大检查羽化边缘。";
      } else if (/crop|compose/.test(id) && faceBox) {
        const m = evidence.find((e) => e.id === "cropMargin").value;
        explanation =
          m < 0
            ? "裁剪边缘已经切入所选人物的脸框。可在构图页改用原始画幅，再检查画面。"
            : "所选人物脸框距最近裁剪边缘约 " +
              m +
              "%。可比较较轻的处理，或继续调整画幅。";
        basis.push("cropMargin");
      } else if (id === "compare") {
        const diff = add(
          "compareL",
          "相对原片的亮度差",
          fix(now.luma - raw.luma, 1),
        );
        explanation =
          "对照原片，当前亮度变化 " +
          fix(now.luma - raw.luma, 1) +
          "，冷暖变化 " +
          fix(now.warm - raw.warm, 1) +
          "。可比较两版的细节。";
        basis.push(diff);
      } else if (id === "version" && E.comparedMetrics) {
        explanation =
          "与刚离开的版本相比，当前亮度变化 " +
          fix(now.luma - E.comparedMetrics.luma, 1) +
          "、冷暖变化 " +
          fix(now.warm - E.comparedMetrics.warm, 1) +
          "。可微调强度后再选。";
        basis.push("versionL", "versionW");
      } else if (id === "export") {
        explanation =
          "实际预览中高光接近上限的面积为 " +
          now.hi +
          "%，暗部接近下限为 " +
          now.lo +
          "%。可在导出前检查纹理，并比较较轻的处理。";
        basis.push("hi", "detail");
        const proof=E.exportProof;
        if(proof?.doc===E.book.id && proof.revision===E.book.revision && Number.isFinite(proof.meanRGBError)) {
          const e=fix(proof.meanRGBError,2);
          basis.push(add("exportRGB","编码前后抽样 RGB 平均差",e),add("exportSize","实际解码尺寸",proof.width+" × "+proof.height));
          explanation="已解码 "+proof.format+" "+proof.width+" × "+proof.height+" 的导出预览；最长边 "+proof.edge+" 像素的 sRGB 抽样比编码前平均相差 "+e+" / 255。"+explanation;
        }
      }
      const change = now.hi > 1 ? "highlights" : "shadows";
      const delta = now.hi > 1 ? -8 : 5;
      const next = limit((p[change] || 0) + delta);
      const label = /mask|brush/.test(id)
        ? "保留保护区并微调周围光线"
        : /crop|compose/.test(id)
          ? "按当前裁切调整光线"
          : id === "export"
            ? "检查导出光线"
            : "微调所选版本的光线";
      opt(
        "contextLight",
        label,
        explanation +
          " 此版局部保护保持有效，" +
          captions[change] +
          "调至 " +
          next +
          "。",
        "当前画面",
        { [change]: next },
        [...basis, "hi", "luma"],
      );
      const contrastStep = now.range > 120 ? -5 : 5;
      const contrastTarget = limit((p.contrast || 0) + contrastStep);
      opt(
        "restrained",
        "比较当前画面的明暗层次",
        explanation +
          " 当前明暗跨度为 " +
          now.range +
          "，预览对比度 " +
          contrastTarget +
          "。",
        "当前画面",
        { contrast: contrastTarget },
        [...basis, "range"],
      );
    }
    opt(
      "light",
      "柔和明暗层次",
      now.hi > 1
        ? "测到 " + now.hi + "% 高光接近上限，可预览较柔和的亮部。"
        : "当前亮度为 " + now.luma + "，可试一版轻柔的明暗层次。",
      "全图",
      {
        highlights: limit((p.highlights || 0) - 10),
        shadows: limit((p.shadows || 0) + 5),
      },
      ["luma", "hi", "range"],
    );
    opt(
      "subtle",
      "保留光色，增加细腻颗粒",
      "当前画面的光色可保留。轻微颗粒提供另一种胶片质感。",
      "全图",
      { grain: limit(Math.max(5, p.grain || 0) + 5, 0, 38) },
      ["look", "detail"],
    );
    const fromConversation = event === "ask" && message ? LumaChat.followUp(message) : null;
    const portraitReview=event==="accepted" || event==="portrait-style" || /^(?:manual-)(?:toneEven|spotFade|underEye|faceFill|featureDetail|hairDetail)$/.test(event);
    const tool = portraitReview ? "insight-review" : event==="creative-idle" ? "insight-explore" : event.startsWith("insight-") ? event : event === "ask" && message ? LumaChat.classify(message) : "";
    let guided = null;
    if (fromConversation && tool!=="insight-review") {
      const f = add("previousPlan", "上一版可编辑方案", LumaChat.previousPlan().label);
      guided = [{...fromConversation, evidence:[f,"warm","luma","intensity"]}];
    } else if (tool.startsWith("insight-")) {
      guided = LumaInsights.extend(tool, {nowCanvas, now, raw, evidence, add, message, currentParams:p});
      if (guided && tool==="insight-light" && /哪边|哪侧|哪一侧|从哪|where|which side/i.test(message)) {
        const side=evidence.find(f=>f.id==="lightSides");
        if(side) {
          const answer=Math.abs(side.value)<2 ? "当前左右半幅亮度接近。" :
            "当前"+(side.value>0?"左":"右")+"半幅平均更亮 "+Math.abs(side.value)+" 级。";
          guided=guided.map(c=>({...c,reason:answer+"这是画面明暗分布，实际灯位需结合拍摄现场。"+c.reason,
            evidence:[...new Set(["lightSides",...c.evidence])]}));
        }
      }
    } else if (tool === "question") {
      guided = [
        {id:"describeLight",label:"看明暗",reason:"这一版的平均亮度是 "+now.luma+"（0–255），高光接近上限的像素占 "+now.hi+"%。可比较收一点高光后的层次。",region:"全图",edits:{highlights:limit((p.highlights||0)-7)},evidence:["luma","hi","range"]},
        {id:"describeColor",label:"看冷暖",reason:"这一版红蓝通道差是 "+now.warm+"，原片为 "+raw.warm+"。可试一版更克制的色彩，再与原片对照。",region:"全图",edits:{vibrance:limit((p.vibrance||0)-5)},evidence:["warm","sat","look"]},
      ];
    }
    const lockedParams = [...LumaChat.activeLocks()];
    if (
      /(?:不(?:要|想)?(?:改|动|变)|保留|保持|保护).{0,5}(?:唇色|口红)|keep.{0,10}lip/i.test(
        intent,
      )
    )
      lockedParams.push("lip", "makeupShade", "makeupTexture");
    if (
      /(?:保留|保护|保持|不动|不要磨).{0,5}(?:肤质|肌理|纹理|毛孔)|keep.{0,14}texture/i.test(
        intent,
      )
    )
      lockedParams.push("skinSmooth", "toneEven", "spotFade");
    if (
      !/调整五官|改变轮廓|调整轮廓|reshape/i.test(intent) ||
      /不.{0,5}(?:五官|轮廓)/.test(intent)
    )
      lockedParams.push("reshape");
    for (const option of [...choices, ...(guided || [])]) {
      for (const k of lockedParams) delete option.edits[k];
    }
    let pool = choices;
    if (id === "ask" && choices.some((v) => v.id === "intent")) {
      const full = choices.find((v) => v.id === "intent");
      const gentle = {};
      for (const [k, v] of Object.entries(full.edits)) {
        const prior = p[k] ?? (k === "styleIntensity" ? 100 : 0);
        gentle[k] = fix(prior + (v - prior) * 0.6, 2);
      }
      pool = [
        full,
        {
          ...full,
          id: "intentGentle",
          label: "较轻的指令版本",
          reason: "保持相同调整方向，将幅度降至六成。",
          edits: gentle,
        },
      ];
    } else if (
      ranked.length &&
      ["auto", "import", "reference", "portrait-analysis"].includes(event)
    ) {
      pool = choices.filter(
        (c) => c.id === "match" || c.id.startsWith("direction"),
      );
      if (pool.length === 1) {
        const main = pool[0],
          mix = {};
        for (const [k, v] of Object.entries(main.edits)) {
          const prior = p[k] ?? 0;
          mix[k] = k === "gradeProtect" ? v : fix(prior + (v - prior) * 0.6, 2);
        }
        pool.push({
          ...main,
          id: "matchGentle",
          label: "轻量融合参考",
          reason: "将参考影响降低，更多保留原片光色。",
          edits: mix,
        });
      }
    }
    if ((id === "style" || id === "generation") && pool === choices) {
      const base = choices.find((c) => c.id === "styleBalance");
      const detail = {
        ...base,
        id: "styleDetail",
        label: "保留色调，微调当前细节",
        reason:
          (id === "style" ? "「" + s.look + "」" : "生成层叠加后") +
          " 当前边缘细节为 " +
          now.detail +
          "，原片为 " +
          raw.detail +
          "。保留现有色彩，预览细节强度的变化。",
        edits: {
          clarity: limit((p.clarity || 0) + (now.detail > raw.detail ? -4 : 4)),
        },
        evidence: ["styleDelta", "detail", "look"],
      };
      pool = [base, detail];
    }
    if (adjusted && pool === choices)
      pool = choices.filter((c) =>
        ["fineControl", "toneBalance", "texture", "manualBalance"].includes(
          c.id,
        ),
      );
    if (
      /mask|brush|crop|compose|compare|export|history|version/.test(id) &&
      pool === choices
    )
      pool = choices.filter((c) =>
        ["restrained", "contextLight"].includes(c.id),
      );
    if (guided !== null) pool = guided;
    // A face or clothing lock can make a numerically valid adjustment invisible.
    // Compare the same framed photo at the same size before offering the operation.
    const previousDraft = E.draft;
    const pixels = (canvas) =>
      D.ctx(canvas).getImageData(0, 0, canvas.width, canvas.height).data;
    const before = pixels(nowCanvas);
    try {
      pool = pool.filter((option) => {
        if (option.id==="qualityKeep") return true;
        if (!Object.keys(option.edits).length && !option.framing) return false;
        E.draft = option;
        const after = rawRender(190,true).edited;
        if (after.width !== nowCanvas.width || after.height !== nowCanvas.height) return true;
        return pixels(after).some(
          (value, index) => value !== before[index],
        );
      });
    } finally {
      E.draft = previousDraft;
    }
    const currentParams = Object.fromEntries(
      Object.entries(p).filter(
        ([k, v]) => Number.isFinite(v) && Object.hasOwn(captions, k),
      ),
    );
    return { evidence, candidates: pool, currentParams, lockedParams:[...new Set(lockedParams)] };
  }
  let lastAttempt = null, activeTurn = null, queued = null;
  function buttons(busy = false, retry = false) {
    if ($("chatCancel")) $("chatCancel").hidden = !busy;
    if ($("chatRetry")) $("chatRetry").hidden = !retry;
  }
  function updateTurn(status) {
    if (activeTurn) {
      const changed=activeTurn.status!==status;
      activeTurn.status = status;
      if (E.draft?.edits && activeTurn.plan) activeTurn.plan.edits={...E.draft.edits};
      if (changed || status==="adjusted") LumaChat.draw();
    }
  }
  function invalidate() {
    seq++;
    clearTimeout(timer);
    queued = null;
    if (run) {
      const prev=run; run=null;
      if(prev.userTurn && !prev.completed) prev.userTurn.status="interrupted";
      prev.controller.abort();
      fetch("/api/assist/cancel",{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({documentId:prev.doc,revision:prev.rev,turnId:prev.id})}).catch(()=>{});
      LumaChat.draw();
    }
    if (activeTurn && ["preview","available","adjusted"].includes(activeTurn.status)) updateTurn("interrupted");
    // A newer portrait measurement can arrive while the previous proposal is visible.
    // Retire its controls and pixels together before the replacement role turn starts.
    if (current) {
      dropDraft();
      scheduleRender();
    }
    activeTurn = null;
    current = null;
    E.optionPanel=null;
    buttons();
    $("assistantCard").classList.remove("busy");
    $("stage").classList.remove("scanning");
    $("refPanel").classList.remove("active-flow");
    traceAnalysis(false);
    LumaChat.signal("idle");
  }
  function preview(candidate) {
    if(candidate.id==="qualityKeep") {dropDraft();show(candidate,false);scheduleRender();return;}
    E.draft = { ...candidate, edits: { ...candidate.edits } };
    if (activeTurn) {
      activeTurn.plan=planFor(candidate);
      updateTurn("preview");
    }
    scheduleRender();
    LumaChat.signal("preview",candidate);
    show(candidate,true);
  }
  function invalidateInspection(prefix) {
    if ([queued?.event,run?.event,activeTurn?.topic].some(e=>e?.startsWith(prefix))) {
      if (queued?.userTurn) {
        queued.userTurn.status="interrupted";
        LumaChat.draw();
      }
      invalidate();
      dropDraft();
      scheduleRender();
      setAI("已切换取样位置，可请搭档比较新的区域。","取样已切换");
    }
    if (lastAttempt?.event?.startsWith(prefix)) {
      lastAttempt=null;
      if ($("chatRetry")) $("chatRetry").hidden=true;
    }
  }
  const invalidateTone = () => invalidateInspection("insight-tone-");
  function planFor(c) {
    const origin={};
    for(const k of Object.keys(c.edits)) origin[k]=E.book.state.params[k] ?? (k==="styleIntensity"?100:0);
    return {label:c.label,region:c.region,edits:{...c.edits},origin,...(c.framing?{framing:c.framing}:{})};
  }
  function thumbnail(candidate) {
    const before=E.draft;
    try { E.draft=candidate; return rawRender(240,true).edited.toDataURL("image/jpeg",0.83); }
    finally { E.draft=before; }
  }
  function show(candidate, active) {
    current = candidate;
    const actions = $("aiProposal");
    actions.replaceChildren();
    const before=rawRender(240,false).edited.toDataURL("image/jpeg",.83);
    const photo=el("img",{class:"proposal-result",src:thumbnail(active?E.draft:candidate),alt:candidate.label+" · 当前照片实际预览"});
    const pair=el("span",{class:"turn-proof-pair"},
      el("span",{},el("img",{src:before,alt:"本轮建议前的编辑版本"}),el("small",{},"调整前")),
      el("span",{},photo,el("small",{},"提案")));
    const detail=el("span",{class:"chat-preview-meta"},el("strong",{},candidate.label),
      el("small",{},candidate.region.replace(/^face /,"")+" · "+(active?"画布预览中":"点按照片试用")));
    const card=el("button",{type:"button",class:"chat-preview",onclick:()=>preview(candidate)},pair,detail);
    actions.append(card);
    const row = el("div", { class: "proposal-actions" });
    if(candidate.id==="qualityKeep") {
      row.append(el("small",{},"保留本版 · 可在依据与对照中试用其他方案"));
    } else if (!active) row.append(btn("预览方案", () => preview(candidate)));
    else {
      row.append(btn("采用", () => {
        if(!E.draft) return;
        updateTurn("accepted");
        Object.assign(E.book.state.params,E.draft.edits);
        if(E.draft.framing) LumaInsights.applyFraming(E.draft);
        LumaChat.signal("accept",candidate);
        commit(candidate.label,"accepted");
      }));
      if(Object.keys(candidate.edits).length) {
        const value=el("output",{},"100%");
        const range=el("input",{type:"range",min:0,max:100,step:1,value:100,"aria-label":"建议强度"});
        const label=el("label",{class:"chat-strength",hidden:""},"建议强度",range,value);
        const toggle=btn("调整强度",()=>{label.hidden=!label.hidden; if(!label.hidden)range.focus();});
        range.oninput=()=>{
          if(!E.draft) return;
          const weight=Number(range.value)/100;
          for(const [k,v] of Object.entries(candidate.edits)){
            const origin=E.book.state.params[k] ?? (k==="styleIntensity"?100:0);
            E.draft.edits[k]=fix(origin+(v-origin)*weight,2);
          }
          value.value=range.value+"%";updateTurn("adjusted");scheduleRender();
        };
        range.onchange=()=>{ if(E.draft) photo.src=thumbnail(E.draft); };
        row.append(toggle);actions.append(label);
      }
    }
    row.append(btn("略过",()=>{
      updateTurn("rejected");
      LumaChat.signal("reject",candidate);
      dropDraft();activeTurn=null;current=null;
      scheduleRender();setAI("已保留当前版本。","方案已略过");
    }));
    const panel = E.optionPanel;
    if(panel?.focus && candidate.id===panel.choice) {
      const fact=panel.evidence.find(f=>f.id===panel.focus.evidenceId);
      if(fact) {
        const focus=btn("查看搭档选区 · "+fact.label.split(" · ")[0],()=>window.LumaQuality?.inspect(fact.id));
        actions.append(el("div",{class:"quality-decision"},focus,el("small",{},String(fact.value))));
      }
    }
    if (panel)
      row.append(
        btn("依据与对照", () => {
          if (E.optionPanel !== panel) return;
          if ($("chatEvidence")) { $("chatEvidence").remove(); return; }
          const measurements = el("dl", { class: "measurements" });
          for (const fact of panel.evidence.filter((f) =>
            candidate.evidence.includes(f.id),
          )) {
            measurements.append(
              el("dt", {}, fact.label),
              el("dd", {}, String(fact.value) + (fact.unit || "")),
            );
          }
          const alts = el("div", { class: "variant-grid" });
          const previous = E.draft;
          try {
            for (const v of panel.candidates.slice(0, 4)) {
              E.draft = v;
              const img = rawRender(230, true).edited.toDataURL(
                "image/jpeg",
                0.86,
              );
              const origin = v.id === panel.choice ? "搭档选中" : "备选";
              alts.append(
                el(
                  "button",
                  {
                    class: "variant",
                    onclick: () => {
                      $("chatEvidence")?.remove();
                      if (v.id !== current?.id) {
                        if (activeTurn && ["preview","adjusted","available"].includes(activeTurn.status)) updateTurn("interrupted");
                        activeTurn=LumaChat.append("user","我想预览「"+v.label+"」。","variant","",null,LumaChat.activeLocks());
                      }
                      setAI(
                        v.reason,
                        v.id === panel.choice
                          ? "WorkSwarm · 已选方案"
                          : "手动选择备选方案",
                      );
                      preview(v);
                    },
                  },
                  el("img", { src: img, alt: v.label }),
                  el("strong", {}, v.label),
                  el("small", {}, origin),
                ),
              );
            }
          } finally {
            E.draft = previous;
          }
          const evidencePanel=el("section",{id:"chatEvidence","aria-label":"方案依据与实拍预览"},
            alts,measurements);
          actions.append(evidencePanel);evidencePanel.scrollIntoView({block:"nearest"});

        }),
      );
    actions.append(row);
  }
  function stop() {
    const prev=run?.userTurn || queued?.userTurn;
    invalidate();
    if (prev) {prev.status="cancelled";LumaChat.draw();}
    dropDraft(); scheduleRender();
    buttons(false,Boolean(lastAttempt && lastAttempt.doc===E.book.id));
    setAI("已停止本轮建议，可继续编辑或重试。","已取消");
    LumaChat.signal("cancel");
  }
  async function ask(event,explicit,message,userTurn) {
    if (!src() || (E.quiet && !explicit)) return;
    queued=null;
    const epoch=++seq, doc=E.book.id, rev=E.book.revision;
    const controller=new AbortController(), id=D.uid();
    run={id,controller,doc,rev,userTurn,explicit,event};
    lastStart=Date.now();lastAttempt={doc,event,message,userTurn};
    const same=()=>epoch===seq && rev===E.book.revision && doc===E.book.id;
    try {
      const data=context(event,message);
      if(!data.candidates.length) {
        const insight=event.startsWith("insight-")?event:LumaChat.classify(message);
        const explanation=LumaInsights.unavailable(insight) || (insight==="insight-makeup" && !E.analysis.faces?.length ? "当前未取得可定位妆区的面部轮廓，可重新导入正面照片或手动划定区域。"
          : insight==="insight-match" && !E.book.state.refs.some(r=>r.weight>0) ? "请先添加参考图并设置有效权重，再对照光线与色彩。"
          : "在当前画幅、参数和保护区域下，实测备选与画面相同。可保留此版，或调整范围再试。");
        dropDraft();E.optionPanel=null;setAI(explanation,"已核对预览像素");
        if(userTurn) {userTurn.status=""; LumaChat.append("assistant",explanation,event);}
        scheduleRender();return;
      }
      buttons(true);
      setAI("正在比较当前照片、参考分工与你的编辑目标…","WorkSwarm 正在推理",true);
      LumaChat.signal("request",{},event);
      const body={documentId:doc,revision:rev,turnId:id,event,
        intent:message || E.book.state.intent || "", savedIntent:E.book.state.intent || "", question:Boolean(LumaChat.classify(message)),
        history:LumaChat.history(userTurn), editTrail:E.book.history.slice(Math.max(0,E.book.at-3),E.book.at+1).map(h=>h.label),
        ...data};
      const send=()=>fetch("/api/assist",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),signal:controller.signal});
      let response=await send();
      // On fast follow-ups, the preceding native role may still be releasing its session.
      const until=performance.now()+4100;
      while(response.status===429 && same() && performance.now()<until){
        await new Promise(resolve=>setTimeout(resolve,500));
        if(!same())return;
        response=await send();
      }
      const result=await response.json();
      if(!same())return;
      if(!response.ok)throw Error(result.error || "本机搭档连接不可用。");
      const c=data.candidates.find(v=>v.id===result.choice);
      if(!c || !result.requestId || !result.sessionId || result.revision!==rev || result.turnId!==id ||
         (c.framing||"")!==(result.framing||""))
        throw Error("搭档回执与当前照片或所选方案不符。");
      run.completed=true;
      if(userTurn) userTurn.status="";
      const focus=result.reviewFocus;
      if(focus && (!focus.requestId || !data.evidence.some(f=>f.id===focus.evidenceId && f.id.startsWith("proof_"))))
        throw Error("本轮复核与选区测量未对应，请重试。");
      E.optionPanel={...data,choice:c.id,focus};
      E.lastReceipt={requestId:result.requestId,sessionId:result.sessionId,turnId:id,revision:rev,event,choice:c.id,model:result.modelId,historyCount:body.history.length,...(focus?{reviewFocus:focus}:{})};
      animateMoment("reply");LumaChat.signal("reply",c,event);
      const facts=data.evidence.filter(f=>c.evidence.includes(f.id) && typeof f.value==="number").slice(0,2);
      const summary=facts.map(f=>f.label+" "+f.value+(f.unit||"")).join(" · ");
      let explanation=result.explanation || c.reason;
      if(c.id.startsWith("intent") && summary) {
        const targets=Object.entries(c.edits).map(([key,value])=>captions[key]+" "+value).join("、");
        explanation=summary+"。这版试用"+targets+"；可在画布上比较强度。";
      }
      if(focus) {
        const fact=data.evidence.find(f=>f.id===focus.evidenceId);
        explanation="搭档建议「"+c.label+"」，优先对照"+fact.label.split(" · ")[0]+"。"+explanation;
      }
      activeTurn=LumaChat.append("assistant",explanation,event,c.id==="qualityKeep"?"":"available",c.id==="qualityKeep"?null:planFor(c));
      setAI(summary || c.label,"WorkSwarm · 已完成实测分析");
      if(explicit || ["reference","import","portrait-analysis"].includes(event)) preview(c);
      else show(c,false);
    } catch(e) {
      if(!same() || e.name==="AbortError")return;
      if(userTurn) {userTurn.status="failed";LumaChat.draw();}
      dropDraft();buttons(false,true);
      setAI("本机搭档暂不可用。"+e.message.slice(0,105),"连接待重试");
      LumaChat.signal("error");scheduleRender();
    } finally {
      if(epoch===seq){run=null;if($("chatCancel"))$("chatCancel").hidden=true;}
    }
  }
  function schedule(event,explicit=false,message="",userTurn=null) {
    if(!src())return;
    const proof=event==="export"?E.exportProof:null;
    const key=[E.book.id,E.book.revision,event,E.analysis.faces?.length,E.book.state.intent,proof?.format,proof?.width,proof?.meanRGBError].join("|");
    if(!explicit && (key===lastKey || (event==="portrait-analysis" && (run?.explicit || queued?.explicit))))return;
    lastKey=key;
    invalidate();
    if(E.quiet && !explicit){setAI("可随时主动请求方案。","已开启安静模式");return;}
    if(explicit && !userTurn && LumaChat.names[event]){
      message=LumaChat.names[event];
      userTurn=LumaChat.append("user",message,event,"",null,LumaChat.activeLocks());
    }
    const wait=explicit?20:Math.max(760,5000-(Date.now()-lastStart));
    queued={explicit,userTurn,event};
    lastAttempt={doc:E.book.id,event,message,userTurn};
    if(explicit) buttons(true);
    timer=setTimeout(()=>ask(event,explicit,message,userTurn),wait);
  }
  function submit(raw) {
    LumaChat.refresh();
    const text=(raw || "").trim().slice(0,700);
    if(!text)return false;
    if(!src()){note("先导入照片，再请搭档一起看。");return false;}
    const userTurn=LumaChat.append("user",text,"ask","",null,LumaChat.locksFor(text));
    if(!LumaChat.classify(text)) E.book.state.intent=text;
    dropDraft();scheduleRender();schedule("ask",true,text,userTurn);
    return true;
  }
  function retry() {
    if(lastAttempt?.doc!==E.book.id)return;
    const {event,message,userTurn}=lastAttempt;
    if(userTurn){userTurn.status="";LumaChat.draw();}
    schedule(event,true,message,userTurn);
  }
  const refreshConversation=()=>{LumaChat.refresh();};
  // A resting studio can invite a different look once per edit and at most twice
  // per open document. Never displace a draft, a person's typing or a live call.
  const inspiration=$("inspirationRate");
  const budgets=new WeakMap();
  let lastActivity=Date.now(), idleTimer;
  try {
    const stored=localStorage.getItem("lumalop-inspiration");
    if(["0","45","90"].includes(stored)) inspiration.value=stored;
  } catch {}
  function scheduleInspiration() {
    clearTimeout(idleTimer);
    const seconds=Number(inspiration.value);
    if(!seconds || document.hidden) return;
    const delay=Math.max(1000,Math.max(lastActivity,lastStart)+seconds*1000-Date.now());
    idleTimer=setTimeout(()=>{
      if(Date.now()-Math.max(lastActivity,lastStart)<seconds*1000) {scheduleInspiration();return;}
      const book=E.book, prior=book && budgets.get(book);
      if(src() && !E.quiet && !document.hidden && !document.querySelector("dialog[open]") && !E.draft && !run && !queued
         && !$("chatInput").value.trim() && document.activeElement!==$("chatInput")
         && prior?.revision!==book.revision && (prior?.count||0)<2) {
        budgets.set(book,{revision:book.revision,count:(prior?.count||0)+1});
        schedule("creative-idle");
      }
    },delay);
  }
  function activity() {lastActivity=Date.now();scheduleInspiration();}
  inspiration.onchange=()=>{
    try {localStorage.setItem("lumalop-inspiration",inspiration.value);} catch {}
    if(inspiration.value==="0" && (queued?.event==="creative-idle" || run?.event==="creative-idle")) {
      invalidate();setAI("已关闭空闲灵感，可继续手动编辑。","空闲灵感已关闭");
    }
    activity();
  };
  for(const event of ["pointerup","keydown","change","visibilitychange"]) document.addEventListener(event,activity,{passive:true});
  scheduleInspiration();
  LumaChat.bind();
  return {schedule,invalidate,invalidateTone,invalidateInspection,context,preview,submit,retry,cancel:stop,focusComposer:LumaChat.focus,refreshConversation};
})();
