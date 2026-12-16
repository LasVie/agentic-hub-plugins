"use strict";
const captions = {
  exposure: "曝光",
  brightness: "亮度",
  contrast: "对比度",
  highlights: "高光",
  shadows: "阴影",
  temperature: "色温",
  tint: "色调",
  saturation: "饱和度",
  vibrance: "自然饱和度",
  clarity: "清晰度",
  sharpness: "锐化",
  softness: "柔化",
  grain: "胶片颗粒",
  glow: "柔光",
  vignette: "暗角",
  curve: "明暗曲线",
  hue: "色相旋转",
  skinSmooth: "肌理平滑",
  toneEven: "匀净肤色",
  spotFade: "淡化局部泛红",
  underEye: "眼下柔提",
  faceFill: "面部补光",
  featureDetail: "眉眼与唇纹",
  hairDetail: "深色发丝层次",
  skinTone: "肤色冷暖",
  lip: "唇色",
  blush: "腮红",
  makeupShade: "妆色冷暖",
  makeupTexture: "唇纹与光泽保留",
  eye: "眼妆",
  reshape: "轮廓微调",
  backgroundTemp: "背景色温",
  sideLight: "侧光方向",
  gradeProtect: "参考调色保留肤色",
  styleIntensity: "风格强度",
};
const portraitControls = ["gradeProtect", "skinSmooth", "skinTone", "lip", "blush", "eye", "makeupShade", "makeupTexture"];
const retouchControls = ["faceFill", "toneEven", "underEye", "spotFade", "featureDetail", "hairDetail"];
const portraitRecipes = {
  "素颜日光": {faceFill:38,toneEven:45,underEye:34,spotFade:38,featureDetail:24,hairDetail:35},
  "清透裸粉": {faceFill:37,toneEven:38,underEye:27,featureDetail:34,blush:18,lip:30,makeupShade:-18,makeupTexture:84},
  "韩系柔雾": {faceFill:45,toneEven:48,underEye:33,featureDetail:25,blush:12,lip:23,makeupShade:18,makeupTexture:76},
};
const faceControls = new Set([...portraitControls, ...retouchControls, "reshape"]);
const positive = new Set([
  ...retouchControls,
  "gradeProtect",
  "sharpness",
  "grain",
  "glow",
  "vignette",
  "softness",
  "skinSmooth",
  "makeupTexture",
  "lip",
  "blush",
  "eye",
  "styleIntensity",
]);
function slider(label, value, low, high, step, input, change) {
  const id = D.uid(),
    out = el("output", { for: id }, String(value));
  const r = el("input", {
    id,
    type: "range",
    min: low,
    max: high,
    step,
    value,
    "aria-label": label,
  });
  const wrap = el("label", { class: "slider", for: id }, el("span", {}, label), out, r);
  function paintPosition(v) {
    wrap.style.setProperty("--range-position", ((v - low) / (high - low) * 100) + "%");
  }
  paintPosition(value);
  wrap.style.setProperty("--range-zero", ((Math.max(low, 0) - low) / (high - low) * 100) + "%");
  r.addEventListener("input", () => {
    const v = Number(r.value);
    out.value = v;
    paintPosition(v);
    input(v);
  });
  r.addEventListener("change", () => change?.(Number(r.value)));
  return wrap;
}
function readValue(k) {
  return E.book.state.params[k] ?? (k === "styleIntensity" ? 100 : 0);
}
function manualStart() {
  window.LumaAI.invalidate();
  dropDraft();
}
function knob(k) {
  const field = slider(
    captions[k],
    readValue(k),
    k === "exposure" ? -3 : positive.has(k) ? 0 : -100,
    k === "exposure" ? 3 : 100,
    k === "exposure" ? 0.05 : 1,
    (v) => {
      manualStart();
      E.book.state.params[k] = v;
      scheduleRender();
    },
    () => commit("调整" + captions[k], "manual-" + k, { keepControls: true }),
  );
  field.dataset.parameter = k;
  return field;
}
function group(name, ...parts) {
  return el("details", {}, el("summary", {}, name), ...parts);
}
function heading(icon, text) {
  return el("h3", {}, el("i", { "data-icon": icon }), text);
}
function select(list, value, action) {
  const n = el("select", { onchange: () => action(n.value) });
  for (const [key, label] of Object.entries(list))
    n.append(el("option", { value: key }, label));
  n.value = value;
  return n;
}
function line(label, node) {
  return el("label", { class: "select-row" }, el("span", {}, label), node);
}
function info(t) {
  return el("p", { class: "dialog-note" }, t);
}
function previewLook(params) {
  const a = src();
  if (!a) return "";
  const input = D.resized(a.img, 120),
    out = D.create(input.width, input.height);
  if (window.LumaEngine)
    LumaEngine.renderTo(out, input, params, {
      faces: E.analysis.faces || [],
      selectedFace: E.book.state.face,
      personMask: E.analysis.personMask,
    });
  else D.ctx(out).drawImage(input, 0, 0);
  return out.toDataURL("image/jpeg", 0.76);
}
function presets() {
  const wrap = el("div", { class: "looks" });
  for (const [name, op] of Object.entries(STYLES)) {
    const key =
      E.book.source + "|" + name + "|" + (E.analysis.faces?.length || 0);
    if (!E.previews.has(key)) E.previews.set(key, previewLook(op));
    const b = el(
      "button",
      {
        class: "look" + (E.book.state.look === name ? " selected" : ""),
        "aria-pressed": E.book.state.look === name,
        onclick: () => {
          const hadFocus = document.activeElement === b;
          const s = E.book.state;
          for (const k of Object.keys(STYLES[s.look] || {})) delete s.params[k];
          Object.assign(s.params, op);
          s.look = name;
          commit("应用风格 · " + name, "style");
          if (hadFocus) $("controls").querySelector(".look.selected")?.focus({preventScroll:true});
        },
      },
      el("img", { src: E.previews.get(key), alt: "" }),
      el("span", {}, name),
    );
    wrap.append(b);
  }
  return wrap;
}
function hsl() {
  let color = "red";
  const cs = {
    red: "红",
    orange: "橙",
    yellow: "黄",
    green: "绿",
    cyan: "青",
    blue: "蓝",
    purple: "紫",
    magenta: "品红",
  };
  const body = el("div"),
    pickr = select(cs, color, (value) => {
      color = value;
      update();
    });
  function update() {
    const p = E.book.state.params,
      vals = p.hsl?.[color] || {};
    body.replaceChildren();
    for (const [k, l] of [
      ["hue", "色相"],
      ["saturation", "饱和"],
      ["lightness", "明度"],
    ])
      body.append(
        slider(
          l,
          vals[k] || 0,
          -100,
          100,
          1,
          (v) => {
            manualStart();
            p.hsl ||= {};
            p.hsl[color] ||= {};
            p.hsl[color][k] = v;
            scheduleRender();
          },
          () =>
            commit("调整 " + cs[color] + " 色" + l, "manual-hsl", {
              keepControls: true,
            }),
        ),
      );
  }
  update();
  return group("HSL 分色", line("颜色范围", pickr), body);
}
function curves() {
  let channel = "master";
  const body = el("div"),
    names = { master: "明度", red: "红", green: "绿", blue: "蓝" };
  function update() {
    const p = E.book.state.params;
    const pts = p.curves?.[channel] || [
      [0, 0],
      [0.25, 0.25],
      [0.5, 0.5],
      [0.75, 0.75],
      [1, 1],
    ];
    const canvas = D.create(230, 65),
      c = D.ctx(canvas);
    c.fillStyle = "#f1ebf1";
    c.fillRect(0, 0, 230, 65);
    c.strokeStyle = "#866381";
    c.lineWidth = 2;
    c.beginPath();
    pts.forEach(([x, y], i) =>
      i ? c.lineTo(x * 230, (1 - y) * 65) : c.moveTo(x * 230, (1 - y) * 65),
    );
    c.stroke();
    canvas.style.width = "100%";
    body.replaceChildren(canvas);
    for (const [i, l] of [
      [1, "暗部"],
      [2, "中间调"],
      [3, "亮部"],
    ])
      body.append(
        slider(
          l,
          Math.round(pts[i][1] * 100),
          0,
          100,
          1,
          (v) => {
            manualStart();
            p.curves ||= {};
            p.curves[channel] ||= D.copy(pts);
            p.curves[channel][i][1] = v / 100;
            scheduleRender();
          },
          () => {
            commit("调整" + names[channel] + "曲线", "manual-curve", {
              keepControls: true,
            });
            update();
          },
        ),
      );
  }
  update();
  return group(
    "通道曲线",
    line(
      "通道",
      select(names, channel, (v) => {
        channel = v;
        update();
      }),
    ),
    body,
  );
}
function bool(label, checked, fn) {
  const c = el("input", { type: "checkbox" });
  c.checked = !!checked;
  c.onchange = () => fn(c.checked);
  return line(label, c);
}
function faceTools() {
  const s = E.book.state,
    faces = E.analysis.faces || [],
    out = [heading("face", "人像区域")];
  if (faces.length) {
    out.push(
      line(
        "编辑对象",
        select(
          Object.fromEntries(faces.map((_, i) => [i, "人物 " + (i + 1)])),
          s.face,
          (v) => {
            s.face = Number(v);
            const bb = faces[s.face]?.bbox;
            E.analysis.fields = bb ? D.measure(src().img, bb) : null;
            commit("选择人物", "portrait");
          },
        ),
      ),
      bool("保护当前人物的面部", s.protectFace, (v) => {
        s.protectFace = v;
        commit("调整面部保护", "mask");
      }),
    );
    if (faces.length > 1)
      out.push(
        bool("保护画面中的其他人物", s.protectOthers, (v) => {
          s.protectOthers = v;
          commit("调整其他人物保护", "mask");
        }),
      );
    const recipes = el("div",{class:"category-actions","aria-label":"人像配方"});
    for(const [name, values] of Object.entries(portraitRecipes)) {
      const apply = btn(name,()=>{
        manualStart();
        Object.assign(s.params,values);
        commit("人像配方 · "+name,"portrait-style");
      });
      apply.disabled=!!s.protectFace;
      apply.title=s.protectFace ? "面部已保护" : "应用局部配方，可逐项调整或撤销";
      recipes.append(apply);
    }
    out.push(recipes);
  } else
    out.push(
      info(
        E.analysis.method
          ? "未识别到可靠面部。可在「局部」中手绘选区。"
          : "正在本机识别人像区域…",
      ),
    );
  out.push(knob("faceFill"), knob("toneEven"));
  out.push(group("眼下、纹理与局部精修", knob("underEye"), knob("spotFade"), knob("featureDetail"), knob("hairDetail"),
    info("发丝仅取人物头部周围较暗的区域。局部泛红可微调；需要逐点处理时，在「局部」使用点修。")));
  out.push(...portraitControls.map(knob));
  const shape = group(
    "可选面部轮廓",
    info("仅针对所选人物。数值为零时保留原始几何形状。"),
    knob("reshape"),
  );
  out.push(shape);
  return out;
}
function brushTools() {
  const s = E.book.state;
  const buttons = el("div", { class: "tool-buttons" }),
    modes = {
      none: "移动/查看",
      protect: "保护笔",
      swatch: "锁定取样颜色",
      "erase-protect": "擦除保护",
      local: "调整笔",
      "erase-local": "擦除选区",
      heal: "点修瑕疵",
    };
  for (const [mode, name] of Object.entries(modes))
    buttons.append(
      btn(
        name,
        () => {
          E.brushMode = mode;
          E.showMask = mode !== "none";
          window.lumaControls();
          scheduleRender();
        },
        mode === E.brushMode ? "selected" : "",
      ),
    );
  const size = slider(
    "笔刷半径",
    Math.round(E.brush * 1000),
    3,
    180,
    1,
    (v) => (E.brush = v / 1000),
  );
  const local = (k) =>
    slider(
      "局部" + captions[k],
      s.localParams[k] || 0,
      k === "exposure" ? -3 : -100,
      k === "exposure" ? 3 : 100,
      k === "exposure" ? 0.05 : 1,
      (v) => {
        manualStart();
        s.localParams[k] = v;
        scheduleRender();
      },
      () =>
        commit("调整局部" + captions[k], "mask-" + k, { keepControls: true }),
    );
  return [
    heading("brush", "局部画笔与保护"),
    buttons,
    size,
    slider("笔刷羽化", E.feather ?? 0, 0, 100, 1, (v) => (E.feather = v)),
    slider("取色容差", E.tolerance || 32, 5, 76, 1, (v) => (E.tolerance = v)),
    bool("显示手绘区域", E.showMask, (v) => {
      E.showMask = v;
      scheduleRender();
    }),
    info("在照片上涂抹。保护区域保留原始色彩，可用于衣物、雀斑和背景。"),
    local("exposure"),
    local("saturation"),
    local("temperature"),
    btn("清除手绘区域", () => {
      s.strokes = [];
      s.heal = [];
      s.swatches = [];
      commit("清除手绘与点修", "mask");
    }),
  ];
}
function cropTools() {
  const s = E.book.state;
  return [
    heading("crop", "构图与输出"),
    line(
      "裁切比例",
      select(
        {
          original: "保持原比例",
          square: "1:1 方形",
          portrait: "4:5 人像",
          vertical: "9:16 竖屏",
          wide: "16:9 横幅",
        },
        s.crop,
        (v) => {
          s.crop = v;
          commit("裁切画幅", "crop");
        },
      ),
    ),
    el(
      "div",
      { class: "tool-buttons" },
      btn("左转 90°", () => {
        s.rotation = (s.rotation + 270) % 360;
        commit("左转照片", "crop");
      }),
      btn("右转 90°", () => {
        s.rotation = (s.rotation + 90) % 360;
        commit("右转照片", "crop");
      }),
    ),
    slider(
      "校正水平线",
      s.straighten,
      -20,
      20,
      0.25,
      (v) => {
        manualStart();
        s.straighten = v;
        scheduleRender();
      },
      () => commit("校正水平线", "crop", { keepControls: true }),
    ),
    btn("导出成片", exportDialog, "primary"),
  ];
}
const generationScopes = {
  subject: "整个人物 · 发丝、面部与衣物",
  face: "仅面部 · 柔和过渡",
  manual: "仅手绘保护区",
};
function generationMaskProblem(scope, state = E.book.state) {
  if (scope === "subject" && !E.book.library.get(state.genMatte) && !subjectAlpha(E.analysis.personMask))
    return "未获得可靠的人物分割。可等待本机分析，或改选仅面部、手绘保护区或关闭保护。";
  if (scope === "face" && !(state.genFaceRegions?.length || E.analysis.faces?.length))
    return "未识别到面部。可手绘保护区后切换范围，或明确关闭保护。";
  if (scope === "manual") {
    const mask = getRegionMask(96, 96);
    if (!mask || !D.ctx(mask).getImageData(0, 0, 96, 96).data.some((v, i) => i % 4 === 3 && v > 32))
      return "请先在局部工具中绘制保护区域，或明确关闭保护。";
  }
  return "";
}
async function captureSubjectMatte(book, state, raw) {
  if (state.genMatte && book.library.has(state.genMatte)) return state.genMatte;
  const mask = subjectAlpha(raw);
  if (!mask) return null;
  const asset = await D.asset(mask.toDataURL("image/png"), "原片人物分割蒙版");
  return book.put(asset);
}
function generationTools() {
  const s = E.book.state;
  const els = [
    heading("spark", "生成式编辑"),
    info(
      "选择参考风格生成或 FLUX 指令生成。生成结果作为独立图层，可继续调色或撤回。",
    ),
    btn("打开生成工作区", generationDialog, "primary"),
  ];
  if (s.gen) {
    const scope = select(generationScopes, s.genProtectionScope || "face", async (v) => {
      const problem = generationMaskProblem(v, s);
      if (problem) { note(problem); window.lumaControls(); return; }
      const book = E.book;
      try {
        const matte = v === "subject" ? await captureSubjectMatte(book, s, E.analysis.personMask) : s.genMatte;
        if (E.book !== book || E.book.state !== s) return;
        if (matte) s.genMatte = matte;
        if (v === "face" && !s.genFaceRegions)
          s.genFaceRegions = D.copy(E.analysis.faces || []);
        s.genProtectionScope = v;
        s.genProtectIdentity = true;
        commit("调整生成人物保护范围", "generation");
      } catch (error) { note(error.message); window.lumaControls(); }
    });
    els.push(
      bool("启用生成层人物保护", s.genProtectIdentity !== false, async (v) => {
        if (v) {
          const problem = generationMaskProblem(s.genProtectionScope || "face", s);
          if (problem) { note(problem); window.lumaControls(); return; }
          if (s.genProtectionScope === "subject" && !s.genMatte) {
            const book = E.book;
            try {
              const matte = await captureSubjectMatte(book, s, E.analysis.personMask);
              if (book !== E.book || s !== E.book.state) return;
              if (!matte) { note("未获得可保存的人物蒙版。"); window.lumaControls(); return; }
              s.genMatte = matte;
            } catch (error) { note(error.message); window.lumaControls(); return; }
          }
        }
        s.genProtectIdentity = v;
        commit("调整生成层面部保护", "generation");
      }),
      line("人物保护范围", scope),
      slider(
        "生成图层不透明度",
        s.genOpacity,
        0,
        100,
        1,
        (v) => {
          manualStart();
          s.genOpacity = v;
          scheduleRender();
        },
        () => commit("调整生成图层", "generation", { keepControls: true }),
      ),
      btn("移除生成图层", () => {
        s.gen = null;
        delete s.genMatte;
        delete s.genProtectionScope;
        commit("移除生成图层", "generation");
      }),
    );
  }
  return els;
}
const toolTabs = { 调色: "palette", 人像: "face", 局部: "brush", 构图: "crop", 生成: "spark" };

