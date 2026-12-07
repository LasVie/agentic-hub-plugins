/*
 * 蜂巢第一天 · 小蜜蜂角色
 * 以 WorkSwarm 欢迎页的小蜜蜂为基准：一体式圆胖身体（正面是脸，身后是两道黑色条纹和尾尖）、
 * 黑色圆头触角、嵌在绒毛里的大眼睛、小巧的黑色手脚、淡紫虹彩翅膀。所有蜜蜂共用同一套造型与材质，
 * 只通过服装、配饰与道具区分。
 *
 * 本地坐标：+z 朝前（脸），+y 朝上，原点在身体中心，单位米。
 */
(function () {
  'use strict';

  var WS = window.WS, M = WS.m4, V = WS.v3, Q = WS.quat, G = WS.geom, GLSL = WS.GLSL;

  var RX = 0.32, RY = 0.29, RZ = 0.35, FUR = 0.03;

  // 身体外形：单位方向 → 本地表面点（底部略平、尾部略收、正脸略平，形成欢迎页小蜜蜂的圆面包轮廓）。
  function shape(d) {
    var x = d[0] * RX, y = d[1] * RY, z = d[2] * RZ;
    if (d[1] < 0) { var b = d[1] * d[1]; y *= 1 - 0.13 * b; x *= 1 + 0.04 * b; z *= 1 + 0.03 * b; }
    if (d[2] < 0) { var k = d[2] * d[2]; x *= 1 - 0.11 * k; y *= 1 - 0.07 * k; y += 0.018 * k; }
    if (d[2] > 0) { var f = d[2] * d[2]; z *= 1 - 0.07 * f; y += 0.006 * f; }
    return [x, y, z];
  }
  function surf(dir) { return shape(V.norm(dir)); }
  // 表面法线（数值差分）。
  function surfNormal(dir) {
    var d = V.norm(dir), e = 0.01;
    var t1 = V.norm(V.cross(d, Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0])), t2 = V.cross(d, t1);
    var p = shape(d), a = shape(V.norm(V.madd(d, t1, e))), b = shape(V.norm(V.madd(d, t2, e)));
    var n = V.norm(V.cross(V.sub(a, p), V.sub(b, p)));
    return V.dot(n, d) < 0 ? V.scale(n, -1) : n;
  }

  function bodyGeom(seg, rings) {
    var g = G.sphere(seg, rings), aux = [];
    for (var i = 0; i < g.pos.length; i += 3) {
      var d = [g.pos[i], g.pos[i + 1], g.pos[i + 2]], p = shape(d);
      aux.push(d[0], d[1], d[2]);
      g.pos[i] = p[0]; g.pos[i + 1] = p[1]; g.pos[i + 2] = p[2];
    }
    G.computeNormals(g);
    // 极点处的接缝法线修正：与相邻顶点同位的法线取平均已由 computeNormals 处理，经线接缝再合并一次。
    var cols = seg + 1;
    for (var j = 0; j <= rings; j++) {
      var a = j * cols * 3, b2 = (j * cols + seg) * 3;
      for (var k = 0; k < 3; k++) { var m = (g.nrm[a + k] + g.nrm[b2 + k]) / 2; g.nrm[a + k] = m; g.nrm[b2 + k] = m; }
    }
    g.aux = aux;
    return g;
  }

  function sphereAux(seg, rings) {
    var g = G.sphere(seg, rings);
    g.aux = g.pos.slice();
    return g;
  }

  // 翅膀：XY 平面上的叶形片，根部在原点，沿 +y 伸展，长 1。
  function wingGeom(seg) {
    var g = { pos: [0, 0.45, 0], nrm: [0, 0, 1], uv: [0, 0.45], idx: [] };
    for (var i = 0; i <= seg; i++) {
      var th = i / seg * Math.PI * 2;
      var y = 0.5 - Math.cos(th) * 0.5, w = Math.sin(th) * 0.5 * (0.5 + 0.5 * Math.sqrt(y)) * (1 - 0.15 * y);
      g.pos.push(w, y, 0); g.nrm.push(0, 0, 1); g.uv.push(w, y);
    }
    for (i = 1; i <= seg; i++) g.idx.push(0, i, i + 1);
    return g;
  }

  // ---------------------------------------------------------------- GLSL
  var FACE = [
    'uniform vec4 uBrow, uMouth; uniform float uBlush;',
    'uniform vec4 uSocket;',           // 眼窝（脸部坐标）：x 中心 |x|、y 中心、z 半宽、w 半高
    'uniform vec3 uFur, uFurTip, uFurDark;',
    'uniform int uCloth; uniform vec3 uClothA, uClothB, uClothC; uniform vec4 uClothP, uClothQ;',
    // 条纹：沿身体长轴，边缘随绒毛起伏，上方略向前倾，避免“轮胎”式的平直环带。
    'float stripes(vec3 d, float wob) {',
    '  float ang = atan(d.y, d.x);',
    '  float z = d.z + 0.085 * d.y + 0.03 * sin(ang * 3.0 + 1.3) + wob;',
    '  float e = 0.05;',
    '  float s1 = smoothstep(-0.36 - e, -0.36 + e, z) * (1.0 - smoothstep(-0.10 - e, -0.10 + e, z));',
    '  float s2 = smoothstep(-0.78 - e, -0.78 + e, z) * (1.0 - smoothstep(-0.56 - e, -0.56 + e, z));',
    '  float tail = 1.0 - smoothstep(-0.985, -0.94, z);',
    '  float low = smoothstep(-0.05, -0.62, d.y + 0.06 * sin(ang * 5.0));',
    '  float wid = 1.0 - smoothstep(0.55, 0.95, abs(d.x)) * 0.25;',
    '  return clamp(max(max(s1, s2) * wid, tail) * (1.0 - low), 0.0, 1.0);',
    '}',
    // 服装区域：正值在衣服内（单位方向空间里的近似距离）。
    'float clothMask(vec3 d) {',
    '  if (uCloth == 0) return -1.0;',
    '  float neck = mix(uClothP.y, uClothP.x, smoothstep(-0.65, 0.85, d.z));',
    '  float m = (neck - d.y);',
    '  m = min(m, d.y - uClothP.w);',
    '  if (uClothP.z > 0.0) {',
    '    float vv = (d.y - (neck - uClothQ.x)) * uClothP.z;',
    '    float o = abs(d.x) - max(vv, 0.0);',
    '    m = min(m, mix(1.0, o, smoothstep(0.15, 0.45, d.z)));',
    '  }',
    '  return m;',
    '}',
    'vec3 faceColor(vec3 d, vec3 c, out float dark) {',
    '  dark = 0.0;',
    '  if (d.z < 0.3) return c;',
    '  vec2 f = d.xy;',
    '  float blush = smoothstep(0.15, 0.0, length(vec2((abs(f.x) - 0.53) * 0.95, f.y + 0.17)));',
    '  c = mix(c, vec3(0.98, 0.36, 0.32), blush * (0.38 + 0.45 * uBlush));',
    // 眉毛
    '  float sx = sign(f.x);',
    '  vec2 b = vec2(abs(f.x) - 0.33, f.y - 0.335 - uBrow.x);',
    '  float tl = uBrow.y; b = vec2(b.x, b.y + tl * b.x * -1.4);',
    '  float arc = abs(length(b - vec2(0.0, -0.07)) - 0.07);',
    '  float brow = (1.0 - smoothstep(0.010 * uBrow.z, 0.017 * uBrow.z, arc)) * step(-0.035, b.y) * (1.0 - smoothstep(0.045, 0.06, abs(b.x)));',
    '  brow *= uBrow.w;',
    '  c = mix(c, vec3(0.10, 0.05, 0.03), brow); dark = max(dark, brow);',
    // 嘴：微笑线 / 张口笑（舌头）/ 圆形“哦”
    '  vec2 q = f - vec2(0.0, -0.14);',
    '  float w = uMouth.z, x = q.x / w;',
    '  float curveY = uMouth.y * 0.05 * (1.0 - x * x);',
    '  float top = -curveY * 0.2 + 0.006;',
    '  float bot = -curveY - uMouth.x * 0.085 * sqrt(max(0.0, 1.0 - x * x));',
    '  float smileIn = step(abs(x), 1.0) * smoothstep(top + 0.006, top - 0.004, q.y) * smoothstep(bot - 0.006, bot + 0.004, q.y) * step(0.02, uMouth.x);',
    '  float lineW = 0.011;',
    '  float line = (1.0 - smoothstep(lineW * 0.55, lineW, abs(q.y + curveY))) * (1.0 - smoothstep(0.92, 1.08, abs(x)));',
    '  vec2 oq = q / vec2(0.018 + 0.03 * uMouth.x, 0.02 + 0.045 * uMouth.x);',
    '  float oIn = 1.0 - smoothstep(0.9, 1.05, length(oq + vec2(0.0, 0.25)));',
    '  float inside = mix(smileIn, oIn, uMouth.w);',
    '  float tongue = inside * smoothstep(0.35, 0.95, (top - q.y) / max(top - bot, 0.01)) * (1.0 - uMouth.w * 0.6);',
    '  vec3 mouthCol = mix(vec3(0.28, 0.035, 0.04), vec3(0.95, 0.30, 0.32), tongue);',
    '  float lineK = line * (1.0 - uMouth.w) * (1.0 - step(0.02, uMouth.x) * 0.0);',
    '  c = mix(c, vec3(0.20, 0.06, 0.03), lineK);',
    '  c = mix(c, mouthCol, inside);',
    '  dark = max(dark, max(lineK, inside));',
    '  return c;',
    '}',
    'vec3 furColor(vec3 d, float wob, out float dark) {',
    '  vec3 c = mix(uFur, uFurDark, stripes(d, wob));',
    '  return faceColor(d, c, dark);',
    '}'
  ].join('\n');

  var BEE_VS = GLSL.head + GLSL.noise + '\n' + FACE + '\n' + [
    'layout(location=0) in vec3 aPos; layout(location=1) in vec3 aNrm; layout(location=2) in vec2 aUV; layout(location=3) in vec3 aAux;',
    'uniform mat4 uViewProj, uModel; uniform mat3 uNormalM;',
    'uniform float uShell, uFurLen, uOffset; uniform vec3 uComb; uniform int uMode;',
    'out vec3 vWorld, vNrm, vDir, vLocal;',
    'void main() {',
    '  vec3 n = normalize(aNrm);',
    '  float off = uShell * uFurLen + uOffset;',
    '  if (uMode == 1) {',
    '    float cm = clothMask(normalize(aAux));',
    '    float lip = 1.0 - smoothstep(0.0, 0.07, cm);',
    '    off += 0.005 * lip * smoothstep(-0.01, 0.02, cm) - 0.004 * (1.0 - smoothstep(-0.02, 0.0, cm));',
    '    off += 0.003 * (fbm(normalize(aAux) * 4.0 + vec3(3.1, 0.0, 1.7)) - 0.5) * (1.0 + 1.0 * smoothstep(-0.2, -0.85, aAux.y));',
    '  }',
    '  vec3 p = aPos + n * off + uComb * (uShell * uShell) * uFurLen;',
    '  vec4 w = uModel * vec4(p, 1.0);',
    '  vWorld = w.xyz; vNrm = normalize(uNormalM * n); vDir = aAux; vLocal = p;',
    '  gl_Position = uViewProj * w;',
    '}'
  ].join('\n');

  var BEE_FS = GLSL.head + GLSL.noise + '\n' + GLSL.light + '\n' + FACE + '\n' + [
    'in vec3 vWorld, vNrm, vDir, vLocal;',
    'uniform mat4 uModel;',
    'uniform int uMode; uniform float uShell, uDensity, uFurLen;',
    'uniform vec3 uCombW;',
    'out vec4 outColor;',
    'void main() {',
    '  vec3 d = normalize(vDir);',
    '  vec3 n = normalize(vNrm);',
    '  vec3 v = normalize(uCamPos - vWorld);',
    '  float cm = clothMask(d);',
    '  if (uMode == 1) {',
    // ---- 服装
    '    if (cm < 0.0) discard;',
    '    float edge = 1.0 - smoothstep(0.0, 0.045, cm);',
    '    vec3 g = d * 4.0;',
    '    float fo = fbm(g + vec3(3.1, 0.0, 1.7));',
    '    float e = 0.02;',
    '    vec3 grad = vec3(fbm(g + vec3(e * 7.0, 0, 0)) - fo, fbm(g + vec3(0, e * 7.0, 0)) - fo, fbm(g + vec3(0, 0, e * 7.0)) - fo) / e;',
    '    float foldAmt = 1.0 + 1.5 * smoothstep(-0.2, -0.85, d.y);',
    '    vec3 nn = normalize(n - (mat3(uModel) * grad) * foldAmt * 0.012);',
    '    float roll = smoothstep(0.0, 0.025, cm) * (1.0 - smoothstep(0.025, 0.07, cm));',
    '    nn = normalize(nn + normalize(mat3(uModel) * vec3(0.0, 1.0, 0.0)) * (roll * 0.5 - (1.0 - smoothstep(0.0, 0.02, cm)) * 0.9));',
    '    vec3 alb = uClothA;',
    '    float ang = atan(d.x, d.z);',
    '    float weave = 0.5 + 0.5 * sin(dot(vLocal, vec3(1.0, 1.0, 0.0)) * 900.0) * sin(dot(vLocal, vec3(-1.0, 1.0, 0.6)) * 900.0);',
    '    alb *= 0.93 + 0.07 * weave;',
    '    float seamD = abs(cm - 0.06);',
    '    float stitch = (1.0 - smoothstep(0.004, 0.008, seamD)) * step(0.45, fract(ang * 38.0 + d.y * 30.0));',
    '    float side = (1.0 - smoothstep(0.006, 0.012, abs(abs(ang) - 1.5708) * 0.3)) * step(0.4, fract(d.y * 55.0));',
    '    alb = mix(alb, uClothB, max(stitch, side * 0.8) * 0.65);',
    '    if (uClothQ.y > 0.0) {',      // 拉链/门襟中线
    '      float zip = 1.0 - smoothstep(0.008, 0.014, abs(d.x));',
    '      alb = mix(alb, uClothC, zip * step(0.4, d.z));',
    '    }',
    '    if (uClothQ.z > 0.0) {',      // 胸前口袋
    '      vec2 pk = vec2(d.x - uClothQ.z, d.y - uClothQ.w);',
    '      float box = max(abs(pk.x) - 0.11, abs(pk.y) - 0.07);',
    '      float pocketEdge = 1.0 - smoothstep(0.0, 0.008, abs(box));',
    '      float flap = (1.0 - smoothstep(0.0, 0.01, abs(pk.y - 0.055))) * step(abs(pk.x), 0.11);',
    '      alb = mix(alb, uClothB, max(pocketEdge, flap) * 0.7 * step(0.3, d.z));',
    '    }',
    '    alb *= mix(1.0, 0.78, (1.0 - smoothstep(0.0, 0.015, cm)));',
    '    alb = mix(alb, uClothB, roll * 0.12);',
    '    float sv;',
    '    float fuzz = vnoise(vLocal * 2400.0);',
    '    alb *= 0.94 + 0.08 * fuzz;',
    '    vec3 col = surface(vWorld, nn, v, alb, 0.9, 0.0, mix(0.8, 1.0, smoothstep(-0.9, -0.3, d.y)) * mix(0.85, 1.0, smoothstep(-0.02, 0.06, cm)), 0.35, 2.0, sv);',
    '    col += mix(uClothA, uClothB, 0.3) * pow(1.0 - max(dot(nn, v), 0.0), 3.0) * (ambientAt(vWorld, nn) * 0.7 + uSunCol * sv * 0.1);',
    '    outColor = vec4(applyFog(col, vWorld), length(vWorld - uCamPos));',
    '    return;',
    '  }',
    // ---- 绒毛（底层 uShell = 0，壳层 0..1）
    '  vec2 f = d.xy;',
    '  vec2 ed = vec2((abs(f.x) - uSocket.x) / uSocket.z, (f.y - uSocket.y) / uSocket.w);',
    '  float socket = length(ed);',
    '  vec3 q = d * uDensity;',
    '  vec3 id = floor(q); vec3 h = hash33(id);',
    '  float wob = (h.z - 0.5) * 0.06;',
    '  float faceDark;',
    '  vec3 base = furColor(d, wob, faceDark);',
    '  float cover = 1.0;',
    '  float ao;',
    '  if (uShell > 0.0) {',
    '    if (d.z > 0.3 && socket < 0.9 + 0.12 * uShell) discard;',
    '    if (cm > 0.012) discard;',
    '    float clump = vnoise(d * 11.0);',
    '    float len = (0.55 + 0.45 * h.x) * (0.75 + 0.5 * clump);',
    '    len *= mix(1.0, 0.55, smoothstep(0.55, 0.95, d.z) * (1.0 - smoothstep(0.0, 0.6, abs(f.x))));',  // 脸中央绒毛短
    '    len *= mix(1.0, 0.6, faceDark);',
    '    if (cm > -0.03) len *= 0.5;',
    '    if (uShell > len) discard;',
    '    vec3 cen = id + 0.2 + 0.6 * h;',
    '    float r = length(q - cen);',
    '    float rad = 0.62 * (1.0 - uShell / len) + 0.08;',
    '    cover = 1.0 - smoothstep(rad - 0.22, rad + 0.02, r);',
    '    if (cover < 0.02) discard;',
    '    base *= 0.93 + 0.13 * h.y;',
    '    base = mix(base, base * uFurTip, smoothstep(0.2, 1.0, uShell / len) * 0.5);',
    '    ao = mix(0.5, 1.08, pow(uShell / len, 0.7));',
    '  } else {',
    '    ao = 0.58;',
    '    if (d.z > 0.3 && socket < 1.3) ao *= mix(0.8, 1.0, smoothstep(0.95, 1.3, socket));',
    '  }',
    '  ao *= mix(0.7, 1.0, smoothstep(-0.95, -0.35, d.y));',
    '  float sv;',
    '  vec3 col = surface(vWorld, n, v, base, 0.75, 0.0, ao, 0.55, 2.4, sv);',
    // 绒毛的光泽与逆光透射
    '  vec3 hv = normalize(uSunDir + v);',
    '  vec3 T = normalize(n + uCombW * 0.6);',
    '  float th = dot(T, hv);',
    '  col += uSunCol * base * pow(sqrt(max(0.0, 1.0 - th * th)), 40.0) * 0.18 * sv * uShell;',
    '  float back = pow(clamp(dot(v, -uSunDir), 0.0, 1.0), 2.0) * pow(1.0 - max(dot(n, v), 0.0), 1.6);',
    '  col += uSunCol * base * back * 0.9 * sv * (0.3 + uShell);',
    '  col += base * ambientAt(vWorld, n) * pow(1.0 - max(dot(n, v), 0.0), 2.0) * 0.5 * uShell;',
    '  outColor = vec4(applyFog(col, vWorld), uShell > 0.0 ? cover : length(vWorld - uCamPos));',
    '}'
  ].join('\n');

  // 眼睛：单位方向辅助属性 = 眼球本地方向。
  var EYE_FS = GLSL.head + GLSL.noise + '\n' + GLSL.light + '\n' + [
    'in vec3 vWorld, vNrm, vDir, vLocal;',
    'uniform vec3 uGaze, uLidCol, uHi1, uHi2; uniform vec4 uLids; uniform float uSparkle, uIris, uMirror, uCap;',
    'out vec4 outColor;',
    'void main() {',
    '  vec3 e = normalize(vDir); e.x *= uMirror;',
    // 可见的眼面（眼球前部穹顶）映射到单位圆 p
    '  vec2 p = e.xy / uCap;',
    '  vec3 n = normalize(vNrm); vec3 v = normalize(uCamPos - vWorld);',
    '  float upper = mix(1.06, -0.12, uLids.x) - 0.12 * uLids.x * p.x * p.x;',
    '  float lower = mix(-1.06, -0.12, uLids.y) + uLids.z * 0.55 * (1.0 - p.x * p.x);',
    '  float sv;',
    '  if (p.y > upper || p.y < lower) {',
    '    float f = vnoise(e * 60.0);',
    '    vec3 lc = uLidCol * (0.8 + 0.2 * f);',
    '    vec3 col = surface(vWorld, n, v, lc, 0.85, 0.0, 0.85, 0.5, 2.0, sv);',
    '    outColor = vec4(applyFog(col, vWorld), length(vWorld - uCamPos));',
    '    return;',
    '  }',
    '  float lash = (1.0 - smoothstep(0.0, 0.09, upper - p.y)) * step(0.03, uLids.x);',
    '  vec2 ic = clamp(uGaze.xy / max(uGaze.z, 0.2), -0.6, 0.6) * 0.62;',
    '  if (length(ic) > 0.4) ic *= 0.4 / length(ic);',
    '  vec2 ip = (p - ic) / vec2(uIris, uIris * 1.08);',
    '  float ir = length(ip);',
    '  float iris = 1.0 - smoothstep(0.96, 1.02, ir);',
    '  float rim = 1.0 - smoothstep(0.0, 0.1, 1.0 - length(p));',
    '  vec3 white = vec3(0.86, 0.85, 0.84) * mix(0.62, 1.0, smoothstep(0.95, 0.1, p.y)) * mix(1.0, 0.7, rim);',
    '  float lowRing = smoothstep(-0.35, -0.95, ip.y) * smoothstep(0.55, 0.95, ir);',
    '  vec3 irisCol = mix(vec3(0.0025, 0.0022, 0.003), vec3(0.07, 0.035, 0.02), lowRing);',
    '  vec3 alb = mix(white, irisCol, iris);',
    '  alb = mix(alb, vec3(0.03, 0.02, 0.015), lash);',
    '  vec3 col = surface(vWorld, n, v, alb, mix(0.5, 0.7, iris), 0.0, 1.0, 0.35, 1.2, sv);',
    '  vec3 r = reflect(-v, n);',
    '  float s1 = smoothstep(0.986 - uSparkle * 0.008, 0.991 - uSparkle * 0.004, dot(r, uHi1));',
    '  float s2 = smoothstep(0.9965 - uSparkle * 0.002, 0.9982, dot(r, uHi2));',
    '  float glint = max(s1, s2 * 0.85) * (1.0 - lash) * smoothstep(1.0, 0.85, length(p));',
    '  col = mix(col, vec3(1.0) * (1.8 + uSparkle * 1.2), glint);',
    '  col += vec3(1.0, 0.9, 0.75) * uSparkle * 0.18 * iris * lowRing;',
    '  outColor = vec4(applyFog(col, vWorld), length(vWorld - uCamPos));',
    '}'
  ].join('\n');

  // 贝塞尔管：触角、手臂、腿。控制点在世界坐标。
  var TUBE_VS = GLSL.head + [
    'layout(location=0) in vec3 aPos;',
    'uniform mat4 uViewProj; uniform vec3 uP0, uP1, uP2, uP3, uRef; uniform float uR0, uR1, uSleeve, uSleeveR;',
    'out vec3 vWorld, vNrm; out float vT;',
    'vec3 bez(float t) { float s = 1.0 - t; return s * s * s * uP0 + 3.0 * s * s * t * uP1 + 3.0 * s * t * t * uP2 + t * t * t * uP3; }',
    'vec3 dbez(float t) { float s = 1.0 - t; return 3.0 * s * s * (uP1 - uP0) + 6.0 * s * t * (uP2 - uP1) + 3.0 * t * t * (uP3 - uP2); }',
    'void main() {',
    '  float t = aPos.x;',
    '  vec3 c = bez(t), T = normalize(dbez(t) + 1e-5);',
    '  vec3 N = normalize(cross(T, uRef)); if (length(cross(T, uRef)) < 1e-3) N = normalize(cross(T, vec3(1.0, 0.0, 0.0)));',
    '  vec3 B = cross(T, N);',
    '  float r = mix(uR0, uR1, t);',
    '  float sl = 1.0 - smoothstep(uSleeve - 0.05, uSleeve, t);',
    '  r = mix(r, max(r, uSleeveR), sl * step(0.001, uSleeve));',
    '  vec3 nn = N * aPos.y + B * aPos.z;',
    '  vec3 w = c + nn * r;',
    '  vWorld = w; vNrm = nn; vT = t;',
    '  gl_Position = uViewProj * vec4(w, 1.0);',
    '}'
  ].join('\n');
  var TUBE_FS = GLSL.head + GLSL.noise + '\n' + GLSL.light + '\n' + [
    'in vec3 vWorld, vNrm; in float vT;',
    'uniform vec3 uCol, uSleeveCol; uniform float uSleeve, uRough;',
    'out vec4 outColor;',
    'void main() {',
    '  vec3 n = normalize(vNrm); vec3 v = normalize(uCamPos - vWorld);',
    '  float sl = 1.0 - smoothstep(uSleeve - 0.012, uSleeve, vT);',
    '  sl *= step(0.001, uSleeve);',
    '  float cuff = (1.0 - smoothstep(0.0, 0.03, abs(vT - (uSleeve - 0.04)))) * sl;',
    '  vec3 alb = mix(uCol, uSleeveCol * (1.0 - cuff * 0.25), sl);',
    '  float rough = mix(uRough, 0.85, sl);',
    '  float sv;',
    '  vec3 col = surface(vWorld, n, v, alb, rough, 0.0, 1.0, mix(0.25, 0.4, sl), 1.6, sv);',
    '  col += mix(vec3(0.05, 0.045, 0.06), vec3(0.0), sl) * pow(1.0 - max(dot(n, v), 0.0), 3.0) * (ambientAt(vWorld, n) * 4.0);',
    '  outColor = vec4(applyFog(col, vWorld), length(vWorld - uCamPos));',
    '}'
  ].join('\n');
  var TUBE_DEPTH_FS = GLSL.head + 'out vec4 o; void main() { o = vec4(1.0); }';

  var WING_VS = GLSL.head + [
    'layout(location=0) in vec3 aPos; layout(location=1) in vec3 aNrm; layout(location=2) in vec2 aUV;',
    'uniform mat4 uViewProj, uModel; uniform mat3 uNormalM;',
    'out vec3 vWorld, vNrm; out vec2 vUV;',
    'void main() { vec4 w = uModel * vec4(aPos, 1.0); vWorld = w.xyz; vNrm = normalize(uNormalM * aNrm); vUV = aUV; gl_Position = uViewProj * w; }'
  ].join('\n');
  var WING_FS = GLSL.head + GLSL.noise + '\n' + GLSL.light + '\n' + [
    'in vec3 vWorld, vNrm; in vec2 vUV;',
    'uniform vec3 uWingA, uWingB; uniform float uAlpha, uSeed;',
    'out vec4 outColor;',
    'void main() {',
    '  vec3 n = normalize(vNrm); if (!gl_FrontFacing) n = -n;',
    '  vec3 v = normalize(uCamPos - vWorld);',
    '  vec2 uv = vUV;',
    '  float r = length(vec2(uv.x * 2.2, (uv.y - 0.5) * 2.0));',
    '  float edge = smoothstep(0.80, 1.0, r);',
    '  float a = atan(uv.x, uv.y + 0.15);',
    '  float vein = (1.0 - smoothstep(0.0, 0.05, abs(fract(a * 2.2 + 0.5) - 0.5))) * smoothstep(0.12, 0.35, uv.y);',
    '  vein = max(vein, (1.0 - smoothstep(0.0, 0.016, abs(uv.y - 0.6 - uv.x * 0.35))) * 0.8 * step(abs(uv.x), 0.3));',
    '  float NoV = abs(dot(n, v));',
    '  float film = (1.0 - NoV) * 3.0 + uv.y * 2.4 + uv.x * 1.7;',
    '  vec3 irid = 0.5 + 0.5 * cos(6.2831 * (film + vec3(0.0, 0.33, 0.67)));',
    '  vec3 c = mix(uWingA, uWingB, 0.5 + 0.5 * sin(film * 1.3));',
    '  c = mix(c, irid, 0.1);',
    '  vec3 cell = floor(vec3(uv * 40.0, uSeed));',
    '  float sp = step(0.985, hash13(cell)) * (0.6 + 0.4 * sin(uTime * 4.0 + hash13(cell + 7.0) * 40.0));',
    '  float sv = sunShadow(vWorld, n, 2.0) * sunZone(vWorld);',
    '  vec3 lit = ambientAt(vWorld, n) * 1.3 + uSunCol * sv * (0.35 + 0.5 * pow(max(dot(v, -uSunDir), 0.0), 3.0));',
    '  vec3 col = c * lit + vec3(1.0) * sp * 1.4 + uSunCol * sv * pow(max(dot(reflect(-v, n), uSunDir), 0.0), 60.0) * 0.6;',
    '  col += vec3(1.0, 0.98, 1.0) * vein * 0.25 * (ambientAt(vWorld, n) + uSunCol * sv * 0.3);',
    '  float rimLine = smoothstep(0.9, 0.97, r) * (1.0 - smoothstep(0.985, 1.0, r));',
    '  col += vec3(1.0) * rimLine * 0.6 * (ambientAt(vWorld, n) + uSunCol * sv * 0.2);',
    '  float alpha = clamp(0.4 + 0.3 * (1.0 - NoV) + 0.5 * edge + 0.45 * vein + 0.4 * rimLine + sp * 0.6, 0.0, 0.95) * uAlpha;',
    '  outColor = vec4(applyFog(col, vWorld), alpha);',
    '}'
  ].join('\n');

  // ---------------------------------------------------------------- 角色工具
  function BeeKit(R) {
    var gl = R.gl, P = WS.Program;
    this.R = R;
    this.body = new WS.Mesh(gl, bodyGeom(72, 54));
    this.bodyLow = new WS.Mesh(gl, bodyGeom(40, 30));
    this.eyeMesh = new WS.Mesh(gl, sphereAux(40, 30));
    this.ball = new WS.Mesh(gl, G.sphere(24, 18));
    this.tube = new WS.Mesh(gl, G.tube(24, 12));
    this.wing = new WS.Mesh(gl, wingGeom(48));
    this.prog = new P(gl, BEE_VS, BEE_FS, 'bee');
    this.eyeProg = new P(gl, BEE_VS, EYE_FS, 'eye');
    this.tubeProg = new P(gl, TUBE_VS, TUBE_FS, 'tube');
    this.tubeDepth = new P(gl, TUBE_VS, TUBE_DEPTH_FS, 'tubeDepth');
    this.wingProg = new P(gl, WING_VS, WING_FS, 'wing');
    this.anat = anatomy();
  }
  WS.BeeKit = BeeKit;
  WS.BEE = { RX: RX, RY: RY, RZ: RZ, FUR: FUR, surf: surf, surfNormal: surfNormal, shape: shape };

  // 解剖位置（本地，左右以 +x 为右侧 = 蜜蜂自己的左侧；镜像取 -x）。
  function anatomy() {
    function at(dir, inset) { var n = surfNormal(dir), p = surf(dir); return { p: V.madd(p, n, -(inset || 0)), n: n }; }
    var eye = at([0.355, 0.0, 0.935], 0.026);
    return {
      eye: eye, eyeR: [0.085, 0.095, 0.04], eyeCap: 0.76,
      antenna: at([0.27, 0.90, 0.33], 0.005),
      shoulder: at([0.80, -0.34, 0.50], 0.03),
      hip: at([0.40, -0.90, 0.20], 0.02),
      foreHinge: at([0.26, 0.80, -0.42], -0.004),
      hindHinge: at([0.32, 0.66, -0.62], -0.004)
    };
  }

  // 由法线与上方向构造的旋转矩阵（本地 z 对齐法线）。
  function basis(z, up) {
    z = V.norm(z);
    var x = V.norm(V.cross(up || [0, 1, 0], z)), y = V.cross(z, x);
    return new Float32Array([x[0], x[1], x[2], 0, y[0], y[1], y[2], 0, z[0], z[1], z[2], 0, 0, 0, 0, 1]);
  }
  WS.basis = basis;

  BeeKit.prototype.eyeMatrix = function (side) {
    var A = this.anat, e = A.eye, p = [e.p[0] * side, e.p[1], e.p[2]], n = V.norm([e.n[0] * side * 0.8, e.n[1] * 0.5, e.n[2] + 0.35]);
    return M.chain(M.translate(p), basis(n), M.scale(A.eyeR));
  };

  /*
   * 绘制一只蜜蜂（不透明部分）。b：
   *  M 根矩阵；look { fur, furTip, furDark, cloth:{type,a,b,c,p,q}, sleeve }；shells、density
   *  face { brow[4], mouth[4], blush, lids[4], gaze[3]（本地方向）, sparkle }
   *  antennae [[p0..p3]左, [p0..p3]右]（本地）；arms [{p:[p0..p3], r0, r1, sleeve, sleeveR}] ；
   *  hands [mat4 本地]；feet [mat4 本地]；extras(R, M) 回调绘制配饰
   */
  BeeKit.prototype.draw = function (b) {
    var R = this.R, gl = R.gl, Mb = b.M, look = b.look, cl = look.cloth || {};
    var nm = M.normal3(Mb);
    var common = {
      uModel: Mb, uNormalM: nm, uFurLen: FUR, uOffset: 0, uComb: [0, -0.35, -0.25], uCombW: V.norm(M.applyDir(Mb, [0, -0.35, -0.25])),
      uFur: look.fur, uFurTip: look.furTip || [1.25, 1.15, 0.9], uFurDark: look.furDark,
      uBrow: b.face.brow, uMouth: b.face.mouth, uBlush: b.face.blush,
      uSocket: [0.355, 0.0, 0.205, 0.245],
      uCloth: cl.type || 0, uClothA: cl.a || [0, 0, 0], uClothB: cl.b || [0, 0, 0], uClothC: cl.c || [0, 0, 0],
      uClothP: cl.p || [0, 0, 0, 0], uClothQ: cl.q || [0, 0, 0, 0], uDensity: b.density || 150
    };
    var p = R.useProg(this.prog);
    p.set(common);
    p.set({ uMode: 0, uShell: 0 });
    var mesh = b.lowDetail ? this.bodyLow : this.body;
    mesh.draw();
    // 衣服
    if (cl.type) {
      p.set({ uMode: 1, uOffset: FUR * 0.62 });
      mesh.draw();
      p.set({ uOffset: 0, uMode: 0 });
    }
    // 绒毛壳层：多重采样下用 alpha-to-coverage 让毛尖柔和；不写入 alpha（保留线性深度）。
    var shells = b.shells || 16;
    gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE);
    gl.colorMask(true, true, true, false);
    for (var s = 1; s <= shells; s++) {
      p.set({ uShell: s / shells });
      mesh.draw();
    }
    gl.colorMask(true, true, true, true);
    gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);

    // 眼睛
    var ep = R.useProg(this.eyeProg);
    var f = b.face;
    ep.set({ uFurLen: 0, uOffset: 0, uShell: 0, uComb: [0, 0, 0], uLids: f.lids, uLidCol: look.fur, uSparkle: f.sparkle || 0,
      uIris: f.iris || 0.56, uHi1: b.hi1, uHi2: b.hi2, uCap: this.anat.eyeCap });
    for (var side = -1; side <= 1; side += 2) {
      var em = M.mul(Mb, this.eyeMatrix(side));
      // 视线：本地方向 → 眼球本地（按眼球基底逆变换，仅旋转）。
      var gz = f.gaze ? f.gaze[side < 0 ? 0 : 1] : [0, 0, 1];
      var eb = this.eyeMatrix(side);
      var gx = gz[0] * eb[0] + gz[1] * eb[1] + gz[2] * eb[2], gy = gz[0] * eb[4] + gz[1] * eb[5] + gz[2] * eb[6], gzz = gz[0] * eb[8] + gz[1] * eb[9] + gz[2] * eb[10];
      var sx = Math.hypot(eb[0], eb[1], eb[2]), sy = Math.hypot(eb[4], eb[5], eb[6]), sz = Math.hypot(eb[8], eb[9], eb[10]);
      var g = V.norm([gx / sx, gy / sy, gzz / sz]);
      ep.set({ uModel: em, uNormalM: M.normal3(em), uGaze: [g[0] * side, g[1], g[2]], uMirror: side });
      this.eyeMesh.draw();
    }

    // 触角
    var tp = R.useProg(this.tubeProg);
    var self = this;
    function tube(pts, r0, r1, col, rough, sleeve, sleeveR, sleeveCol, ref) {
      var w = pts.map(function (q) { return M.apply(Mb, q); });
      tp.set({ uP0: w[0], uP1: w[1], uP2: w[2], uP3: w[3], uR0: r0, uR1: r1, uRef: ref || M.applyDir(Mb, [0, 0, 1]),
        uCol: col, uRough: rough, uSleeve: sleeve || 0, uSleeveR: sleeveR || 0, uSleeveCol: sleeveCol || [0, 0, 0] });
      self.tube.draw();
    }
    var dark = [0.011, 0.0095, 0.013];
    b.antennae.forEach(function (a) { tube(a, 0.0095, 0.008, dark, 0.48, 0, 0, null, M.applyDir(Mb, [1, 0, 0])); });
    b.arms.forEach(function (a) { tube(a.p, a.r0 || 0.03, a.r1 || 0.026, dark, 0.55, a.sleeve, a.sleeveR, a.sleeveCol); });
    (b.legs || []).forEach(function (a) { tube(a, 0.03, 0.028, dark, 0.4); });

    // 触角圆头、手、脚：标准材质
    var chitin = { albedo: dark, rough: 0.46, metal: 0, wrap: 0.25, soft: 1.4 };
    b.antennae.forEach(function (a) { R.drawStd(self.ball, M.mul(Mb, M.chain(M.translate(a[3]), M.scale(0.031))), chitin); });
    (b.hands || []).forEach(function (h) { R.drawStd(self.ball, M.mul(Mb, h), chitin); });
    (b.thumbs || []).forEach(function (h) { R.drawStd(self.ball, M.mul(Mb, h), chitin); });
    (b.feet || []).forEach(function (h) { R.drawStd(self.ball, M.mul(Mb, h), chitin); });
    if (b.extras) b.extras(R, Mb, b);
  };

  BeeKit.prototype.depth = function (b) {
    var R = this.R, Mb = b.M, self = this;
    R.depthProg.use({ uViewProj: R.shadowMat });
    R.depth(this.bodyLow, M.mul(Mb, M.translate(0, 0, 0)));
    // 身体阴影略放大，包含绒毛厚度。
    R.depth(this.bodyLow, M.mul(Mb, M.scale(1 + FUR / RX * 0.7)));
    (b.hands || []).forEach(function (h) { R.depth(self.ball, M.mul(Mb, h)); });
    (b.feet || []).forEach(function (h) { R.depth(self.ball, M.mul(Mb, h)); });
    var tp = this.tubeDepth.use({ uViewProj: R.shadowMat });
    function tube(pts, r) {
      var w = pts.map(function (q) { return M.apply(Mb, q); });
      tp.set({ uP0: w[0], uP1: w[1], uP2: w[2], uP3: w[3], uR0: r, uR1: r, uRef: M.applyDir(Mb, [0, 0, 1]), uSleeve: 0, uSleeveR: 0 });
      self.tube.draw();
    }
    b.antennae.forEach(function (a) { tube(a, 0.012); });
    b.arms.forEach(function (a) { tube(a.p, a.sleeve ? (a.sleeveR || 0.04) : 0.034); });
    if (b.extrasDepth) b.extrasDepth(R, Mb);
    R.depthProg.use({ uViewProj: R.shadowMat });
  };

  // 翅膀（透明，需在不透明物体之后绘制）。w = { flap(0..1 当前张角), blur }
  BeeKit.prototype.drawWings = function (b) {
    var R = this.R, gl = R.gl, Mb = b.M, A = this.anat, wg = b.wings;
    var p = R.useProg(this.wingProg);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
    p.set({ uWingA: b.look.wing || WS.rgb('#c8b4ff'), uWingB: b.look.wing2 || WS.rgb('#c4e6ff') });
    var copies = wg.blur ? 2 : 1;
    for (var c = 0; c < copies; c++) {
      var ph = wg.angles[c] === undefined ? wg.angles[0] : wg.angles[c];
      var alpha = copies > 1 ? 0.62 : 1;
      for (var side = -1; side <= 1; side += 2) {
        [[A.foreHinge, 0.21, 0.1, -0.62, 0.0], [A.hindHinge, 0.155, 0.078, -0.95, 0.35]].forEach(function (wd, k) {
          var h = wd[0].p, len = wd[1], wid = wd[2];
          var open = ph * (k ? 0.85 : 1);
          var m = M.chain(
            M.translate(h[0] * side, h[1], h[2]),
            M.rotY(side * (0.55 + 0.25 * k)),
            M.rotX(wd[3] + 0.10 * open),
            M.rotZ(-side * (0.35 + 0.55 * k + open)),
            M.scale(wid * 2, len, 1));
          var mm = M.mul(Mb, m);
          p.set({ uModel: mm, uNormalM: M.normal3(mm), uAlpha: alpha * (b.look.wingAlpha || 1), uSeed: k + side * 3 });
          this.wing.draw();
        }, this);
      }
    }
  };

  /*
   * 姿态求解辅助：由肩部、手部目标得到“橡皮管”手臂的贝塞尔控制点（本地坐标）。
   * bend：肘部外凸方向（本地），len：手臂长度。
   */
  BeeKit.prototype.armCurve = function (side, hand, bend, len) {
    var A = this.anat, s = [A.shoulder.p[0] * side, A.shoulder.p[1], A.shoulder.p[2]];
    var d = V.dist(s, hand), L = len || 0.30;
    var sag = Math.sqrt(Math.max(0, L * L - d * d)) * 0.55;
    var bd = V.norm(bend);
    var p1 = V.madd(V.lerp(s, hand, 0.33), bd, sag), p2 = V.madd(V.lerp(s, hand, 0.7), bd, sag * 0.8);
    return [s, p1, p2, hand];
  };
  BeeKit.prototype.shoulder = function (side) { var A = this.anat; return [A.shoulder.p[0] * side, A.shoulder.p[1], A.shoulder.p[2]]; };
  BeeKit.prototype.antennaBase = function (side) { var A = this.anat; return [A.antenna.p[0] * side, A.antenna.p[1], A.antenna.p[2]]; };
  BeeKit.prototype.hip = function (side) { var A = this.anat; return [A.hip.p[0] * side, A.hip.p[1], A.hip.p[2]]; };
})();
