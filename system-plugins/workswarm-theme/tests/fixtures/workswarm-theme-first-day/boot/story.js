/*
 * 蜂巢第一天 · 故事时间线（约 35 秒，第一人称连续长镜头）
 *  0–4   门口：向导从门框后先露出触角、探出半个脑袋，看见用户后眼睛亮起、挥手
 *  4–8   向导出来做“跟我来”，玻璃门滑开，镜头由走廊的冷光进入办公室的暖晨光
 *  8–12  工程师：专注调试全息模型 → 注意到用户、抬起一侧耳机挥手 → 模型恰好组装点亮
 *  12–16 研究员：低头看平板 → 抬头微笑点头、举杯致意，平板图形缓慢变化、咖啡冒热气
 *  16–20 设计师：调整雕塑 → 回头用数位笔在空中画出小蜂巢光形，光形停留后消散，开心挥手
 *  20–24 憨憨新同事：激动地挥手，被自己绊倒坐在地上、书本散落 → 惊讶停顿 → 不好意思地笑着挥手
 *  24–29 工位：向导拉开椅子示意“这是你的位置”，镜头降到坐姿
 *  29–35 屏幕柔和点亮，镜头推进直到屏幕占满画面，随后淡出到 WorkSwarm 主界面
 * 所有状态都是时间 t 的确定性函数（便于 ?t= 定格检查）。
 */