function parameterTab(key) {
  if (faceControls.has(key)) return "人像";
  return "调色";
}
function openParameter(key) {
  if (E.tab !== parameterTab(key)) selectToolTab(parameterTab(key));
  const field = Array.from($("controls").querySelectorAll("[data-parameter]"))
    .find(node => node.dataset.parameter === key);
  if (!field) return;
  const disclosure = field.closest("details");
  if (disclosure) disclosure.open = true;
  field.querySelector("input").focus({preventScroll:true});
  field.scrollIntoView({block:"nearest"});
}
function selectToolTab(name, focusTab = false) {
  E.tab = name;
  E.brushMode = "none";
  E.showMask = false;
  window.lumaControls();
  if (focusTab) $("tabs").querySelector("[aria-selected=true]")?.focus({preventScroll:true});
  scheduleRender();
}
function toolBox(kind, ...parts) {
  return el("section", {class:"tool-box", "data-box":kind}, ...parts);
}

let scopeInput = "preview", scopeTimer = 0;
function refreshScopes() {
  if (scopeTimer || !$("advancedScopes")?.open) return;
  scopeTimer = window.setTimeout(drawScopes,120);
}
function drawScopes() {
  scopeTimer = 0;
  const graph = $("channelParade");
  if (!graph || !src() || !graph.getClientRects().length) return;
  const names = {before:"原片",preview:"当前预览"};
  for (const button of $("advancedScopes").querySelectorAll("[data-scope]")) {
    button.setAttribute("aria-pressed",String(button.dataset.scope === scopeInput));
    const thumbnail = button.querySelector("canvas");
    if (thumbnail?.getClientRects().length) {
      const view = $(button.dataset.scope);
      const scale = Math.min(thumbnail.width/view.width, thumbnail.height/view.height);
      const g = D.ctx(thumbnail), w = view.width*scale, h = view.height*scale;
      g.clearRect(0,0,thumbnail.width,thumbnail.height);
      g.drawImage(view,(thumbnail.width-w)/2,(thumbnail.height-h)/2,w,h);
    }
  }
  const sample = D.resized($(scopeInput),128);
  const pixels = D.ctx(sample).getImageData(0,0,sample.width,sample.height).data;
  const width = 64, height = 52, span = width * height;
  const density = new Uint16Array(span * 3), sums = [0,0,0];
  let max = 1, samples = 0;
  for (let y=0;y<sample.height;y++) {
    for (let x=0;x<sample.width;x++) {
      const i=4*(y*sample.width+x);
      if (!pixels[i+3]) continue;
      const col=Math.floor(x*width/sample.width);
      for (let channel=0;channel<3;channel++) {
        const v=pixels[i+channel], row=Math.round((255-v)*(height-1)/255);
        max=Math.max(max,++density[span*channel+row*width+col]);
        sums[channel]+=v;
      }
      samples++;
    }
  }
  const g=D.ctx(graph), colors=["#ffb6b7","#a9ddc5","#b7c9ff"];
  g.clearRect(0,0,graph.width,graph.height);
  for (let channel=0;channel<3;channel++) {
    g.fillStyle=colors[channel];
    for (let at=0;at<span;at++) {
      const count=density[channel*span+at];
      if (!count) continue;
      g.globalAlpha=.16 + .84 * Math.sqrt(count/max);
      g.fillRect(channel*(width+2)+at%width,Math.floor(at/width),1,1);
    }
  }
  g.globalAlpha=1;
  const means=sums.map(n=>samples ? Math.round(n/samples) : "—");
  $("scopeReadout").textContent="R "+means[0]+" · G "+means[1]+" · B "+means[2];
  graph.setAttribute("aria-label",names[scopeInput]+"红绿蓝波形；三通道采样均值 "+means.join("、"));
}
function channelScopes() {
  const toggles=el("div",{class:"scope-inputs","aria-label":"波形图像来源"});
  for (const [key,name] of [["before","原片"],["preview","当前"]]) {
    const thumb=D.create(120,60);
    thumb.setAttribute("aria-hidden","true");
    toggles.append(el("button",{type:"button","data-scope":key,"aria-pressed":scopeInput===key,
      title:"查看"+name+"画面的红绿蓝通道",onclick:()=>{scopeInput=key;refreshScopes();}},thumb,el("span",{},name)));
  }
  const graph=D.create(196,52);
  graph.id="channelParade";
  graph.setAttribute("role","img");
  return el("div",{class:"channel-scopes"},
    el("div",{class:"scope-heading"},el("b",{},"RGB 波形"),toggles),
    el("div",{class:"scope-plot"},graph),
    el("div",{class:"scope-legend"},el("span",{},"通道均值"),el("output",{id:"scopeReadout"})));
}

