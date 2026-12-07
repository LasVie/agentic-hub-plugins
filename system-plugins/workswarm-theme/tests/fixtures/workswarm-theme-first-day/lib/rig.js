/*
 * 蜂巢第一天 · 角色骨架
 * 把“表演参数”（位置、朝向、视线、表情、手脚目标、翅膀状态）解算成 BeeKit 绘制所需的矩阵与曲线，
 * 并加入呼吸、眨眼、触角惯性等次级动作。全部是时间的确定性函数，便于逐帧定格检查。
 */
(function () {
  'use strict';

  var WS = window.WS, M = WS.m4, V = WS.v3, Q = WS.quat, E = WS.ease, B = WS.BEE;

  var REST_HAND = [0.17, -0.205, 0.262];

  function d(a, b) { return a === undefined ? b : a; }

  /*
   * pose:
   *  pos, yaw, pitch, roll, scale, squash（>0 压扁）, stretch
   *  gaze: 世界坐标注视点；face: { brow:[raise, tilt], mouth:[open, smile, width, o], blush, lids:[upper, lower, happy], sparkle, iris }
   *  ant: { perk, droop, wiggle, lag:[x,y,z] 本地惯性偏移 }
   *  hands: [左手, 右手]（左 = 蜜蜂自身左侧 = 本地 -x），每只 { at:[本地], bend:[本地], rot:[yaw,pitch,roll], scale }
   *  feet: [左, 右] 本地位置；flying: 翅膀模式；wingAmp
   *  time: 秒（翅膀、呼吸、眨眼）
   *  look: 外观；extras/extrasDepth：配饰回调
   */
  WS.solveBee = function (kit, pose, cam) {
    var t = pose.time || 0;
    var sc = d(pose.scale, 1);
    var breathe = Math.sin(t * 2 * Math.PI / 3.4 + (pose.seed || 0)) * 0.012;
    var sq = d(pose.squash, 0) + breathe;
    var q = Q.euler(d(pose.yaw, 0), d(pose.pitch, 0), d(pose.roll, 0));
    var sx = sc * (1 + sq * 0.55), sy = sc * (1 - sq), sz = sc * (1 + sq * 0.45);
    // 压扁时以底部为支点（站立的角色不离地）。
    var pivot = pose.pivotBottom ? -B.RY * 0.92 : 0;
    var lift = pivot ? (1 - sy / sc) * pivot * sc * -1 : 0;
    var pos = [pose.pos[0], pose.pos[1] - lift, pose.pos[2]];
    var Mb = M.mul(M.trs(pos, q, 1), M.scale(sx, sy, sz));
    var face = pose.face || {};

    // 眨眼：固定时间表 + 随机间隔（确定性）。
    var blink = 0;
    var bt = pose.blinks || [];
    for (var i = 0; i < bt.length; i++) blink = Math.max(blink, E.pulse(bt[i] - 0.06, bt[i], bt[i] + 0.11, t));
    var lids = face.lids || [0, 0, 0];
    var upper = Math.max(lids[0] || 0, blink);
    var lower = Math.max(lids[1] || 0, blink * 0.35);

    // 视线：注视点 → 本地方向（两眼分别计算，略有内聚）。
    var qi = [-q[0], -q[1], -q[2], q[3]];
    var gaze = [[0, 0, 1], [0, 0, 1]];
    if (pose.gaze) {
      for (var s = 0; s < 2; s++) {
        var side = s === 0 ? -1 : 1;
        var e = kit.anat.eye.p, eyeW = M.apply(Mb, [e[0] * side, e[1], e[2]]);
        var g = Q.rotate(qi, V.norm(V.sub(pose.gaze, eyeW)));
        if (g[2] < 0.15) { g[2] = 0.15; }
        gaze[s] = V.norm(g);
      }
    } else if (pose.gazeLocal) {
      gaze = [pose.gazeLocal, pose.gazeLocal];
    }

    // 眼睛高光方向（相机后上方的柔光）。
    var toCam = V.norm(V.sub(cam.pos, pose.pos));
    var hi1 = V.norm(V.add(V.add(toCam, V.scale(cam.up, 0.55)), V.scale(cam.right, -0.42)));
    var hi2 = V.norm(V.add(V.add(toCam, V.scale(cam.up, -0.40)), V.scale(cam.right, 0.34)));

    // 触角：基部沿法线向上，尖端受情绪与惯性影响。
    var ant = pose.ant || {};
    var perk = d(ant.perk, 0), droop = d(ant.droop, 0), wig = d(ant.wiggle, 0);
    var lag = ant.lag || [0, 0, 0];
    var antennae = [];
    for (s = 0; s < 2; s++) {
      side = s === 0 ? -1 : 1;
      var base = kit.antennaBase(side);
      var wob = Math.sin(t * 7.3 + s * 1.9) * 0.012 * wig + Math.sin(t * 1.7 + s) * 0.004;
      var tip = [base[0] + side * (0.05 + droop * 0.06 - perk * 0.012), base[1] + 0.135 + perk * 0.03 - droop * 0.07, base[2] + 0.045 + perk * 0.02 - droop * 0.03];
      tip = V.add(tip, [lag[0] + wob * side, lag[1] + wob, lag[2]]);
      var p1 = [base[0] + side * 0.004, base[1] + 0.05, base[2] + 0.01];
      var p2 = V.add(V.lerp(p1, tip, 0.55), [side * 0.015 * (1 - perk), 0.02 - droop * 0.02, -0.012]);
      p2 = V.add(p2, V.scale(lag, 0.4));
      antennae.push([base, p1, p2, tip]);
    }

    // 手臂与手。
    var hands = pose.hands || [{}, {}];
    var arms = [], handM = [], thumbs = [];
    var look = pose.look;
    for (s = 0; s < 2; s++) {
      side = s === 0 ? -1 : 1;
      var hd = hands[s] || {};
      var at = hd.at || [REST_HAND[0] * side, REST_HAND[1], REST_HAND[2]];
      var bend = hd.bend || [side * 0.7, -0.6, 0.2];
      var curve = kit.armCurve(side, at, bend, hd.len || 0.27);
      arms.push({ p: curve, r0: 0.03, r1: 0.026, sleeve: look.sleeve ? look.sleeve[0] : 0, sleeveR: look.sleeve ? look.sleeve[1] : 0,
        sleeveCol: look.sleeve ? look.sleeve[2] : null });
      var dir = V.norm(V.sub(curve[3], curve[2]));
      var rot = hd.rot || [0, 0, 0];
      var hb = WS.basis(dir, Math.abs(dir[1]) > 0.9 ? [0, 0, 1] : [0, 1, 0]);
      var hr = Q.euler(rot[0], rot[1], rot[2]);
      var hm = M.chain(M.translate(curve[3]), hb, M.fromQuat(hr));
      var hs = d(hd.scale, 1);
      handM.push(M.mul(hm, M.scale(0.04 * hs, 0.035 * hs, 0.046 * hs)));
      thumbs.push(M.mul(hm, M.chain(M.translate(side * -0.026 * hs, 0.018 * hs, 0.01 * hs), M.scale(0.018 * hs, 0.016 * hs, 0.022 * hs))));
      hd._m = hm;
    }

    // 脚：黑色椭圆小脚。
    var feet = [];
    var fp = pose.feet || [[-0.12, -0.268, 0.1], [0.12, -0.268, 0.1]];
    for (s = 0; s < 2; s++) {
      var fq = pose.footRot ? pose.footRot[s] : [0, 0, 0];
      feet.push(M.chain(M.translate(fp[s]), M.fromQuat(Q.euler(fq[0], fq[1], fq[2])), M.scale(0.05, 0.032, 0.072)));
    }

    // 翅膀：飞行时高频扇动（三份相位副本模拟动态模糊），落地时收拢偶尔轻颤。
    var wings;
    if (pose.flying) {
      var f = d(pose.wingFreq, 9.5), amp = d(pose.wingAmp, 0.42) * 0.6;
      var ph = t * f * Math.PI * 2;
      wings = { blur: true, angles: [amp * Math.sin(ph), amp * Math.sin(ph + 2.6)] };
    } else {
      var flick = E.pulse(0, 0.5, 1, (t * 0.37 + (pose.seed || 0)) % 1) * 0.0;
      wings = { blur: false, angles: [d(pose.wingRest, -0.25) + 0.04 * Math.sin(t * 2.1 + (pose.seed || 0)) + flick] };
    }

    var dist = V.dist(cam.pos, pose.pos);
    var shells = pose.shells || Math.round(E.clamp(26 - dist * 3.2, 10, 22));
    var density = E.clamp(170 - dist * 14, 90, 170);

    return {
      M: Mb, q: q, pos: pos, look: look, shells: shells, density: density, lowDetail: dist > 7,
      face: {
        brow: [d(face.brow && face.brow[0], 0), d(face.brow && face.brow[1], 0), d(face.brow && face.brow[2], 1), 1],
        mouth: face.mouth || [0, 0.6, 0.075, 0],
        blush: d(face.blush, 0),
        lids: [upper, lower, d(lids[2], 0), 0],
        gaze: gaze, sparkle: d(face.sparkle, 0), iris: d(face.iris, 0.56)
      },
      hi1: hi1, hi2: hi2,
      antennae: antennae, arms: arms, hands: handM, thumbs: thumbs, feet: feet, wings: wings,
      handFrames: [hands[0]._m, hands[1]._m],
      extras: pose.extras, extrasDepth: pose.extrasDepth
    };
  };

  // 由轨迹函数估计惯性（触角尖端的滞后，本地坐标）。
  WS.inertia = function (posFn, t, qFn) {
    var h = 1 / 30;
    var a = posFn(t - 2 * h), b = posFn(t - h), c = posFn(t);
    var acc = V.scale(V.add(V.sub(c, V.scale(b, 2)), a), 1 / (h * h));
    var vel = V.scale(V.sub(c, b), 1 / h);
    var lag = V.add(V.scale(acc, -0.0016), V.scale(vel, -0.012));
    var l = V.len(lag);
    if (l > 0.05) lag = V.scale(lag, 0.05 / l);
    if (qFn) {
      var q = qFn(t), qi = [-q[0], -q[1], -q[2], q[3]];
      lag = Q.rotate(qi, lag);
    }
    return lag;
  };

  WS.REST_HAND = REST_HAND;
})();