(function () {
  'use strict';

  var WS = window.WS, M = WS.m4, V = WS.v3, Q = WS.quat, E = WS.ease, rgb = WS.rgb;
  var sm = E.smooth, win = E.window, clamp = E.clamp;

  var TOTAL = 35.0;

  // ---------------------------------------------------------------- 工具
  // 非均匀时间的 Catmull-Rom（Hermite）轨道：经过所有关键点，速度连续。
  function htrack(keys) {
    return function (t) {
      var n = keys.length;
      if (t <= keys[0][0]) return keys[0][1].slice();
      if (t >= keys[n - 1][0]) return keys[n - 1][1].slice();
      var i = 0;
      while (i < n - 2 && t > keys[i + 1][0]) i++;
      var k0 = keys[Math.max(0, i - 1)], k1 = keys[i], k2 = keys[i + 1], k3 = keys[Math.min(n - 1, i + 2)];
      var dt = k2[0] - k1[0], u = (t - k1[0]) / dt;
      var out = [];
      for (var c = 0; c < k1[1].length; c++) {
        var m1 = i === 0 ? 0 : (k2[1][c] - k0[1][c]) / (k2[0] - k0[0]) * dt;
        var m2 = i + 2 >= n ? 0 : (k3[1][c] - k1[1][c]) / (k3[0] - k1[0]) * dt;
        if (k1[2] === 'hold') m1 = 0;
        if (k2[2] === 'hold') m2 = 0;
        var u2 = u * u, u3 = u2 * u;
        out.push((2 * u3 - 3 * u2 + 1) * k1[1][c] + (u3 - 2 * u2 + u) * m1 + (-2 * u3 + 3 * u2) * k2[1][c] + (u3 - u2) * m2);
      }
      return out;
    };
  }
  function yawTo(a, b) { return Math.atan2(b[0] - a[0], b[2] - a[2]); }
  function mixAngle(a, b, k) {
    var d = b - a;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    return a + d * k;
  }
  function lerp(a, b, k) { return a + (b - a) * k; }
  function vlerp(a, b, k) { return V.lerp(a, b, k); }
  function toLocal(pos, q, w) { return Q.rotate([-q[0], -q[1], -q[2], q[3]], V.sub(w, pos)); }
  function mixHand(a, b, k) {
    if (k <= 0) return a; if (k >= 1) return b;
    var ra = a.rot || [0, 0, 0], rb = b.rot || [0, 0, 0];
    return {
      at: vlerp(a.at, b.at, k), bend: vlerp(a.bend || [0.7, -0.6, 0.2], b.bend || [0.7, -0.6, 0.2], k),
      rot: [lerp(ra[0], rb[0], k), lerp(ra[1], rb[1], k), lerp(ra[2], rb[2], k)], len: lerp(a.len || 0.27, b.len || 0.27, k)
    };
  }
  function rest(side) { return { at: [WS.REST_HAND[0] * side, WS.REST_HAND[1], WS.REST_HAND[2]], bend: [side * 0.7, -0.6, 0.2], rot: [0, 0, 0] }; }
  // 挥手：手举到脸侧，手腕左右摆（先快后慢，带自然的停顿）。
  function waveHand(side, t, t0, amp) {
    var w = (t - t0) * 2 * Math.PI * 1.9;
    var a = amp === undefined ? 1 : amp;
    return { at: [side * (0.37 + 0.025 * Math.sin(w)), 0.17 + 0.012 * Math.cos(w * 2), 0.17], bend: [side * 0.9, -0.3, 0.1],
      rot: [0, -0.15, side * (0.15 + 0.45 * Math.sin(w) * a)], len: 0.31 };
  }
  function blinksFor(seed, from, to, extra) {
    var r = WS.rng(seed), out = (extra || []).slice(), t = from + r() * 1.5;
    while (t < to) { out.push(t); t += 2.4 + r() * 2.2; }
    return out;
  }

  // ---------------------------------------------------------------- 外观（共用造型，以服装与配饰区分）
  var FUR = rgb('#f9a813'), FUR_DARK = rgb('#24160d');
  var LOOK = {
    guide: { fur: FUR, furDark: FUR_DARK, cloth: { type: 1, a: rgb('#7a5bc4'), b: rgb('#d2c0ff'), c: rgb('#e2c48c'), p: [-0.36, -0.16, 1.45, -0.8], q: [0.5, 0, 0, 0] } },
    engineer: { fur: FUR, furDark: FUR_DARK, cloth: { type: 1, a: rgb('#2f98a3'), b: rgb('#c6f0f2'), c: rgb('#dfe5e8'), p: [-0.3, -0.1, 0, -0.82], q: [0, 1, 0.3, -0.46] },
      sleeve: [0.5, 0.038, rgb('#2f98a3')] },
    researcher: { fur: FUR, furDark: FUR_DARK, cloth: { type: 1, a: rgb('#f2eee7'), b: rgb('#cfc6b6'), c: rgb('#d8cfc0'), p: [-0.33, -0.05, 1.25, -0.84], q: [0.48, 0, -0.32, -0.5] },
      sleeve: [0.62, 0.038, rgb('#f2eee7')] },
    designer: { fur: FUR, furDark: FUR_DARK, cloth: { type: 1, a: rgb('#8d85a6'), b: rgb('#efe5d4'), c: rgb('#efe5d4'), p: [-0.35, -0.12, 0, -0.82], q: [0, 0, 0, 0] } },
    rookie: { fur: FUR, furDark: FUR_DARK, cloth: { type: 1, a: rgb('#79a9c7'), b: rgb('#eef5f8'), c: rgb('#eef5f8'), p: [-0.4, -0.16, 0, -0.84], q: [0, 0, 0, 0] } }
  };

  // ---------------------------------------------------------------- 镜头
  var camP = htrack([
    [0.0, [0.05, 1.52, 8.8]], [1.0, [0.08, 1.52, 8.3]], [2.0, [0.12, 1.52, 7.65]], [3.0, [0.16, 1.52, 7.1]],
    [4.0, [0.2, 1.52, 6.65]], [5.0, [0.2, 1.52, 6.3]], [5.8, [0.18, 1.52, 6.0]], [6.6, [0.12, 1.52, 5.15]],
    [7.4, [0.1, 1.52, 3.95]], [8.2, [0.05, 1.52, 2.4]], [9.2, [-0.15, 1.52, 0.6]], [10.2, [-0.3, 1.52, -0.45]],
    [11.2, [-0.32, 1.52, -0.95]], [12.2, [0.2, 1.52, -2.05]], [13.2, [0.5, 1.52, -2.55]], [14.2, [0.62, 1.52, -3.1]],
    [15.2, [0.62, 1.52, -3.45]], [16.2, [0.42, 1.52, -4.8]], [17.2, [0.1, 1.52, -6.5]], [18.2, [-0.08, 1.52, -7.9]],
    [19.2, [-0.12, 1.52, -8.3]], [20.2, [0.08, 1.52, -8.9]], [21.2, [0.18, 1.51, -8.7]], [22.2, [0.12, 1.49, -9.3]],
    [23.2, [0.1, 1.49, -9.55]], [24.2, [0.05, 1.5, -9.95]], [25.2, [-0.15, 1.52, -11.8]], [26.2, [0.25, 1.52, -13.95]],
    [27.0, [1.35, 1.52, -14.95]], [27.7, [1.58, 1.49, -15.5]], [28.4, [1.25, 1.3, -15.95]], [29.1, [0.97, 1.16, -16.08]],
    [30.0, [0.95, 1.15, -16.12]], [31.5, [0.93, 1.13, -16.35]], [33.5, [0.91, 1.105, -16.78]], [35.0, [0.9, 1.096, -17.0]]
  ]);
  var camL = htrack([
    [0.0, [0.05, 1.8, 3.9]], [1.0, [0.25, 1.72, 3.9]], [2.0, [0.85, 1.48, 3.9]], [3.0, [1.12, 1.34, 3.8]],
    [4.0, [1.0, 1.3, 3.9]], [5.0, [0.55, 1.28, 4.6]], [5.8, [0.2, 1.4, 3.0]], [6.6, [0.05, 1.45, 1.0]],
    [7.4, [0.0, 1.42, -1.0]], [8.2, [-0.7, 1.33, -2.2]], [9.2, [-1.55, 1.22, -2.85]], [10.2, [-1.8, 1.2, -2.95]],
    [11.2, [-1.85, 1.2, -3.0]], [12.2, [0.6, 1.3, -5.4]], [13.2, [1.45, 1.18, -5.8]], [14.2, [1.6, 1.15, -5.85]],
    [15.2, [1.62, 1.15, -5.85]], [16.2, [-0.4, 1.3, -9.4]], [17.2, [-1.4, 1.25, -10.3]], [18.2, [-1.42, 1.3, -10.3]],
    [19.2, [-1.42, 1.28, -10.3]], [20.2, [0.6, 1.0, -11.9]], [21.2, [1.0, 0.6, -11.85]], [22.2, [0.92, 0.38, -11.55]],
    [23.2, [0.92, 0.42, -11.55]], [24.2, [0.8, 0.6, -12.3]], [25.2, [0.6, 1.0, -16.0]], [26.2, [0.85, 0.85, -16.8]],
    [27.0, [0.8, 0.78, -16.2]], [27.7, [0.75, 0.88, -16.5]], [28.4, [0.9, 1.0, -17.4]], [29.1, [0.9, 1.08, -17.45]],
    [30.0, [0.9, 1.09, -17.45]], [31.5, [0.9, 1.095, -17.45]], [35.0, [0.9, 1.095, -17.45]]
  ]);

  function camera(t) {
    var p = camP(t), l = camL(t);
    var v = V.scale(V.sub(camP(t + 0.05), camP(t - 0.05)), 10), speed = V.len(v);
    // 步伐：速度越快起伏越明显，幅度克制。
    var stepPh = t * 2 * Math.PI * 1.75;
    var walk = clamp(speed / 1.2) * (1 - sm(27.8, 28.6, t));
    p = [p[0] + Math.sin(stepPh / 2) * 0.006 * walk, p[1] + (Math.abs(Math.sin(stepPh / 2)) - 0.6) * 0.012 * walk, p[2]];
    var nx = WS.noise1(t * 0.6, 1) * 0.012, ny = WS.noise1(t * 0.5, 2) * 0.008;
    l = [l[0] + nx, l[1] + ny, l[2]];
    var roll = Math.sin(stepPh / 2) * 0.0035 * walk + WS.noise1(t * 0.4, 3) * 0.002;
    var fwd = V.norm(V.sub(l, p));
    var right = V.norm(V.cross(fwd, [0, 1, 0]));
    var up = V.norm(V.add([0, 1, 0], V.scale(right, roll)));
    var fov = lerp(0.84, 0.8, sm(28.4, 33.5, t));
    return { pos: p, target: l, up: up, fov: fov, focus: V.dist(p, l), speed: speed };
  }

  // ---------------------------------------------------------------- 向导（紫色小马甲）
  var gPath = htrack([
    [0.0, [2.02, 1.2, 3.44]], [1.0, [2.02, 1.2, 3.44], 'hold'], [1.7, [1.8, 1.19, 3.46]], [2.4, [1.47, 1.17, 3.48], 'hold'],
    [3.95, [1.47, 1.17, 3.48], 'hold'], [4.5, [1.2, 1.15, 3.85]], [5.1, [0.72, 1.12, 4.3], 'hold'], [5.6, [0.55, 1.12, 4.1]],
    [6.4, [0.22, 1.12, 2.8]], [7.3, [0.28, 1.13, 1.0]], [8.2, [0.6, 1.12, -0.6]], [9.0, [0.75, 1.12, -1.35], 'hold'],
    [11.6, [0.8, 1.12, -1.6], 'hold'], [12.5, [-0.3, 1.12, -3.6]], [13.2, [-0.5, 1.12, -4.5], 'hold'],
    [15.6, [-0.55, 1.12, -4.9], 'hold'], [16.5, [0.75, 1.12, -8.2]], [17.2, [0.95, 1.12, -9.2], 'hold'],
    [19.7, [0.95, 1.12, -9.5], 'hold'], [20.5, [-0.5, 1.15, -11.4]], [21.3, [-0.95, 1.18, -12.9], 'hold'],
    [24.1, [-0.9, 1.18, -13.1], 'hold'], [25.3, [-0.1, 1.1, -15.2]], [26.3, [0.36, 0.98, -16.42], 'hold'],
    [26.45, [0.36, 0.98, -16.42], 'hold'], [27.15, [0.42, 1.0, -15.92], 'hold'], [27.8, [0.15, 1.05, -16.45], 'hold'],
    [28.8, [0.05, 1.12, -16.55]], [35.0, [0.0, 1.15, -16.75]]
  ]);
  // 面向用户的程度（1 = 看着用户）
  var gFace = WS.track([
    [0, 0.85], [4.3, 0.85], [4.6, 0.4], [5.0, 1], [5.5, 1], [5.8, 0], [6.9, 0], [7.2, 1], [7.7, 1], [8.0, 0.15], [8.6, 1],
    [9.6, 0.6], [11.4, 0.7], [11.9, 0], [12.9, 0.4], [13.4, 1], [14.0, 0.5], [15.5, 0.7], [15.9, 0], [16.8, 0.4], [17.3, 1],
    [18.0, 0.45], [19.5, 0.6], [19.9, 0], [20.9, 0.3], [21.4, 0.1], [23.6, 0.1], [24.0, 1], [24.4, 0.2], [25.4, 0],
    [26.1, 0], [26.3, 0], [27.2, 0.5], [27.4, 1], [28.4, 1], [29.4, 0.7], [30.5, 0.2], [35, 0.2]
  ]);

  function guidePose(t, cam, S) {
    var p = gPath(t);
    p[1] += 0.02 * Math.sin(t * 3.7) + 0.008 * Math.sin(t * 7.9 + 1);
    var vel = V.scale(V.sub(gPath(t + 0.12), gPath(t - 0.12)), 1 / 0.24), speed = V.len(vel);
    var yawTravel = speed > 0.08 ? Math.atan2(vel[0], vel[2]) : yawTo(p, cam.pos);
    var yawCam = yawTo(p, cam.pos);
    var yaw = mixAngle(yawTravel, yawCam, gFace(t));
    // 看同事时朝向同事
    var looks = [[8.0, 9.6, [-1.72, 1.1, -2.95]], [12.4, 13.3, [1.62, 1.1, -5.8]], [16.4, 17.2, [-1.62, 1.15, -10.45]], [20.6, 24.0, [0.98, 0.3, -11.62]], [29.4, 35, [0.9, 1.1, -17.45]]];
    var gazeAt = cam.pos;
    looks.forEach(function (lk) {
      var k = win(lk[0], lk[1], 0.3, t);
      if (k > 0.001) {
        yaw = mixAngle(yaw, yawTo(p, lk[2]), k * 0.75);
        if (k > 0.5) gazeAt = lk[2];
      }
    });
    if (gFace(t) > 0.75) gazeAt = cam.pos;
    // 拉椅子时朝向椅背
    var chairK = win(26.2, 27.2, 0.25, t);
    if (chairK > 0) { yaw = mixAngle(yaw, yawTo(p, [0.9, 0.9, -16.45]), chairK); gazeAt = chairK > 0.5 ? [0.9, 0.9, -16.4] : gazeAt; }
    var pitch = clamp(speed, 0, 1.4) * 0.16 + 0.04 * Math.sin(t * 2.1);
    var roll = 0.03 * Math.sin(t * 1.7);
    // 探头：身体向门洞一侧（-x）倾斜，露出触角与半个脑袋；看见用户后歪头。
    var peek = sm(1.0, 2.2, t) * (1 - sm(3.95, 4.4, t));
    roll += 0.32 * sm(0.9, 1.7, t) * (1 - sm(1.7, 2.6, t)) + 0.12 * peek + 0.12 * win(2.7, 3.9, 0.3, t) * Math.sin((t - 2.7) * 3.0);
    pitch -= 0.08 * peek;
    var q = Q.euler(yaw, pitch, roll);

    var face = { mouth: [0.0, 0.55, 0.075, 0], brow: [0.0, 0.0], blush: 0.1, sparkle: 0.15, lids: [0, 0, 0] };
    // 好奇（探头）→ 发现用户：眼睛亮起、张口笑
    var curious = sm(1.4, 2.0, t) * (1 - sm(2.45, 2.65, t));
    var delight = sm(2.5, 2.9, t);
    face.brow = [0.035 * curious + 0.03 * delight, -0.15 * curious];
    face.mouth = [lerp(0.12 * curious, 0.42, delight), lerp(0.2, 0.9, delight), 0.078, curious * (1 - delight) * 0.8];
    face.sparkle = 0.15 + 0.9 * win(2.55, 3.6, 0.25, t) + 0.3 * delight;
    face.blush = 0.15 + 0.35 * delight;
    // 后续：每次介绍都带笑；拉椅子后的“这是你的位置”更温柔
    var smileLater = sm(4.2, 4.6, t);
    face.mouth = [lerp(face.mouth[0], 0.3 + 0.15 * win(7.1, 7.8, 0.2, t) + 0.12 * win(27.3, 28.3, 0.3, t), smileLater * 0.85), face.mouth[1], 0.078, face.mouth[3] * (1 - smileLater)];
    // 看到新同事摔倒：捂嘴偷笑
    var giggle = win(22.3, 23.6, 0.25, t);
    face.lids = [0.2 * giggle, 0.45 * giggle, giggle];
    face.mouth[0] = lerp(face.mouth[0], 0.15, giggle);
    var ant = { perk: 0.2 + 0.8 * win(2.5, 3.9, 0.3, t) + 0.3 * curious, wiggle: 0.5 + curious, lag: WS.inertia(gPath, t, function () { return q; }) };
    if (t < 1.7) ant.lag = V.add(ant.lag, [0, 0, 0]);

    // 手：探头时伸出门框外的那只手（本地 -x）轻轻挥动
    var hands = [rest(-1), rest(1)];
    var wv = win(3.0, 3.85, 0.22, t);
    if (wv > 0) hands[0] = mixHand(hands[0], waveHand(-1, t, 3.0, 0.8), wv);
    // “跟我来”：手臂向门的方向划出、掌心向上，再轻轻勾回
    var beck = win(4.75, 5.55, 0.2, t);
    if (beck > 0) {
      var bk = Math.sin(clamp((t - 4.85) / 0.6) * Math.PI * 2) * 0.5 + 0.5;
      var b1 = { at: [-0.38, 0.0 + 0.04 * bk, 0.22 - 0.06 * bk], bend: [-0.8, -0.4, 0.3], rot: [0, -0.6 * bk, -0.9], len: 0.32 };
      hands[0] = mixHand(hands[0], b1, beck);
    }
    // 介绍同事：手掌向同事一侧摊开
    [[8.5, 9.5, 1], [13.0, 13.9, -1], [17.1, 18.0, 1]].forEach(function (pr) {
      var k = win(pr[0], pr[1], 0.25, t);
      if (k > 0) {
        var s = pr[2], h = { at: [s * 0.4, -0.04, 0.24], bend: [s * 0.8, -0.5, 0.2], rot: [0, 0, s * 0.9], len: 0.31 };
        hands[s < 0 ? 0 : 1] = mixHand(hands[s < 0 ? 0 : 1], h, k);
      }
    });
    // 回头确认时轻轻挥一下
    var w2 = win(7.15, 7.75, 0.15, t);
    if (w2 > 0) hands[1] = mixHand(hands[1], waveHand(1, t, 7.1, 0.6), w2);
    // 偷笑：手捂嘴
    if (giggle > 0) hands[1] = mixHand(hands[1], { at: [0.07, -0.12, 0.35], bend: [0.6, -0.7, 0.3], rot: [0, -0.4, 0.3], len: 0.27 }, giggle);
    // 继续往前：手臂指向工位
    var onw = win(24.0, 24.8, 0.2, t);
    if (onw > 0) hands[0] = mixHand(hands[0], { at: [-0.4, 0.05, 0.25], bend: [-0.8, -0.4, 0.2], rot: [0, 0, -0.9], len: 0.31 }, onw);
    // 拉椅子：双手握住椅背顶部
    var pull = win(26.25, 27.15, 0.15, t);
    var chair = S && S._chair;
    if (pull > 0 && chair) {
      for (var s2 = 0; s2 < 2; s2++) {
        var sd = s2 === 0 ? -1 : 1;
        var grip = V.add(chair.backTop, V.scale(chair.right, sd * 0.13));
        var loc = toLocal(p, q, grip);
        hands[s2] = mixHand(hands[s2], { at: loc, bend: [sd * 0.6, -0.4, 0.4], rot: [0, 0.5, 0], len: 0.34 }, pull);
      }
    }
    // “这是你的位置”：掌心向上朝椅子
    var here = win(27.3, 28.4, 0.25, t);
    if (here > 0) hands[0] = mixHand(hands[0], { at: [-0.38, -0.05, 0.27], bend: [-0.8, -0.5, 0.2], rot: [0, 0.2, -1.1], len: 0.31 }, here);

    var hold = gFace(t) > 0.7 && speed < 0.2;
    return {
      pos: p, yaw: yaw, pitch: pitch, roll: roll, time: t, seed: 0.3, gaze: gazeAt, flying: true, wingAmp: hold ? 0.34 : 0.42,
      blinks: blinksFor(3, 0, 35, [2.35, 4.4, 9.1, 13.6, 27.0]), face: face, ant: ant, hands: hands,
      feet: [[-0.11, -0.262, 0.04], [0.11, -0.262, 0.04]], footRot: [[0, 0.35, 0], [0, 0.35, 0]],
      look: LOOK.guide, extras: guideExtras(S), extrasDepth: null
    };
  }
  function guideExtras(S) {
    return function (R, Mb) {
      var D = S.dyn, gold = S.MAT.gold, B = WS.BEE;
      // 两颗金色纽扣 + 胸前六边形徽章
      [[0.0, -0.62], [0.0, -0.77]].forEach(function (b) {
        var dir = V.norm([0.12, b[1], 0.78]), p = B.surf(dir), n = B.surfNormal(dir);
        R.drawStd(D.button, M.mul(Mb, M.chain(M.translate(V.madd(p, n, B.FUR * 0.75)), WS.basis(n, [0, 0, 1]), M.rotX(Math.PI / 2))), gold);
      });
      var bd = V.norm([-0.42, -0.5, 0.75]), bp = B.surf(bd), bn = B.surfNormal(bd);
      R.drawStd(D.badge, M.mul(Mb, M.chain(M.translate(V.madd(bp, bn, B.FUR * 0.7)), WS.basis(bn))), gold);
    };
  }

  // ---------------------------------------------------------------- 工程师（青蓝工作服、耳机）
  var ENG = [-1.72, 1.1, -2.95];
  function engineerPose(t, cam, S, P) {
    var p = [ENG[0], ENG[1] + 0.016 * Math.sin(t * 3.1 + 1) + 0.006 * Math.sin(t * 6.7), ENG[2]];
    var holo = [S.holoC[0], 1.28, S.holoC[2]];
    var turn = sm(9.85, 10.35, t) * (1 - sm(11.45, 12.1, t));
    var yaw = mixAngle(yawTo(p, holo), yawTo(p, cam.pos), turn);
    var pitch = 0.1 * (1 - turn) + 0.03 * Math.sin(t * 2.3);
    var roll = 0.05 * Math.sin(t * 1.3) + 0.08 * win(10.25, 10.95, 0.2, t) * Math.sin((t - 10.25) * 6);
    var q = Q.euler(yaw, pitch, roll);
    var notice = sm(9.55, 9.75, t);
    var gaze = notice > 0.5 && !(t > 10.72 && t < 11.0) ? cam.pos : holo;
    if (t > 11.5) gaze = holo;
    var proud = win(11.0, 11.6, 0.15, t);
    var face = {
      mouth: [0.05 + 0.32 * turn + 0.15 * proud, 0.5 + 0.4 * turn, 0.075, 0],
      brow: [0.04 * win(9.6, 10.1, 0.12, t) - 0.012 * (1 - notice), -0.1 * (1 - notice)],
      blush: 0.12 + 0.2 * turn, sparkle: 0.2 + 0.6 * win(9.65, 10.3, 0.15, t) + 0.4 * proud, lids: [0.12 * (1 - notice), 0, 0]
    };
    var ant = { perk: 0.2 + 0.9 * win(9.6, 10.4, 0.15, t), wiggle: 0.3 };
    // 工作中的双手：在全息模型两侧做细小的调整动作
    var hands = [rest(-1), rest(1)];
    var work = 1 - sm(9.7, 10.0, t) + sm(11.5, 11.9, t);
    work = clamp(work);
    if (work > 0) {
      for (var s = 0; s < 2; s++) {
        var sd = s === 0 ? -1 : 1;
        var off = [sd * 0.13 * Math.cos(yaw) , 0.02 * Math.sin(t * 4 + s * 2), -sd * 0.13 * Math.sin(yaw)];
        var tw = V.add(V.lerp(p, holo, 0.6), V.add(off, [0, -0.05 + 0.025 * Math.sin(t * 3.3 + s * 1.7), 0]));
        var loc = toLocal(p, q, tw);
        hands[s] = mixHand(hands[s], { at: loc, bend: [sd * 0.7, -0.6, 0.0], rot: [0, -0.4, sd * 0.4 * Math.sin(t * 2.6 + s)], len: 0.34 }, work);
      }
    }
    // 抬起一侧耳机（本地 +x 那只手），随后另一只手挥手
    var lift = win(9.85, 11.35, 0.25, t);
    var cupAng = 0.55 * lift;
    if (lift > 0) hands[1] = mixHand(hands[1], { at: [0.36, 0.1, 0.03], bend: [0.8, -0.6, 0.2], rot: [0, 0, 0.6], len: 0.3 }, lift);
    var wv = win(10.3, 11.0, 0.2, t);
    if (wv > 0) hands[0] = mixHand(hands[0], waveHand(-1, t, 10.3, 0.9), wv);
    P.engCup = cupAng;
    return {
      pos: p, yaw: yaw, pitch: pitch, roll: roll, time: t, seed: 1.7, gaze: gaze, flying: true, wingAmp: 0.3,
      blinks: blinksFor(7, 7, 13, [9.9]), face: face, ant: ant, hands: hands,
      feet: [[-0.11, -0.262, 0.04], [0.11, -0.262, 0.04]], footRot: [[0, 0.35, 0], [0, 0.35, 0]],
      look: LOOK.engineer, extras: engineerExtras(S, P)
    };
  }
  function engineerExtras(S, P) {
    return function (R, Mb) {
      var D = S.dyn, MAT = S.MAT;
      var dark = { albedo: rgb('#34363c'), rough: 0.38 }, teal = { albedo: rgb('#3fb7c2'), rough: 0.35, emissive: rgb('#2fc6d0', 0.15) };
      // 头梁：横跨头顶（触角后方）
      R.drawStd(D.headband, M.mul(Mb, M.chain(M.translate(0, 0.02, -0.04), M.rotX(-Math.PI / 2), M.rotY(-Math.PI * 0.07), M.scale(1.42, 1.0, 1.32))), dark);
      for (var s = -1; s <= 1; s += 2) {
        var ang = s > 0 ? P.engCup || 0 : 0;
        var cm = M.chain(M.translate(s * 0.335, 0.035, -0.04), M.rotZ(-s * ang), M.translate(s * 0.012, 0, 0), M.rotZ(s * Math.PI / 2));
        R.drawStd(D.earCup, M.mul(Mb, M.chain(cm, M.translate(0, -0.02, 0))), dark);
        R.drawStd(D.earPad, M.mul(Mb, M.chain(cm, M.translate(0, -0.022, 0))), teal);
      }
    };
  }

  // ---------------------------------------------------------------- 研究员（圆框眼镜、浅色研究外套，平板 + 咖啡）
  var RES = [1.62, 1.12, -5.8];
  function researcherPose(t, cam, S, P) {
    var p = [RES[0], RES[1] + 0.014 * Math.sin(t * 2.9 + 2), RES[2]];
    var readDir = [0.9, 1.0, -5.3];
    var turn = sm(12.75, 13.25, t) * (1 - sm(15.55, 16.1, t));
    var yaw = mixAngle(yawTo(p, readDir), yawTo(p, cam.pos), turn);
    var nod = win(13.25, 13.75, 0.12, t) * Math.sin(clamp((t - 13.25) / 0.5) * Math.PI);
    var pitch = 0.16 * (1 - sm(12.55, 12.9, t) + sm(15.5, 15.9, t)) + 0.16 * nod;
    var roll = 0.04 * Math.sin(t * 1.1) + 0.05 * win(13.9, 14.8, 0.2, t);
    var q = Q.euler(yaw, pitch, roll);
    var up = sm(12.55, 12.7, t) * (1 - sm(15.45, 15.6, t));
    var tabletW = M.apply(M.trs(p, q, 1), [-0.12, -0.2, 0.36]);
    var gaze = up > 0.5 ? cam.pos : tabletW;
    var face = {
      mouth: [0.18 * turn + 0.1 * win(13.9, 14.8, 0.2, t), 0.45 + 0.4 * turn, 0.07, 0], brow: [0.025 * win(12.6, 13.2, 0.15, t), 0.05],
      blush: 0.12 + 0.18 * turn, sparkle: 0.15 + 0.45 * win(12.7, 13.4, 0.2, t), lids: [0.18 * (1 - up) + 0.1 * turn, 0.1 * turn, 0.3 * turn]
    };
    var ant = { perk: 0.1 + 0.6 * win(12.6, 13.3, 0.15, t), wiggle: 0.2 };
    // 左手托平板，右手端咖啡；13.9 举杯致意
    var hands = [{ at: [-0.22, -0.2, 0.33], bend: [-0.7, -0.6, 0.1], rot: [0, -0.9, 0.2], len: 0.28 },
      { at: [0.23, -0.11, 0.31], bend: [0.7, -0.6, 0.1], rot: [0, 0, 0.3], len: 0.28 }];
    var toast = win(13.9, 14.85, 0.28, t);
    hands[1] = mixHand(hands[1], { at: [0.27, 0.09, 0.36], bend: [0.8, -0.5, 0.1], rot: [0, 0, 0.3], len: 0.31 }, toast);
    P.resToast = toast;
    return {
      pos: p, yaw: yaw, pitch: pitch, roll: roll, time: t, seed: 2.3, gaze: gaze, flying: true, wingAmp: 0.28,
      blinks: blinksFor(11, 10, 17, [12.65, 14.9]), face: face, ant: ant, hands: hands,
      feet: [[-0.11, -0.262, 0.04], [0.11, -0.262, 0.04]], footRot: [[0, 0.35, 0], [0, 0.35, 0]],
      look: LOOK.researcher, extras: researcherExtras(S, P, t)
    };
  }
  function researcherExtras(S, P, t) {
    return function (R, Mb, b) {
      var D = S.dyn, gold = S.MAT.gold, B = WS.BEE, kit = R._kit;
      // 圆框眼镜（与眼睛同轴，稍在绒毛外）
      for (var s = -1; s <= 1; s += 2) {
        var em = kit.eyeMatrix(s);
        var c = [em[12], em[13], em[14]], z = V.norm([em[8], em[9], em[10]]);
        var pos = V.madd(c, z, 0.06);
        R.drawStd(D.lensRim, M.mul(Mb, M.chain(M.translate(pos), WS.basis(z), M.rotX(Math.PI / 2), M.scale(1.38, 1.0, 1.38))), gold);
      }
      R.drawStd(D.bridge, M.mul(Mb, M.chain(M.translate(0, 0.045, 0.375), M.rotX(Math.PI / 2), M.rotY(Math.PI * 0.6), M.scale(0.8))), gold);
      // 平板（屏幕朝向蜜蜂）
      var tabM = M.mul(Mb, M.chain(M.translate(-0.12, -0.205, 0.37), M.rotY(0.35), M.rotX(-1.15)));
      R.drawStd(D.tablet, tabM, { albedo: rgb('#e9e6e2'), rough: 0.3, metal: 0.6 });
      R.drawStd(D.tabletScreen, M.mul(tabM, M.chain(M.translate(0, 0, -0.0068), M.rotY(Math.PI))), { albedo: [0.01, 0.01, 0.012], rough: 0.15, pattern: 8, tex: S.tex.tablet.tex, texMode: 2, texGain: 1.6 });
      // 咖啡杯
      var mugM = M.mul(Mb, M.chain(M.translate(0.255, -0.17 + 0.2 * (P.resToast || 0), 0.33 + 0.03 * (P.resToast || 0)), M.rotZ(-0.12 * (P.resToast || 0))));
      R.drawStd(D.mug, mugM, { albedo: rgb('#f3efe8'), rough: 0.25, pattern: 10 });
      R.drawStd(D.mugHandle, M.mul(mugM, M.chain(M.translate(-0.037, 0.045, 0), M.rotZ(Math.PI / 2), M.rotX(Math.PI / 2))), { albedo: rgb('#f3efe8'), rough: 0.25 });
      R.drawStd(D.coffee, M.mul(mugM, M.translate(0, 0.078, 0)), { albedo: rgb('#6b4428'), rough: 0.2 });
      P.mugTop = M.apply(mugM, [0, 0.09, 0]);
    };
  }

  // ---------------------------------------------------------------- 设计师（贝雷帽、数位笔，雕塑与光绘六边形）
  var DES = [-1.62, 1.15, -10.45];
  var HEX_C = [-1.07, 1.31, -10.66];
  function hexPoint(u, cam) {
    // 光形所在平面朝向镜头；u ∈ [0, 1] 沿六条边。
    var n = V.norm(V.sub([-0.1, 1.52, -8.3], HEX_C)), right = V.norm(V.cross([0, 1, 0], n)), up = V.cross(n, right);
    var r = 0.15, f = clamp(u) * 6, i = Math.min(5, Math.floor(f)), k = f - i;
    function vtx(j) { var a = Math.PI / 2 + j * Math.PI / 3; return V.add(HEX_C, V.add(V.scale(right, Math.cos(a) * r), V.scale(up, Math.sin(a) * r))); }
    return V.lerp(vtx(i), vtx(i + 1), k);
  }
  var strokeT = function (t) { return E.inOutSine(clamp((t - 17.25) / 1.15)); };
  function designerPose(t, cam, S, P) {
    var p = [DES[0], DES[1] + 0.016 * Math.sin(t * 3.4 + 4), DES[2]];
    var sculpt = [S.plinthC[0], 1.32, S.plinthC[2]];
    var turn = sm(16.75, 17.25, t) * (1 - sm(19.8, 20.4, t));
    var yaw = mixAngle(yawTo(p, sculpt), yawTo(p, cam.pos), turn);
    var pitch = 0.05 + 0.03 * Math.sin(t * 2.2);
    var roll = 0.06 * Math.sin(t * 1.6 + 1) + 0.07 * win(19.0, 19.7, 0.15, t) * Math.sin((t - 19) * 7);
    var q = Q.euler(yaw, pitch, roll);
    var drawing = win(17.15, 18.45, 0.12, t);
    var tip = hexPoint(strokeT(t));
    var gaze = turn > 0.5 ? (drawing > 0.5 ? tip : cam.pos) : sculpt;
    if (t > 18.5 && t < 19.9) gaze = cam.pos;
    var happy = win(18.5, 19.8, 0.2, t);
    var face = {
      mouth: [0.12 * turn + 0.3 * happy, 0.55 + 0.4 * turn, 0.078, 0], brow: [0.03 * win(16.6, 17.2, 0.15, t) + 0.02 * happy, 0],
      blush: 0.15 + 0.3 * happy, sparkle: 0.2 + 0.5 * happy + 0.3 * drawing, lids: [0.08, 0.35 * happy, 0.8 * happy]
    };
    var ant = { perk: 0.2 + 0.7 * win(16.6, 17.3, 0.15, t) + 0.4 * happy, wiggle: 0.4 + happy };
    var hands = [rest(-1), rest(1)];
    // 调整雕塑：笔尖指向雕塑
    var adjust = 1 - sm(16.7, 17.0, t);
    var penDirW;
    if (adjust > 0) {
      var tgt = V.add(sculpt, [0.18 * Math.sin(t * 1.7), 0.05 * Math.sin(t * 2.9), 0.12]);
      penDirW = V.norm(V.sub(tgt, V.add(p, [0, -0.05, 0])));
      var hw = V.madd(tgt, penDirW, -0.16);
      hands[1] = mixHand(hands[1], { at: toLocal(p, q, hw), bend: [0.7, -0.6, 0], rot: [0, 0, 0], len: 0.34 }, adjust);
    }
    if (drawing > 0) {
      var basePen = V.norm(V.sub(HEX_C, V.add(p, [0.12, 0.02, 0.04])));
      var hw2 = V.madd(tip, basePen, -0.15);
      hands[1] = mixHand(hands[1], { at: toLocal(p, q, hw2), bend: [0.8, -0.4, 0.2], rot: [0, 0, 0], len: 0.34 }, drawing);
      penDirW = basePen;
    }
    var wv = win(18.95, 19.7, 0.18, t);
    if (wv > 0) hands[0] = mixHand(hands[0], waveHand(-1, t, 18.95, 1), wv);
    P.penDir = penDirW || null;
    P.hexStroke = strokeT(t);
    return {
      pos: p, yaw: yaw, pitch: pitch, roll: roll, time: t, seed: 3.1, gaze: gaze, flying: true, wingAmp: 0.32,
      blinks: blinksFor(17, 14, 21, [16.8]), face: face, ant: ant, hands: hands,
      feet: [[-0.11, -0.262, 0.04], [0.11, -0.262, 0.04]], footRot: [[0, 0.35, 0], [0, 0.35, 0]],
      look: LOOK.designer, extras: designerExtras(S, P)
    };
  }
  function designerExtras(S, P) {
    return function (R, Mb, b) {
      var D = S.dyn;
      var plum = { albedo: rgb('#5d3f7d'), rough: 0.92, pattern: 3, pat: [80, 0, 0, 0], wrap: 0.3 };
      R.drawStd(D.beret, M.mul(Mb, M.chain(M.translate(0.03, 0.262, -0.1), M.rotZ(-0.32), M.rotX(-0.22), M.scale(0.92, 1, 0.92))), plum);
      R.drawStd(D.beretNub, M.mul(Mb, M.chain(M.translate(0.065, 0.335, -0.115), M.rotZ(-0.32))), plum);
      // 数位笔：握在右手（本地 +x）
      var hf = b.handFrames[1];
      var dirW = P.penDir;
      var handW = M.apply(Mb, [hf[12], hf[13], hf[14]]);
      if (!dirW) dirW = V.norm(M.applyDir(Mb, [0.2, 0.3, 1]));
      var penM = M.chain(M.translate(V.madd(handW, dirW, -0.02)), WS.basis(dirW), M.rotX(Math.PI / 2));
      R.drawStd(D.pen, penM, { albedo: rgb('#2d2b33'), rough: 0.3 });
      var tipW = V.madd(handW, dirW, 0.13);
      R.drawStd(D.penTip, M.chain(M.translate(tipW), M.scale(0.008)), { albedo: rgb('#ffd06a'), emissive: rgb('#ffc24a', 3.0) });
      P.penTip = tipW;
    };
  }

  // ---------------------------------------------------------------- 憨憨新同事（小帽子、抱着资料）
  var RK_STAND = 0.292;
  var rkPath = htrack([
    [19.6, [3.1, RK_STAND, -13.2]], [20.4, [2.4, RK_STAND, -12.75], 'hold'], [20.85, [2.36, RK_STAND, -12.7], 'hold'],
    [21.6, [1.15, RK_STAND, -11.85]], [21.75, [1.04, RK_STAND + 0.06, -11.74]], [21.92, [0.98, 0.23, -11.62], 'hold'], [35, [0.98, 0.23, -11.62]]
  ]);
  function rookiePose(t, cam, S, P) {
    var p = rkPath(t);
    var hop = 0;
    // 发现用户：原地兴奋地小跳两下
    if (t > 20.4 && t < 20.85) hop = Math.abs(Math.sin((t - 20.4) / 0.45 * Math.PI * 2)) * 0.06;
    // 碎步快跑的上下颠
    var run = win(20.85, 21.6, 0.08, t);
    var stepPh = (t - 20.85) * 2 * Math.PI * 4.2;
    p = [p[0], p[1] + hop + Math.abs(Math.sin(stepPh)) * 0.022 * run, p[2]];
    var yaw = yawTo(p, cam.pos);
    if (t < 20.4) yaw = yawTo(p, [1.4, 0, -11.9]);
    var pitch = 0, roll = 0, squash = 0;
    roll += Math.sin(stepPh) * 0.09 * run;
    pitch += 0.12 * run;
    // 绊倒：先前扑，再后坐落地（落地时柔软压扁，随后回弹）
    var trip = sm(21.58, 21.72, t) * (1 - sm(21.72, 21.88, t));
    var sit = sm(21.75, 21.92, t);
    pitch += 0.55 * trip - 0.3 * sit;
    roll += -0.12 * trip + 0.05 * sit;
    var land = t > 21.92 ? Math.exp(-(t - 21.92) * 7) * Math.cos((t - 21.92) * 26) : 0;
    squash = (t > 21.9 ? 0.22 * land + 0.05 : 0) - 0.08 * trip;
    // 惊讶后不好意思地笑：身体轻轻左右晃
    var shy = sm(22.95, 23.25, t);
    roll += 0.06 * shy * Math.sin((t - 23) * 4.5);
    squash += 0.02 * shy * Math.sin((t - 23) * 9);
    var q = Q.euler(yaw, pitch, roll);
    var excited = win(20.4, 21.6, 0.12, t);
    var surprise = win(21.95, 22.95, 0.06, t);
    var gaze = cam.pos;
    if (t > 22.5 && t < 22.82) gaze = P.books ? P.books[1].pos : cam.pos;
    var face = {
      mouth: [0.5 * excited + 0.55 * surprise + 0.28 * shy, lerp(0.95, 0.85, shy) * (1 - surprise), 0.08, surprise],
      brow: [0.05 * excited + 0.075 * surprise + 0.01 * shy, -0.4 * shy],
      blush: 0.25 + 0.3 * excited + 0.75 * shy, sparkle: 0.3 + 0.9 * excited + 0.2 * shy,
      lids: [lerp(0, 0.16, shy), 0.5 * shy, shy], iris: 0.56 - 0.1 * surprise
    };
    var ant = { perk: 0.6 * excited + 0.8 * surprise, wiggle: 0.6 + 1.6 * excited + 2.5 * land, droop: 0.15 * shy,
      lag: V.add(WS.inertia(rkPath, t, function () { return q; }), [0, 0.04 * land, 0]) };
    // 手：抱书（两手在书两侧）；激动时一只手挥起来；摔倒后撑地，再害羞地挥手
    var hug = 1 - sm(21.58, 21.64, t);
    var hands = [{ at: [-0.14, -0.09, 0.34], bend: [-0.7, -0.6, 0.2], rot: [0, 0, 0], len: 0.27 }, { at: [0.14, -0.09, 0.34], bend: [0.7, -0.6, 0.2], rot: [0, 0, 0], len: 0.27 }];
    hands = hands.map(function (h, i) { return mixHand(rest(i ? 1 : -1), h, hug); });
    var ex = win(20.45, 21.62, 0.1, t);
    if (ex > 0) hands[1] = mixHand(hands[1], waveHand(1, t * 1.25, 20.45 * 1.25, 1.2), ex);
    var flail = win(21.62, 21.95, 0.04, t);
    if (flail > 0) {
      hands[0] = mixHand(hands[0], { at: [-0.36, 0.14, 0.12], bend: [-0.9, 0.2, 0], rot: [0, 0, -1], len: 0.31 }, flail);
      hands[1] = mixHand(hands[1], { at: [0.36, 0.16, 0.12], bend: [0.9, 0.2, 0], rot: [0, 0, 1], len: 0.31 }, flail);
    }
    var prop = win(21.95, 23.1, 0.12, t);
    if (prop > 0) {
      hands[0] = mixHand(hands[0], { at: [-0.3, -0.24, 0.05], bend: [-0.8, -0.3, 0], rot: [0, 0.4, 0], len: 0.3 }, prop);
      hands[1] = mixHand(hands[1], { at: [0.3, -0.24, 0.05], bend: [0.8, -0.3, 0], rot: [0, 0.4, 0], len: 0.3 }, prop);
    }
    var wv = sm(23.2, 23.45, t);
    if (wv > 0) hands[1] = mixHand(hands[1], waveHand(1, t, 23.2, lerp(1, 0.6, sm(24.5, 25.5, t))), wv * (1 - sm(25.6, 26.0, t)));
    // 坐下后脚朝前翘起
    var feet = [[-0.12, -0.268, 0.1], [0.12, -0.268, 0.1]], footRot = [[0, 0, 0], [0, 0, 0]];
    if (run > 0 || (t > 20.85 && t < 21.62)) {
      var ph = stepPh;
      feet = [[-0.12, -0.268 + Math.max(0, Math.sin(ph)) * 0.04, 0.1 + Math.sin(ph) * 0.06], [0.12, -0.268 + Math.max(0, -Math.sin(ph)) * 0.04, 0.1 - Math.sin(ph) * 0.06]];
    }
    if (t > 20.0 && t < 20.4) {
      var ph2 = (t - 19.6) * 2 * Math.PI * 2.4;
      feet = [[-0.12, -0.268 + Math.max(0, Math.sin(ph2)) * 0.03, 0.1 + Math.sin(ph2) * 0.04], [0.12, -0.268 + Math.max(0, -Math.sin(ph2)) * 0.03, 0.1 - Math.sin(ph2) * 0.04]];
    }
    var sitK = sm(21.75, 21.95, t);
    if (sitK > 0) {
      feet = feet.map(function (f, i) { return vlerp(f, [(i ? 1 : -1) * 0.13, -0.2, 0.27], sitK); });
      footRot = [[0, -0.9 * sitK, 0], [0, -0.9 * sitK, 0]];
      // 坐地时轻轻晃动脚尖
      feet[0][1] += 0.012 * Math.sin(t * 5) * shy; feet[1][1] += 0.012 * Math.sin(t * 5 + 1.5) * shy;
    }
    P.rkHug = hug;
    return {
      pos: p, yaw: yaw, pitch: pitch, roll: roll, squash: squash, pivotBottom: true, time: t, seed: 4.2, gaze: gaze,
      flying: false, wingRest: -0.2 + 0.3 * excited, blinks: blinksFor(23, 19, 30, [22.6, 22.8]), face: face, ant: ant,
      hands: hands, feet: feet, footRot: footRot, look: LOOK.rookie, extras: rookieExtras(S, P)
    };
  }
  function rookieExtras(S, P) {
    return function (R, Mb) {
      var D = S.dyn;
      var capMat = { albedo: rgb('#e9be5c'), rough: 0.85, pattern: 3, pat: [70, 0, 0, 0], wrap: 0.3 };
      var capM = M.chain(M.translate(-0.04, 0.255, -0.08), M.rotY(-2.3), M.rotX(-0.28), M.rotZ(0.12), M.scale(0.78));
      R.drawStd(D.cap, M.mul(Mb, capM), capMat);
      R.drawStd(D.capBrim, M.mul(Mb, M.chain(capM, M.translate(0, 0.004, 0), M.scale(1, 1, 1))), { albedo: rgb('#f3e8d2'), rough: 0.8 });
      // 挂绳与新人卡
      R.drawStd(D.lanyard, M.mul(Mb, M.chain(M.translate(0, -0.13, 0.05), M.rotX(-0.25), M.rotZ(Math.PI), M.scale(1.1, 1, 1.25))), { albedo: rgb('#6f4fc0'), rough: 0.7 });
      var dir = V.norm([0.0, -0.52, 0.85]), cp = WS.BEE.surf(dir), cn = WS.BEE.surfNormal(dir);
      R.drawStd(D.card, M.mul(Mb, M.chain(M.translate(V.madd(cp, cn, 0.035)), WS.basis(cn))), { albedo: rgb('#f7f4ee'), rough: 0.5 });
      // 抱着的书（落地前）
      if (P.rkHug > 0.5) {
        var cols = ['book2', 'book1', 'book4', 'book3'];
        for (var i = 0; i < 4; i++) {
          var bm = M.mul(Mb, M.chain(M.translate(0.0, -0.17 + i * 0.038, 0.4), M.rotY(0.08 * Math.sin(i * 2.3)), M.rotX(-0.15)));
          R.drawStd(D.book, bm, S.MAT[cols[i]]);
          R.drawStd(D.bookPages, M.mul(bm, M.translate(0.006, 0, 0.004)), S.MAT.paper);
        }
      }
    };
  }

  // ---------------------------------------------------------------- 道具状态
  var BOOK_LAND = [
    { t: 22.0, pos: [0.36, 0, -11.45], yaw: 0.6, flip: 1, h: 0.12 }, { t: 22.15, pos: [1.62, 0, -11.7], yaw: -0.9, flip: 0, h: 0.16 },
    { t: 22.3, pos: [0.55, 0, -11.02], yaw: 2.1, flip: 1, h: 0.1 }, { t: 22.45, pos: [1.5, 0, -11.12], yaw: 1.2, flip: 0, h: 0.14 }
  ];
  function props(t, cam, S, P, bees) {
    // 门：5.4s 起滑开
    P.door = E.inOutSine(clamp((t - 5.4) / 1.15));
    // 全息模型：零件环绕 → 10.6s 聚合成六边形 → 10.9s 点亮
    P.holoAssemble = E.inOut(clamp((t - 10.55) / 0.4));
    P.holoFlash = win(10.9, 11.25, 0.25, t);
    P.holoGlow = 0.55 + 0.45 * sm(10.85, 11.1, t);
    // 雕塑：设计师调整后对齐
    P.sculptAlign = E.inOut(clamp((t - 16.0) / 0.9));
    // 光形：停留后柔和消散
    P.hexGlow = sm(17.2, 17.4, t) * (1 - sm(19.3, 19.9, t));
    P.hexDissolve = clamp((t - 19.3) / 0.8);
    P.hexFlash = win(18.4, 18.75, 0.18, t);
    // 平板图形
    P.chart = sm(14.9, 15.9, t);
    // 书本：从怀里飞出，落地后静止
    var rk = bees && bees.rookie;
    var release = 21.62;
    P.books = BOOK_LAND.map(function (bl, i) {
      var start = rk ? M.apply(rk.M, [0, -0.17 + i * 0.038, 0.42]) : [1.4, 0.3, -12.4];
      if (t < release) return { pos: start, q: rk ? rk.q : [0, 0, 0, 1], held: true };
      var k = clamp((t - release) / (bl.t - release));
      var kx = 1 - Math.pow(1 - k, 2.2);
      var x = lerp(start[0], bl.pos[0], kx), z = lerp(start[2], bl.pos[2], k);
      var h = bl.h;
      var y = lerp(start[1], 0.0175, k) + 4 * h * k * (1 - k);
      var after = Math.max(0, t - bl.t);
      var bounce = after > 0 ? Math.exp(-after * 14) * Math.abs(Math.sin(after * 30)) * 0.03 : 0;
      var spin = (1 - k) * (1.5 + i) * 2.4;
      var q = Q.euler(bl.yaw * k + spin, (bl.flip ? Math.PI : 0) * k + spin * 0.6 * (1 - k), (1 - k) * 0.8);
      if (k >= 1) q = Q.euler(bl.yaw, bl.flip ? Math.PI : 0, 0);
      return { pos: [x, y + bounce, z], q: q, held: false };
    });
    // 椅子：26.4s 被拉开并转向镜头一侧；坐下时转回桌子
    var pull = E.inOutSine(clamp((t - 26.35) / 0.75));
    var back = E.inOutSine(clamp((t - 27.9) / 1.0));
    P.chairPos = [lerp(S.desk[0], 1.02, pull), 0, lerp(S.desk[2] + 0.55, S.desk[2] + 1.1, pull)];
    P.chairYaw = lerp(0, -0.6, pull) * (1 - back);
    P.chairSink = win(28.75, 29.4, 0.2, t) * 0.02;
    // 屏幕
    P.screenOn = sm(29.3, 30.4, t);
    P.screenLogo = sm(29.8, 30.6, t) * (1 - sm(32.6, 33.8, t));
    // 门牌背光
    P.signGlow = 1.0;
    return P;
  }

  // ---------------------------------------------------------------- 光照与调色
  function grade(t, cam) {
    var inside = sm(4.6, 2.6, cam.pos[2]);
    var warm = sm(5.5, 8.2, t);
    var wb = V.lerp([0.92, 0.985, 1.1], [1.05, 1.0, 0.93], warm);
    return {
      wb: wb, exposure: lerp(1.0, 0.8, inside) * (1 + 0.06 * sm(29.4, 31, t)), inside: inside, warm: warm,
      vol: 0.016 * inside, aperture: 0.32 * (1 - sm(29.0, 30.0, t)) + 0.12, focus: cam.focus,
      fade: sm(34.35, 35.0, t), fadeCol: [0.961, 0.969, 0.976], bloom: lerp(0.45, 0.55, inside), sat: lerp(0.95, 1.06, inside),
      vignette: 0.32 - 0.25 * sm(33.0, 34.8, t)
    };
  }

  WS.STORY = {
    TOTAL: TOTAL, camera: camera, grade: grade, props: props, LOOK: LOOK,
    cast: { guide: guidePose, engineer: engineerPose, researcher: researcherPose, designer: designerPose, rookie: rookiePose },
    active: {
      guide: function (t) { return t < 35.1; },
      engineer: function (t) { return t > 6.0 && t < 14.5; },
      researcher: function (t) { return t > 9.5 && t < 18.5; },
      designer: function (t) { return t > 12.5 && t < 22.5; },
      rookie: function (t) { return t > 19.5 && t < 27.8; }
    },
    hexPoint: hexPoint, HEX_C: HEX_C, ENG: ENG, RES: RES, DES: DES, htrack: htrack
  };
})();