// The register is derived from Book snapshots. It neither creates history
// records nor stores a second editable recipe on the project.
function syncInspector() {
  const register = $("editRegister"), a = src();
  if (!register || !a) return;
  const book = E.book, history = book.history;
  const focusId = register.contains(document.activeElement) ? document.activeElement.dataset.step : null;
  const current = history[book.at];
  const previous = history[book.at - 1];
  const changed = Object.entries(book.state.params)
    .filter(([key,v]) => captions[key] && Number.isFinite(v) && v !== (key === "styleIntensity" ? 100 : 0))
    .sort(([a],[b]) => {
      const aChanged = previous && previous.state.params[a] !== book.state.params[a];
      const bChanged = previous && previous.state.params[b] !== book.state.params[b];
      return Number(Boolean(bChanged)) - Number(Boolean(aChanged));
    });
  const heading = el("div", {class:"register-heading"},
    el("span", {class:"register-emblem","aria-hidden":"true"}, el("i"),el("b")),
    el("h3", {}, "编辑轨迹"),
    el("button", {type:"button","data-action":"versions",class:"register-all",title:"查看历史与已存版本"}, "历史与版本", el("i",{"data-icon":"right"})));
  const ingredients = el("div",{class:"recipe-params","aria-label":"当前已调整的参数"});
  for (const [key,value] of changed) {
    ingredients.append(el("button", {type:"button",title:"定位"+captions[key]+"调节杆",onclick:()=>openParameter(key)},
      captions[key],el("b",{},(value>0?"+":"")+value)));
  }
  const steps = el("div",{class:"register-steps","aria-label":"最近的编辑步骤"});
  const end = Math.min(history.length,book.at + 2);
  const start = Math.max(0, end - 3);
  for (let i = end - 1; i >= start; i--) {
    const item = history[i];
    const row = el("button", {type:"button", class:"register-step", "data-step":i,
      "aria-current":i === book.at ? "step" : null,
      title:(i === book.at ? "当前位置 · " : "回看 · ") + item.label,
      onclick:() => {
        if (book.at === i || E.book !== book) return;
        const hadFocus = document.activeElement === row;
        historyMove(i - book.at);
        if (hadFocus) $("editRegister")?.querySelector('[aria-current="step"]')?.focus({preventScroll:true});
      }},
      el("i",{class:"step-dot","aria-hidden":"true"}), el("span",{},item.label),
      el("small",{},i === book.at ? "当前" : i > book.at ? "可重做" : "回看"));
    steps.append(row);
  }
  const palette = el("div",{class:"negative-colors",role:"img","aria-label":"原片主要色样"});
  for (const color of a.metrics.palette || []) {
    const swatch = el("i",{title:color});
    swatch.style.backgroundColor=color;
    palette.append(swatch);
  }
  const negative = el("div",{class:"negative-strip"},
    el("img",{src:a.thumb,alt:""}),
    el("div",{class:"negative-label"}, el("strong",{},"原片色样"), el("small",{},a.img.naturalWidth+" × "+a.img.naturalHeight)),
    palette);
  register.replaceChildren(heading,negative);
  if (current && changed.length) register.append(ingredients);
  if (steps.childElementCount) register.append(steps);
  refreshScopes();
  paintIcons(register);
  if (focusId !== null) register.querySelector('[data-step="'+focusId+'"]')?.focus({preventScroll:true});
}
window.LumaInspector = {sync:syncInspector,refreshScopes};
new ResizeObserver(refreshScopes).observe($("controls"));

