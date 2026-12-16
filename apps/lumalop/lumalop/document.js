"use strict";
window.LumaDoc = (() => {
  const cap = (x, a, b) => Math.min(b, Math.max(a, Number(x) || 0));
  const uid = () => crypto.randomUUID();
  const copy = (x) => structuredClone(x);
  const create = (w, h) => {
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(w));
    c.height = Math.max(1, Math.round(h));
    return c;
  };
  const ctx = (c) =>
    c.getContext("2d", { willReadFrequently: true, colorSpace: "srgb" });
  function resized(img, longEdge) {
    const w = img.naturalWidth || img.width,
      h = img.naturalHeight || img.height;
    const factor = Math.min(1, longEdge / Math.max(w, h));
    const c = create(w * factor, h * factor);
    ctx(c).drawImage(img, 0, 0, c.width, c.height);
    return c;
  }
  function loadImg(src) {
    return new Promise((ok, fail) => {
      const img = new Image();
      img.onload = () => ok(img);
      img.onerror = () =>
        fail(new Error("无法解码图片，请使用 JPEG、PNG 或 WebP。"));
      img.src = src;
    });
  }
  function fileURL(file) {
    return new Promise((ok, fail) => {
      if (file.size > 64 * 1024 * 1024) {
        fail(new Error("单张照片超过 64 MiB。"));
        return;
      }
      const f = new FileReader();
      f.onload = () => ok(f.result);
      f.onerror = () => fail(new Error("读取文件失败。"));
      f.readAsDataURL(file);
    });
  }
  async function asset(src, name) {
    if (
      !/^data:image\/(png|jpeg|webp|avif|gif|heic|heif);base64,/i.test(src) &&
      !/^assets\/[a-z0-9-]+\.jpg$/.test(src)
    )
      throw Error("不支持此照片来源。");
    const img = await loadImg(src);
    if (img.naturalWidth * img.naturalHeight > 42000000)
      throw Error("单张照片超过 4200 万像素。请先缩小。");
    const data = src.startsWith("assets/")
      ? resized(img, 4096).toDataURL("image/jpeg", 0.96)
      : src;
    return {
      id: uid(),
      name,
      img,
      data,
      metrics: measure(img),
      thumb: resized(img, 170).toDataURL("image/jpeg", 0.8),
    };
  }
  function measure(img, roi) {
    const c = resized(img, 100),
      g = ctx(c);
    let x = 0,
      y = 0,
      w = c.width,
      h = c.height;
    if (roi) {
      x = Math.floor(cap(roi.x, 0, 0.98) * w);
      y = Math.floor(cap(roi.y, 0, 0.98) * h);
      w = Math.max(1, Math.min(w - x, Math.round(roi.w * w)));
      h = Math.max(1, Math.min(h - y, Math.round(roi.h * h)));
    }
    const a = g.getImageData(x, y, w, h).data;
    let r = 0,
      b = 0,
      gr = 0,
      sat = 0,
      detail = 0,
      left = 0,
      right = 0,
      lo = 0,
      hi = 0;
    const hist = new Uint32Array(256),
      pal = new Map();
    let last = 0;
    for (let i = 0; i < a.length; i += 4) {
      const R = a[i],
        G = a[i + 1],
        B = a[i + 2],
        l = Math.round(0.2126 * R + 0.7152 * G + 0.0722 * B);
      hist[l]++;
      r += R;
      gr += G;
      b += B;
      sat += (Math.max(R, G, B) - Math.min(R, G, B)) / 255;
      const col = (i / 4) % w;
      if (col) detail += Math.abs(l - last);
      last = l;
      if (col < w / 2) left += l;
      else right += l;
      if (l < 5) lo++;
      if (l > 250) hi++;
      const p = (R >> 5) * 64 + (G >> 5) * 8 + (B >> 5);
      pal.set(p, (pal.get(p) || 0) + 1);
    }
    const n = a.length / 4;
    function quant(t) {
      let acc = 0;
      for (let i = 0; i < 256; i++) {
        acc += hist[i];
        if (acc >= n * t) return i;
      }
      return 255;
    }
    const rgb = [r, gr, b].map((v) => Math.round(v / n));
    return {
      luma: +((r * 0.2126 + gr * 0.7152 + b * 0.0722) / n).toFixed(1),
      warm: +((r - b) / n).toFixed(1),
      sat: +((100 * sat) / n).toFixed(1),
      detail: +(detail / n).toFixed(2),
      range: quant(0.9) - quant(0.1),
      shadow: quant(0.1),
      hi: +((100 * hi) / n).toFixed(2),
      lo: +((100 * lo) / n).toFixed(2),
      side: +(((left - right) * 2) / n).toFixed(1),
      rgb,
      palette: [...pal]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 4)
        .map(
          ([v]) =>
            "rgb(" +
            [
              (v >> 6) * 32 + 16,
              ((v >> 3) & 7) * 32 + 16,
              (v & 7) * 32 + 16,
            ].join(",") +
            ")",
        ),
    };
  }
  const initial = () => ({
    params: { styleIntensity: 100 },
    localParams: {},
    refs: [],
    strokes: [],
    heal: [],
    face: 0,
    crop: "original",
    rotation: 0,
    straighten: 0,
    gen: null,
    genOpacity: 70,
    look: "原片",
    protectFace: false,
    intent: "",
  });
  class Book {
    constructor() {
      this.library = new Map();
      this.history = [];
      this.versions = [];
      this.conversation = [];
      this.at = -1;
      this.revision = 0;
      this.id = uid();
      this.state = initial();
    }
    put(a) {
      this.library.set(a.id, a);
      return a.id;
    }
    push(label) {
      this.history = this.history.slice(0, this.at + 1);
      this.history.push({ label, state: copy(this.state) });
      if (this.history.length > 70) this.history.shift();
      this.at = this.history.length - 1;
      this.revision++;
    }
    jump(i) {
      if (i < 0 || i >= this.history.length) return false;
      this.at = i;
      this.state = copy(this.history[i].state);
      this.revision++;
      return true;
    }
    version(name) {
      this.versions.push({
        id: uid(),
        name: String(name).slice(0, 60),
        state: copy(this.state),
      });
    }
    serialize(includeReferences = true) {
      const keepState = (state) =>
        includeReferences ? state : { ...state, refs: [] };
      const required = new Set([this.source]);
      for (const state of [
        this.state,
        ...this.history.map((item) => item.state),
        ...this.versions.map((item) => item.state),
      ]) {
        if (state.gen) required.add(state.gen);
        if (state.genMatte) required.add(state.genMatte);
        if (includeReferences)
          for (const ref of state.refs) required.add(ref.id);
      }
      return {
        format: "lumalop-project",
        version: 1,
        source: this.source,
        conversation: includeReferences ? copy(this.conversation) : [],
        assets: [...this.library.values()]
          .filter(({ id }) => required.has(id))
          .map(({ id, name, data }) => ({
            id,
            name,
            data,
          })),
        state: keepState(this.state),
        versions: this.versions.map((item) => ({
          ...item,
          state: keepState(item.state),
        })),
        history: this.history.map((item) => ({
          ...item,
          state: keepState(item.state),
        })),
        at: this.at,
      };
    }
    static async open(o) {
      if (
        o?.format !== "lumalop-project" ||
        o.version !== 1 ||
        !Array.isArray(o.assets) ||
        o.assets.length > 150
      )
        throw Error("项目格式或版本无法识别。");
      const b = new Book();
      for (const item of o.assets) {
        if (
          typeof item.id !== "string" ||
          b.library.has(item.id) ||
          !String(item.data).startsWith("data:image/")
        )
          throw Error("项目照片索引无效。");
        let a = await asset(item.data, String(item.name).slice(0, 180));
        a.id = item.id;
        b.put(a);
      }
      if (!b.library.has(o.source)) throw Error("项目缺少原片。");
      b.source = o.source;
      const number = (v, lo, hi) => Number.isFinite(v) && v >= lo && v <= hi;
      const obj = (v) => v && typeof v === "object" && !Array.isArray(v);
      const xy = (q) =>
        Array.isArray(q) && q.length === 2 && q.every((v) => number(v, 0, 1));
      function params(v) {
        if (!obj(v)) return false;
        for (const [k, n] of Object.entries(v)) {
          if (k === "hsl") {
            if (
              !obj(n) ||
              Object.entries(n).some(
                ([col, a]) =>
                  ![
                    "red",
                    "orange",
                    "yellow",
                    "green",
                    "cyan",
                    "blue",
                    "purple",
                    "magenta",
                  ].includes(col) ||
                  !obj(a) ||
                  Object.entries(a).some(
                    ([z, y]) =>
                      !["hue", "saturation", "lightness"].includes(z) ||
                      !number(y, -100, 100),
                  ),
              )
            )
              return false;
          } else if (k === "curves") {
            if (
              !obj(n) ||
              Object.entries(n).some(
                ([ch, a]) =>
                  !["master", "red", "green", "blue"].includes(ch) ||
                  !Array.isArray(a) ||
                  a.length !== 5 ||
                  a.some((q, i) => !xy(q) || Math.abs(q[0] - i / 4) > 0.001),
              )
            )
              return false;
          } else if (
            !Object.hasOwn(captions, k) ||
            !number(
              n,
              k === "exposure" ? -3 : positive.has(k) ? 0 : -100,
              k === "exposure" ? 3 : 100,
            )
          )
            return false;
        }
        return true;
      }
      if (
        !Array.isArray(o.versions) ||
        !Array.isArray(o.history) ||
        o.versions.length > 100 ||
        o.history.length > 70 ||
        !Number.isInteger(o.at)
      )
        throw Error("项目历史结构无效。");
      function checked(s) {
        if (
          !obj(s) ||
          !params(s.params) ||
          !params(s.localParams || {}) ||
          !["original", "square", "portrait", "vertical", "wide"].includes(
            s.crop,
          ) ||
          ![0, 90, 180, 270].includes(s.rotation) ||
          !number(s.straighten ?? 0, -20, 20) ||
          !Number.isInteger(s.face) ||
          s.face < 0 ||
          s.face > 100 ||
          !number(s.genOpacity ?? 70, 0, 100) ||
          typeof s.intent !== "string" ||
          s.intent.length > 900 ||
          typeof s.look !== "string" ||
          s.look.length > 100
        )
          throw Error("项目编辑参数无效。");
        if (
          !Array.isArray(s.strokes) ||
          s.strokes.some(
            (st) =>
              !obj(st) ||
              !["local", "protect"].includes(st.kind) ||
              typeof st.erase !== "boolean" ||
              !number(st.r, 0.001, 0.3) ||
              !number(st.feather ?? 0, 0, 100) ||
              !Array.isArray(st.pts) ||
              !st.pts.length ||
              st.pts.length > 50000 ||
              !st.pts.every(xy),
          )
        )
          throw Error("项目中的笔画无效。");
        if (
          !Array.isArray(s.heal) ||
          s.heal.length > 10000 ||
          s.heal.some(
            (q) =>
              !obj(q) ||
              !xy([q.x, q.y]) ||
              !number(q.r, 0.001, 0.3) ||
              (q.sx !== undefined && !xy([q.sx, q.sy])),
          )
        )
          throw Error("项目的点修记录无效。");
        if (
          (s.genProtectionScope !== undefined && !["subject","face","manual"].includes(s.genProtectionScope)) ||
          (s.genProtectIdentity !== undefined && typeof s.genProtectIdentity !== "boolean") ||
          (s.genMatte != null && (!b.library.has(s.genMatte) ||
            !b.library.get(s.genMatte).data.startsWith("data:image/png;base64,"))) ||
          (s.gen && s.genProtectIdentity !== false && s.genProtectionScope === "subject" && !s.genMatte)
        ) throw Error("项目生成层的人物蒙版无效或缺失。");
        if (
          s.genFaceRegions !== undefined &&
          (!Array.isArray(s.genFaceRegions) ||
            s.genFaceRegions.length > 100 ||
            s.genFaceRegions.some(
              (f) =>
                !obj(f) ||
                !obj(f.bbox) ||
                !["x", "y", "w", "h"].every((k) => number(f.bbox[k], 0, 1)) ||
                !Array.isArray(f.points?.faceContour) ||
                f.points.faceContour.length > 200 ||
                !f.points.faceContour.every(xy),
            ))
        )
          throw Error("项目生成层的人脸保护区域无效。");
        if (
          s.swatches !== undefined &&
          (!Array.isArray(s.swatches) ||
            s.swatches.length > 1000 ||
            s.swatches.some(
              (q) => !obj(q) || !xy([q.x, q.y]) || !number(q.tolerance, 1, 100),
            ))
        )
          throw Error("项目中的取样颜色无效。");
        if (
          !s ||
          !s.params ||
          !Array.isArray(s.refs) ||
          s.refs.length > 4 ||
          s.refs.some(
            (r) =>
              !r ||
              !["all", "light", "color", "skin", "makeup"].includes(r.role) ||
              !number(r.weight, 0, 100) ||
              !b.library.has(r.id),
          ) ||
          (s.gen && !b.library.has(s.gen)) ||
          !Array.isArray(s.strokes) ||
          s.strokes.length > 3000 ||
          !Array.isArray(s.heal)
        )
          throw Error("项目中的编辑记录不完整。");
        return Object.assign(initial(), s);
      }
      if (o.conversation !== undefined) {
        const plain = (v, max) => typeof v === "string" && v.length <= max;
        const editKeys = (v) => obj(v) && Object.keys(v).length <= 32 &&
          Object.entries(v).every(([k, n]) => Object.hasOwn(captions, k) && number(n, -100, 100));
        if (!Array.isArray(o.conversation))
          throw Error("项目的对话记录无效。");
        b.conversation = o.conversation.map((turn) => {
          if (!obj(turn) || !["user","assistant"].includes(turn.role) || !plain(turn.text, 900) ||
            !plain(turn.topic, 60) || !["","preview","accepted","rejected","adjusted","available","interrupted","cancelled","failed"].includes(turn.status) ||
            !Array.isArray(turn.locks) || turn.locks.length > 32 || !turn.locks.every(k => Object.hasOwn(captions,k)))
            throw Error("项目中有无法恢复的对话。");
          const t = {role:turn.role, text:turn.text, topic:turn.topic, status:turn.status, locks:[...new Set(turn.locks)]};
          if (turn.plan) {
            const a = turn.plan;
            if ((turn.role !== "assistant" && turn.topic !== "variant") || !plain(a.label,130) || !plain(a.region,80) || !editKeys(a.edits) || !editKeys(a.origin) ||
              !Object.keys(a.edits).every(k => Object.hasOwn(a.origin,k)) ||
              (a.framing && !["original","square","portrait","vertical","wide"].includes(a.framing)))
              throw Error("对话中的调整方案无效。");
            t.plan = {label:a.label, region:a.region, edits:{...a.edits}, origin:{...a.origin}};
            if (a.framing) t.plan.framing=a.framing;
          }
          return t;
        });
      }
      b.state = checked(o.state);
      b.versions = (o.versions || []).slice(0, 100).map((v) => ({
        id: uid(),
        name: String(v.name).slice(0, 60),
        state: checked(v.state),
      }));
      b.history = (o.history || []).slice(-70).map((v) => ({
        label: String(v.label).slice(0, 100),
        state: checked(v.state),
      }));
      b.at = Math.round(cap(o.at, 0, b.history.length - 1));
      if (!b.history.length) b.push("打开项目");
      return b;
    }
  }
  function paint(strokes, kind, w, h) {
    const matching = strokes.filter((s) => s.kind === kind);
    if (!matching.length) return null;
    const c = create(w, h),
      g = ctx(c);
    g.lineCap = "round";
    g.lineJoin = "round";
    for (const s of matching) {
      if (!s.pts?.length) continue;
      const blur = (s.r * Math.min(w, h) * (s.feather || 0)) / 250;
      g.filter = blur ? "blur(" + blur.toFixed(2) + "px)" : "none";
      g.globalCompositeOperation = s.erase ? "destination-out" : "source-over";
      g.fillStyle = g.strokeStyle = "#fff";
      g.lineWidth = 2 * s.r * Math.min(w, h);
      g.beginPath();
      g.moveTo(s.pts[0][0] * w, s.pts[0][1] * h);
      for (const p of s.pts) g.lineTo(p[0] * w, p[1] * h);
      g.stroke();
      g.beginPath();
      g.arc(s.pts[0][0] * w, s.pts[0][1] * h, g.lineWidth / 2, 0, Math.PI * 2);
      g.fill();
    }
    return c;
  }
  function framing(w, h, state) {
    const turn = (((state.rotation || 0) % 360) + 360) % 360,
      rad = ((turn + (state.straighten || 0)) * Math.PI) / 180;
    let W = turn % 180 ? h : w,
      H = turn % 180 ? w : h;
    const R =
      { square: 1, portrait: 4 / 5, vertical: 9 / 16, wide: 16 / 9 }[
        state.crop
      ] || W / H;
    if (W / H > R) W = H * R;
    else H = W / R;
    const si = Math.abs(Math.sin(rad)),
      co = Math.abs(Math.cos(rad));
    const scale = Math.min(1, w / (co * W + si * H), h / (si * W + co * H));
    return {
      w: Math.max(1, Math.round(W * scale)),
      h: Math.max(1, Math.round(H * scale)),
      rad,
    };
  }
  function frame(c, s) {
    const f = framing(c.width, c.height, s),
      out = create(f.w, f.h),
      g = ctx(out);
    g.translate(f.w / 2, f.h / 2);
    g.rotate(f.rad);
    g.drawImage(c, -c.width / 2, -c.height / 2);
    return out;
  }
  function point(x, y, w, h, s) {
    const f = framing(w, h, s),
      a = (x - 0.5) * f.w,
      b = (y - 0.5) * f.h;
    return [
      cap((a * Math.cos(f.rad) + b * Math.sin(f.rad)) / w + 0.5, 0, 1),
      cap((-a * Math.sin(f.rad) + b * Math.cos(f.rad)) / h + 0.5, 0, 1),
    ];
  }
  // Forward companion of point(). Keep cropped-out source points outside the
  // unit square so tools can hide them instead of pinning them to an edge.
  function projectPoint(x, y, w, h, s) {
    const f = framing(w, h, s), a = (x - .5) * w, b = (y - .5) * h;
    return [.5 + (a * Math.cos(f.rad) - b * Math.sin(f.rad)) / f.w,
            .5 + (a * Math.sin(f.rad) + b * Math.cos(f.rad)) / f.h];
  }
  function blend(base, gen, alpha, protect) {
    if (!gen || alpha <= 0) return base;
    const c = create(base.width, base.height),
      g = ctx(c);
    g.drawImage(gen, 0, 0, c.width, c.height);
    if (protect) {
      g.globalCompositeOperation = "destination-out";
      g.drawImage(protect, 0, 0, c.width, c.height);
      g.globalCompositeOperation = "source-over";
    }
    const out = create(c.width, c.height),
      o = ctx(out);
    o.drawImage(base, 0, 0);
    o.globalAlpha = cap(alpha / 100, 0, 1);
    o.drawImage(c, 0, 0);
    return out;
  }
  return {
    asset,
    loadImg,
    fileURL,
    measure,
    create,
    ctx,
    resized,
    cap,
    copy,
    uid,
    Book,
    initial,
    paint,
    framing,
    frame,
    point,
    projectPoint,
    blend,
  };
})();
