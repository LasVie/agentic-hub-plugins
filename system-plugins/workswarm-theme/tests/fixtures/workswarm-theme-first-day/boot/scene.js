/*
 * 蜂巢第一天 · 开场主循环
 * 时间基准取主题运行时在 start 消息里给出的 started_at（开场开始、开场音乐同时起播的时刻，主题接口 1.3.2 起提供），
 * 首帧较晚时直接从对应时刻开始，保证声画同步。沙箱 iframe 的 performance.now 起点在 WorkSwarm 里并不等于页面加载时刻，
 * 不能作为时间基准。?t=12.5 可定格在某一时刻预览，?from=20 从某一时刻开始播放。
 */
(function () {
  'use strict';

  var WS = window.WS, M = WS.m4, V = WS.v3, Q = WS.quat, E = WS.ease, rgb = WS.rgb, ST = WS.STORY;
  var params = new URLSearchParams(location.search);
  var root = document.documentElement;
  var canvas = document.getElementById('scene');
  var veil = document.getElementById('veil');
  var TOTAL = ST.TOTAL;
  var embedded = window.parent !== window;
  var completed = false;

  function complete() {
    if (completed) return;
    completed = true;
    if (window.WorkSwarmThemeSDK && embedded) WorkSwarmThemeSDK.complete();
  }

  var R, kit, S;
  try {
    R = new WS.Renderer(canvas, { maxPixels: +(params.get('px') || 2.1e6), dprCap: 2, preserve: params.has('capture'),
      fixedWidth: params.get('w') ? +params.get('w') : 0, shadowSize: 2048 });
    kit = new WS.BeeKit(R);
    R._kit = kit;
    S = WS.buildSet(R);
  } catch (err) {
    if (window.console) console.error(err);
    root.classList.add('no-webgl');
    var fallback = function () { setTimeout(complete, 2600); };
    if (window.WorkSwarmThemeSDK && embedded) WorkSwarmThemeSDK.onStart(fallback); else fallback();
    return;
  }

  // ---------------------------------------------------------------- 静态资源
  var gl = R.gl, D = S.dyn, MAT = S.MAT;
  var haloTex = WS.canvasTexture(gl, WS.textCanvas(1024, 256, function (g, w, h) {
    var rg = g.createRadialGradient(w / 2, h / 2, 10, w / 2, h / 2, w * 0.5);
    rg.addColorStop(0, 'rgba(255, 214, 150, 0.55)'); rg.addColorStop(0.5, 'rgba(255, 200, 130, 0.18)'); rg.addColorStop(1, 'rgba(255, 200, 130, 0)');
    g.fillStyle = rg; g.fillRect(0, 0, w, h);
  }));
  var rnd = WS.rng(2026);
  var dust = [];
  for (var i = 0; i < 340; i++) dust.push([-5.2 + rnd() * 8.6, 0.25 + rnd() * 3.1, -19 + rnd() * 21.5, rnd() * 6.28, 0.006 + rnd() * 0.008]);

  // 平板上的图形（无文字）：曲线与柱形缓慢变化。
  var tabletCanvas = S.tex.tablet.canvas, tabletG = tabletCanvas.getContext('2d');
  function drawTablet(t, morph) {
    var g = tabletG, w = tabletCanvas.width, h = tabletCanvas.height;
    var bg = g.createLinearGradient(0, 0, 0, h); bg.addColorStop(0, '#f7f4ee'); bg.addColorStop(1, '#ece5d8');
    g.fillStyle = bg; g.fillRect(0, 0, w, h);
    g.strokeStyle = 'rgba(120, 100, 160, .18)'; g.lineWidth = 2;
    for (var k = 1; k < 5; k++) { g.beginPath(); g.moveTo(30, k * h / 5); g.lineTo(w - 30, k * h / 5); g.stroke(); }
    g.beginPath();
    for (var x = 0; x <= 60; x++) {
      var u = x / 60, a = Math.sin(u * 5.0 + 0.6) * 0.18 + Math.sin(u * 11.0) * 0.05, b = Math.sin(u * 3.2 + 1.8) * 0.22 + u * 0.25 - 0.1;
      var y = h * (0.62 - (a + (b - a) * morph) - 0.04 * Math.sin(t * 1.3 + u * 4));
      if (x === 0) g.moveTo(30 + u * (w - 60), y); else g.lineTo(30 + u * (w - 60), y);
    }
    g.lineTo(w - 30, h - 24); g.lineTo(30, h - 24); g.closePath();
    var fill = g.createLinearGradient(0, h * 0.2, 0, h); fill.addColorStop(0, 'rgba(122, 91, 196, .55)'); fill.addColorStop(1, 'rgba(122, 91, 196, .05)');
    g.fillStyle = fill; g.fill();
    g.strokeStyle = '#6f4fc0'; g.lineWidth = 5; g.stroke();
    for (k = 0; k < 6; k++) {
      var bh = (0.15 + 0.12 * Math.sin(k * 1.7 + 0.5) + morph * 0.1 * Math.sin(k * 2.3 + 1)) * h;
      g.fillStyle = 'rgba(224, 160, 32, .85)';
      g.fillRect(w - 200 + k * 28, h - 30 - bh, 18, bh);
    }
  }

  // ---------------------------------------------------------------- 可替换的屏幕画面（产品截图，CSS 透视贴合到屏幕四角）
  var screenImg = document.getElementById('screen-ui');
  var screenReady = false;
  if (screenImg && screenImg.getAttribute('data-src')) {
    screenImg.onload = function () { screenReady = true; };
    screenImg.src = screenImg.getAttribute('data-src');
  }
  function homography(w, h, p) {
    // 单位矩形 → 四个目标点（左上、右上、右下、左下），返回 CSS matrix3d。
    function solve(a, b) {
      var n = a.length;
      for (var c = 0; c < n; c++) {
        var piv = c;
        for (var r = c + 1; r < n; r++) if (Math.abs(a[r][c]) > Math.abs(a[piv][c])) piv = r;
        var tmp = a[c]; a[c] = a[piv]; a[piv] = tmp; tmp = b[c]; b[c] = b[piv]; b[piv] = tmp;
        for (r = 0; r < n; r++) {
          if (r === c) continue;
          var f = a[r][c] / a[c][c];
          for (var k = c; k < n; k++) a[r][k] -= f * a[c][k];
          b[r] -= f * b[c];
        }
      }
      return b.map(function (v, i) { return v / a[i][i]; });
    }
    var src = [[0, 0], [w, 0], [w, h], [0, h]], A = [], B = [];
    for (var i = 0; i < 4; i++) {
      var x = src[i][0], y = src[i][1], u = p[i][0], v = p[i][1];
      A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); B.push(u);
      A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); B.push(v);
    }
    var hh = solve(A, B);
    return 'matrix3d(' + [hh[0], hh[3], 0, hh[6], hh[1], hh[4], 0, hh[7], 0, 0, 1, 0, hh[2], hh[5], 0, 1].join(',') + ')';
  }

  // ---------------------------------------------------------------- 每帧
  var MAT_CHAIR = { albedo: rgb('#e9e0d2'), rough: 0.9, pattern: 3, pat: [90, 0, 0, 0], wrap: 0.25 };
  var MAT_DARK = { albedo: rgb('#2a2a2e'), rough: 0.45 };
  var GLASS_DOOR = { tint: rgb('#f2f0ea'), base: 0.36, frost: 0.55, etch: 0.11, edge: 1 };
  var TEAL = rgb('#5fe0e8'), HONEY = rgb('#ffbe55'), LILAC = rgb('#b9a0ff');

  function chairState(P) {
    var c = P.chairPos, q = Q.euler(P.chairYaw, 0, 0);
    var Mc = M.trs([c[0], -P.chairSink, c[2]], q, 1);
    return { M: Mc, backTop: M.apply(Mc, [0, 1.12, 0.25]), right: M.applyDir(Mc, [1, 0, 0]) };
  }

  function drawChair(Mc, depthOnly) {
    var parts = [
      [D.chairSeat, M.translate(0, 0.49, 0), MAT_CHAIR],
      [D.chairBack, M.chain(M.translate(0, 0.86, 0.25), M.rotX(-0.12)), MAT_CHAIR],
      [D.chairPost, M.translate(0, 0.1, 0), MAT.gold],
      [D.chairArm, M.translate(0.27, 0.68, 0.0), MAT.gold],
      [D.chairArm, M.translate(-0.27, 0.68, 0.0), MAT.gold]
    ];
    for (var k = 0; k < 5; k++) {
      var a = k / 5 * Math.PI * 2 + 0.3;
      parts.push([D.chairStar, M.chain(M.rotY(a), M.translate(0.16, 0.08, 0)), MAT.gold]);
      parts.push([D.caster, M.chain(M.rotY(a), M.translate(0.31, 0.03, 0), M.scale(0.03)), MAT_DARK]);
    }
    parts.forEach(function (pt) {
      var m = M.mul(Mc, pt[1]);
      if (depthOnly) R.depth(pt[0], m); else R.drawStd(pt[0], m, pt[2]);
    });
  }

  function sculptRings(t, P) {
    var out = [], base = S.plinthC, al = P.sculptAlign;
    for (var k = 0; k < 5; k++) {
      var y = 0.98 + k * 0.13 + 0.015 * Math.sin(t * 1.4 + k);
      var messy = Q.euler(k * 1.3 + 0.4, 0.5 * Math.sin(k * 2.1 + 1) + Math.PI / 2, 0.4 * Math.cos(k * 1.7));
      var neat = Q.euler(t * 0.25 + k * 0.18, Math.PI / 2, 0);
      var q = Q.slerp(messy, neat, al);
      var r = 1 - 0.12 * Math.abs(k - 2);
      out.push({ m: M.mul(M.trs([base[0] + (1 - al) * 0.04 * Math.sin(k * 3), y, base[2]], q, 1), M.scale(r, r, 1)), mat: k % 2 ? MAT.gold : MAT.whiteGloss });
    }
    return out;
  }

  function holoPieces(t, P) {
    var c = [S.holoC[0], 1.3, S.holoC[2]], out = [], a = P.holoAssemble;
    for (var k = 0; k < 6; k++) {
      var ang = k / 6 * Math.PI * 2;
      var orbit = t * 1.1 + ang;
      var loose = [c[0] + Math.cos(orbit) * 0.2, c[1] + 0.06 * Math.sin(t * 2 + k * 1.3), c[2] + Math.sin(orbit) * 0.2];
      var lock = [c[0] + Math.cos(ang) * 0.125, c[1], c[2] + Math.sin(ang) * 0.125];
      var p = V.lerp(loose, lock, a);
      var q = Q.slerp(Q.euler(t * 1.7 + k, t * 1.3 + k * 2, 0), Q.euler(-ang + Math.PI / 2, Math.PI / 2, 0), a);
      out.push(M.trs(p, q, 1));
    }
    return { c: c, pieces: out };
  }

  var camOverride = params.get('cam') ? params.get('cam').split(',').map(Number) : null;
  var noBees = params.has('nobees');

  function frame(t) {
    var cam = ST.camera(t);
    if (camOverride) {
      cam = { pos: camOverride.slice(0, 3), target: camOverride.slice(3, 6), up: [0, 1, 0], fov: camOverride[6] || cam.fov, focus: V.dist(camOverride.slice(0, 3), camOverride.slice(3, 6)), speed: 0 };
    }
    if (!R.resize()) { /* 尺寸未变 */ }
    var aspect = R.w / R.h;
    var view = M.lookAt(cam.pos, cam.target, cam.up);
    var proj = M.perspective(cam.fov, aspect, 0.03, 140);
    var camB = { pos: cam.pos, right: [view[0], view[4], view[8]], up: [view[1], view[5], view[9]] };
    var P = {};
    ST.props(t, cam, S, P, null);
    S._chair = chairState(P);

    // 角色
    var bees = {}, list = [];
    for (var name in ST.cast) {
      if (noBees || !ST.active[name](t)) continue;
      var pose = ST.cast[name](t, cam, S, P);
      var b = WS.solveBee(kit, pose, camB);
      b.name = name;
      bees[name] = b; list.push(b);
    }
    ST.props(t, cam, S, P, bees);
    if (t > 11.5 && t < 16.8) { drawTablet(t, P.chart); WS.updateCanvasTexture(gl, S.tex.tablet.tex, tabletCanvas); }

    var g = ST.grade(t, cam);
    var inside = g.inside;
    var points = [
      { pos: [0, 3.0, 7.0], range: 7, col: rgb('#dfe8ff', 1.6 * (1 - inside * 0.8)) },
      { pos: [1.6, 2.4, 3.45], range: 3.2, col: rgb('#ffe2bc', 0.5) },
      { pos: [0, 3.3, S.OUTER_Z + 0.22], range: 1.5, col: rgb('#ffd8a0', 0.9 * (1 - inside)) }
    ];
    if (t > 6 && t < 14) points.push({ pos: [S.holoC[0], 1.3, S.holoC[2]], range: 2.8, col: V.scale(TEAL, 0.9 + 1.8 * P.holoFlash + 0.6 * (P.holoGlow - 0.55)) });
    if (P.hexGlow > 0.01) points.push({ pos: ST.HEX_C, range: 2.2, col: V.scale(HONEY, 1.4 * P.hexGlow + 1.5 * P.hexFlash) });
    if (t > 22) {
      points.push({ pos: [S.desk[0], 2.35, S.desk[2] - 0.1], range: 3.6, col: rgb('#ffe1b0', 1.4) });
      points.push({ pos: [S.monitor.c[0], 0.95, S.monitor.c[2] + 0.55], range: 1.3, col: rgb('#f3f6ff', 0.7 * P.screenOn) });
    }
    if (t > 10 && t < 18) { points.push({ pos: [4.9, 1.6, S.podZ], range: 3.2, col: rgb('#ffe0aa', 1.2) }); points.push({ pos: [0.9, 1.7, -4.6], range: 2.8, col: rgb('#ffe6c4', 1.5) }); }
    var blobs = [];
    list.forEach(function (b) {
      var h = b.pos[1];
      blobs.push([b.pos[0], -Math.max(0, h - 0.3) * 0.22, b.pos[2], 0.32 + h * 0.15]);
    });
    blobs.push([P.chairPos[0], 0, P.chairPos[2], 0.42]);
    blobs.push([S.holoC[0], 0, S.holoC[2], 0.5], [S.plinthC[0], 0, S.plinthC[2], 0.55], [S.desk[0], 0, S.desk[2], 0.75], [3.2, 0, -7.4, 0.3]);
    (P.books || []).forEach(function (bk) { if (!bk.held && bk.pos[1] < 0.05) blobs.push([bk.pos[0], 0, bk.pos[2], 0.12]); });

    var shadowCenter = V.add(cam.pos, V.scale(V.norm(V.sub(cam.target, cam.pos)), 5.0));
    shadowCenter[1] = 1.0;
    R.begin({
      view: view, proj: proj, camPos: cam.pos, fov: cam.fov, time: t,
      sunDir: [-0.76, 0.47, -0.14], sunCol: rgb('#ffdcb0', 5.6),
      skyAmb: rgb('#f7ead7', 0.5), groundAmb: rgb('#e3c393', 0.3), coolSky: rgb('#dde6f4', 0.62), coolGround: rgb('#aeb6c4', 0.36),
      winCol: rgb('#fff1da', 1.2), doorZ: S.DOOR_Z, fogCol: rgb('#f3e2c8', 0.7), fog: [0.004, 8], shadowCenter: shadowCenter,
      shadowExtent: 13, points: points, blobs: blobs
    });

    // ---- 阴影
    R.beginShadow();
    S.static.forEach(function (it) { if (it.cast) R.depth(it.mesh, it.model); });
    doorPanels(true, P);
    drawChair(S._chair.M, true);
    list.forEach(function (b) { kit.depth(b); });
    R.depthProg.use({ uViewProj: R.shadowMat });
    sculptRings(t, P).forEach(function (r) { R.depth(D.sculptRing, r.m); });
    (P.books || []).forEach(function (bk) { if (!bk.held) R.depth(D.book, M.trs(bk.pos, bk.q, 1)); });
    R.endShadow();

    // ---- 不透明
    R.beginMain([0.9, 0.9, 0.9]);
    R.drawStd(S.sky.mesh, S.sky.model, MAT.sky);
    S.static.forEach(function (it) { R.drawStd(it.mesh, it.model, it.mat); });
    doorPanels(false, P);
    drawChair(S._chair.M, false);
    sculptRings(t, P).forEach(function (r) { R.drawStd(D.sculptRing, r.m, r.mat); });
    (P.books || []).forEach(function (bk, k) {
      if (bk.held) return;
      var bm = M.trs(bk.pos, bk.q, 1);
      R.drawStd(D.book, bm, MAT[['book2', 'book1', 'book4', 'book3'][k]]);
      R.drawStd(D.bookPages, M.mul(bm, M.translate(0.006, 0, 0.004)), MAT.paper);
    });
    // 门牌：分层立体字
    var sg = S.sign;
    for (var L = 0; L < 7; L++) {
      var k2 = L / 6;
      R.drawStd(sg.mesh, M.translate(0, sg.y, sg.z + 0.006 + k2 * 0.03), { albedo: V.scale(rgb('#e0c38a'), 0.35 + 0.65 * k2), rough: 0.42, metal: 0.85, tex: S.tex.sign, texMode: 3, pattern: 4, emissive: rgb('#ffd9a0', 0.05 * k2) });
    }
    // 显示器屏幕（关闭时是深色玻璃，点亮后柔和发光，开机字标随后淡去，留下干净的屏幕区域）
    R.drawStd(S.screen.mesh, S.screen.model, { albedo: [0.008, 0.008, 0.01], albedo2: rgb('#f5f7f9'), rough: 0.12 + 0.75 * P.screenOn, metal: 0, pattern: 8,
      pat: [P.screenLogo, 0, 0, 0], tex: S.tex.boot, texMode: 0, texGain: 1.25 * P.screenOn });
    // 桌面字卡（双面三角立卡）
    var cd = S.card;
    var cardM = M.chain(M.translate(cd.c), M.rotY(cd.yaw));
    R.drawStd(cd.mesh, M.mul(cardM, M.chain(M.translate(0, 0.043, 0.016), M.rotX(-0.36))), { albedo: rgb('#f7f2e8'), rough: 0.6, tex: S.tex.card, texMode: 1 });
    R.drawStd(cd.mesh, M.mul(cardM, M.chain(M.translate(0, 0.043, -0.016), M.rotX(0.36))), { albedo: rgb('#f1eadf'), rough: 0.6 });
    // 蜜蜂
    list.forEach(function (b) { kit.draw(b); });

    // ---- 透明与发光
    R.beginTransparent();
    S.glass.forEach(function (g2) { R.drawGlass(g2.mesh, g2.model, g2.glass); });
    doorGlass(P);
    S.fx.forEach(function (f) { R.drawFx(f.mesh, f.model, f.fx); });
    // 悬浮显示屏：极薄玻璃 + 发光的抽象数据
    S.panels.forEach(function (pn) {
      R.drawGlass(pn.mesh, pn.model, { tint: [0.85, 0.95, 1.0], base: 0.05, frost: 0.1, edge: 1 });
      R.drawFx(pn.mesh, M.mul(pn.model, M.translate(0, 0, 0.004)), { color: V.scale(TEAL, 1.0), intensity: 1.4, tex: pn.tex });
    });
    if (t > 6 && t < 14) drawHolo(t, P);
    list.forEach(function (b) { kit.drawWings(b); });
    R.endTransparent();
    drawHexStroke(t, P);
    drawParticles(t, P, cam, bees);

    R.post({
      bloom: g.bloom, threshold: 1.45, exposure: g.exposure, wb: g.wb, sat: g.sat, vignette: g.vignette,
      fade: g.fade, fadeCol: g.fadeCol, focus: focusDist(cam, list, g.focus), aperture: g.aperture, vol: g.vol, volDist: 16,
      volBox: [-5.9, 5.6, 3.6, 0], grain: 0.012, lift: [0.012, 0.008, 0.0], gain: [1.0, 0.995, 0.985]
    });

    // 可替换屏幕画面（若提供了产品截图）
    if (screenReady) placeScreen(t, P, M.mul(proj, view));
    var startVeil = 1 - E.smooth(0.0, 0.6, t);
    veil.style.opacity = startVeil.toFixed(3);
  }

  // 景深对焦：视野中央附近的角色优先（按偏离角加权，连续变化）。
  function focusDist(cam, list, fallback) {
    var fwd = V.norm(V.sub(cam.target, cam.pos)), wsum = 0.05, dsum = fallback * 0.05;
    list.forEach(function (b) {
      var d = V.sub(b.pos, cam.pos), dist = V.len(d);
      var c = V.dot(V.scale(d, 1 / dist), fwd);
      var w = E.smooth(0.86, 0.98, c) * 16 / (dist * dist);
      wsum += w; dsum += w * dist;
    });
    return dsum / wsum;
  }

  function doorPanels(depthOnly, P) {
    var dz = S.DOOR_Z - 0.03, off = P.door * 1.6;
    [[D.doorGlassR, D.doorFrameR, off], [D.doorGlassL, D.doorFrameL, -off]].forEach(function (d) {
      var m = M.translate(d[2], 0, dz);
      if (depthOnly) { R.depth(d[1], m); return; }
      R.drawStd(d[1], m, MAT.gold);
      R.drawStd(D.doorHandle, M.translate(d[2] + (d[2] >= 0 && d !== null ? 0.12 : -0.12) * (d[0] === D.doorGlassR ? 1 : -1), 1.15, dz + 0.06), MAT.gold);
    });
  }
  function doorGlass(P) {
    var dz = S.DOOR_Z - 0.03, off = P.door * 1.6;
    R.drawGlass(D.doorGlassR, M.translate(off, 0, dz), GLASS_DOOR);
    R.drawGlass(D.doorGlassL, M.translate(-off, 0, dz), GLASS_DOOR);
  }

  function drawHolo(t, P) {
    var h = holoPieces(t, P), glow = P.holoGlow + P.holoFlash * 1.5;
    R.drawFx(D.holoBeam, M.translate(S.holoC[0], 0.95, S.holoC[2]), { color: V.scale(TEAL, 0.06), intensity: 1, fresnel: 1 });
    R.drawFx(D.holoCore, M.chain(M.translate(h.c), M.scale(0.045 + 0.01 * P.holoFlash)), { color: TEAL, intensity: 1.2 * glow + 0.5, fresnel: 0.7 });
    h.pieces.forEach(function (m) { R.drawFx(D.holoPiece, m, { color: V.lerp(TEAL, [0.7, 1.0, 1.0], P.holoFlash * 0.5), intensity: 1.2 + 1.6 * glow, fresnel: 0.5, scan: 60 }); });
    R.drawFx(D.holoRing, M.chain(M.translate(h.c), M.rotY(t * 0.6), M.rotX(1.2 + 0.1 * Math.sin(t)), M.scale(1 + 0.15 * P.holoFlash)), { color: TEAL, intensity: 1.1 * glow, fresnel: 0 });
    R.drawFx(D.holoRing, M.chain(M.translate(h.c), M.rotY(-t * 0.4), M.rotX(1.9), M.scale(0.75)), { color: LILAC, intensity: 1.2 * glow, fresnel: 0 });
  }

  function drawHexStroke(t, P) {
    if (P.hexGlow <= 0.001 && P.hexDissolve <= 0) return;
    var prog = P.hexStroke, pts = [], al = [], n = 72;
    var fade = 1 - E.smooth(0.0, 1.0, P.hexDissolve);
    for (var k = 0; k <= n; k++) {
      var u = k / n;
      if (u > prog + 1e-4) break;
      pts.push(ST.hexPoint(u));
      al.push((0.65 + 0.35 * Math.sin(u * 40 - t * 6)) * fade);
    }
    var col = V.scale(HONEY, (2.6 + 3.0 * P.hexFlash) * P.hexGlow);
    R.ribbonLine(pts, 0.013, col, al);
    R.drawRibbons();
  }

  function drawParticles(t, P, cam, bees) {
    // 阳光里的浮尘（只在光束中可见）
    var c = cam.pos;
    if (c[2] < 3.5 && !noBees) {
      dust.forEach(function (d, k) {
        var p = [d[0] + 0.15 * Math.sin(t * 0.21 + d[3]), d[1] + 0.1 * Math.sin(t * 0.17 + d[3] * 1.7) + 0.03 * t % 0.5 * 0, d[2] + 0.12 * Math.cos(t * 0.19 + d[3])];
        var dd = V.dist(p, c);
        if (dd > 9 || dd < 0.4) return;
        R.point(p, d[4], rgb('#fff0d0'), 0.55 * (0.6 + 0.4 * Math.sin(t * 1.3 + d[3] * 3)));
      });
      R.drawPoints(true, true);
    }
    // 咖啡热气
    if (P.mugTop && t > 11 && t < 17.5) {
      for (var k = 0; k < 26; k++) {
        var ph = (t * 0.42 + k / 26) % 1;
        var p2 = [P.mugTop[0] + 0.02 * Math.sin(ph * 7 + k) + ph * 0.02, P.mugTop[1] + ph * 0.2, P.mugTop[2] + 0.015 * Math.cos(ph * 5 + k * 2)];
        R.point(p2, 0.02 + ph * 0.05, rgb('#ffffff', 0.9), 0.16 * Math.sin(Math.PI * ph));
      }
      R.drawPoints(false);
    }
    // 光形消散的金色闪光、全息完成时的光点、向导眼睛亮起时的小闪光
    if (P.hexDissolve > 0 && P.hexDissolve < 1) {
      var rr = WS.rng(77);
      for (k = 0; k < 70; k++) {
        var u = rr(), q = ST.hexPoint(u), life = P.hexDissolve;
        var p3 = [q[0] + (rr() - 0.5) * 0.08 * life, q[1] + life * (0.1 + rr() * 0.15), q[2] + (rr() - 0.5) * 0.08 * life];
        R.point(p3, 0.012 * (1 - life * 0.5), HONEY, 1.2 * (1 - life) * (0.5 + rr()));
      }
    }
    if (P.hexGlow > 0.01 && P.hexStroke < 1 && P.penTip) R.point(P.penTip, 0.05, HONEY, 1.4 * P.hexGlow);
    if (P.holoFlash > 0.01) {
      var r2 = WS.rng(91), hc = [S.holoC[0], 1.3, S.holoC[2]];
      for (k = 0; k < 40; k++) {
        var dir = V.norm([r2() - 0.5, r2() - 0.4, r2() - 0.5]);
        R.point(V.madd(hc, dir, 0.1 + 0.25 * (1 - P.holoFlash)), 0.01, TEAL, 1.5 * P.holoFlash);
      }
    }
    R.drawPoints(true);
  }

  function placeScreen(t, P, vp) {
    var mon = S.monitor, w = mon.w / 2, h = mon.h / 2, z = mon.c[2] + 0.001;
    var corners = [[mon.c[0] - w, mon.c[1] + h, z], [mon.c[0] + w, mon.c[1] + h, z], [mon.c[0] + w, mon.c[1] - h, z], [mon.c[0] - w, mon.c[1] - h, z]];
    var cw = canvas.clientWidth, ch = canvas.clientHeight, pts = [];
    for (var k = 0; k < 4; k++) {
      var p = M.project(vp, corners[k]);
      if (p[3] <= 0.01) { screenImg.style.opacity = '0'; return; }
      pts.push([(p[0] * 0.5 + 0.5) * cw, (1 - (p[1] * 0.5 + 0.5)) * ch]);
    }
    screenImg.style.transform = homography(screenImg.naturalWidth, screenImg.naturalHeight, pts);
    screenImg.style.opacity = String(E.smooth(32.4, 33.6, t) * (1 - E.smooth(34.4, 35.0, t)));
  }

  // ---------------------------------------------------------------- 时钟
  var freeze = params.has('t') ? +params.get('t') : null;
  var from = params.has('from') ? +params.get('from') : 0;
  var started = false, t0 = 0, lastT = -1;
  var debug = params.has('debug') ? document.getElementById('debug') : null;
  var fpsAcc = 0, fpsN = 0, lastNow = 0, slowAcc = 0, slowN = 0;

  function loop(now) {
    var t = freeze !== null ? freeze : from + (now - t0) / 1000;
    if (t >= TOTAL && freeze === null) { frame(TOTAL); complete(); return; }
    frame(Math.max(0, t));
    // 自适应分辨率：较慢的设备上连续掉帧时逐级降低渲染分辨率（时间按真实时钟走，声画不脱节）。
    if (lastNow && freeze === null) {
      var dtf = now - lastNow;
      slowAcc += dtf; slowN++;
      if (slowN >= 45) {
        if (slowAcc / slowN > 27 && R.scale > 0.62) { R.scale *= 0.85; R.resize(true); }
        slowAcc = 0; slowN = 0;
      }
    }
    if (debug) {
      if (lastNow) { fpsAcc += now - lastNow; fpsN++; }
      if (fpsN >= 20) { debug.textContent = 't=' + t.toFixed(2) + '  ' + (1000 / (fpsAcc / fpsN)).toFixed(1) + ' fps  ' + R.w + '×' + R.h; fpsAcc = 0; fpsN = 0; }
    }
    lastNow = now;
    if (freeze !== null) { root.setAttribute('data-ready', '1'); return; }
    requestAnimationFrame(loop);
  }
  function start(ctx) {
    if (started) return;
    started = true;
    if (ctx && ctx.reduced_motion) { complete(); return; }
    // t0：短片 0 秒对应的 performance 时刻。由运行时给出的开场开始时间换算；旧版运行时没有该字段时，
    // 按收到 start 时已过去约 0.4 秒（页面与脚本加载）估计。领先量限制在 0–6 秒，防止时钟异常时整段跳过。
    var lead = 0.4;
    // 运行时在同一时刻开始加载并播放音乐文件，实测音乐实际出声比 started_at 晚约 0.07–0.23 秒（冷启动更晚），
    // 画面相应推迟 0.1 秒，让两种情况的声画偏差都在不易察觉的范围内。
    if (embedded && ctx && typeof ctx.started_at === 'number' && ctx.started_at > 0) lead = (Date.now() - ctx.started_at) / 1000 - 0.1;
    if (!embedded) lead = 0;
    lead = Math.max(0, Math.min(6, lead));
    t0 = performance.now() - lead * 1000;
    window.__firstDayClock = { lead: lead, started_at: ctx && ctx.started_at };
    requestAnimationFrame(loop);
  }
  if (window.WorkSwarmThemeSDK && embedded) WorkSwarmThemeSDK.onStart(start);
  else start({});
  window.__firstDay = { frame: frame, R: R, S: S, kit: kit };
})();