window.lumaControls = function () {
  const tabs = $("tabs"),
    tool = $("controls");
  const sameTab = tool.dataset.tab === E.tab && tool.dataset.book === E.book.id;
  const expanded = sameTab ? Array.from(tool.querySelectorAll("details[open]"), d => d.querySelector("summary")?.textContent) : [];
  const scroll = sameTab ? tool.scrollTop : 0;
  const focusTab = tabs.contains(document.activeElement);
  tabs.replaceChildren();
  const names = Object.keys(toolTabs);
  for (const name of names) {
    const b = el(
      "button",
      {
        type: "button",
        role: "tab",
        id: "tool-tab-" + toolTabs[name],
        "aria-controls":"controls",
        tabindex: E.tab === name ? "0" : "-1",
        "aria-selected": E.tab === name,
        class: E.tab === name ? "selected" : "",
        onclick: () => selectToolTab(name,true),
        onkeydown: e => {
          const index = names.indexOf(name);
          const target = {ArrowRight:(index+1)%names.length,ArrowLeft:(index+names.length-1)%names.length,
            Home:0,End:names.length-1}[e.key];
          if (target === undefined) return;
          e.preventDefault();
          selectToolTab(names[target],true);
        },
      },
      el("i",{"data-icon":toolTabs[name],"aria-hidden":"true"}),name,
    );
    tabs.append(b);
  }
  paintIcons(tabs);
  if (focusTab) tabs.querySelector("[aria-selected=true]")?.focus({preventScroll:true});
  tool.replaceChildren();
  tool.setAttribute("role","tabpanel");
  tool.setAttribute("aria-labelledby","tool-tab-"+toolTabs[E.tab]);
  tool.dataset.tab = E.tab;
  window.LumaChat?.refreshPrompts();
  tool.dataset.book = E.book.id;
  if (!src()) {
    tool.append(
      info("添加原片后可编辑。"),
      btn("导入照片", () => pick("sourceInput")),
    );
    return;
  }
  if (E.tab === "调色") {
    tool.append(
      toolBox("looks", heading("palette","风格试片"),presets(),knob("styleIntensity")),
      toolBox("tone", heading("sun","光线与色彩"),...["exposure","contrast","temperature","saturation"].map(knob)),
      toolBox("advanced",
        group("更多光色",...["brightness","highlights","shadows","tint","vibrance","backgroundTemp","sideLight","hue","curve"].map(knob)),
        hsl(),curves(),
        group("质感与氛围",...["sharpness","softness","clarity","glow","grain","vignette"].map(knob)))
    );
  } else {
    const build = {人像:faceTools,局部:brushTools,构图:cropTools,生成:generationTools}[E.tab];
    tool.append(toolBox(toolTabs[E.tab], ...build()));
  }
  const context = window.LumaCategory.build(E.tab);
  if (E.tab === "调色") tool.children[0].after(context);
  else tool.prepend(context);
  if (E.tab === "调色") {
    const scopes = group("高级摄影 · RGB 波形",channelScopes());
    scopes.id = "advancedScopes";
    scopes.ontoggle = refreshScopes;
    tool.querySelector('[data-box="advanced"]').append(scopes);
  }
  tool.append(el("section",{id:"editRegister",class:"edit-register","aria-label":"编辑轨迹与原片色样"}));
  syncInspector();
  for (const detail of tool.querySelectorAll("details"))
    detail.open = expanded.includes(detail.querySelector("summary")?.textContent);
  tool.scrollTop = scroll;
  paintIcons(tool);
};
let boardBook = null;
let boardExpanded = true;
function openBoard(id) {
  if (!src()) {note("先导入一张原片，即可搭配参考。");return;}
  const ref = E.book.state.refs.find(r=>r.id===id);
  if (ref) window.LumaLightTable.selectReference(ref.id);
  boardExpanded = true;
  refreshBoard();
  if (!document.activeElement?.closest("#refPanel")) {
    $("refPanel").scrollIntoView({block:"nearest",inline:"nearest"});
    $("referenceBoardButton").focus({preventScroll:true});
  }
}
function refreshBoard() {
  if (!E.book) return;
  if (boardBook !== E.book) { boardBook=E.book; boardExpanded=true; }
  const panel=$("refPanel"), box=$("refWorkspace"), toggle=$("referenceBoardButton");
  const refs=E.book.state.refs, ref=refs.find(r=>r.id===$("referenceChoice").value);
  const expanded=Boolean(ref && boardExpanded);
  box.hidden=!expanded;
  toggle.disabled=!refs.length;
  panel.querySelector('[data-action="sourceWithRefs"]').disabled=!refs.length;
  panel.classList.toggle("board-open",expanded);
  toggle.setAttribute("aria-expanded",String(expanded));
  const add=panel.querySelector('[data-action="addref"]');
  add.disabled=!src() || refs.length>=4;
  add.title=!src() ? "请先导入原片" : refs.length>=4 ? "已添加四张，可替换其中一张" : "添加一至四张参考照片";
  for (const [i,tile] of [...$("refs").querySelectorAll(".ref-tile")].entries())
    tile.setAttribute("aria-pressed",String(refs[i]?.id===ref?.id));
  const focus=box.contains(document.activeElement) ? document.activeElement.dataset.boardControl : null;
  box.replaceChildren();
  if (!expanded) return;
  const state=E.book.state, asset=E.book.library.get(ref.id), index=refs.indexOf(ref);
  const proofs=el("div",{class:"board-proofs","aria-label":"原片、选中参考与当前预览"});
  for (const [id,label] of [["before","原片"],["reference","参考"],["preview","当前"]]) {
    const picture=id==="reference" ? el("img",{src:asset.thumb,alt:asset.name}) :
      el("canvas",{id:"boardProof-"+id,width:108,height:66,"aria-label":label+"缩略图"});
    proofs.append(el("figure",{},picture,el("figcaption",{},label)));
  }
  const weight=slider("参考权重",ref.weight,0,100,1,v=>{ref.weight=v;},()=>commit("更新参考权重","reference"));
  const role=select(roles,ref.role,v=>{ref.role=v;commit("参考分工 · "+roles[v],"reference");measureRefRegions();});
  role.dataset.boardControl="role";
  weight.querySelector("input").dataset.boardControl="weight";
  function move(delta) {
    const position=state.refs.indexOf(ref), next=position+delta;
    if (position<0 || next<0 || next>=state.refs.length) return;
    state.refs.splice(position,1);
    state.refs.splice(next,0,ref);
    commit("调整参考优先级","reference");
  }
  const actions=el("div",{class:"board-actions"});
  function action(name,key,handler,disabled=false) {
    const button=btn(name,handler);
    button.dataset.boardControl=key;
    button.disabled=disabled;
    actions.append(button);
  }
  action("对照本张亮度","light",()=>LumaAI.schedule("insight-refmeter",true),!ref.weight);
  action("对照本张冷暖","color",()=>LumaAI.schedule("insight-refcolor",true),!ref.weight);
  action("预览融合方案","mix",()=>LumaAI.schedule("reference",true),!refs.some(r=>r.weight>0));
  action("前移","prior",()=>move(-1),index===0);
  action("后移","next",()=>move(1),index===refs.length-1);
  action("替换","replace",()=>pick("refInput",ref.id));
  action("移除","remove",()=>{state.refs=state.refs.filter(r=>r.id!==ref.id);commit("移除参考照片","reference");});
  box.append(proofs,el("div",{class:"board-fields"},line("参考分工",role),weight),actions);
  const active=refs.filter(r=>r.weight>0);
  const temperatures=active.map(r=>E.book.library.get(r.id).metrics.warm);
  if (temperatures.length>1 && Math.max(...temperatures)-Math.min(...temperatures)>18)
    box.title="参考的全图冷暖差异较大，可分别指定光线与色彩。";
  else box.removeAttribute("title");
  window.LumaLightTable?.refreshBoardProofs();
  if (focus) {
    const target=box.querySelector('[data-board-control="'+focus+'"]:not(:disabled)');
    (target || role).focus({preventScroll:true});
  }
}
let genRun = null;
async function generationDialog(direction) {
  if (!src()) return;
  const state = E.book.state,
    txt = el("textarea", {
      rows: 3,
      maxlength: 800,
      placeholder: "描述希望生成的质感、背景、光照与妆感",
    });
  txt.value =
    direction?.prompt || state.intent ||
    "以柔和窗光和细腻胶片质感调整画面，保留原有人物和构图。";
  let explicitEngine = Boolean(direction?.prompt);
  const tech = select(
    { fast: "快速 · 神经风格生成", flux: "精细 · FLUX 指令生成" },
    direction?.prompt ? "flux" : "fast",
    () => {explicitEngine=true;updateEngine();},
  );
  let engines = null;
  const style = select(
      {
        soft: "柔光",
        natural: "原生",
        cool: "清冷",
        film: "胶片",
        makeup: "淡妆",
      },
      direction?.style || "soft",
      () => {},
    ),
    seed = el("input", {
      type: "number",
      min: 0,
      max: 2147483647,
      value: Math.floor(Math.random() * 2147483647),
    });
  let strength = 0.55,
    guardFace = true;
  const scope = select(generationScopes, "subject", () => updateEngine());
  const status = info("正在检查本机生成引擎…"),
    run = btn("生成独立图层", start, "primary");
  run.disabled = true;
  const token = E.book.id;
  modal(
    "本机生成工作区",
    line("生成方式", tech),
    bool("保护原片面部轮廓与纹理", true, (v) => {
      guardFace = v;
      updateEngine();
    }),
    line("人物保护范围", scope),
    txt,
    line("风格方向", style),
    line("随机种子", seed),
    slider("生成强度", 55, 1, 100, 1, (v) => (strength = v / 100)),
    info(
      "将当前画面和参考图交给本机生成。生成层保留自身分辨率，原片与后续全尺寸编辑仍可单独使用。",
    ),
    status,
    el("div", { class: "dialog-buttons" }, run),
  );
  const watchVision = () => { if (run.isConnected) updateEngine(); };
  window.addEventListener("lumalop-vision", watchVision);
  $("dialog").addEventListener("close", () => window.removeEventListener("lumalop-vision", watchVision), { once: true });
  try {
    const q = await fetch("/api/generator/status");
    const x = await q.json();
    engines = x;
    if (!explicitEngine) tech.value = x.fluxAvailable && !x.fastAvailable ? "flux" : "fast";
    updateEngine();
  } catch {
    status.textContent = "无法连接到本机生成引擎。";
  }
  function updateEngine() {
    if (!engines) return;
    const fast = tech.value === "fast",
      ready = fast ? engines.fastAvailable : engines.fluxAvailable;
    txt.disabled = fast;
    style.disabled = fast;
    seed.disabled = fast;
    const enough = !fast || state.refs.some((r) => r.weight > 0);
    status.textContent = !ready
      ? "此引擎未就绪。请按使用说明安装本机组件。"
      : !enough
        ? "快速引擎需要至少一张有效参考照片。"
        : fast
          ? "神经网络从参考图提取风格并生成像素。文字和种子仅用于精细生成。"
          : "FLUX.2 Klein 已就绪 · 本机扩散，最多四步";
    scope.disabled = !guardFace;
    const problem = guardFace ? generationMaskProblem(scope.value, state) : "";
    if (problem) status.textContent = problem;
    run.disabled = !ready || !enough || !!problem || !!genRun;
  }
  async function start() {
    if (genRun) return;
    const prompt = txt.value.trim();
    if (!prompt && tech.value !== "fast") {
      status.textContent = "请输入生成指令。";
      return;
    }
    const s = E.book.state,
      editsAtStart = E.book.revision,
      startState = D.copy(s);
    const book = E.book, keepIdentity = guardFace, selectedScope = scope.value;
    const problem = keepIdentity ? generationMaskProblem(selectedScope, s) : "";
    if (problem) { status.textContent = problem; return; }
    const nativeMatte = E.analysis.personMask;
    const faceRegions = (E.analysis.faces || []).map((face) => ({
      bbox: { ...face.bbox },
      points: { faceContour: D.copy(face.points?.faceContour || []) },
    }));
    const neutral = D.resized(src().img, 768);
    // The generated sibling must remain in the source coordinate frame for masks, crop and rotation.
    const underlay = s.gen
      ? D.blend(
          neutral,
          E.book.library.get(s.gen)?.img,
          s.genOpacity,
          generatorProtect(
            neutral.width,
            neutral.height,
            getRegionMask(neutral.width, neutral.height),
          ),
        )
      : neutral;
    const genInput = D.create(underlay.width, underlay.height);
    LumaEngine.renderTo(genInput, underlay, s.params, {
      faces: E.analysis.faces || [],
      selectedFace: s.face,
      personMask: E.analysis.personMask,
      protectMask: getRegionMask(underlay.width, underlay.height),
      localMask: D.paint(s.strokes, "local", underlay.width, underlay.height),
      localParams: s.localParams,
      healSpots: s.heal,
    });
    const refs = s.refs
      .filter((r) => r.weight > 0)
      .map((r) =>
        D.resized(E.book.library.get(r.id).img, 512).toDataURL("image/png"),
      );
    run.disabled = true;
    genRun = { token, rev: editsAtStart };
    status.textContent = "本机生成中，可以关闭面板继续工作。";
    note("正在本机生成独立图层…");
    $("assistantCard").classList.add("busy");
    try {
      const matte = await captureSubjectMatte(book, startState, nativeMatte);
      if (E.book !== book) return;
      if (keepIdentity && selectedScope === "subject" && !matte)
        throw Error("人物分割不可用，请检查保护范围。");
      const res = await fetch("/api/generator/edit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          source: genInput.toDataURL("image/png"),
          references: refs,
          referenceWeights: s.refs
            .filter((r) => r.weight > 0)
            .map((r, i) => r.weight / (1 + i * 0.12)),
          engine: tech.value,
          prompt: prompt || "参考照片风格",
          seed: Number(seed.value),
          style: style.value,
          strength,
        }),
      });
      const x = await res.json();
      if (!res.ok || !x.image || !x.sha256)
        throw Error(x.error || "本机生成失败。");
      if (E.book.id !== token) {
        note("原片已更换，生成结果未应用。");
        return;
      }
      const variant = x.seedUsed ? "种子 " + x.seed : "参考风格融合";
      const a = await D.asset(x.image, "生成图层 · " + variant);
      a.receipt = {
        model: x.model,
        instructionConditioning: x.instructionConditioning,
        sha256: x.sha256,
        seedUsed: x.seedUsed === true,
        ...(x.seedUsed ? { seed: x.seed } : {}),
        ...(Number.isInteger(x.stepBudget) ? { stepBudget: x.stepBudget } : {}),
        ...(Number.isInteger(x.observedSteps) ? { observedSteps: x.observedSteps } : {}),
        referenceCount: x.referenceCount,
        width: x.width,
        height: x.height,
      };
      E.book.put(a);
      const next = D.copy(startState);
      next.gen = a.id;
      next.genOpacity = 100;
      next.genProtectIdentity = keepIdentity;
      next.genProtectionScope = selectedScope;
      if (matte) next.genMatte = matte;
      next.genFaceRegions = faceRegions;
      next.params = { styleIntensity: 100 };
      next.localParams = {};
      next.heal = [];
      next.generationReceipt = a.receipt;
      if (E.book.revision !== editsAtStart) {
        E.book.versions.push({
          id: D.uid(),
          name: "后台生成 · " + variant,
          state: next,
        });
        note("生成完成，已存入新版本，当前编辑保留。");
      } else {
        E.book.version("生成前 · " + E.book.history[E.book.at].label);
        E.book.state = next;
        commit("本机生成 · " + variant, "generation");
      }
      status.textContent =
        x.model +
        " · 已生成 " +
        x.width +
        " × " +
        x.height +
        " · " +
        x.elapsedSeconds +
        " 秒。";
      if ($("dialog").open && $("dialogTitle").textContent === "本机生成工作区")
        closeModal();
    } catch (err) {
      status.textContent = err.message;
      report(err);
    } finally {
      genRun = null;
      run.disabled = false;
      $("assistantCard").classList.remove("busy");
    }
  }
}
function shelf(key, value, write = false) {
  return new Promise((ok, fail) => {
    let req = indexedDB.open("lumalop-studio", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("shelf");
    req.onerror = () => fail(Error("本机项目存储不可用。"));
    req.onsuccess = () => {
      const db = req.result,
        tx = db.transaction("shelf", write ? "readwrite" : "readonly"),
        st = tx.objectStore("shelf"),
        op = write ? st.put(value, key) : st.get(key);
      tx.oncomplete = () => {
        const v = op.result;
        db.close();
        ok(v);
      };
      tx.onabort = tx.onerror = () => {
        db.close();
        fail(Error("本机保存失败，可导出项目副本。"));
      };
    };
  });
}
function saveProject() {
  if (!src()) return;
  let includeReferences = true;
  const book = E.book,
    name = src().name;
  modal(
    "保存可编辑项目",
    bool("在项目中保留参考照片副本", true, (v) => {
      includeReferences = v;
    }),
    info(
      "取消勾选后，存档会省略所有版本的参考照片和搭档对话。原片、已应用的参数、生成层和保护蒙版仍可恢复。",
    ),
    btn(
      "保存项目副本",
      async () => {
        if (book !== E.book) return;
        const data = book.serialize(includeReferences);
        const safe = name.replace(/[^\p{L}\p{N}_.-]/gu, "_");
        try {
          const blob = new Blob([JSON.stringify(data)], {
            type: "application/json",
          });
          download(blob, safe + ".lumalop");
          closeModal();
          const savingAt = messageNumber;
          await shelf("last", data, true);
          if (E.book !== book || messageNumber !== savingAt) return;
          note("已保存本机项目，并已请求下载副本。可在下载记录中确认文件。");
        } catch (err) {
          note(
            "请检查可用空间与下载记录。当前编辑仍保留。" + (err.message || ""),
          );
        }
      },
      "primary",
    ),
  );
}
async function openProjectDialog() {
  const latest = await shelf("last").catch(() => null);
  const parts = [
    btn("选择 .lumalop 项目文件", () => {
      closeModal();
      pick("projectInput");
    }),
  ];
  if (latest)
    parts.push(
      btn("继续上次保存的本机项目", async () => {
        try {
          const b = await D.Book.open(latest);
          closeModal();
          await installBook(b, "已恢复本机项目");
        } catch (e) {
          report(e);
        }
      }),
    );
  parts.push(
    btn("新建空白工作台", () => {
      closeModal();
      installBook(new D.Book(), "新建空白工作台");
    }),
  );
  modal("打开项目", el("div", { class: "version-list" }, ...parts));
}
async function saveLook() {
  const s = E.book.state;
  const refs = s.refs.map((r) => {
    const a = E.book.library.get(r.id);
    return {
      role: r.role,
      weight: r.weight,
      name: a.name,
      data: D.resized(a.img, 600).toDataURL("image/jpeg", 0.9),
    };
  });
  await shelf(
    "look",
    {
      params: D.copy(s.params),
      luma: src().metrics.luma,
      look: s.look,
      refs,
      intent: s.intent,
    },
    true,
  );
  note("已保存风格与参考分工，可在其他照片中重新适配。");
}
async function applyLook() {
  const preset = await shelf("look");
  if (!preset) throw Error("尚未保存可复用的风格。");
  const book = E.book,
    s = book.state;
  const refs = [];
  for (const r of preset.refs) {
    const a = await D.asset(r.data, r.name);
    refs.push({ role: r.role, weight: r.weight, id: book.put(a) });
  }
  if (book !== E.book) return;
  s.refs = refs;
  s.params = D.copy(preset.params);
  // Carry the aesthetic but meter the receiving photograph independently.
  const luma = src().metrics.luma;
  if (Number.isFinite(preset.luma) && luma > 0)
    s.params.exposure = +D.cap(
      (s.params.exposure || 0) +
        Math.log2((preset.luma + 20) / (luma + 20)) * 0.65,
      -2.5,
      2.5,
    ).toFixed(2);
  s.look = preset.look;
  s.intent = preset.intent;
  commit("复用风格并重新适配", "reference");
  measureRefRegions();
  closeModal();
}
function versions() {
  if (!src()) return note("请先导入照片。");
  const b = E.book,
    wrap = el("div", { class: "version-list" });
  b.versions
    .slice()
    .reverse()
    .forEach((v) =>
      wrap.append(
        btn(
          v.name,
          () => {
            E.comparedMetrics = D.measure(rawRender(190, false).edited);
            b.state = D.copy(v.state);
            closeModal();
            commit("恢复版本 · " + v.name, "version");
          },
          "row-button",
        ),
      ),
    );
  for (let i = b.history.length - 1; i >= 0; i--) {
    const item = b.history[i];
    wrap.append(
      btn(
        (i === b.at ? "● " : "") + item.label,
        () => {
          E.comparedMetrics = D.measure(rawRender(190, false).edited);
          b.jump(i);
          dropDraft();
          refreshMenus();
          scheduleRender();
          closeModal();
          LumaAI.schedule("version");
        },
        "row-button",
      ),
    );
  }
  const inp = el("input", {
    type: "text",
    maxlength: 60,
    placeholder: "输入版本名称",
  });
  modal(
    "历史与版本",
    line("保存版本", inp),
    el(
      "div",
      { class: "tool-buttons" },
      btn("保存当前版本", () => {
        b.version(inp.value.trim() || "版本 " + (b.versions.length + 1));
        versions();
      }),
      btn("记住此风格", () => saveLook().catch(report)),
      btn("套用已存风格", () => applyLook().catch(report)),
      btn("重置全部调整", () => {
        const refs = b.state.refs;
        b.state = D.initial();
        b.state.refs = refs;
        closeModal();
        commit("重置全部调整", "history");
      }),
    ),
    heading("clock", "编辑记录"),
    wrap,
  );
}
async function exportDialog() {
  if (!src()) return;
  const format = select({ jpeg: "JPEG", png: "PNG" }, "jpeg", rebuild),
    quality = select(
      { 0.98: "最高 · 98%", 0.92: "高 · 92%", 0.8: "标准 · 80%" },
      "0.98",
      rebuild,
    );
  const edge = select({ original: "保留编辑画幅尺寸", long1440: "长边最多 1440 像素", long1080: "长边最多 1080 像素" }, "original", rebuild);
  const proofs = el("div", {class:"export-samples"});
  const comparison = el("details", {class:"export-proof"}, el("summary", {}, "查看编码前后的小图对照"), proofs);
  const image = el("img", {
      class: "dialog-image export-preview",
      alt: "导出照片的实际编码预览",
    }),
    status = info("准备全尺寸图像…"),
    button = btn(
      "保存图像",
      () => {
        if (!ready) return;
        download(
          ready,
          src().name.replace(/[./\\]/g, "_") +
            "-绒光." +
            (format.value === "png" ? "png" : "jpg"),
        );
        note(
          "已请求下载 " +
            dims +
            " · " +
            format.value.toUpperCase() +
            "。可在下载记录中确认。",
        );
        closeModal();
      },
      "primary",
    );
  button.disabled = true;
  let ready = null,
    seq = 0,
    url = null,
    dims = "";
  const snapshot = rawRender(
    Math.max(src().img.naturalWidth, src().img.naturalHeight),
    true,
  ).edited;
  modal(
    "导出成片",
    image,
    line("文件格式", format),
    line("JPEG 品质", quality),
    line("输出尺寸", edge),
    status, comparison,
    el("div", { class: "dialog-buttons" }, button),
  );
  $("dialog").addEventListener(
    "close",
    () => {
      seq++;
      if (url) URL.revokeObjectURL(url);
    },
    { once: true },
  );
  function rebuild() {
    const q = ++seq;
    button.disabled = true;
    quality.disabled = format.value === "png";
    const output = edge.value === "original" ? snapshot : D.resized(snapshot, edge.value === "long1440" ? 1440 : 1080);
    ready = null;
    proofs.replaceChildren();
    status.textContent = "正在编码成片…";
    const documentId = E.book.id, revision = E.book.revision;
    output.toBlob(
      async (blob) => {
        if (q !== seq) return;
        if (!blob) {
          status.textContent = "图像编码失败。可降低导出尺寸或释放内存后重试。";
          return;
        }
        ready = blob;
        if (url) URL.revokeObjectURL(url);
        url = URL.createObjectURL(blob);
        image.src = url;
        dims = output.width + " × " + output.height;
        status.textContent =
          dims +
          " 像素 · " +
          Math.round(blob.size / 1024) +
          " KiB · sRGB · 已移除定位信息";
        button.disabled = false;
        // Check the exact bytes supplied to the download. Use equally scaled samples
        // of the output canvas and its decode so resize differences do not count.
        try {
          const saved = await D.loadImg(url);
          if (q !== seq || E.book.id !== documentId) return;
          const originalSample = D.resized(output, 160), savedSample = D.resized(saved, 160);
          const pixels = c => D.ctx(c).getImageData(0, 0, c.width, c.height).data;
          const before = pixels(originalSample), after = pixels(savedSample);
          let delta = 0;
          for (let i = 0; i < before.length; i += 4) {
            for (let c = 0; c < 3; c++) delta += Math.abs(before[i+c] - after[i+c]);
          }
          const meanRGBError = Number((delta / (3 * before.length / 4)).toFixed(3));
          for (const [sample, label] of [[originalSample, "编码前"], [savedSample, "待保存文件"]]) {
            proofs.append(el("figure", {}, sample, el("figcaption", {}, label)));
          }
          proofs.append(info("160 像素长边内的小图采样 · 每通道平均差 " + meanRGBError + " / 255。仅比较本机文件。"));
          E.exportProof = {doc:documentId, revision, width:output.width, height:output.height,
            format:blob.type, meanRGBError, edge:Math.max(savedSample.width,savedSample.height)};
          LumaAI.schedule("export");
        } catch {
          if (q === seq) proofs.replaceChildren(info("本次编码小样无法测量，可直接查看或保存成片。"));
        }
      },
      "image/" + format.value,
      Number(quality.value),
    );
  }
  rebuild();
}
async function preferences() {
  const quiet = bool("安静模式 · 仅应请求调用搭档", E.quiet, (v) => {
    E.quiet = v;
    localStorage.setItem("lumalop-quiet", String(v));
    LumaAI.invalidate();
    if (v) setAI("可随时主动请求方案。", "安静模式");
    else LumaAI.schedule("resume");
  });
  const motion = bool("减少动态效果", E.reduce, (v) => {
    E.reduce = v;
    localStorage.setItem("lumalop-motion", String(v));
    document.body.classList.toggle("quiet-motion", v);
  });
  const side = slider(
    "编辑面板宽度",
    Math.round($("inspector").clientWidth || 320),
    260,
    460,
    1,
    (v) => document.documentElement.style.setProperty("--side-width", v + "px"),
  );
  const route = el(
    "div",
    {},
    info("正在检查此 WorkSwarm 项目可用的本机角色路由…"),
  );
  modal(
    "工作台偏好",
    quiet,
    motion,
    side,
    route,
    info(
      "照片、参考和生成像素均在本机处理。搭档接收当前画面的测量值、参考分工和你的指令。",
    ),
    info(
      "示例摄影：RDNE Stock project、Eddie O.、eberhard grossgasteiger。绒光兔与应用图标为本应用原创。",
    ),
  );
  async function inspect() {
    try {
      const res = await fetch("/api/ai/routes");
      const data = await res.json();
      if (!res.ok) throw Error(data.error || "请从 WorkSwarm 项目内打开。");
      const routes = data.routes || [];
      if (!routes.length) {
        route.replaceChildren(
          info("此项目尚无兼容的本机角色模型。"),
          btn("重新检查", inspect),
        );
        return;
      }
      const chooser = select(
        Object.fromEntries(routes.map((r) => [r.id, r.label])),
        routes.find((r) => r.label === "LumaLop Local")?.id || routes[0].id,
        () => {},
      );
      route.replaceChildren(
        line("本机角色模型", chooser),
        btn("使用此路由", async () => {
          try {
            const res = await fetch("/api/ai/route", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ id: chooser.value }),
            });
            const result = await res.json();
            if (!res.ok || !result.selected)
              throw Error(result.error || "选择失败");
            closeModal();
            LumaAI.schedule("resume", true);
          } catch (err) {
            report(err);
          }
        }),
      );
    } catch (err) {
      route.replaceChildren(info(err.message), btn("重新检查", inspect));
    }
  }
  await inspect();
}
const actions = {
  import: () => pick("sourceInput"),
  sourceWithRefs: () => pick("sourceWithRefsInput"),
  openproject: openProjectDialog,
  save: saveProject,
  export: exportDialog,
  undo: () => historyMove(-1),
  redo: () => historyMove(1),
  demo,
  ask: () => LumaAI.focusComposer(),
  auto: () => {
    if (src()) LumaAI.schedule("auto", true);
    else note("请先导入照片。");
  },
  addref: () => {
    E.activeRef = null;
    pick("refInput");
  },
  compare: () => {
    E.compare = !E.compare;
    $("split").value = "50";
    splitView();
    LumaAI.schedule("compare");
  },
  fit: () => {
    E.zoom = !E.zoom;
    E.panX = E.panY = 0;
    $("zoom").querySelector("span").textContent = E.zoom ? "放大" : "适应";
    scheduleRender();
  },
  referenceboard: () => {boardExpanded=!boardExpanded;refreshBoard();},
  versions,
  prefs: preferences,
  togglepanel: () => {
    if (matchMedia("(max-width:740px)").matches)
      document.body.classList.toggle("panel-open");
    else document.body.classList.toggle("collapsed");
  },
};
document.addEventListener("click", (e) => {
  const action = e.target.closest("[data-action]")?.dataset.action;
  if (action && actions[action])
    Promise.resolve()
      .then(() => actions[action]())
      .catch(report);
});
