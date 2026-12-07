/*
 * 蜂巢第一天 · 场景（办公室）
 * 坐标：米，y 向上，入口门墙在 z = 3，办公室向 -z 延伸到 z = -20.5；左侧（-x）是弧面玻璃幕墙，阳光从这里斜射进来。
 * 静态物体按材质合并成少量网格；需要动画的道具（门、椅子、全息、雕塑、书本……）单独保存在 set.dyn。
 */
(function () {
  'use strict';

  var WS = window.WS, M = WS.m4, V = WS.v3, G = WS.geom, E = WS.ease, rgb = WS.rgb;

  var DOOR_Z = 3.0, OUTER_Z = 3.9, CEIL = 3.6, HEX_R = 1.42;

  // ---------------------------------------------------------------- 材质
  var MAT = {
    wall: { albedo: rgb('#f0e6d8'), rough: 0.88, pattern: 11, pat: [CEIL, 0, 0, 0] },
    wallCool: { albedo: rgb('#e9ebee'), rough: 0.85, pattern: 11, pat: [3.2, 0, 0, 0] },
    ceiling: { albedo: rgb('#f6f2eb'), rough: 0.9 },
    floor: { albedo: rgb('#ecdfcb'), albedo2: rgb('#d3bc9a'), rough: 0.3, pattern: 1, pat: [1.2, 0.006, 0, 0], blob: true },
    floorCool: { albedo: rgb('#e2e2e0'), albedo2: rgb('#cfd0d2'), rough: 0.3, pattern: 1, pat: [1.0, 0.006, 0, 0], blob: true },
    gold: { albedo: rgb('#dcc08c'), rough: 0.3, metal: 1, pattern: 4 },
    goldSoft: { albedo: rgb('#d2b27a'), rough: 0.45, metal: 1, pattern: 4 },
    white: { albedo: rgb('#f4f0ea'), rough: 0.5 },
    whiteGloss: { albedo: rgb('#f6f3ee'), rough: 0.22, pattern: 10 },
    oak: { albedo: rgb('#d2a676'), albedo2: rgb('#a87a4c'), rough: 0.5, pattern: 2, pat: [1, 0, 0, 0] },
    felt: { albedo: rgb('#e8ddcc'), rough: 0.95, pattern: 6 },
    feltHoney: { albedo: rgb('#eebf63'), rough: 0.95, pattern: 6 },
    feltLilac: { albedo: rgb('#c7b7e0'), rough: 0.95, pattern: 6 },
    cushion: { albedo: rgb('#efe3cf'), rough: 0.9, pattern: 3, pat: [60, 0, 0, 0], wrap: 0.3 },
    cushionLilac: { albedo: rgb('#b8a5d8'), rough: 0.9, pattern: 3, pat: [60, 0, 0, 0], wrap: 0.3 },
    charcoal: { albedo: rgb('#2c2b30'), rough: 0.42 },
    leaf: { albedo: rgb('#7ea85a'), albedo2: rgb('#2f5a2c'), rough: 0.55, pattern: 7, wrap: 0.4 },
    leafDark: { albedo: rgb('#6c9a4e'), albedo2: rgb('#244a26'), rough: 0.55, pattern: 7, wrap: 0.4 },
    pot: { albedo: rgb('#efe9df'), rough: 0.3, pattern: 10 },
    potHoney: { albedo: rgb('#e9b450'), rough: 0.35, pattern: 10 },
    soil: { albedo: rgb('#4a3a2c'), rough: 0.95 },
    sky: { albedo: [0, 0, 0], pattern: 9, pat: [0.6, 0, 0, 0] },
    terrace: { albedo: rgb('#e9dfcd'), albedo2: rgb('#d5c3a6'), rough: 0.6, pattern: 1, pat: [1.4, 0.008, 0, 0] },
    hedge: { albedo: rgb('#88a85c'), albedo2: rgb('#41662f'), rough: 0.8, pattern: 7, wrap: 0.5 },
    book1: { albedo: rgb('#c9a56b'), rough: 0.7 }, book2: { albedo: rgb('#8f7fc0'), rough: 0.7 },
    book3: { albedo: rgb('#e9e2d4'), rough: 0.7 }, book4: { albedo: rgb('#5fa7a8'), rough: 0.7 },
    paper: { albedo: rgb('#f7f3ea'), rough: 0.8 }
  };

  // ---------------------------------------------------------------- 构建辅助
  function Builder(R) { this.R = R; this.buckets = {}; this.items = []; }
  Builder.prototype.add = function (g, m, matKey, opts) {
    var key = matKey + (opts && opts.noCast ? ':nc' : '');
    var b = this.buckets[key] || (this.buckets[key] = { mat: matKey, list: [], cast: !(opts && opts.noCast) });
    b.list.push(m ? G.transform(g, m) : g);
  };
  Builder.prototype.finish = function () {
    var R = this.R, out = [];
    for (var k in this.buckets) {
      var b = this.buckets[k];
      var mat = typeof b.mat === 'string' ? MAT[b.mat] : b.mat;
      out.push({ mesh: new WS.Mesh(R.gl, G.merge(b.list)), model: M.identity(), mat: mat, cast: b.cast });
    }
    return out;
  };

  function T(x, y, z) { return M.translate(x, y, z); }
  function box(w, h, d, r) { return G.box(w, h, d, r === undefined ? Math.min(0.02, w / 4, h / 4, d / 4) : r, 3); }

  // 圆角六边形扫掠框（XY 平面，开口可选）：profile 为截面 [u, v, nu, nv]。
  function sweepOpen(path, prof) {
    var g = { pos: [], nrm: [], uv: [], idx: [] }, n = path.length, m = prof.length;
    for (var i = 0; i < n; i++) {
      var a = path[Math.max(0, i - 1)], p = path[i], b = path[Math.min(n - 1, i + 1)];
      var t = V.norm([b[0] - a[0], b[1] - a[1], 0]), o = [t[1], -t[0]];
      for (var j = 0; j <= m; j++) {
        var q = prof[j % m];
        g.pos.push(p[0] + o[0] * q[0], p[1] + o[1] * q[0], q[1]);
        g.nrm.push(o[0] * q[2], o[1] * q[2], q[3]);
        g.uv.push(i / (n - 1), j / m);
      }
    }
    for (i = 0; i < n - 1; i++) {
      for (j = 0; j < m; j++) {
        var c0 = i * (m + 1) + j, c1 = c0 + m + 1;
        g.idx.push(c0, c1, c0 + 1, c0 + 1, c1, c1 + 1);
      }
    }
    return g;
  }

  // 六边形单元（尖顶，轴线沿 z）：外半径 R，壁厚 th，深 d，用于蜂巢墙与工作舱。
  function hexCell(R, th, d, rounded) {
    var path = G.roundedPath(G.hexVerts(R, false), rounded || 0.05, 4);
    var prof = G.roundRectProfile(th, d, Math.min(0.02, th / 3), 3, -th / 2, d / 2);
    return G.sweep(path, prof);
  }

  // 叶片：沿 +y 生长、略带弯曲的叶形条带（uv.x 横向、uv.y 沿叶长）。
  function leafGeom(len, wid, bend, seg) {
    var g = { pos: [], nrm: [], uv: [], idx: [] }; seg = seg || 10;
    for (var i = 0; i <= seg; i++) {
      var t = i / seg, w = Math.sin(Math.PI * Math.pow(t, 0.8)) * wid * (1 - 0.25 * t);
      var y = t * len, z = bend * t * t * len;
      for (var k = -1; k <= 1; k++) {
        var x = k * w;
        var fold = Math.abs(k) * w * 0.25;
        g.pos.push(x, y, z + fold);
        var n = V.norm([0, -2 * bend * t, 1]);
        g.nrm.push(n[0] - k * 0.25, n[1], n[2]);
        g.uv.push((k + 1) / 2, t);
      }
    }
    for (i = 0; i < seg; i++) {
      for (k = 0; k < 2; k++) {
        var a = i * 3 + k, b = a + 3;
        g.idx.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
    return g;
  }

  // 盆栽：圆角花盆 + 若干叶片（确定性随机）。
  function plant(B, x, z, s, seed, potMat, leafMat, tall, y0) {
    var rnd = WS.rng(seed); y0 = y0 || 0;
    var potH = 0.42 * s, potR = 0.24 * s;
    B.add(G.lathe([[0, 0], [potR * 0.82, 0, true], [potR * 0.92, potH * 0.1], [potR, potH * 0.85], [potR * 1.02, potH, true], [potR * 0.93, potH, true], [potR * 0.9, potH * 0.92], [0, potH * 0.92]], { seg: 36 }), T(x, y0, z), potMat || 'pot');
    B.add(G.cylinder(potR * 0.9, 0.01, 0, 24), T(x, y0 + potH * 0.9, z), 'soil');
    var n = tall ? 14 : 11;
    for (var i = 0; i < n; i++) {
      var a = i / n * Math.PI * 2 + rnd() * 0.5, len = (tall ? 0.9 : 0.55) * s * (0.7 + rnd() * 0.5);
      var tilt = 0.35 + rnd() * 0.5;
      var m = M.chain(T(x, y0 + potH * 0.92, z), M.rotY(a), M.rotX(-tilt), M.rotZ((rnd() - 0.5) * 0.4));
      B.add(leafGeom(len, (tall ? 0.09 : 0.08) * s * (0.8 + rnd() * 0.4), 0.35 + rnd() * 0.3, 10), m, rnd() < 0.5 ? (leafMat || 'leaf') : 'leafDark', { noCast: false });
    }
  }

  // ---------------------------------------------------------------- 文字与图形纹理
  function signCanvas() {
    return WS.textCanvas(2048, 384, function (g, w, h) {
      g.clearRect(0, 0, w, h);
      g.font = '600 236px ' + WS.FONT;
      g.textBaseline = 'middle';
      var text = 'WorkSwarm', tw = g.measureText(text).width;
      var icon = 250, gap = 70, total = icon + gap + tw, x0 = (w - total) / 2, cy = h / 2;
      // 六边形标志（两层嵌套）
      function hex(cx, cy2, r) { g.beginPath(); for (var k = 0; k < 6; k++) { var a = Math.PI / 6 + k * Math.PI / 3; g[k ? 'lineTo' : 'moveTo'](cx + Math.cos(a) * r, cy2 + Math.sin(a) * r); } g.closePath(); }
      var grad = g.createLinearGradient(0, cy - 120, 0, cy + 120);
      grad.addColorStop(0, '#fff1cf'); grad.addColorStop(0.5, '#e7c27b'); grad.addColorStop(1, '#b98b45');
      g.fillStyle = grad; g.strokeStyle = grad;
      g.lineWidth = 26; hex(x0 + icon / 2, cy, icon * 0.44); g.stroke();
      hex(x0 + icon / 2, cy, icon * 0.2); g.fill();
      g.fillText(text, x0 + icon + gap, cy + 8);
    });
  }

  function nameCardCanvas() {
    return WS.textCanvas(1024, 384, function (g, w, h) {
      var bg = g.createLinearGradient(0, 0, 0, h); bg.addColorStop(0, '#fbf8f2'); bg.addColorStop(1, '#f1ebe0');
      g.fillStyle = bg; g.fillRect(0, 0, w, h);
      g.strokeStyle = 'rgba(196, 160, 96, .9)'; g.lineWidth = 6; g.strokeRect(22, 22, w - 44, h - 44);
      g.font = '600 132px ' + WS.FONT; g.textAlign = 'center'; g.textBaseline = 'middle';
      var tw = g.measureText('WorkSwarm').width, x = w / 2 - tw / 2;
      g.textAlign = 'left';
      var work = g.measureText('Work').width;
      g.fillStyle = '#6f4fc0'; g.fillText('Work', x, h / 2 + 4);
      g.fillStyle = '#d69a1c'; g.fillText('Swarm', x + work, h / 2 + 4);
      g.fillStyle = 'rgba(160, 128, 80, .85)';
      for (var k = 0; k < 6; k++) {
        g.beginPath();
        var cx = w / 2 + (k - 2.5) * 26, cy = h - 62;
        for (var j = 0; j < 6; j++) { var a = Math.PI / 6 + j * Math.PI / 3; g[j ? 'lineTo' : 'moveTo'](cx + Math.cos(a) * 8, cy + Math.sin(a) * 8); }
        g.closePath(); g.fill();
      }
    });
  }

  // 电脑开机画面：柔和底色 + 居中的 WorkSwarm 字标（随后淡出为干净的屏幕区域）。
  function bootCanvas() {
    return WS.textCanvas(1600, 1000, function (g, w, h) {
      g.clearRect(0, 0, w, h);
      g.font = '600 150px ' + WS.FONT; g.textBaseline = 'middle';
      var tw = g.measureText('WorkSwarm').width, work = g.measureText('Work').width, x = w / 2 - tw / 2, y = h * 0.5;
      g.fillStyle = '#6f4fc0'; g.fillText('Work', x, y);
      g.fillStyle = '#e0a020'; g.fillText('Swarm', x + work, y);
    });
  }

  // 环境显示屏的抽象数据画面（不含文字）。
  function panelCanvas(kind, seed) {
    var rnd = WS.rng(seed);
    return WS.textCanvas(512, 320, function (g, w, h) {
      g.fillStyle = 'rgba(8, 26, 34, 0.0)'; g.clearRect(0, 0, w, h);
      g.strokeStyle = 'rgba(150, 240, 245, .85)'; g.fillStyle = 'rgba(150, 240, 245, .85)'; g.lineWidth = 4;
      g.strokeRect(10, 10, w - 20, h - 20);
      if (kind === 0) {
        g.beginPath();
        for (var i = 0; i <= 40; i++) { var x = 30 + i / 40 * (w - 60), y = h * 0.6 - Math.sin(i * 0.35 + seed) * 50 - rnd() * 30; g[i ? 'lineTo' : 'moveTo'](x, y); }
        g.stroke();
        for (i = 0; i < 8; i++) g.fillRect(40 + i * 56, h - 40 - rnd() * 70, 30, 30 + rnd() * 50);
      } else {
        for (i = 0; i < 6; i++) { g.globalAlpha = 0.4 + rnd() * 0.6; g.fillRect(30, 30 + i * 42, 120 + rnd() * 300, 18); }
        g.globalAlpha = 1;
        g.beginPath(); g.arc(w - 90, h / 2, 60, -Math.PI / 2, -Math.PI / 2 + Math.PI * 1.4); g.stroke();
      }
    });
  }

  // ---------------------------------------------------------------- 场景
  WS.buildSet = function (R) {
    var gl = R.gl, B = new Builder(R), S = { dyn: {}, glass: [], fx: [], tex: {} };
    var i, k, z;

    // ---- 走廊（门外，偏冷）：外墙在 z = OUTER_Z，墙后是一段前厅，前厅尽头才是办公室的玻璃门（z = DOOR_Z）。
    var OZ = OUTER_Z, CZ1 = 11.2, corrLen = CZ1 - OZ;
    B.add(G.plane(7, CZ1 - DOOR_Z + 0.2, 1, 1), T(0, 0, (CZ1 + DOOR_Z) / 2), 'floorCool');
    B.add(box(0.3, 3.3, corrLen, 0.01), T(-3.5, 1.65, (OZ + CZ1) / 2), 'wallCool');
    B.add(box(0.3, 3.3, corrLen, 0.01), T(3.5, 1.65, (OZ + CZ1) / 2), 'wallCool');
    B.add(box(7.3, 0.2, corrLen, 0.01), T(0, 3.4, (OZ + CZ1) / 2), 'ceiling');
    B.add(box(7.3, 3.3, 0.2, 0.01), T(0, 1.65, CZ1 + 0.1), 'wallCool');
    S.fx.push({ mesh: new WS.Mesh(gl, box(0.08, 0.02, corrLen - 0.8, 0.005)), model: T(-1.7, 3.29, (OZ + CZ1) / 2), fx: { color: rgb('#dfeaff'), intensity: 2.6 } });
    S.fx.push({ mesh: new WS.Mesh(gl, box(0.08, 0.02, corrLen - 0.8, 0.005)), model: T(1.7, 3.29, (OZ + CZ1) / 2), fx: { color: rgb('#dfeaff'), intensity: 2.6 } });
    plant(B, -2.55, OZ + 0.8, 1.25, 11, 'pot', 'leaf', true);
    B.add(box(1.5, 0.42, 0.45, 0.06), M.chain(T(-3.05, 0.21, OZ + 2.9), M.rotY(Math.PI / 2)), 'white');

    var cy = HEX_R * Math.sqrt(3) / 2, top = cy * 2, hx = HEX_R;
    // 带六边形洞口的墙：矩形块 + 四个斜边三角填充。
    function hexWall(z0, depth, height, halfW, mat) {
      B.add(box(halfW - hx, height, depth, 0.004), T(-(hx + (halfW - hx) / 2), height / 2, z0 + depth / 2), mat);
      B.add(box(halfW - hx, height, depth, 0.004), T(hx + (halfW - hx) / 2, height / 2, z0 + depth / 2), mat);
      B.add(box(hx * 2, height - top, depth, 0.004), T(0, top + (height - top) / 2, z0 + depth / 2), mat);
      [[1, 1], [-1, 1], [1, -1], [-1, -1]].forEach(function (sg) {
        var sx = sg[0], up = sg[1] > 0;
        var tri = up ? [[sx * hx / 2, top], [sx * hx, cy], [sx * hx, top]] : [[sx * hx, cy], [sx * hx / 2, 0], [sx * hx, 0]];
        var a = tri[0], b = tri[1], c = tri[2];
        if ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) < 0) tri = [a, c, b];
        B.add(G.prism(tri, depth), T(0, 0, z0), mat);
      });
    }
    // 沿六边形五条边（底边开口）的开放路径。
    var hv = G.hexVerts(HEX_R, true, 0, cy);
    var framePath = G.roundedPath(hv, 0.14, 6).filter(function (p) { return p[1] > 0.004; });
    var startIdx = 0, minA = 1e9;
    framePath.forEach(function (p, idx) { var a = Math.atan2(p[1] - cy, p[0]); a = a < -Math.PI / 2 ? a + Math.PI * 2 : a; if (a < minA) { minA = a; startIdx = idx; } });
    framePath = framePath.slice(startIdx).concat(framePath.slice(0, startIdx));
    framePath = [[HEX_R / 2 + 0.002, 0]].concat(framePath.filter(function (p) { return p[1] > 0.02; })).concat([[-HEX_R / 2 - 0.002, 0]]);
    function portal(zc, depth, width) {
      B.add(sweepOpen(framePath, G.roundRectProfile(width, depth, 0.06, 4, width / 2, 0)), T(0, 0, zc), 'white');
      B.add(sweepOpen(framePath, G.roundRectProfile(0.05, depth + 0.04, 0.015, 2, 0.02, 0)), T(0, 0, zc), 'gold');
      S.fx.push({ mesh: new WS.Mesh(gl, sweepOpen(framePath, G.roundRectProfile(0.012, 0.012, 0.004, 1, -0.006, depth / 2 - 0.04))), model: T(0, 0, zc), fx: { color: rgb('#ffd9a0'), intensity: 3.2 } });
      S.fx.push({ mesh: new WS.Mesh(gl, sweepOpen(framePath, G.roundRectProfile(0.012, 0.012, 0.004, 1, -0.006, -depth / 2 + 0.04))), model: T(0, 0, zc), fx: { color: rgb('#ffd9a0'), intensity: 2.2 } });
    }
    // 外墙 + 外门框（厚重、向走廊凸出）
    hexWall(OZ, 0.12, 3.3, 3.35, 'wallCool');
    portal(OZ + 0.1, 0.44, 0.32);
    // 前厅：外墙与玻璃门之间的小空间（向导藏在右侧）。
    B.add(box(0.12, 3.0, OZ - DOOR_Z - 0.1, 0.004), T(-2.45, 1.5, (OZ + DOOR_Z) / 2 + 0.05), 'wallCool');
    B.add(box(0.12, 3.0, OZ - DOOR_Z - 0.1, 0.004), T(2.45, 1.5, (OZ + DOOR_Z) / 2 + 0.05), 'wallCool');
    B.add(box(5.0, 0.12, OZ - DOOR_Z, 0.004), T(0, 3.0, (OZ + DOOR_Z) / 2), 'wallCool');
    S.fx.push({ mesh: new WS.Mesh(gl, box(4.6, 0.015, 0.03, 0.004)), model: T(0, 2.93, OZ - 0.12), fx: { color: rgb('#ffe3b8'), intensity: 1.2 } });
    // 办公室门墙（玻璃门所在）+ 内门框
    hexWall(DOOR_Z - 0.15, 0.3, CEIL, 3.35, 'wall');
    portal(DOOR_Z + 0.02, 0.36, 0.2);

    // 门牌：外墙门洞上方的香槟金分层立体字 + 背光晕。
    var signTex = WS.canvasTexture(gl, signCanvas());
    S.tex.sign = signTex;
    S.sign = { mesh: new WS.Mesh(gl, G.quad(2.2, 0.4125)), y: 2.93, z: OZ + 0.125 };
    S.signHalo = { mesh: new WS.Mesh(gl, G.quad(2.9, 0.7)) };
    var wallD = 0.3;

    // 门扇：两扇半六边形磨砂玻璃（带细六边形蚀刻）+ 香槟金边框，向两侧滑入墙内。
    var halfR = [[0, 0.02], [HEX_R / 2 - 0.02, 0.02], [HEX_R - 0.03, cy], [HEX_R / 2 - 0.02, top - 0.02], [0, top - 0.02]];
    var halfL = halfR.map(function (p) { return [-p[0], p[1]]; }).reverse();
    function panelGeom(poly) { return G.extrude(poly, 0.03, 0.008, 2); }
    function panelFrame(poly) {
      var pts = poly.slice(); var prof = G.roundRectProfile(0.035, 0.05, 0.01, 2, 0.0, 0.015);
      return G.sweep(pts, prof);
    }
    S.dyn.doorGlassR = new WS.Mesh(gl, panelGeom(halfR));
    S.dyn.doorGlassL = new WS.Mesh(gl, panelGeom(halfL));
    S.dyn.doorFrameR = new WS.Mesh(gl, panelFrame(halfR));
    S.dyn.doorFrameL = new WS.Mesh(gl, panelFrame(halfL));
    S.dyn.doorHandle = new WS.Mesh(gl, G.box(0.03, 0.7, 0.05, 0.012, 3));

    // ---- 办公室地面、天花、墙
    var ZF = -20.5, len = DOOR_Z - 0.15 - ZF;
    B.add(G.plane(12.5, len, 1, 1), T(-0.5, 0, (DOOR_Z - 0.15 + ZF) / 2), 'floor');
    B.add(box(12.5, 0.25, len, 0.01), T(-0.5, CEIL + 0.125, (DOOR_Z - 0.15 + ZF) / 2), 'ceiling');
    B.add(box(12.5, CEIL, 0.3, 0.01), T(-0.5, CEIL / 2, ZF - 0.15), 'wall');
    // 门墙内侧（办公室一侧）延伸到玻璃
    B.add(box(2.7, CEIL, wallD, 0.005), T(-4.69, CEIL / 2, DOOR_Z), 'wall');
    B.add(box(2.45, CEIL, wallD, 0.005), T(4.57, CEIL / 2, DOOR_Z), 'wall');

    // 天花：平整的暖白顶面，两侧隐藏灯槽；只在入口与通道中段各有一处大型六边形灯饰（保持留白）。
    S.fx.push({ mesh: new WS.Mesh(gl, box(0.05, 0.02, len - 1.0, 0.005)), model: T(-3.6, CEIL - 0.02, (DOOR_Z + ZF) / 2), fx: { color: rgb('#ffdcaa'), intensity: 2.2 } });
    S.fx.push({ mesh: new WS.Mesh(gl, box(0.05, 0.02, len - 1.0, 0.005)), model: T(3.9, CEIL - 0.02, (DOOR_Z + ZF) / 2), fx: { color: rgb('#ffdcaa'), intensity: 2.2 } });
    B.add(box(0.5, 0.06, len - 0.8, 0.02), T(-3.6, CEIL - 0.07, (DOOR_Z + ZF) / 2), 'white');
    B.add(box(0.5, 0.06, len - 0.8, 0.02), T(3.9, CEIL - 0.07, (DOOR_Z + ZF) / 2), 'white');
    [[0.2, 0.9, 1.25], [0.25, -8.8, 1.45]].forEach(function (cf) {
      var m = M.chain(T(cf[0], CEIL - 0.04, cf[1]), M.rotX(Math.PI / 2));
      B.add(hexCell(cf[2], 0.1, 0.08, 0.12), m, 'white');
      B.add(hexCell(cf[2] - 0.12, 0.03, 0.1, 0.1), m, 'gold');
      S.fx.push({ mesh: new WS.Mesh(gl, hexCell(cf[2] - 0.2, 0.025, 0.02, 0.1)), model: M.chain(T(cf[0], CEIL - 0.1, cf[1]), M.rotX(Math.PI / 2)), fx: { color: rgb('#ffe2b0'), intensity: 2.4 } });
    });

    // ---- 左侧弧面玻璃幕墙
    function glassX(zz) { return -5.0 - 0.85 * Math.sin(Math.PI * (2.85 - zz) / 23.35); }
    var mull = [], glassPanels = [], hexLattice = [];
    var zs = [];
    for (z = 2.85; z >= ZF - 0.01; z -= 1.5) zs.push(z);
    for (i = 0; i < zs.length; i++) {
      var zz = zs[i], xx = glassX(zz);
      mull.push(G.transform(G.box(0.07, CEIL, 0.16, 0.02, 2), M.chain(T(xx, CEIL / 2, zz), M.rotY(Math.atan2(glassX(zz - 0.1) - glassX(zz + 0.1), -0.2)))));
      if (i < zs.length - 1) {
        var z2 = zs[i + 1], x2 = glassX(z2), mz = (zz + z2) / 2, mx = glassX(mz);
        var ang = Math.atan2(x2 - xx, z2 - zz), wdt = Math.hypot(x2 - xx, z2 - zz);
        var pm = M.chain(T(mx, 0, mz), M.rotY(ang + Math.PI / 2));
        glassPanels.push(G.transform(G.quad(wdt, CEIL - 0.1), M.mul(pm, T(0, CEIL / 2, 0))));
        // 上部蜂巢格栅：在玻璃内侧的一排六边形框，投下蜂巢形光斑。
        for (k = 0; k < 2; k++) {
          var hzR = 0.36;
          var hxPos = (k - 0.5) * wdt * 0.5;
          hexLattice.push(G.transform(hexCell(hzR, 0.035, 0.12, 0.03), M.chain(pm, T(hxPos, 3.08, 0.05))));
          hexLattice.push(G.transform(hexCell(hzR, 0.035, 0.12, 0.03), M.chain(pm, T(hxPos + wdt * 0.25, 3.08 - 0.62, 0.05))));
        }
        // 底部窗台横框、顶部横框
        mull.push(G.transform(G.box(wdt + 0.02, 0.12, 0.18, 0.02, 2), M.mul(pm, T(0, 0.06, 0))));
        mull.push(G.transform(G.box(wdt + 0.02, 0.08, 0.16, 0.02, 2), M.mul(pm, T(0, 2.2, 0))));
      }
    }
    B.add(G.merge(mull), null, 'gold');
    B.add(G.merge(hexLattice), null, 'goldSoft');
    S.glass.push({ mesh: new WS.Mesh(gl, G.merge(glassPanels)), model: M.identity(), glass: { tint: [0.96, 0.98, 1.0], base: 0.03, frost: 0, edge: 0 } });
    // 窗外：露台、矮篱与天空远景
    B.add(G.plane(14, 30, 1, 1), T(-12.5, -0.02, -8), 'terrace', { noCast: true });
    for (z = 1.5; z > -20; z -= 3.1) B.add(G.box(1.2, 0.55 + 0.25 * Math.sin(z * 1.7), 2.4, 0.25, 3), T(-8.4, 0.3, z), 'hedge', { noCast: true });
    S.sky = { mesh: new WS.Mesh(gl, G.lathe([[60, -8], [60, 40]], { seg: 48 })), model: T(-10, 0, -8) };

    // ---- 右侧：蜂巢墙（局部）与墙面
    B.add(box(0.3, CEIL, len, 0.01), T(5.65, CEIL / 2, (DOOR_Z - 0.15 + ZF) / 2), 'wall');
    // 蜂巢陈列架：两段，尖顶六边形格，部分格子放书、植物、柔光，其余是毛毡背板。
    var cellR = 0.42, cellW = cellR * Math.sqrt(3), cellRowH = cellR * 1.5;
    function honeyWall(z0, z1, rows, y0, seed) {
      var rnd = WS.rng(seed), cells = [], backs = { felt: [], feltHoney: [], feltLilac: [] }, glow = [];
      for (var r = 0; r < rows; r++) {
        for (var zc = z0 - (r % 2) * cellW / 2; zc > z1; zc -= cellW) {
          var y = y0 + r * cellRowH;
          var m = M.chain(T(5.5 - 0.22, y, zc), M.rotY(-Math.PI / 2));
          cells.push(G.transform(hexCell(cellR, 0.04, 0.44, 0.04), m));
          var roll = rnd();
          var backKind = roll < 0.55 ? 'felt' : roll < 0.75 ? 'feltHoney' : 'feltLilac';
          backs[backKind].push(G.transform(G.extrude(G.roundedPath(G.hexVerts(cellR - 0.04, false), 0.03, 3), 0.02, 0.005, 1), M.chain(T(5.5 - 0.02, y, zc), M.rotY(-Math.PI / 2))));
          var c2 = rnd();
          if (c2 < 0.22) {
            // 一摞书
            for (var bk = 0; bk < 3 + Math.floor(rnd() * 3); bk++) {
              var bh = 0.2 + rnd() * 0.1;
              B.add(G.box(0.16, bh, 0.035 + rnd() * 0.02, 0.006, 2), M.chain(T(5.38, y - cellR * 0.5 + bh / 2 + 0.03, zc - 0.12 + bk * 0.05), M.rotX((rnd() - 0.5) * 0.1)), ['book1', 'book2', 'book3', 'book4'][Math.floor(rnd() * 4)]);
            }
          } else if (c2 < 0.36) {
            plant(B, 5.33, zc, 0.38, Math.floor(rnd() * 1000), 'pot', 'leaf', false, y - cellR * 0.55);
          } else if (c2 < 0.44) {
            glow.push(G.transform(G.extrude(G.roundedPath(G.hexVerts(cellR - 0.08, false), 0.03, 3), 0.01, 0, 1), M.chain(T(5.5 - 0.035, y, zc), M.rotY(-Math.PI / 2))));
          }
        }
      }
      B.add(G.merge(cells), null, 'white');
      for (var kk in backs) if (backs[kk].length) B.add(G.merge(backs[kk]), null, kk);
      if (glow.length) S.fx.push({ mesh: new WS.Mesh(gl, G.merge(glow)), model: M.identity(), fx: { color: rgb('#ffcf7a'), intensity: 1.4 } });
    }
    honeyWall(2.3, -1.6, 3, 0.75, 7);
    honeyWall(-9.0, -13.6, 3, 0.75, 13);
    // 墙面底部与顶部的隐藏灯带（右墙）
    S.fx.push({ mesh: new WS.Mesh(gl, box(0.02, 0.02, len - 0.6, 0.004)), model: T(5.48, 0.06, (DOOR_Z + ZF) / 2), fx: { color: rgb('#ffd59a'), intensity: 2.0 } });
    S.fx.push({ mesh: new WS.Mesh(gl, box(0.02, 0.02, len - 0.6, 0.004)), model: T(5.48, CEIL - 0.08, (DOOR_Z + ZF) / 2), fx: { color: rgb('#ffd59a'), intensity: 2.4 } });

    // ---- 工程区（左，z ≈ -2.5）：六边形全息工作台
    var holoC = [-2.15, 0, -2.45];
    S.holoC = holoC;
    B.add(G.lathe([[0, 0], [0.42, 0, true], [0.42, 0.05, true], [0.2, 0.08], [0.16, 0.82, true], [0.62, 0.86, true], [0.64, 0.9], [0.62, 0.94, true], [0, 0.94]], { seg: 6, flat: true, phase: Math.PI / 6 }), T(holoC[0], 0, holoC[2]), 'whiteGloss');
    B.add(G.lathe([[0.58, 0.93], [0.6, 0.945], [0.0, 0.945]], { seg: 6, flat: true, phase: Math.PI / 6 }), T(holoC[0], 0, holoC[2]), 'charcoal');
    S.fx.push({ mesh: new WS.Mesh(gl, G.lathe([[0.555, 0.946], [0.565, 0.948], [0.575, 0.946]], { seg: 6, flat: true, phase: Math.PI / 6 })), model: T(holoC[0], 0, holoC[2]), fx: { color: rgb('#5fe0e8'), intensity: 3.0 } });
    // 背后两块悬浮显示屏
    S.panels = [];
    [[-3.9, 1.65, -1.6, 0.9, 0], [-3.7, 1.55, -3.5, 1.1, 1], [3.55, 1.7, -5.3, -1.25, 0]].forEach(function (pp, idx) {
      var tex = WS.canvasTexture(gl, panelCanvas(pp[4], 5 + idx));
      S.panels.push({ mesh: new WS.Mesh(gl, G.quad(0.9, 0.56)), model: M.chain(T(pp[0], pp[1], pp[2]), M.rotY(pp[3])), tex: tex });
      B.add(G.box(0.03, 0.03, 0.4, 0.01, 2), M.chain(T(pp[0], pp[1] - 0.6, pp[2]), M.rotY(pp[3]), M.rotX(Math.PI / 2)), 'gold');
    });

    // ---- 研究区（右，z ≈ -6.3）：大型六边形工作舱（墙内凹龛）+ 书架 + 小圆桌
    var podZ = -6.4;
    S.podZ = podZ;
    var podM = M.chain(T(5.5, 1.5, podZ), M.rotY(-Math.PI / 2));
    B.add(hexCell(1.45, 0.16, 0.9, 0.12), M.mul(podM, T(0, 0, -0.2)), 'white');
    B.add(sweepOpenRing(1.45 + 0.08, 0.05), M.mul(podM, T(0, 0, 0.26)), 'gold');
    B.add(G.extrude(G.roundedPath(G.hexVerts(1.3, false), 0.1, 4), 0.04, 0.01, 2), M.mul(podM, T(0, 0, -0.62)), 'feltLilac');
    // 舱内弧形书架（几层书）
    for (k = 0; k < 3; k++) {
      var sy = 0.6 + k * 0.55;
      B.add(G.box(0.34, 0.03, 1.6, 0.01, 2), T(5.12, sy, podZ), 'oak');
      var rnd2 = WS.rng(40 + k);
      for (var bz = podZ - 0.72; bz < podZ + 0.72; bz += 0.05 + rnd2() * 0.03) {
        var bh2 = 0.22 + rnd2() * 0.18;
        B.add(G.box(0.24, bh2, 0.035 + rnd2() * 0.02, 0.006, 2), M.chain(T(5.16, sy + 0.015 + bh2 / 2, bz), M.rotX((rnd2() - 0.5) * 0.06)), ['book1', 'book2', 'book3', 'book4'][Math.floor(rnd2() * 4)]);
      }
    }
    S.fx.push({ mesh: new WS.Mesh(gl, sweepOpenRing(1.3, 0.012)), model: M.mul(podM, T(0, 0, 0.27)), fx: { color: rgb('#ffe0a8'), intensity: 2.2 } });
    // 小圆桌 + 纸张
    B.add(G.lathe([[0, 0], [0.22, 0, true], [0.22, 0.02, true], [0.04, 0.04], [0.035, 0.7, true], [0.32, 0.72, true], [0.33, 0.74], [0.32, 0.76, true], [0, 0.76]], { seg: 40 }), T(3.2, 0, -7.4), 'whiteGloss');
    B.add(G.box(0.24, 0.012, 0.32, 0.003, 1), M.chain(T(3.16, 0.766, -7.42), M.rotY(0.3)), 'paper');
    B.add(G.box(0.24, 0.008, 0.32, 0.003, 1), M.chain(T(3.22, 0.778, -7.36), M.rotY(-0.2)), 'paper');

    // ---- 休息区（左，z ≈ -6）：两张圆润的休闲椅 + 大盆栽
    function lounge(x, zz, yaw) {
      var m = M.chain(T(x, 0, zz), M.rotY(yaw));
      B.add(G.box(0.8, 0.36, 0.76, 0.16, 4), M.mul(m, T(0, 0.3, 0)), 'cushion');
      B.add(G.box(0.8, 0.5, 0.2, 0.1, 4), M.mul(m, T(0, 0.65, -0.3)), 'cushion');
      B.add(G.cylinder(0.04, 0.12, 0.01, 12), M.mul(m, T(0.3, 0, 0.28)), 'gold');
      B.add(G.cylinder(0.04, 0.12, 0.01, 12), M.mul(m, T(-0.3, 0, 0.28)), 'gold');
      B.add(G.cylinder(0.04, 0.12, 0.01, 12), M.mul(m, T(0.3, 0, -0.28)), 'gold');
      B.add(G.cylinder(0.04, 0.12, 0.01, 12), M.mul(m, T(-0.3, 0, -0.28)), 'gold');
    }
    lounge(-3.7, -5.6, 0.9);
    lounge(-3.9, -7.0, 1.6);
    B.add(G.cylinder(0.36, 0.42, 0.04, 6), M.chain(T(-3.0, 0, -6.3), M.rotY(Math.PI / 6)), 'oak');
    plant(B, -4.4, -4.4, 1.5, 21, 'potHoney', 'leaf', true);
    plant(B, -4.5, -8.4, 1.3, 23, 'pot', 'leaf', true);

    // ---- 设计区（左，z ≈ -10.2）：六边形展台 + 情绪板
    var plinthC = [-2.45, 0, -10.25];
    S.plinthC = plinthC;
    B.add(G.lathe([[0, 0], [0.5, 0, true], [0.5, 0.72, true], [0.52, 0.74], [0.5, 0.76, true], [0, 0.76]], { seg: 6, flat: true, phase: Math.PI / 6 }), T(plinthC[0], 0, plinthC[2]), 'whiteGloss');
    B.add(G.lathe([[0.46, 0.765], [0.47, 0.77], [0.0, 0.77]], { seg: 6, flat: true, phase: Math.PI / 6 }), T(plinthC[0], 0, plinthC[2]), 'gold');
    // 情绪板：斜放的画架与色块
    var easel = M.chain(T(-3.75, 0, -11.2), M.rotY(0.75));
    B.add(G.box(0.04, 1.75, 0.04, 0.01, 2), M.chain(easel, T(-0.4, 0.86, 0), M.rotX(-0.1)), 'oak');
    B.add(G.box(0.04, 1.75, 0.04, 0.01, 2), M.chain(easel, T(0.4, 0.86, 0), M.rotX(-0.1)), 'oak');
    B.add(G.box(1.0, 0.7, 0.03, 0.01, 2), M.chain(easel, T(0, 1.3, 0.1), M.rotX(-0.1)), 'felt');
    [['feltHoney', -0.25, 1.42, 0.3, 0.2], ['feltLilac', 0.15, 1.45, 0.34, 0.24], ['cushionLilac', -0.18, 1.15, 0.24, 0.18], ['potHoney', 0.22, 1.13, 0.2, 0.2], ['oak', 0.0, 1.27, 0.12, 0.12]].forEach(function (sw) {
      B.add(G.box(sw[3], sw[4], 0.012, 0.01, 2), M.chain(easel, T(sw[1], sw[2], 0.125 + 0.0), M.rotX(-0.1)), sw[0]);
    });
    plant(B, -4.4, -12.6, 1.4, 31, 'potHoney', 'leaf', true);

    // ---- 新同事出来的位置：右侧一个小工作舱门洞（z ≈ -13.8）
    plant(B, 3.6, -12.2, 1.2, 41, 'pot', 'leaf', true);
    B.add(G.cylinder(0.3, 0.4, 0.03, 6), M.chain(T(3.0, 0, -14.6), M.rotY(Math.PI / 6)), 'feltHoney');

    // ---- 专属工位（z ≈ -17.2，略偏右）：蜂巢工位舱 + 书桌 + 显示器 + 字卡
    var desk = [0.9, 0, -17.25];
    S.desk = desk;
    var deskW = 1.6, deskD = 0.78, deskH = 0.74;
    // 工位舱：身后的六边形大拱（半框）+ 毛毡背板 + 两侧蜂巢小格
    var archM = M.chain(T(desk[0], 0, -18.6));
    var archPath = G.roundedPath(G.hexVerts(2.05, true, 0, 2.05 * 0.866), 0.18, 6).filter(function (p) { return p[1] > 0.004; });
    var si = 0, ma = 1e9;
    archPath.forEach(function (p, idx) { var a = Math.atan2(p[1] - 2.05 * 0.866, p[0]); a = a < -Math.PI / 2 ? a + Math.PI * 2 : a; if (a < ma) { ma = a; si = idx; } });
    archPath = archPath.slice(si).concat(archPath.slice(0, si)).filter(function (p) { return p[1] > 0.02; });
    archPath = [[1.025, 0]].concat(archPath).concat([[-1.025, 0]]);
    B.add(sweepOpen(archPath, G.roundRectProfile(0.22, 1.1, 0.06, 4, 0.11, 0)), archM, 'white');
    B.add(sweepOpen(archPath, G.roundRectProfile(0.04, 1.14, 0.012, 2, 0.015, 0)), archM, 'gold');
    S.fx.push({ mesh: new WS.Mesh(gl, sweepOpen(archPath, G.roundRectProfile(0.012, 0.012, 0.004, 1, -0.006, 0.56))), model: archM, fx: { color: rgb('#ffdca0'), intensity: 2.4 } });
    B.add(G.extrude(G.roundedPath(G.hexVerts(2.0, true, 0, 2.0 * 0.866), 0.16, 5), 0.06, 0.02, 2), M.mul(archM, T(0, 0, -0.7)), 'felt');
    // 背板上的三格小蜂巢置物
    [[-0.95, 1.95, 'feltHoney'], [-0.55, 2.42, 'felt'], [0.98, 2.1, 'feltLilac']].forEach(function (c) {
      B.add(hexCell(0.24, 0.03, 0.2, 0.02), M.mul(archM, T(c[0], c[1], -0.55)), 'white');
      B.add(G.extrude(G.roundedPath(G.hexVerts(0.21, false), 0.02, 2), 0.01, 0, 1), M.mul(archM, T(c[0], c[1], -0.64)), c[2]);
    });
    plant(B, desk[0] - 0.4 - 0.95 + 0.3, -18.35, 0.5, 51, 'potHoney', 'leaf', false);
    // 书桌：浅橡木圆角台面 + 香槟金细腿 + 白色抽屉柜
    B.add(G.box(deskW, 0.04, deskD, 0.018, 4), T(desk[0], deskH - 0.02, desk[2]), 'oak');
    B.add(G.box(deskW - 0.06, 0.012, deskD - 0.06, 0.004, 2), T(desk[0], deskH - 0.046, desk[2]), 'gold');
    [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(function (s2) {
      B.add(G.cylinder(0.018, deskH - 0.05, 0.005, 16), M.chain(T(desk[0] + s2[0] * (deskW / 2 - 0.07), 0, desk[2] + s2[1] * (deskD / 2 - 0.07)), M.rotZ(s2[0] * -0.03)), 'gold');
    });
    B.add(G.box(0.42, 0.56, 0.6, 0.03, 3), T(desk[0] - deskW / 2 + 0.3, 0.3, desk[2] - 0.02), 'whiteGloss');
    // 显示器：窄边框、细立柱与圆角底座
    var mon = { c: [desk[0], deskH + 0.355, desk[2] - 0.2], w: 0.86, h: 0.5 };
    S.monitor = mon;
    B.add(G.box(mon.w + 0.024, mon.h + 0.024, 0.028, 0.012, 3), T(mon.c[0], mon.c[1], mon.c[2] - 0.016), 'charcoal');
    B.add(G.box(mon.w * 0.98, mon.h * 0.98, 0.012, 0.01, 2), T(mon.c[0], mon.c[1], mon.c[2] - 0.034), 'whiteGloss');
    B.add(G.box(0.05, 0.3, 0.03, 0.012, 2), T(mon.c[0], deskH + 0.16, mon.c[2] - 0.08), 'gold');
    B.add(G.box(0.24, 0.012, 0.16, 0.006, 2), T(mon.c[0], deskH + 0.006, mon.c[2] - 0.04), 'gold');
    S.screen = { mesh: new WS.Mesh(gl, G.quad(mon.w, mon.h)), model: T(mon.c[0], mon.c[1], mon.c[2] - 0.0005) };
    S.tex.boot = WS.canvasTexture(gl, bootCanvas());
    // 键盘、触控板
    B.add(G.box(0.38, 0.012, 0.13, 0.006, 2), T(desk[0] - 0.02, deskH + 0.006, desk[2] + 0.12), 'whiteGloss');
    B.add(G.box(0.12, 0.006, 0.1, 0.004, 2), T(desk[0] + 0.3, deskH + 0.003, desk[2] + 0.12), 'whiteGloss');
    // 字卡（三角立卡，正面朝向坐下的用户）
    var cardTex = WS.canvasTexture(gl, nameCardCanvas());
    S.tex.card = cardTex;
    S.card = { mesh: new WS.Mesh(gl, G.box(0.24, 0.09, 0.004, 0.002, 1)), c: [desk[0] - 0.5, deskH, desk[2] + 0.2], yaw: 0.35 };
    // 小植物、饮品杯、笔记本与笔
    plant(B, desk[0] + 0.62, desk[2] - 0.2, 0.3, 61, 'potHoney', 'leaf', false, deskH);
    var cup = [desk[0] + 0.48, deskH, desk[2] + 0.14];
    S.cup = cup;
    B.add(G.lathe([[0, 0], [0.034, 0, true], [0.036, 0.004], [0.042, 0.095], [0.044, 0.1, true], [0.04, 0.1, true], [0.038, 0.092], [0, 0.092]], { seg: 32 }), T(cup[0], cup[1], cup[2]), 'whiteGloss');
    B.add(G.cylinder(0.037, 0.002, 0, 24), T(cup[0], cup[1] + 0.088, cup[2]), { albedo: rgb('#d9b48a'), rough: 0.35 });
    B.add(G.torus(0.022, 0.006, 16, 8, Math.PI), M.chain(T(cup[0] + 0.043, cup[1] + 0.05, cup[2]), M.rotZ(-Math.PI / 2), M.rotX(Math.PI / 2)), 'whiteGloss');
    B.add(G.box(0.17, 0.014, 0.23, 0.004, 1), M.chain(T(desk[0] - 0.5, deskH + 0.007, desk[2] - 0.05), M.rotY(0.12)), 'feltLilac');
    B.add(G.cylinder(0.005, 0.15, 0.002, 8), M.chain(T(desk[0] - 0.43, deskH + 0.019, desk[2] - 0.12), M.rotY(0.12), M.rotX(Math.PI / 2)), 'gold');
    // 吊灯：六边形薄片灯
    B.add(G.cylinder(0.004, 1.1, 0, 6), T(desk[0], CEIL - 1.1, desk[2] - 0.1), 'gold');
    B.add(G.lathe([[0, 0], [0.3, 0, true], [0.32, 0.03], [0.3, 0.05, true], [0, 0.05]], { seg: 6, flat: true, phase: Math.PI / 6 }), T(desk[0], CEIL - 1.16, desk[2] - 0.1), 'goldSoft');
    S.fx.push({ mesh: new WS.Mesh(gl, G.lathe([[0, -0.002], [0.28, -0.002]], { seg: 6, flat: true, phase: Math.PI / 6 })), model: T(desk[0], CEIL - 1.16, desk[2] - 0.1), fx: { color: rgb('#ffe6bc'), intensity: 2.0 } });
    // 工位旁的地毯（柔软的蜂蜜色圆角六边形）
    B.add(G.extrude(G.roundedPath(G.hexVerts(1.55, true), 0.2, 5), 0.012, 0.006, 2), M.chain(T(desk[0], 0.0, desk[2] + 0.55), M.rotX(-Math.PI / 2)), { albedo: rgb('#ecd9b4'), rough: 0.95, pattern: 6, blob: true }, { noCast: true });

    S.static = B.finish();

    // ---- 动态道具网格
    var D = S.dyn;
    // 办公椅：坐垫、靠背、扶手、气压杆、五星脚与脚轮
    D.chairSeat = new WS.Mesh(gl, G.box(0.5, 0.09, 0.48, 0.045, 4));
    D.chairBack = new WS.Mesh(gl, G.box(0.46, 0.58, 0.07, 0.035, 4));
    D.chairArm = new WS.Mesh(gl, G.box(0.05, 0.03, 0.3, 0.012, 2));
    D.chairPost = new WS.Mesh(gl, G.cylinder(0.026, 0.3, 0.006, 16));
    D.chairStar = new WS.Mesh(gl, G.box(0.33, 0.035, 0.05, 0.015, 2));
    D.caster = new WS.Mesh(gl, G.sphere(14, 10));
    // 全息模型：六块六边形片围绕核心组装
    D.holoPiece = new WS.Mesh(gl, G.extrude(G.roundedPath(G.hexVerts(0.07, false), 0.012, 3), 0.018, 0.005, 2));
    D.holoCore = new WS.Mesh(gl, G.sphere(20, 14));
    D.holoRing = new WS.Mesh(gl, G.torus(0.2, 0.004, 48, 6));
    D.holoBeam = new WS.Mesh(gl, G.lathe([[0.5, 0], [0.12, 0.55]], { seg: 6, flat: true, phase: Math.PI / 6 }));
    // 设计雕塑：五个错位的六边形环
    D.sculptRing = new WS.Mesh(gl, hexCell(0.2, 0.035, 0.05, 0.04));
    // 道具：平板、咖啡杯、数位笔、书本、帽子、耳机、眼镜
    D.tablet = new WS.Mesh(gl, G.box(0.2, 0.14, 0.012, 0.012, 3));
    D.tabletScreen = new WS.Mesh(gl, G.quad(0.185, 0.125));
    D.mug = new WS.Mesh(gl, G.lathe([[0, 0], [0.03, 0, true], [0.032, 0.004], [0.036, 0.085], [0.038, 0.09, true], [0.034, 0.09, true], [0.032, 0.082], [0, 0.082]], { seg: 32 }));
    D.mugHandle = new WS.Mesh(gl, G.torus(0.02, 0.0055, 16, 8, Math.PI));
    D.coffee = new WS.Mesh(gl, G.cylinder(0.031, 0.002, 0, 24));
    D.pen = new WS.Mesh(gl, G.cylinder(0.006, 0.15, 0.003, 10));
    D.penTip = new WS.Mesh(gl, G.sphere(10, 8));
    D.book = new WS.Mesh(gl, G.box(0.16, 0.035, 0.22, 0.006, 2));
    D.bookPages = new WS.Mesh(gl, G.box(0.15, 0.028, 0.205, 0.002, 1));
    D.headband = new WS.Mesh(gl, G.torus(0.25, 0.014, 48, 10, Math.PI * 0.86));
    D.earCup = new WS.Mesh(gl, G.cylinder(0.055, 0.04, 0.015, 24));
    D.earPad = new WS.Mesh(gl, G.torus(0.042, 0.012, 24, 8));
    D.lensRim = new WS.Mesh(gl, G.torus(0.062, 0.0055, 40, 8));
    D.lens = new WS.Mesh(gl, G.cylinder(0.06, 0.002, 0, 24));
    D.bridge = new WS.Mesh(gl, G.torus(0.035, 0.004, 16, 6, Math.PI * 0.8));
    D.beret = new WS.Mesh(gl, G.lathe([[0, -0.01], [0.16, 0.0], [0.2, 0.02], [0.21, 0.04], [0.19, 0.06], [0.12, 0.08], [0.0, 0.085]], { seg: 40 }));
    D.beretNub = new WS.Mesh(gl, G.cylinder(0.012, 0.03, 0.006, 10));
    D.cap = new WS.Mesh(gl, G.lathe([[0, 0.0], [0.17, 0.0, true], [0.17, 0.02], [0.155, 0.07], [0.11, 0.11], [0.0, 0.125]], { seg: 40 }));
    D.capBrim = new WS.Mesh(gl, G.lathe([[0.15, 0], [0.24, -0.012], [0.245, -0.004, true], [0.15, 0.008]], { seg: 40 }));
    D.button = new WS.Mesh(gl, G.cylinder(0.014, 0.006, 0.002, 16));
    D.badge = new WS.Mesh(gl, G.extrude(G.roundedPath(G.hexVerts(0.022, false), 0.004, 2), 0.004, 0.001, 1));
    D.lanyard = new WS.Mesh(gl, G.torus(0.16, 0.004, 40, 6, Math.PI));
    D.card = new WS.Mesh(gl, G.box(0.05, 0.07, 0.003, 0.003, 1));
    S.tex.tablet = { canvas: WS.textCanvas(512, 352, function () {}) };
    S.tex.tablet.tex = WS.canvasTexture(gl, S.tex.tablet.canvas);

    S.MAT = MAT;
    S.OUTER_Z = OUTER_Z;
    S.DOOR_Z = DOOR_Z; S.CEIL = CEIL; S.HEX_R = HEX_R; S.HEX_TOP = top; S.HEX_CY = cy;
    return S;
  };

  // 闭合六边形细环（尖顶），用于工作舱金边与灯带。
  function sweepOpenRing(R, th) {
    var path = G.roundedPath(G.hexVerts(R, false), 0.1, 4);
    return G.sweep(path, G.roundRectProfile(th, th, th / 3, 1, 0, 0));
  }

  WS.SET_MAT = MAT;
})();
