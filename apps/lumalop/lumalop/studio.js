"use strict";
const D = window.LumaDoc,
  $ = (id) => document.getElementById(id);
function el(tag, attrs = {}, ...children) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") n.className = v;
    else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else if (v !== null) n.setAttribute(k, String(v));
  }
  n.append(...children.filter((x) => x != null));
  return n;
}
function btn(label, fn, cls = "secondary") {
  return el("button", { type: "button", class: cls, onclick: fn }, label);
}
let messageNumber = 0;
function note(t) {
  messageNumber++;
  $("eventText").textContent = t;
}
function report(err) {
  note(err?.message || String(err));
}
function modal(title, ...parts) {
  $("dialogTitle").textContent = title;
  $("dialogBody").replaceChildren(...parts);
  if (!$("dialog").open) $("dialog").showModal();
  paintIcons($("dialog"));
}
function closeModal() {
  $("dialog").close();
}
function download(blob, name) {
  if (!blob) throw Error("生成文件失败，工作区已保留。");
  const url = URL.createObjectURL(blob),
    a = el("a", { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
const STYLES = {
  自然原生: { contrast: 3, vibrance: 4, highlights: -8, skinSmooth: 3,
    faceFill: 24, toneEven: 32, featureDetail: 22 },
  清冷蓝调: {
    temperature: -13,
    backgroundTemp: -18,
    shadows: 8,
    saturation: -6,
    gradeProtect: 48, underEye: 20, hairDetail: 27,
  },
  奶油柔光: {
    exposure: 0.13,
    contrast: -11,
    temperature: 9,
    glow: 16,
    highlights: -14,
    gradeProtect: 23, faceFill: 34, toneEven: 44,
  },
  胶片午后: {
    temperature: 10,
    grain: 21,
    curve: 11,
    saturation: -7,
    shadows: 6,
    gradeProtect: 30, featureDetail: 32, hairDetail: 30,
  },
  韩系淡妆: { blush: 18, lip: 21, eye: 8, skinSmooth: 7, brightness: 4,
    faceFill: 32, toneEven: 38, underEye: 28, featureDetail: 27, hairDetail: 22, makeupTexture:76 },
  "CCD 直闪": { contrast: 17, sharpness: 9, grain: 14, highlights: 12 },
};
const E = {
  book: new D.Book(),
  tab: "调色",
  analysis: { faces: [] },
  draft: null,
  draw: null,
  brush: 0.045,
  brushMode: "none",
  showMask: false,
  zoom: false,
  compare: false,
  loadId: 0,
  paintFrame: 0,
  scheduled: null,
  previews: new Map(),
  activeRef: null,
  quiet: false,
  reduce: false,
};
let sourceRequest = 0;
function animateMoment(kind) {
  const card = $("assistantCard");
  card.dataset.moment = kind;
  clearTimeout(E.momentTimer);
  E.momentTimer = setTimeout(() => delete card.dataset.moment, 850);
}
const src = () => E.book.library.get(E.book.source);
function traceAnalysis(active) {
  const trace = $("analysisTrace");
  trace.toggleAttribute("hidden", true);
  if (
    !active ||
    E.zoom ||
    E.reduce ||
    matchMedia("(prefers-reduced-motion: reduce)").matches
  )
    return;
  const from = document.querySelector("#refPanel .ref-tile") || $("refPanel");
  const canvas = $("stage").getBoundingClientRect();
  const panel = $("assistantCard").getBoundingClientRect();
  const ref = from.getBoundingClientRect();
  if (
    !ref.width ||
    !panel.width ||
    !canvas.width ||
    innerWidth < 850 ||
    panel.left < canvas.right
  )
    return;
  const sx = Math.min(ref.left + ref.width * 0.7, canvas.right - 26),
    sy = ref.top + 2;
  const tx = panel.left + 15,
    ty = panel.top + 23,
    rail = canvas.right + 5;
  const belly = Math.min(sy - 6, canvas.bottom + 15);
  const route =
    "M" +
    sx +
    " " +
    sy +
    " Q" +
    sx +
    " " +
    belly +
    " " +
    (sx + 16) +
    " " +
    belly +
    " H" +
    (rail - 10) +
    " Q" +
    rail +
    " " +
    belly +
    " " +
    rail +
    " " +
    (belly - 12) +
    " V" +
    (ty + 12) +
    " Q" +
    rail +
    " " +
    ty +
    " " +
    (rail + 12) +
    " " +
    ty +
    " H" +
    tx;
  $("analysisTrack").setAttribute("d", route);
  $("analysisPulse").setAttribute("d", route);
  trace.removeAttribute("hidden");
}
function setAI(text, state = "本机图像分析", busy = false) {
  $("aiMsg").textContent = text;
  $("mobileInsight").textContent = "绒光搭档 · " + text;
  $("refPanel").classList.toggle("active-flow", busy);
  $("aiStatus").textContent = state;
  $("assistantCard").classList.toggle("busy", busy);
  $("stage").classList.toggle("scanning", busy);
  traceAnalysis(busy);
}
function refreshMenus() {
  if (window.lumaControls) window.lumaControls();
  drawRefs();
  $("undo").disabled = E.book.at <= 0;
  $("redo").disabled = E.book.at >= E.book.history.length - 1;
}
function commit(label, event = "manual", options = {}) {
  E.book.push(label);
  animateMoment(event === "accepted" ? "accept" : "edit");
  dropDraft();
  scheduleRender();
  if (!options.keepControls) refreshMenus();
  else {
    $("undo").disabled = E.book.at <= 0;
    $("redo").disabled = true;
    window.LumaInspector?.sync();
  }
  note(label);
  if (event) window.LumaAI?.schedule(event);
}
function dropDraft() {
  E.draft = null;
  $("aiProposal").replaceChildren();
}
const scopeMasks = new Map();
function protectSwatch(source, swatch) {
  const key =
    source.id + "|" + swatch.x + "|" + swatch.y + "|" + swatch.tolerance;
  if (scopeMasks.has(key)) return scopeMasks.get(key);
  const c = D.resized(source.img, 420),
    w = c.width,
    h = c.height,
    g = D.ctx(c),
    p = g.getImageData(0, 0, w, h).data,
    mask = D.create(w, h),
    m = D.ctx(mask),
    pixels = m.createImageData(w, h);
  const seed =
      Math.floor(D.cap(swatch.y * h, 0, h - 1)) * w +
      Math.floor(D.cap(swatch.x * w, 0, w - 1)),
    at = seed * 4,
    seen = new Uint8Array(w * h),
    queue = [seed];
  seen[seed] = 1;
  const tol = swatch.tolerance || 33;
  for (let n = 0; n < queue.length; n++) {
    const i = queue[n],
      j = i * 4,
      r = p[j] - p[at],
      gr = p[j + 1] - p[at + 1],
      b = p[j + 2] - p[at + 2];
    if (0.25 * r * r + 0.55 * gr * gr + 0.2 * b * b > tol * tol) continue;
    pixels.data.fill(255, j, j + 4);
    const adj = [];
    if (i % w) adj.push(i - 1);
    if (i % w < w - 1) adj.push(i + 1);
    if (i >= w) adj.push(i - w);
    if (i + w < w * h) adj.push(i + w);
    for (const k of adj)
      if (!seen[k]) {
        seen[k] = 1;
        queue.push(k);
      }
  }
  m.putImageData(pixels, 0, 0);
  if (scopeMasks.size > 30) scopeMasks.clear();
  scopeMasks.set(key, mask);
  return mask;
}
function getRegionMask(w, h, s = E.book.state) {
  let p = D.paint(s.strokes, "protect", w, h);
  for (const swatch of s.swatches || []) {
    p = p || D.create(w, h);
    D.ctx(p).drawImage(protectSwatch(src(), swatch), 0, 0, w, h);
  }
  if (s.protectFace && E.analysis.faces?.length && window.LumaEngine) {
    p = p || D.create(w, h);
    const g = D.ctx(p);
    for (const [index, face] of E.analysis.faces.entries()) {
      if (index === s.face || s.protectOthers)
        g.drawImage(LumaEngine.regionMask(face, "face", w, h), 0, 0);
    }
  }
  if (s.protectOthers && !s.protectFace && window.LumaEngine) {
    p = p || D.create(w, h);
    const g = D.ctx(p);
    for (const [index, face] of (E.analysis.faces || []).entries())
      if (index !== s.face)
        g.drawImage(LumaEngine.regionMask(face, "face", w, h), 0, 0);
  }
  return p;
}
const subjectAlphaCache = new WeakMap();
function subjectAlpha(raw) {
  if (!raw) return null;
  if (subjectAlphaCache.has(raw)) return subjectAlphaCache.get(raw);
  // Native Vision emits opaque grayscale probabilities. The layer compositor
  // expects coverage in alpha, including hair and soft clothing edges.
  const mask = D.resized(raw, 640), ctx = D.ctx(mask);
  const data = ctx.getImageData(0, 0, mask.width, mask.height);
  let core = 0;
  for (let i = 0; i < data.data.length; i += 4) {
    const probability = data.data[i] / 255;
    const t = D.cap((probability - 0.04) / 0.88, 0, 1);
    data.data[i+3] = Math.round(255 * t * t * (3 - 2*t));
    data.data[i] = data.data[i+1] = data.data[i+2] = 255;
    if (probability > 0.8) core++;
  }
  ctx.putImageData(data, 0, 0);
  const result = core >= Math.max(16, mask.width*mask.height*0.0008) ? mask : null;
  subjectAlphaCache.set(raw, result);
  return result;
}
function generatorProtect(w, h, baseMask, settings = E.book.state) {
  if (settings.genProtectIdentity === false || !window.LumaEngine)
    return baseMask;
  const scope = settings.genProtectionScope;
  if (scope === "manual") return baseMask;
  const out = D.create(w, h),
    ctx = D.ctx(out);
  if (baseMask) ctx.drawImage(baseMask, 0, 0, w, h);
  if (scope === "subject") {
    const mask = E.book.library.get(settings.genMatte)?.img || subjectAlpha(E.analysis.personMask);
    if (mask) ctx.drawImage(mask, 0, 0, w, h);
    else {
      // Preserve the source if a generated version temporarily lacks its matte.
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, w, h);
    }
    return out;
  }
  const faces = settings.genFaceRegions ?? E.analysis.faces ?? [];
  for (const face of faces) {
    if (scope === "face") ctx.filter = "blur(" + Math.max(1, face.bbox.w*w*0.09).toFixed(2) + "px)";
    ctx.drawImage(LumaEngine.regionMask(face, "face", w, h), 0, 0);
  }
  return out;
}
function rawRender(limit = 1000, withDraft = true, s = E.book.state) {
  const source = src();
  if (!source) return null;
  const base = D.resized(source.img, limit),
    w = base.width,
    h = base.height;
  const protect = getRegionMask(w, h, s),
    local = D.paint(s.strokes, "local", w, h);
  const bg = s.gen && E.book.library.get(s.gen);
  const merged = D.blend(
    base,
    bg?.img,
    s.genOpacity,
    bg ? generatorProtect(w, h, protect, s) : protect,
  );
  const out = D.create(w, h),
    params = Object.assign({}, s.params, withDraft ? E.draft?.edits : null);
  if (window.LumaEngine)
    LumaEngine.renderTo(out, merged, params, {
      faces: E.analysis.faces || [],
      selectedFace: s.face,
      personMask: E.analysis.personMask,
      protectMask: protect,
      localMask: local,
      nativeSize: [source.img.naturalWidth, source.img.naturalHeight],
      localParams: s.localParams,
      healSpots: s.heal,
    });
  else D.ctx(out).drawImage(merged, 0, 0);
  const view = withDraft && E.draft?.framing ? { ...s, crop: E.draft.framing } : s;
  return { edited: D.frame(out, view), orig: D.frame(base, view), view, w, h };
}
function fit() {
  const sheet = $("sheet"),
    stage = $("stage"),
    c = $("preview");
  if (!c.width || !c.height || !src()) return;
  // 100% maps a source pixel to a display pixel, including on Retina screens.
  const scale = E.zoom
    ? 1 / (window.devicePixelRatio || 1)
    : Math.min(stage.clientWidth / c.width, stage.clientHeight / c.height);
  const width = c.width * scale,
    height = c.height * scale;
  sheet.style.width = width + "px";
  sheet.style.height = height + "px";
  sheet.style.minWidth = E.zoom ? width + "px" : "";
  sheet.style.minHeight = E.zoom ? height + "px" : "";
  sheet.style.maxWidth = E.zoom ? "none" : "";
  sheet.style.maxHeight = E.zoom ? "none" : "";
  sheet.style.flex = "0 0 auto";
  const maxX = Math.max(0, (width - stage.clientWidth) / 2);
  const maxY = Math.max(0, (height - stage.clientHeight) / 2);
  E.panX = D.cap(E.panX, -maxX, maxX);
  E.panY = D.cap(E.panY, -maxY, maxY);
  sheet.style.transform = E.zoom ? `translate(${E.panX}px,${E.panY}px)` : "";
  window.LumaNotes?.layout();
  const zoom = $("zoom");
  zoom.querySelector("span").textContent = E.zoom ? "100%" : "适应";
  zoom.setAttribute("aria-pressed", String(E.zoom));
  zoom.title = E.zoom
    ? "100% 像素细节 · 拖动或用方向键平移；点按恢复适应"
    : "查看 100% 像素细节";
}
function putCanvas(dst, c) {
  if (dst.width !== c.width || dst.height !== c.height) {
    dst.width = c.width;
    dst.height = c.height;
  }
  D.ctx(dst).drawImage(c, 0, 0);
}
function render() {
  E.paintFrame = 0;
  const a = src();
  $("sheet").hidden = !a;
  $("stageEmpty").hidden = !!a;
  if (!a) {
    window.LumaNotes?.read(null);
    window.LumaAtelier?.refreshDetail();
    window.LumaInsights?.refresh();
    return;
  }
  try {
    const size = E.zoom
      ? Math.max(a.img.naturalWidth, a.img.naturalHeight)
      : Math.min(1600, Math.max(540, Math.round($("stage").clientWidth)));
    const data = rawRender(size);
    putCanvas($("preview"), data.edited);
    putCanvas($("before"), data.orig);
    window.LumaNotes?.read(data);
    window.LumaQuality?.refresh();
    window.LumaLightTable?.refreshReadout();
    window.LumaInspector?.refreshScopes();
    const ov = $("overlay");
    ov.width = data.edited.width;
    ov.height = data.edited.height;
    const s = E.book.state;
    if (E.showMask || E.brushMode !== "none") {
      const overlay = D.create(data.w, data.h),
        g = D.ctx(overlay);
      for (const [kind, color] of [
        ["protect", "#ad82c1"],
        ["local", "#e4a770"],
      ]) {
        const mask =
          kind === "protect"
            ? getRegionMask(data.w, data.h)
            : D.paint(s.strokes, kind, data.w, data.h);
        if (!mask) continue;
        const t = D.create(data.w, data.h),
          ct = D.ctx(t);
        ct.drawImage(mask, 0, 0);
        ct.globalCompositeOperation = "source-in";
        ct.fillStyle = color;
        ct.fillRect(0, 0, t.width, t.height);
        g.globalAlpha = 0.4;
        g.drawImage(t, 0, 0);
      }
      D.ctx(ov).drawImage(D.frame(overlay, data.view), 0, 0);
    }
    if (
      E.draft &&
      E.analysis.faces?.[s.face] &&
      /face|skin|lip|eye/i.test(E.draft.region || "") &&
      !s.rotation &&
      data.view.crop === "original" &&
      !s.straighten
    ) {
      const bb = E.analysis.faces[s.face].bbox,
        g = D.ctx(ov);
      g.strokeStyle = "#faf2eb";
      g.lineWidth = 2;
      g.setLineDash([6, 6]);
      g.strokeRect(
        bb.x * ov.width,
        bb.y * ov.height,
        bb.w * ov.width,
        bb.h * ov.height,
      );
    }
    $("stage").classList.toggle("painting", E.brushMode !== "none");
    $("projectTitle").textContent = a.name;
    $("fileName").textContent = a.name;
    $("dim").textContent =
      a.img.naturalWidth + " × " + a.img.naturalHeight + " · sRGB";
    $("viewStatus").textContent = E.draft
      ? "搭档方案预览"
      : E.compare
        ? "前后对比"
        : s.gen
          ? "生成版本 · 可继续精修"
          : "成片预览";
    fit();
    splitView();
    window.LumaAtelier?.refreshDetail();
    window.LumaInsights?.refresh();
  } catch (e) {
    report(e);
  }
}
function scheduleRender() {
  if (!E.paintFrame) E.paintFrame = requestAnimationFrame(render);
}
function splitView() {
  const n = $("split").value;
  $("stage").classList.toggle("comparing", E.compare);
  $("compare").setAttribute("aria-pressed", String(E.compare));
  $("compare").classList.toggle("selected", E.compare);
  $("split").hidden = !E.compare;
  $("before").style.clipPath = "inset(0 " + (100 - n) + "% 0 0)";
  $("divider").style.left = n + "%";
}
let sourceVision = null;
async function analyze(source, serial) {
  const controller = new AbortController();
  sourceVision = controller;
  try {
    if (!window.LumaEngine?.analyze) throw Error("已进入手动区域模式");
    const result = await LumaEngine.analyze(D.resized(source.img, 900), {signal:controller.signal});
    if (serial !== E.loadId) return;
    E.analysis = result;
    E.analysis.fields = result.faces?.[E.book.state.face]?.bbox
      ? D.measure(source.img, result.faces[E.book.state.face].bbox)
      : null;
    window.dispatchEvent(new Event("lumalop-vision"));
    refreshMenus();
    scheduleRender();
    window.LumaAI?.schedule("portrait-analysis");
  } catch (err) {
    if (serial === E.loadId) {
      E.analysis = { faces: [], method: "manual" };
      window.dispatchEvent(new Event("lumalop-vision"));
      note("本机人像区域暂不可用，可用画笔标记。");
    }
  } finally {if (sourceVision === controller) sourceVision=null;}
}
async function installBook(book, why) {
  sourceVision?.abort();
  window.LumaAI?.invalidate();
  E.book = book;
  E.comparedMetrics = null;
  sourceRequest++;
  animateMoment("import");
  E.analysis = { faces: [] };
  E.previews.clear();
  E.compare = false;
  E.zoom = false;
  E.brushMode = "none";
  E.showMask = false;
  E.panX = E.panY = 0;
  dropDraft();
  window.LumaAI?.refreshConversation();
  const serial = ++E.loadId;
  refreshMenus();
  scheduleRender();
  const a = src();
  $("photoKind").textContent = a
    ? a.name.includes("示例")
      ? "本机示例项目"
      : "本机编辑项目"
    : "新建项目";
  if (!a) {
    setAI("导入照片后，搭档会根据画面光色给出可预览的建议。", "等待照片");
    return;
  }
  setAI("正在读取当前画面的光色与参考。", "本机图像分析");
  note(why);
  window.LumaAI?.schedule("import");
  analyze(a, serial);
}
async function openPhoto(file, keepReferences = false) {
  const ticket=++sourceRequest, previous=E.book;
  const references=keepReferences && previous
    ? previous.state.refs.map(r=>({settings:{...r},asset:previous.library.get(r.id)})) : [];
  const photo=await D.asset(await D.fileURL(file),file.name);
  if (ticket!==sourceRequest) return;
  const book=new D.Book();
  book.source=book.put(photo);
  for (const {settings,asset} of references) {
    book.put({...asset,analyzing:false});
    book.state.refs.push(settings);
  }
  book.push(references.length ? "沿用参考并导入原片" : "导入原片");
  await installBook(book,references.length ? "已沿用参考分工，新建原片项目" : "已导入本机照片");
  if (references.length && E.book===book) measureRefRegions();
}
async function demo() {
  const ticket = ++sourceRequest;
  const book = new D.Book();
  const [photo, ref1, ref2] = await Promise.all([
    D.asset("assets/flower-portrait.jpg", "花影人像 · 示例"),
    D.asset("assets/afternoon.jpg", "窗边暖光"),
    D.asset("assets/blue-hour.jpg", "湖畔蓝调"),
  ]);
  book.source = book.put(photo);
  for (const [asset, role] of [
    [ref1, "light"],
    [ref2, "color"],
  ])
    book.state.refs.push({ id: book.put(asset), role, weight: 70 });
  book.push("打开花影示例");
  if (ticket === sourceRequest)
    await installBook(book, "已打开本机示例 · 可随时更换原片");
}
const roles = {
  all: "整体",
  light: "光线",
  color: "色彩",
  skin: "肤感",
  makeup: "妆感",
};
// Native reference measurements are local, ephemeral and shared by the board,
// reference weighting and photographic annotations. Never serialize the matte.
const referenceAnalyses = new WeakMap();
function referenceAnalysis(asset) {
  let pending = referenceAnalyses.get(asset);
  if (!pending) {
    pending = LumaEngine.analyze(D.resized(asset.img, 680)).catch(error => {
      referenceAnalyses.delete(asset);
      throw error;
    });
    referenceAnalyses.set(asset, pending);
  }
  return pending;
}
async function measureRefRegions() {
  const book = E.book;
  if (!window.LumaEngine?.analyze) return;
  const pending = book.state.refs
    .filter((r) => ["skin", "makeup"].includes(r.role))
    .map((r) => book.library.get(r.id))
    .filter((a) => a && !a.analyzing && !a.region);
  for (const a of pending) {
    a.analyzing = true;
    try {
      const x = await referenceAnalysis(a);
      const face = x.faces?.[0];
      if (face) {
        a.region = D.measure(a.img, face.bbox);
        if (book === E.book && book.state.refs.some((r) => r.id === a.id))
          window.LumaAI?.schedule("reference", true);
      }
    } catch {
    } finally {
      a.analyzing = false;
    }
  }
}
function drawRefs() {
  const list = $("refs");
  list.replaceChildren();
  for (const r of E.book.state.refs) {
    const a = E.book.library.get(r.id);
    if (!a) continue;
    const pal = el("span", { class: "swatches" });
    for (const color of a.metrics.palette) {
      let m = el("i");
      m.style.background = color;
      pal.append(m);
    }
    const b = el(
      "button",
      {
        class: "ref-tile",
        type: "button",
        title: "编辑参考 " + a.name,
        onclick: () => openBoard(r.id),
      },
      el("img", { src: a.thumb, alt: "" }),
      el(
        "span",
        {},
        el("b", {}, a.name),
        el("small", {}, roles[r.role] + " · " + r.weight + "%"),
        pal,
      ),
    );
    list.append(b);
  }
  if (!list.childElementCount) list.append(el("span",{class:"empty-references"},"添加喜欢的照片，分别借用光线、色彩或妆感。"));
  window.LumaLightTable?.refreshReferences();
}
function pick(id, replaceRef = null) {
  if (id === "refInput") E.activeRef = replaceRef;
  $(id).value = "";
  $(id).click();
}
async function addRefs(files, replace = null) {
  if (!src()) throw Error("请先导入原片。");
  const s = E.book.state,
    count = replace ? 1 : 4 - s.refs.length;
  if (!count) throw Error("参考板最多支持四张。");
  const items = await Promise.all(
    Array.from(files)
      .slice(0, count)
      .map(async (f) => D.asset(await D.fileURL(f), f.name)),
  );
  if (!items.length || E.book.state !== s) return;
  if (!replace && s.refs.length + items.length > 4)
    throw Error("参考板已变化，请重新添加。");
  for (const a of items) {
    E.book.put(a);
    if (replace) {
      const r = s.refs.find((x) => x.id === replace);
      if (r) r.id = a.id;
    } else s.refs.push({ id: a.id, role: "all", weight: 70 });
  }
  commit(replace ? "已替换参考照片" : "已添加参考照片", "reference");
  measureRefRegions();
}
function pointer(ev) {
  const rec = $("overlay").getBoundingClientRect(),
    a = src();
  return D.point(
    (ev.clientX - rec.left) / rec.width,
    (ev.clientY - rec.top) / rec.height,
    a.img.naturalWidth,
    a.img.naturalHeight,
    E.draft?.framing ? { ...E.book.state, crop: E.draft.framing } : E.book.state,
  );
}
const overlay = $("overlay");
overlay.addEventListener("pointerdown", (ev) => {
  if (E.brushMode === "none" || !src()) return;
  ev.preventDefault();
  overlay.setPointerCapture(ev.pointerId);
  const p = pointer(ev);
  window.LumaAI?.invalidate();
  dropDraft();
  if (E.brushMode === "swatch") {
    E.book.state.swatches ||= [];
    E.book.state.swatches.push({
      x: p[0],
      y: p[1],
      tolerance: E.tolerance || 32,
    });
    commit("锁定相连色块", "mask");
    return;
  }
  if (E.brushMode === "heal") {
    E.book.state.heal.push({ x: p[0], y: p[1], r: E.brush });
    commit("局部点修", "heal");
    return;
  }
  const s = {
    kind: E.brushMode.includes("local") ? "local" : "protect",
    erase: E.brushMode.startsWith("erase"),
    r: E.brush,
    feather: E.feather || 0,
    pts: [p],
  };
  E.book.state.strokes.push(s);
  E.draw = s;
  scheduleRender();
});
overlay.addEventListener("pointermove", (ev) => {
  if (!E.draw) return;
  E.draw.pts.push(pointer(ev));
  scheduleRender();
});
function finishBrush() {
  if (E.draw) {
    E.draw = null;
    commit("更新局部画笔", "mask");
  }
}
overlay.addEventListener("pointerup", finishBrush);
overlay.addEventListener("pointercancel", finishBrush);
$("stage").addEventListener("dragover", (e) => {
  e.preventDefault();
  $("stage").classList.add("drag");
});
$("stage").addEventListener("dragleave", () =>
  $("stage").classList.remove("drag"),
);
$("stage").addEventListener("drop", (e) => {
  e.preventDefault();
  $("stage").classList.remove("drag");
  if (e.dataTransfer.files[0]) openPhoto(e.dataTransfer.files[0]).catch(report);
});
$("refPanel").addEventListener("dragover", (e) => e.preventDefault());
$("refPanel").addEventListener("drop", (e) => {
  e.preventDefault();
  addRefs(e.dataTransfer.files).catch(report);
});
$("sourceWithRefsInput").onchange = e => {
  if (e.target.files[0]) openPhoto(e.target.files[0],true).catch(report);
};
$("sourceInput").onchange = (e) => {
  if (e.target.files[0]) openPhoto(e.target.files[0]).catch(report);
};
$("refInput").onchange = async (e) => {
  const replace = E.activeRef;
  E.activeRef = null;
  try {
    await addRefs(e.target.files, replace);
  } catch (err) {
    report(err);
  }
};
$("projectInput").onchange = async (e) => {
  try {
    const f = e.target.files[0];
    if (!f) return;
    if (f.size > 300 * 1024 * 1024) throw Error("项目文件过大。");
    const ticket = ++sourceRequest;
    const b = await D.Book.open(JSON.parse(await f.text()));
    if (ticket !== sourceRequest) return;
    await installBook(b, "已恢复项目、历史与版本");
  } catch (err) {
    report(err);
  }
};
$("split").oninput = splitView;
function historyMove(dir) {
  if (E.book.jump(E.book.at + dir)) {
    dropDraft();
    refreshMenus();
    scheduleRender();
    note(E.book.history[E.book.at].label);
    window.LumaAI?.schedule("history");
  }
}
document.addEventListener("keydown", (ev) => {
  if (/INPUT|SELECT|TEXTAREA/.test(ev.target.tagName) || $("dialog").open)
    return;
  if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === "z") {
    ev.preventDefault();
    historyMove(ev.shiftKey ? 1 : -1);
  }
  if (ev.key === "\\" && !ev.repeat) {
    E.oldCompare = E.compare;
    E.compare = true;
    $("split").value = 100;
    splitView();
  }
});
document.addEventListener("keyup", (ev) => {
  if (ev.key === "\\" && E.oldCompare != null) {
    E.compare = E.oldCompare;
    E.oldCompare = null;
    $("split").value = 50;
    splitView();
  }
});
let pan = null;
$("stage").addEventListener("pointerdown", (ev) => {
  if (E.zoom && E.brushMode === "none" && !ev.target.closest("input,button")) {
    pan = [ev.clientX, ev.clientY, E.panX || 0, E.panY || 0];
    $("stage").setPointerCapture(ev.pointerId);
  }
});
$("stage").addEventListener("pointermove", (e) => {
  if (pan) {
    E.panX = pan[2] + e.clientX - pan[0];
    E.panY = pan[3] + e.clientY - pan[1];
    fit();
  }
});
$("stage").addEventListener("pointerup", () => (pan = null));
$("stage").addEventListener("pointercancel", () => (pan = null));
$("zoom").addEventListener("keydown", (e) => {
  const delta = {
    ArrowLeft: [1, 0],
    ArrowRight: [-1, 0],
    ArrowUp: [0, 1],
    ArrowDown: [0, -1],
  }[e.key];
  if (!E.zoom || !delta) return;
  e.preventDefault();
  E.panX += delta[0] * 100;
  E.panY += delta[1] * 100;
  fit();
});
new ResizeObserver(() => {
  fit();
  scheduleRender();
}).observe($("stage"));
window.addEventListener("DOMContentLoaded", () => {
  try {
    E.quiet = localStorage.getItem("lumalop-quiet") === "true";
    E.reduce = localStorage.getItem("lumalop-motion") === "true";
    document.body.classList.toggle("quiet-motion", E.reduce);
    if (
      !E.reduce &&
      !matchMedia("(prefers-reduced-motion: reduce)").matches &&
      !sessionStorage.getItem("lumalop-intro")
    ) {
      $("intro").hidden = false;
      sessionStorage.setItem("lumalop-intro", "1");
      setTimeout(() => ($("intro").hidden = true), 1650);
    }
  } catch {}
  $("skipintro").onclick = () => ($("intro").hidden = true);
  window.LumaAI?.refreshConversation();
  demo().catch(report);
});
