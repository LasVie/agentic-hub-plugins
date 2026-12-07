/*
 * 蜂巢第一天 · 渲染器
 * 线性 HDR 管线：太阳阴影贴图（柔和 PCF）→ 多重采样主场景（PBR 风格材质 + 程序化纹理）→
 * 透明（玻璃、全息、光点、光带）→ 体积光（沿视线采样阴影贴图）→ 泛光、景深、ACES 色调映射与调色。
 */
(function () {
  'use strict';

  var WS = window.WS, M = WS.m4, V = WS.v3;
  var GLSL = WS.GLSL = {};

  GLSL.head = '#version 300 es\nprecision highp float; precision highp int; precision highp sampler2DShadow;\n';

  GLSL.noise = [
    'float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }',
    'float hash13(vec3 p3) { p3 = fract(p3 * .1031); p3 += dot(p3, p3.zyx + 31.32); return fract((p3.x + p3.y) * p3.z); }',
    'vec3 hash33(vec3 p3) { p3 = fract(p3 * vec3(.1031, .1030, .0973)); p3 += dot(p3, p3.yxz + 33.33); return fract((p3.xxy + p3.yxx) * p3.zyx); }',
    'float vnoise(vec3 p) { vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);',
    '  return mix(mix(mix(hash13(i), hash13(i + vec3(1, 0, 0)), f.x), mix(hash13(i + vec3(0, 1, 0)), hash13(i + vec3(1, 1, 0)), f.x), f.y),',
    '             mix(mix(hash13(i + vec3(0, 0, 1)), hash13(i + vec3(1, 0, 1)), f.x), mix(hash13(i + vec3(0, 1, 1)), hash13(i + vec3(1, 1, 1)), f.x), f.y), f.z); }',
    'float fbm(vec3 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { s += a * vnoise(p); p = p * 2.03 + 1.7; a *= 0.5; } return s; }'
  ].join('\n');

  GLSL.light = [
    'uniform vec3 uCamPos;',
    'uniform vec3 uSunDir, uSunCol;',
    'uniform mat4 uShadowMat; uniform sampler2DShadow uShadow; uniform float uShadowTexel;',
    'uniform vec3 uSkyAmb, uGroundAmb, uCoolSky, uCoolGround, uWinCol;',
    'uniform float uDoorZ, uTime;',
    'uniform vec4 uPL[8]; uniform vec3 uPLc[8]; uniform int uPLn;',
    'uniform vec4 uBlob[16]; uniform int uBlobN;',
    'uniform vec3 uFogCol; uniform vec2 uFog;',
    'const vec2 PD[12] = vec2[](vec2(-0.326, -0.406), vec2(-0.840, -0.074), vec2(-0.696, 0.457), vec2(-0.203, 0.621),',
    '  vec2(0.962, -0.195), vec2(0.473, -0.480), vec2(0.519, 0.767), vec2(0.185, -0.893), vec2(0.507, 0.064),',
    '  vec2(0.896, 0.412), vec2(-0.322, -0.933), vec2(-0.792, -0.598));',
    'float sunShadow(vec3 wp, vec3 n, float soft) {',
    '  vec4 s = uShadowMat * vec4(wp + n * 0.012, 1.0);',
    '  vec3 c = s.xyz * 0.5 + 0.5;',
    '  if (c.x <= 0.002 || c.x >= 0.998 || c.y <= 0.002 || c.y >= 0.998 || c.z >= 1.0) return 1.0;',
    '  float r = uShadowTexel * soft, sum = 0.0;',
    '  for (int i = 0; i < 12; i++) sum += texture(uShadow, vec3(c.xy + PD[i] * r, c.z - 0.0004));',
    '  return sum / 12.0;',
    '}',
    'float coolZone(vec3 wp) { return smoothstep(uDoorZ - 0.5, uDoorZ + 0.9, wp.z); }',
    'float sunZone(vec3 wp) { return 1.0 - smoothstep(uDoorZ + 2.0, uDoorZ + 3.5, wp.z); }',
    'vec3 ambientAt(vec3 wp, vec3 n) {',
    '  float k = coolZone(wp);',
    '  vec3 sky = mix(uSkyAmb, uCoolSky, k), gnd = mix(uGroundAmb, uCoolGround, k);',
    '  return mix(gnd, sky, n.y * 0.5 + 0.5);',
    '}',
    'float blobAO(vec3 wp, vec3 n) {',
    '  float ao = 1.0;',
    '  for (int i = 0; i < 16; i++) {',
    '    if (i >= uBlobN) break;',
    '    vec4 b = uBlob[i]; vec3 d = wp - b.xyz;',
    '    float k = exp(-(d.x * d.x + d.z * d.z) / (b.w * b.w)) * exp(-max(0.0, d.y) * 5.0 / b.w);',
    '    ao *= 1.0 - 0.62 * k * smoothstep(-0.3, 0.7, n.y);',
    '  }',
    '  return ao;',
    '}',
    'vec3 envRefl(vec3 r, vec3 wp, float rough) {',
    '  float k = coolZone(wp);',
    '  vec3 up = mix(uSkyAmb, uCoolSky, k) * 1.3, dn = mix(uGroundAmb, uCoolGround, k) * 1.05;',
    '  vec3 c = mix(dn, up, smoothstep(-0.35, 0.45, r.y));',
    '  float win = smoothstep(0.15, 0.75, -r.x) * smoothstep(-0.3, 0.05, r.y) * (1.0 - smoothstep(0.45, 0.85, r.y));',
    '  c += uWinCol * win * (1.0 - k);',
    '  c += uWinCol * 0.22 * smoothstep(0.86, 0.99, r.y) * (1.0 - k);',
    '  vec3 avg = (up + dn) * 0.5 + uWinCol * 0.14 * (1.0 - k);',
    '  return mix(c, avg, clamp(rough * 1.25, 0.0, 1.0));',
    '}',
    'float D_GGX(float NoH, float a) { float a2 = a * a; float d = NoH * NoH * (a2 - 1.0) + 1.0; return a2 / (3.14159 * d * d); }',
    'float V_Smith(float NoV, float NoL, float a) { float k = a * 0.5; return 0.25 / ((NoV * (1.0 - k) + k) * (NoL * (1.0 - k) + k)); }',
    // wrap：漫反射包裹（绒毛/布料更柔和）；soft：阴影半影半径（纹素）。
    'vec3 surface(vec3 wp, vec3 n, vec3 v, vec3 albedo, float rough, float metal, float ao, float wrap, float soft, out float sunVis) {',
    '  float a = max(0.035, rough * rough);',
    '  vec3 f0 = mix(vec3(0.04), albedo, metal);',
    '  vec3 diffC = albedo * (1.0 - metal);',
    '  float NoV = max(dot(n, v), 1e-3);',
    '  float NoLr = dot(n, uSunDir);',
    '  float NoL = clamp((NoLr + wrap) / (1.0 + wrap), 0.0, 1.0);',
    '  float sh = NoL > 0.0 ? sunShadow(wp, n, soft) * sunZone(wp) : 0.0;',
    '  sunVis = sh;',
    '  vec3 h = normalize(uSunDir + v);',
    '  float NoH = max(dot(n, h), 0.0), VoH = max(dot(v, h), 0.0);',
    '  vec3 F = f0 + (1.0 - f0) * pow(1.0 - VoH, 5.0);',
    '  float spec = D_GGX(NoH, a) * V_Smith(NoV, max(NoLr, 0.0), a) * 3.14159 * max(NoLr, 0.0);',
    '  vec3 col = (diffC * (1.0 - F) * NoL + F * spec) * uSunCol * sh;',
    '  col += diffC * ambientAt(wp, n) * ao;',
    '  vec3 r = reflect(-v, n);',
    '  vec3 Fe = f0 + (max(vec3(1.0 - rough), f0) - f0) * pow(1.0 - NoV, 5.0);',
    '  col += envRefl(r, wp, rough) * Fe * ao * mix(0.55, 1.0, sh);',
    '  for (int i = 0; i < 8; i++) {',
    '    if (i >= uPLn) break;',
    '    vec3 d = uPL[i].xyz - wp; float dist = length(d); vec3 l = d / max(dist, 1e-3);',
    '    float att = pow(clamp(1.0 - pow(dist / uPL[i].w, 4.0), 0.0, 1.0), 2.0) / (dist * dist + 0.25);',
    '    float nlr = dot(n, l), nl = clamp((nlr + wrap) / (1.0 + wrap), 0.0, 1.0);',
    '    vec3 hh = normalize(l + v);',
    '    float sp = D_GGX(max(dot(n, hh), 0.0), a) * V_Smith(NoV, max(nlr, 0.0), a) * 3.14159 * max(nlr, 0.0);',
    '    col += (diffC * nl + f0 * sp) * uPLc[i] * att;',
    '  }',
    '  return col;',
    '}',
    'vec3 applyFog(vec3 col, vec3 wp) {',
    '  float d = length(wp - uCamPos);',
    '  return mix(col, uFogCol, clamp(1.0 - exp(-max(0.0, d - uFog.y) * uFog.x), 0.0, 1.0));',
    '}'
  ].join('\n');

  // ---------------------------------------------------------------- 标准材质
  var STD_VS = GLSL.head + [
    'layout(location=0) in vec3 aPos; layout(location=1) in vec3 aNrm; layout(location=2) in vec2 aUV;',
    'uniform mat4 uViewProj, uModel; uniform mat3 uNormalM;',
    'out vec3 vWorld, vNrm, vLocal; out vec2 vUV;',
    'void main() {',
    '  vec4 w = uModel * vec4(aPos, 1.0);',
    '  vWorld = w.xyz; vNrm = normalize(uNormalM * aNrm); vLocal = aPos; vUV = aUV;',
    '  gl_Position = uViewProj * w;',
    '}'
  ].join('\n');

  /*
   * 程序化图案 uPattern：
   * 1 石材地砖（世界 xz，uPat.x 砖尺寸，uPat.y 缝宽）  2 木纹（本地 x 为纹理方向，uPat.x 尺度）
   * 3 织物（uv，uPat.x 密度）  4 拉丝金属（本地 x 方向）  5 六边形穿孔（本地 xy，uPat.x 孔距）
   * 6 毛毡吸音板  7 叶片（uv：x 横向，y 沿叶长）  8 屏幕（贴图自发光）  9 窗外景（视线方向天空与远景）
   * 10 陶瓷/釉面  11 墙面微纹理（世界坐标）
   */
  var STD_FS = GLSL.head + GLSL.noise + '\n' + GLSL.light + '\n' + [
    'in vec3 vWorld, vNrm, vLocal; in vec2 vUV;',
    'uniform vec3 uAlbedo, uAlbedo2, uEmissive; uniform float uRough, uMetal, uAO, uWrap, uSoft;',
    'uniform int uPattern; uniform vec4 uPat;',
    'uniform sampler2D uTex; uniform int uTexMode; uniform float uTexGain;',
    'uniform int uBlobOn; uniform float uOpacity;',
    'out vec4 outColor;',
    'vec3 sky(vec3 d) {',
    '  vec3 top = vec3(0.62, 0.74, 0.92) * 2.2, hor = vec3(1.0, 0.93, 0.80) * 3.4;',
    '  vec3 c = mix(hor, top, smoothstep(0.0, 0.55, d.y));',
    '  float az = atan(d.z, -d.x);',
    '  float hills = 0.06 + 0.05 * fbm(vec3(az * 3.0, 0.0, 1.0)) + 0.03 * sin(az * 2.0 + 1.0);',
    '  float trees = smoothstep(hills + 0.02, hills - 0.03, d.y) * smoothstep(-0.25, 0.0, d.y);',
    '  float leaf = fbm(vec3(az * 26.0, d.y * 30.0, 2.0));',
    '  vec3 tc = mix(vec3(0.42, 0.52, 0.30), vec3(0.85, 0.80, 0.52), leaf) * 2.0;',
    '  c = mix(c, tc, trees * 0.85);',
    '  c = mix(c, vec3(0.95, 0.88, 0.74) * 2.2, smoothstep(0.0, -0.3, d.y));',
    '  vec3 sd = normalize(vec3(-0.80, 0.42, 0.24));',
    '  c += vec3(1.0, 0.86, 0.62) * 6.0 * pow(max(dot(d, sd), 0.0), 40.0);',
    '  return c;',
    '}',
    'void main() {',
    '  vec3 n = normalize(vNrm); if (!gl_FrontFacing) n = -n;',
    '  vec3 v = normalize(uCamPos - vWorld);',
    '  vec3 alb = uAlbedo; float rough = uRough, metal = uMetal, ao = uAO; vec3 emi = uEmissive;',
    '  float alpha = uOpacity;',
    '  if (uPattern == 1) {',
    '    vec2 q = vWorld.xz / uPat.xx; vec2 id = floor(q), f = fract(q);',
    '    float seam = min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y)) * uPat.x;',
    '    float tone = hash12(id) * 0.07 - 0.035;',
    '    float sp = vnoise(vWorld * 55.0) * 0.45 + vnoise(vWorld * 11.0) * 0.55;',
    '    float vein = smoothstep(0.62, 0.7, fbm(vec3(vWorld.xz * 1.4 + id * 7.1, 3.0)));',
    '    alb *= 1.0 + tone * 0.6 + (sp - 0.5) * 0.05;',
    '    alb = mix(alb, uAlbedo2, vein * 0.12);',
    '    float s = 1.0 - smoothstep(uPat.y * 0.35, uPat.y, seam);',
    '    alb = mix(alb, alb * 0.6, s); rough = mix(rough + (vnoise(vWorld * 2.5) - 0.5) * 0.1, 0.7, s);',
    '  } else if (uPattern == 2) {',
    '    vec3 p = vLocal * uPat.x;',
    '    float g = fbm(vec3(p.x * 0.35, p.y * 14.0, p.z * 14.0));',
    '    float rings = sin(p.z * 22.0 + p.y * 9.0 + g * 9.0) * 0.5 + 0.5;',
    '    float fine = vnoise(vec3(p.x * 2.0, p.y * 90.0, p.z * 90.0));',
    '    alb = mix(alb, uAlbedo2, clamp(rings * 0.32 + g * 0.35 + fine * 0.12, 0.0, 1.0));',
    '    rough = clamp(rough + rings * 0.08 - 0.04, 0.05, 1.0);',
    '  } else if (uPattern == 3) {',
    '    vec2 q = vUV * uPat.x;',
    '    float wx = sin(q.x * 6.2831) * 0.5 + 0.5, wy = sin(q.y * 6.2831) * 0.5 + 0.5;',
    '    float weave = mix(wx, wy, step(0.5, fract(q.x * 0.5 + floor(q.y) * 0.5)));',
    '    float fuzz = vnoise(vec3(q * 3.0, 1.0));',
    '    alb *= 0.9 + 0.12 * weave + 0.06 * fuzz;',
    '    rough = 0.85;',
    '  } else if (uPattern == 4) {',
    '    float st = vnoise(vec3(vLocal.x * 3.0, vLocal.y * 420.0, vLocal.z * 420.0));',
    '    alb *= 0.94 + 0.1 * st; rough = clamp(rough + (st - 0.5) * 0.12, 0.08, 1.0);',
    '  } else if (uPattern == 5) {',
    '    vec2 p = vLocal.xy / uPat.x;',
    '    vec2 r = vec2(1.0, 1.7320508); vec2 h = r * 0.5;',
    '    vec2 a = mod(p, r) - h, b = mod(p - h, r) - h;',
    '    vec2 gv = dot(a, a) < dot(b, b) ? a : b;',
    '    vec2 q = abs(gv); float hx = max(dot(q, normalize(vec2(1.0, 1.7320508))), q.x);',
    '    float hole = 1.0 - smoothstep(uPat.y - 0.03, uPat.y, hx);',
    '    alb = mix(alb, uAlbedo2, hole); emi += uEmissive * 0.0; ao *= 1.0 - 0.35 * hole;',
    '  } else if (uPattern == 6) {',
    '    float f = fbm(vWorld * 18.0);',
    '    alb *= 0.92 + 0.14 * f; rough = 0.95;',
    '  } else if (uPattern == 7) {',
    '    float x = vUV.x * 2.0 - 1.0, y = vUV.y;',
    '    float rib = 1.0 - smoothstep(0.0, 0.05, abs(x));',
    '    float veins = (1.0 - smoothstep(0.0, 0.04, abs(fract((y - abs(x) * 0.6) * 7.0) - 0.5))) * smoothstep(0.08, 0.3, abs(x));',
    '    alb = mix(uAlbedo2, uAlbedo, smoothstep(0.0, 0.85, y) * 0.8 + 0.2);',
    '    alb = mix(alb, alb * 1.35 + 0.02, rib * 0.6 + veins * 0.18);',
    '    float back = max(0.0, dot(-n, uSunDir));',
    '    emi += alb * uSunCol * 0.22 * back * sunShadow(vWorld, -n, 2.0);',
    '  } else if (uPattern == 8) {',
    '    vec4 tx = texture(uTex, vUV);',
    '    emi += mix(uAlbedo2, tx.rgb, tx.a * uPat.x) * uTexGain;',
    '  } else if (uPattern == 9) {',
    '    vec3 d = normalize(vWorld - uCamPos);',
    '    outColor = vec4(applyFog(sky(d) * uPat.x, vWorld), length(vWorld - uCamPos));',
    '    return;',
    '  } else if (uPattern == 10) {',
    '    rough = uRough + (vnoise(vLocal * 60.0) - 0.5) * 0.04;',
    '  } else if (uPattern == 11) {',
    '    float f = vnoise(vWorld * 9.0) * 0.6 + vnoise(vWorld * 37.0) * 0.4;',
    '    alb *= 0.965 + 0.06 * f;',
    '    ao *= mix(0.62, 1.0, smoothstep(0.0, 0.55, vWorld.y)) * mix(0.85, 1.0, smoothstep(0.0, 0.35, uPat.x - vWorld.y));',
    '  }',
    '  if (uTexMode == 1) { vec4 tx = texture(uTex, vUV); alb = mix(alb, tx.rgb, tx.a); }',
    '  else if (uTexMode == 2) { vec4 tx = texture(uTex, vUV); emi += tx.rgb * tx.a * uTexGain; }',
    '  else if (uTexMode == 3) { vec4 tx = texture(uTex, vUV); if (tx.a < 0.5) discard; alb = tx.rgb; }',
    '  else if (uTexMode == 4) { vec4 tx = texture(uTex, vUV); alb = mix(alb, tx.rgb, tx.a); emi += tx.rgb * tx.a * uTexGain; }',
    '  if (uBlobOn == 1) ao *= blobAO(vWorld, n);',
    '  float sv;',
    '  vec3 col = surface(vWorld, n, v, alb, rough, metal, ao, uWrap, uSoft, sv) + emi;',
    '  col = applyFog(col, vWorld);',
    '  outColor = vec4(col, length(vWorld - uCamPos));',
    '}'
  ].join('\n');

  // ---------------------------------------------------------------- 深度（阴影）
  var DEPTH_VS = GLSL.head + [
    'layout(location=0) in vec3 aPos;',
    'uniform mat4 uViewProj, uModel;',
    'void main() { gl_Position = uViewProj * (uModel * vec4(aPos, 1.0)); }'
  ].join('\n');
  var DEPTH_FS = GLSL.head + 'out vec4 o; void main() { o = vec4(1.0); }';

  // ---------------------------------------------------------------- 玻璃（透明）
  var GLASS_FS = GLSL.head + GLSL.noise + '\n' + GLSL.light + '\n' + [
    'in vec3 vWorld, vNrm, vLocal; in vec2 vUV;',
    'uniform vec3 uTint; uniform float uBase, uFrost, uEtch, uEdge;',
    'out vec4 outColor;',
    'void main() {',
    '  vec3 n = normalize(vNrm); if (!gl_FrontFacing) n = -n;',
    '  vec3 v = normalize(uCamPos - vWorld);',
    '  float NoV = max(dot(n, v), 0.0);',
    '  float F = 0.04 + 0.96 * pow(1.0 - NoV, 5.0);',
    '  vec3 r = reflect(-v, n);',
    '  vec3 refl = envRefl(r, vWorld, 0.05 + uFrost * 0.6);',
    '  vec3 h = normalize(uSunDir + v);',
    '  float sv = sunShadow(vWorld, n, 1.5) * sunZone(vWorld);',
    '  refl += uSunCol * pow(max(dot(n, h), 0.0), 600.0) * 4.0 * sv;',
    '  vec3 body = uTint * (ambientAt(vWorld, n) + uSunCol * sv * 0.25 * max(dot(n, uSunDir), 0.0) + uSunCol * sv * 0.25);',
    '  float etch = 0.0;',
    '  if (uEtch > 0.0) {',
    '    vec2 p = vLocal.xy / uEtch;',
    '    vec2 rr = vec2(1.0, 1.7320508); vec2 hh = rr * 0.5;',
    '    vec2 a = mod(p, rr) - hh, b = mod(p - hh, rr) - hh;',
    '    vec2 gv = dot(a, a) < dot(b, b) ? a : b;',
    '    vec2 q = abs(gv); float hx = max(dot(q, normalize(vec2(1.0, 1.7320508))), q.x);',
    '    etch = smoothstep(0.43, 0.47, hx) * (1.0 - smoothstep(0.49, 0.5, hx));',
    '  }',
    '  float edge = uEdge * (1.0 - smoothstep(0.0, 0.035, min(min(vUV.x, 1.0 - vUV.x), min(vUV.y, 1.0 - vUV.y))));',
    '  float alpha = clamp(uBase + uFrost * 0.55 + F * 0.9 + etch * 0.25 + edge * 0.4, 0.0, 0.97);',
    '  vec3 col = mix(body, refl, clamp(F * 1.4 + 0.08, 0.0, 1.0)) + vec3(etch) * 0.25 * (ambientAt(vWorld, n) + 0.2);',
    '  col = applyFog(col, vWorld);',
    '  outColor = vec4(col, alpha);',
    '}'
  ].join('\n');

  // ---------------------------------------------------------------- 全息 / 灯带（加色）
  var FX_FS = GLSL.head + GLSL.noise + '\n' + [
    'in vec3 vWorld, vNrm, vLocal; in vec2 vUV;',
    'uniform vec3 uCamPos, uColor; uniform float uIntensity, uFresnel, uScan, uTime, uFlicker; uniform sampler2D uTex; uniform int uUseTex;',
    'out vec4 outColor;',
    'void main() {',
    '  vec3 n = normalize(vNrm); vec3 v = normalize(uCamPos - vWorld);',
    '  float fr = pow(1.0 - abs(dot(n, v)), 2.0);',
    '  float scan = uScan > 0.0 ? 0.75 + 0.25 * sin(vWorld.y * uScan - uTime * 4.0) : 1.0;',
    '  float fl = 1.0 - uFlicker * (0.5 + 0.5 * sin(uTime * 37.0 + vWorld.x * 3.0)) * 0.3;',
    '  float k = (mix(1.0, fr, uFresnel) + 0.08) * scan * fl * uIntensity;',
    '  vec3 col = uColor;',
    '  if (uUseTex == 1) { vec4 tx = texture(uTex, vUV); col *= tx.rgb * tx.a; }',
    '  outColor = vec4(col * k, 1.0);',
    '}'
  ].join('\n');

  // ---------------------------------------------------------------- 光点（尘埃、蒸汽、闪光）
  var POINT_VS = GLSL.head + [
    'layout(location=0) in vec4 aPos; layout(location=1) in vec4 aCol;',
    'uniform mat4 uViewProj, uShadowMat; uniform float uPx, uLit; uniform sampler2DShadow uShadow;',
    'out vec4 vCol; out float vSoft;',
    'void main() {',
    '  vec4 c = uViewProj * vec4(aPos.xyz, 1.0);',
    '  gl_Position = c; gl_PointSize = clamp(aPos.w * uPx / max(c.w, 0.05), 1.0, 220.0); vCol = aCol; vSoft = aPos.w;',
    '  if (uLit > 0.0) {',
    '    vec4 s = uShadowMat * vec4(aPos.xyz, 1.0); vec3 sc = s.xyz * 0.5 + 0.5;',
    '    float vis = (sc.x > 0.0 && sc.x < 1.0 && sc.y > 0.0 && sc.y < 1.0) ? texture(uShadow, vec3(sc.xy, sc.z - 0.001)) : 0.0;',
    '    vCol.a *= mix(1.0, vis, uLit);',
    '  }',
    '}'
  ].join('\n');
  var POINT_FS = GLSL.head + [
    'in vec4 vCol; in float vSoft; out vec4 outColor;',
    'void main() {',
    '  vec2 d = gl_PointCoord * 2.0 - 1.0; float r = dot(d, d); if (r > 1.0) discard;',
    '  float a = exp(-r * 3.0) * (1.0 - r);',
    '  outColor = vec4(vCol.rgb * vCol.a * a, vCol.a * a);',
    '}'
  ].join('\n');

  // ---------------------------------------------------------------- 光迹丝带
  var RIBBON_VS = GLSL.head + [
    'layout(location=0) in vec4 aPos; layout(location=1) in vec4 aCol;',
    'uniform mat4 uViewProj; out vec4 vCol; out float vV;',
    'void main() { gl_Position = uViewProj * vec4(aPos.xyz, 1.0); vCol = aCol; vV = aPos.w; }'
  ].join('\n');
  var RIBBON_FS = GLSL.head + [
    'in vec4 vCol; in float vV; out vec4 outColor;',
    'void main() { float k = exp(-vV * vV * 4.0); float core = exp(-vV * vV * 40.0); outColor = vec4(vCol.rgb * (k * 0.55 + core * 1.4) * vCol.a, 1.0); }'
  ].join('\n');

  // ---------------------------------------------------------------- 全屏与后期
  var FULL_VS = '#version 300 es\nout vec2 vUV;\nvoid main() { vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); vUV = p; gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }';

  var VOL_FS = GLSL.head + GLSL.noise + '\n' + [
    'in vec2 vUV; out vec4 outColor;',
    'uniform sampler2D uScene; uniform mat4 uInvViewProj; uniform vec3 uCamPos, uSunDir, uSunCol;',
    'uniform mat4 uShadowMat; uniform sampler2DShadow uShadow; uniform float uDensity, uDoorZ, uTime, uMaxDist;',
    'uniform vec4 uVolBox;',
    'float vis(vec3 p) {',
    '  vec4 s = uShadowMat * vec4(p, 1.0); vec3 c = s.xyz * 0.5 + 0.5;',
    '  if (c.x <= 0.0 || c.x >= 1.0 || c.y <= 0.0 || c.y >= 1.0) return 0.0;',
    '  return texture(uShadow, vec3(c.xy, c.z - 0.001));',
    '}',
    'void main() {',
    '  float depth = texture(uScene, vUV).a;',
    '  vec4 far = uInvViewProj * vec4(vUV * 2.0 - 1.0, 1.0, 1.0); far /= far.w;',
    '  vec3 rd = normalize(far.xyz - uCamPos);',
    '  float tEnd = min(depth > 0.0 ? depth : uMaxDist, uMaxDist);',
    '  const int N = 26;',
    '  float jit = hash12(gl_FragCoord.xy + fract(uTime * 7.31) * 91.0);',
    '  float dt = tEnd / float(N), acc = 0.0;',
    '  for (int i = 0; i < N; i++) {',
    '    vec3 p = uCamPos + rd * (dt * (float(i) + jit));',
    '    float inside = step(p.z, uDoorZ + 1.0) * step(p.x, uVolBox.y) * step(uVolBox.x, p.x) * step(p.y, uVolBox.z);',
    '    float dens = 0.75 + 0.5 * vnoise(p * 1.3 + vec3(0.0, uTime * 0.05, uTime * 0.03));',
    '    acc += vis(p) * inside * dens;',
    '  }',
    '  float cosT = dot(rd, -uSunDir);',
    '  float g = 0.55; float hg = (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * cosT, 1.5) / 12.566;',
    '  float phase = hg * 3.0 + 0.06;',
    '  vec3 col = uSunCol * acc * dt * uDensity * phase;',
    '  outColor = vec4(col, 1.0);',
    '}'
  ].join('\n');

  var BRIGHT_FS = GLSL.head + [
    'in vec2 vUV; uniform sampler2D uTex; uniform float uThreshold; out vec4 outColor;',
    'void main() {',
    '  vec3 c = texture(uTex, vUV).rgb; float l = dot(c, vec3(0.2126, 0.7152, 0.0722));',
    '  float k = smoothstep(uThreshold, uThreshold * 2.2 + 0.2, l);',
    '  outColor = vec4(min(c * k, vec3(24.0)), 1.0);',
    '}'
  ].join('\n');

  var COPY_FS = GLSL.head + 'in vec2 vUV; uniform sampler2D uTex; out vec4 outColor; void main() { outColor = texture(uTex, vUV); }';

  var BLUR_FS = GLSL.head + [
    'in vec2 vUV; uniform sampler2D uTex; uniform vec2 uDir; out vec4 outColor;',
    'void main() {',
    '  vec4 c = texture(uTex, vUV) * 0.2270;',
    '  c += (texture(uTex, vUV + uDir * 1.3846) + texture(uTex, vUV - uDir * 1.3846)) * 0.3162;',
    '  c += (texture(uTex, vUV + uDir * 3.2308) + texture(uTex, vUV - uDir * 3.2308)) * 0.0703;',
    '  outColor = c;',
    '}'
  ].join('\n');

  var COMPOSE_FS = GLSL.head + [
    'in vec2 vUV; out vec4 outColor;',
    'uniform sampler2D uScene, uBloomA, uBloomB, uBloomC, uVol, uDof;',
    'uniform float uBloom, uVignette, uExposure, uTime, uFade, uFocus, uAperture, uSat, uVolGain, uGrain;',
    'uniform vec3 uFadeCol, uWB, uLift, uGain;',
    'vec3 aces(vec3 x) { const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14; return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0); }',
    'void main() {',
    '  vec4 s = texture(uScene, vUV);',
    '  vec3 c = s.rgb;',
    '  float depth = s.a;',
    '  if (uAperture > 0.0) {',
    '    float coc = clamp(abs(depth - uFocus) / max(depth, 0.1) * uAperture, 0.0, 1.0);',
    '    vec3 bl = texture(uDof, vUV).rgb;',
    '    c = mix(c, bl, smoothstep(0.08, 0.75, coc));',
    '  }',
    '  c += texture(uVol, vUV).rgb * uVolGain;',
    '  c += (texture(uBloomA, vUV).rgb * 0.5 + texture(uBloomB, vUV).rgb * 0.7 + texture(uBloomC, vUV).rgb * 0.9) * uBloom;',
    '  c *= uExposure * uWB;',
    '  c = aces(c);',
    '  c = pow(c, vec3(1.0 / 2.2));',
    '  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));',
    '  c = mix(vec3(l), c, uSat);',
    '  c = c * uGain + uLift * (1.0 - c);',
    '  vec2 d = vUV - 0.5; c *= 1.0 - uVignette * dot(d, d) * 1.5;',
    '  c += (fract(sin(dot(vUV * 1000.0 + fract(uTime) * 13.0, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) * uGrain;',
    '  c = mix(c, uFadeCol, uFade);',
    '  outColor = vec4(c, 1.0);',
    '}'
  ].join('\n');

  GLSL.STD_VS = STD_VS;

  // ---------------------------------------------------------------- 渲染器
  function Renderer(canvas, opts) {
    opts = opts || {};
    var gl = canvas.getContext('webgl2', {
      antialias: false, alpha: false, depth: false, premultipliedAlpha: false,
      preserveDrawingBuffer: !!opts.preserve, powerPreference: 'high-performance'
    });
    if (!gl) throw new Error('no-webgl2');
    this.gl = gl; this.canvas = canvas; this.opts = opts;
    this.floatOK = !!gl.getExtension('EXT_color_buffer_float');
    gl.getExtension('OES_texture_float_linear');
    this.samples = Math.min(4, gl.getParameter(gl.MAX_SAMPLES) || 0);
    this.fullVAO = gl.createVertexArray();
    var P = WS.Program;
    this.std = new P(gl, STD_VS, STD_FS, 'std');
    this.glass = new P(gl, STD_VS, GLASS_FS, 'glass');
    this.fx = new P(gl, STD_VS, FX_FS, 'fx');
    this.depthProg = new P(gl, DEPTH_VS, DEPTH_FS, 'depth');
    this.pointProg = new P(gl, POINT_VS, POINT_FS, 'points');
    this.ribbonProg = new P(gl, RIBBON_VS, RIBBON_FS, 'ribbon');
    this.volProg = new P(gl, FULL_VS, VOL_FS, 'vol');
    this.brightProg = new P(gl, FULL_VS, BRIGHT_FS, 'bright');
    this.blurProg = new P(gl, FULL_VS, BLUR_FS, 'blur');
    this.copyProg = new P(gl, FULL_VS, COPY_FS, 'copy');
    this.composeProg = new P(gl, FULL_VS, COMPOSE_FS, 'compose');
    this.shadowSize = opts.shadowSize || 2048;
    this.shadow = WS.target(gl, this.shadowSize, this.shadowSize, { depth: true, depthOnly: true, compare: true });
    this.w = 0; this.h = 0; this.scale = opts.scale || 1;
    this.points = new Dynamic(gl, 6000, 8);
    this.ribbon = new Dynamic(gl, 8000, 8);
    this.frameLights = null;
    this.resize();
  }
  WS.Renderer = Renderer;

  Renderer.prototype.resize = function (force) {
    var c = this.canvas, opts = this.opts;
    var dpr = Math.min(window.devicePixelRatio || 1, opts.dprCap || 2) * this.scale;
    var area = c.clientWidth * c.clientHeight * dpr * dpr, cap = (opts.maxPixels || 2.1e6) * this.scale * this.scale;
    if (area > cap) dpr *= Math.sqrt(cap / area);
    if (opts.fixedWidth) dpr = opts.fixedWidth / Math.max(1, c.clientWidth);
    var w = Math.max(16, Math.round(c.clientWidth * dpr)), h = Math.max(16, Math.round(c.clientHeight * dpr));
    if (!force && w === this.w && h === this.h) return false;
    c.width = w; c.height = h; this.w = w; this.h = h;
    this.makeTargets();
    return true;
  };

  Renderer.prototype.makeTargets = function () {
    var gl = this.gl, w = this.w, h = this.h, fl = this.floatOK;
    var t = this.t || {};
    function del(x) { if (!x) return; if (x.tex) gl.deleteTexture(x.tex); if (x.depth) gl.deleteTexture(x.depth); if (x.fb) gl.deleteFramebuffer(x.fb); }
    ['scene', 'halfA', 'halfB', 'qA', 'qB', 'eA', 'eB', 'volA', 'volB', 'dofA', 'dofB'].forEach(function (k) { del(t[k]); });
    if (t.msFb) { gl.deleteFramebuffer(t.msFb); gl.deleteRenderbuffer(t.msColor); gl.deleteRenderbuffer(t.msDepth); }
    t = this.t = {};
    t.scene = WS.target(gl, w, h, { float: fl });
    t.msFb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.msFb);
    t.msColor = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, t.msColor);
    var fmt = fl ? gl.RGBA16F : gl.RGBA8;
    if (this.samples) gl.renderbufferStorageMultisample(gl.RENDERBUFFER, this.samples, fmt, w, h);
    else gl.renderbufferStorage(gl.RENDERBUFFER, fmt, w, h);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, t.msColor);
    t.msDepth = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, t.msDepth);
    if (this.samples) gl.renderbufferStorageMultisample(gl.RENDERBUFFER, this.samples, gl.DEPTH_COMPONENT24, w, h);
    else gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, t.msDepth);
    var hw = Math.max(1, w >> 1), hh = Math.max(1, h >> 1);
    t.halfA = WS.target(gl, hw, hh, { float: fl }); t.halfB = WS.target(gl, hw, hh, { float: fl });
    t.qA = WS.target(gl, hw >> 1, hh >> 1, { float: fl }); t.qB = WS.target(gl, hw >> 1, hh >> 1, { float: fl });
    t.eA = WS.target(gl, hw >> 2, hh >> 2, { float: fl }); t.eB = WS.target(gl, hw >> 2, hh >> 2, { float: fl });
    t.volA = WS.target(gl, hw, hh, { float: fl }); t.volB = WS.target(gl, hw, hh, { float: fl });
    t.dofA = WS.target(gl, hw, hh, { float: fl }); t.dofB = WS.target(gl, hw, hh, { float: fl });
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  };

  /*
   * 帧开始：f = { view, proj, camPos, sunDir, sunCol, ambient..., shadowCenter, time }
   * 计算太阳阴影矩阵（以 shadowCenter 为中心、按纹素对齐防止抖动）。
   */
  Renderer.prototype.begin = function (f) {
    this.f = f;
    this.viewProj = M.mul(f.proj, f.view);
    var sd = V.norm(f.sunDir), ext = f.shadowExtent || 12, size = this.shadowSize;
    var up = Math.abs(sd[1]) > 0.95 ? [0, 0, 1] : [0, 1, 0];
    var lv = M.lookAt([0, 0, 0], V.scale(sd, -1), up);
    var c = M.apply(lv, f.shadowCenter);
    var texel = ext * 2 / size;
    c[0] = Math.round(c[0] / texel) * texel; c[1] = Math.round(c[1] / texel) * texel;
    var lp = M.ortho(c[0] - ext, c[0] + ext, c[1] - ext, c[1] + ext, -c[2] - 40, -c[2] + 40);
    this.shadowMat = M.mul(lp, lv);
    this.shadowTexel = 1 / size;
    var pl = new Float32Array(32), plc = new Float32Array(24), lights = f.points || [];
    for (var i = 0; i < Math.min(8, lights.length); i++) {
      var L = lights[i];
      pl[i * 4] = L.pos[0]; pl[i * 4 + 1] = L.pos[1]; pl[i * 4 + 2] = L.pos[2]; pl[i * 4 + 3] = L.range;
      plc[i * 3] = L.col[0]; plc[i * 3 + 1] = L.col[1]; plc[i * 3 + 2] = L.col[2];
    }
    var bl = new Float32Array(64), blobs = f.blobs || [];
    for (i = 0; i < Math.min(16, blobs.length); i++) {
      bl[i * 4] = blobs[i][0]; bl[i * 4 + 1] = blobs[i][1]; bl[i * 4 + 2] = blobs[i][2]; bl[i * 4 + 3] = blobs[i][3];
    }
    this.lightU = {
      uCamPos: f.camPos, uSunDir: sd, uSunCol: f.sunCol, uShadowMat: this.shadowMat, uShadow: 5,
      uShadowTexel: this.shadowTexel, uSkyAmb: f.skyAmb, uGroundAmb: f.groundAmb, uCoolSky: f.coolSky,
      uCoolGround: f.coolGround, uWinCol: f.winCol, uDoorZ: f.doorZ, uTime: f.time,
      uPL: pl, uPLc: plc, uPLn: Math.min(8, lights.length), uBlob: bl, uBlobN: Math.min(16, blobs.length),
      uFogCol: f.fogCol, uFog: f.fog, uViewProj: this.viewProj
    };
  };

  Renderer.prototype.beginShadow = function () {
    var gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadow.fb);
    gl.viewport(0, 0, this.shadowSize, this.shadowSize);
    gl.depthMask(true);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE);
    gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1.5, 2.0);
    this.depthProg.use({ uViewProj: this.shadowMat });
  };
  Renderer.prototype.depth = function (mesh, model) {
    this.depthProg.set({ uModel: model });
    mesh.draw();
  };
  Renderer.prototype.endShadow = function () {
    var gl = this.gl;
    gl.disable(gl.POLYGON_OFFSET_FILL);
  };

  Renderer.prototype.beginMain = function (clear) {
    var gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.t.msFb);
    gl.viewport(0, 0, this.w, this.h);
    gl.clearColor(clear[0], clear[1], clear[2], 60.0);
    gl.depthMask(true);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE);
    gl.activeTexture(gl.TEXTURE5);
    gl.bindTexture(gl.TEXTURE_2D, this.shadow.depth);
    gl.activeTexture(gl.TEXTURE0);
    this.current = null;
  };

  Renderer.prototype.useProg = function (prog) {
    if (this.current !== prog) {
      prog.use(this.lightU);
      this.current = prog;
    }
    return prog;
  };

  var DEFAULT_MAT = { albedo: [0.8, 0.8, 0.8], albedo2: [0.5, 0.5, 0.5], emissive: [0, 0, 0], rough: 0.6, metal: 0, ao: 1,
    wrap: 0, soft: 1.6, pattern: 0, pat: [1, 0.01, 0, 0], texMode: 0, texGain: 1, blob: false, opacity: 1 };

  Renderer.prototype.drawStd = function (mesh, model, mat) {
    var gl = this.gl, p = this.useProg(this.std);
    p.set({
      uModel: model, uNormalM: M.normal3(model), uAlbedo: mat.albedo || DEFAULT_MAT.albedo,
      uAlbedo2: mat.albedo2 || mat.albedo || DEFAULT_MAT.albedo2, uEmissive: mat.emissive || DEFAULT_MAT.emissive,
      uRough: mat.rough === undefined ? 0.6 : mat.rough, uMetal: mat.metal || 0, uAO: mat.ao === undefined ? 1 : mat.ao,
      uWrap: mat.wrap || 0, uSoft: mat.soft || 1.6, uPattern: mat.pattern || 0, uPat: mat.pat || DEFAULT_MAT.pat,
      uTexMode: mat.tex ? (mat.texMode === undefined ? 1 : mat.texMode) : 0, uTexGain: mat.texGain === undefined ? 1 : mat.texGain,
      uBlobOn: mat.blob ? 1 : 0, uOpacity: 1, uTex: 0
    });
    if (mat.tex) { gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, mat.tex); }
    mesh.draw();
  };

  Renderer.prototype.beginTransparent = function () {
    var gl = this.gl;
    gl.enable(gl.BLEND);
    // 颜色按 alpha 混合，目标 alpha（线性深度）保持不变。
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
    gl.depthMask(false);
    this.current = null;
  };
  Renderer.prototype.drawGlass = function (mesh, model, g) {
    var gl = this.gl, p = this.useProg(this.glass);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
    p.set({ uModel: model, uNormalM: M.normal3(model), uTint: g.tint || [0.9, 0.95, 1.0], uBase: g.base || 0.04,
      uFrost: g.frost || 0, uEtch: g.etch || 0, uEdge: g.edge || 0 });
    mesh.draw();
  };
  Renderer.prototype.drawFx = function (mesh, model, fx) {
    var gl = this.gl, p = this.useProg(this.fx);
    gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE);
    p.set({ uModel: model, uNormalM: M.normal3(model), uColor: fx.color, uIntensity: fx.intensity === undefined ? 1 : fx.intensity,
      uFresnel: fx.fresnel || 0, uScan: fx.scan || 0, uFlicker: fx.flicker || 0, uCamPos: this.f.camPos, uTime: this.f.time, uUseTex: fx.tex ? 1 : 0, uTex: 0 });
    if (fx.tex) { gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, fx.tex); }
    mesh.draw();
  };
  Renderer.prototype.endTransparent = function () {
    var gl = this.gl;
    gl.depthMask(true); gl.disable(gl.BLEND);
    this.current = null;
  };

  // 动态顶点缓冲：每个元素 stride 个 float（前 4 个 = location 0，后 4 个 = location 1）。
  function Dynamic(gl, max, stride) {
    this.gl = gl; this.max = max; this.stride = stride; this.count = 0;
    this.data = new Float32Array(max * stride);
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    this.buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, this.data.byteLength, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, stride * 4, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, stride * 4, 16);
    gl.bindVertexArray(null);
  }
  Dynamic.prototype.reset = function () { this.count = 0; };
  Dynamic.prototype.push = function (a, b) {
    if (this.count >= this.max) return;
    var d = this.data, o = this.count++ * this.stride;
    d[o] = a[0]; d[o + 1] = a[1]; d[o + 2] = a[2]; d[o + 3] = a[3];
    d[o + 4] = b[0]; d[o + 5] = b[1]; d[o + 6] = b[2]; d[o + 7] = b[3];
  };
  Dynamic.prototype.upload = function () {
    var gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.data, 0, this.count * this.stride);
    gl.bindVertexArray(this.vao);
  };

  // 光点：p 世界坐标、size 世界尺寸、c 线性颜色、a 强度。additive=true 为加色。
  Renderer.prototype.point = function (p, size, c, a) { this.points.push([p[0], p[1], p[2], size], [c[0], c[1], c[2], a]); };
  Renderer.prototype.drawPoints = function (additive, lit) {
    var gl = this.gl, P = this.points;
    if (!P.count) return;
    P.upload();
    gl.enable(gl.BLEND);
    if (additive !== false) gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE);
    else gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
    this.pointProg.use({ uViewProj: this.viewProj, uPx: this.h / (2 * Math.tan(this.f.fov / 2)), uLit: lit ? 1 : 0, uShadowMat: this.shadowMat, uShadow: 5 });
    this.current = null;
    gl.drawArrays(gl.POINTS, 0, P.count);
    P.reset();
  };

  // 丝带：沿折线生成面向相机的条带。pts = [[x,y,z], ...]，width、颜色、每点 alpha。
  Renderer.prototype.ribbonLine = function (pts, width, col, alphas) {
    if (pts.length < 2) return;
    var cam = this.f.camPos, R = this.ribbon;
    for (var i = 0; i < pts.length - 1; i++) {
      var a = pts[i], b = pts[i + 1];
      var dir = V.norm(V.sub(b, a)), va = V.norm(V.sub(cam, a)), vb = V.norm(V.sub(cam, b));
      var sa = V.scale(V.norm(V.cross(dir, va)), width), sb = V.scale(V.norm(V.cross(dir, vb)), width);
      var aa = alphas ? alphas[i] : 1, ab = alphas ? alphas[i + 1] : 1;
      var p0 = V.add(a, sa), p1 = V.sub(a, sa), p2 = V.add(b, sb), p3 = V.sub(b, sb);
      var ca = [col[0], col[1], col[2], aa], cb = [col[0], col[1], col[2], ab];
      R.push([p0[0], p0[1], p0[2], 1], ca); R.push([p1[0], p1[1], p1[2], -1], ca); R.push([p2[0], p2[1], p2[2], 1], cb);
      R.push([p1[0], p1[1], p1[2], -1], ca); R.push([p3[0], p3[1], p3[2], -1], cb); R.push([p2[0], p2[1], p2[2], 1], cb);
    }
  };
  Renderer.prototype.drawRibbons = function () {
    var gl = this.gl, R = this.ribbon;
    if (!R.count) return;
    R.upload();
    gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE);
    gl.depthMask(false);
    this.ribbonProg.use({ uViewProj: this.viewProj });
    this.current = null;
    gl.drawArrays(gl.TRIANGLES, 0, R.count);
    R.reset();
  };

  Renderer.prototype.pass = function (prog, dst, uniforms, textures) {
    var gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, dst ? dst.fb : null);
    gl.viewport(0, 0, dst ? dst.w : this.w, dst ? dst.h : this.h);
    prog.use(uniforms);
    (textures || []).forEach(function (tx, i) {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, tx);
    });
    gl.bindVertexArray(this.fullVAO);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };

  /*
   * 后期：p = { bloom, threshold, exposure, wb, lift, gain, sat, vignette, fade, fadeCol, focus, aperture, vol, volGain, grain }
   */
  Renderer.prototype.post = function (p) {
    var gl = this.gl, t = this.t, f = this.f;
    gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.depthMask(true);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, t.msFb);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, t.scene.fb);
    gl.blitFramebuffer(0, 0, this.w, this.h, 0, 0, this.w, this.h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
    var hw = t.halfA.w, hh = t.halfA.h;
    // 体积光
    if (p.vol > 0) {
      gl.activeTexture(gl.TEXTURE5); gl.bindTexture(gl.TEXTURE_2D, this.shadow.depth);
      this.pass(this.volProg, t.volA, {
        uScene: 0, uShadow: 5, uInvViewProj: M.invert(this.viewProj), uCamPos: f.camPos, uSunDir: V.norm(f.sunDir),
        uSunCol: f.sunCol, uShadowMat: this.shadowMat, uDensity: p.vol, uDoorZ: f.doorZ, uTime: f.time,
        uMaxDist: p.volDist || 18, uVolBox: p.volBox || [-30, 30, 30, 0]
      }, [t.scene.tex]);
      this.pass(this.blurProg, t.volB, { uTex: 0, uDir: [1.5 / hw, 0] }, [t.volA.tex]);
      this.pass(this.blurProg, t.volA, { uTex: 0, uDir: [0, 1.5 / hh] }, [t.volB.tex]);
    } else {
      gl.bindFramebuffer(gl.FRAMEBUFFER, t.volA.fb); gl.viewport(0, 0, hw, hh);
      gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
    }
    // 景深用的模糊副本
    if (p.aperture > 0) {
      this.pass(this.copyProg, t.dofA, { uTex: 0 }, [t.scene.tex]);
      this.pass(this.blurProg, t.dofB, { uTex: 0, uDir: [1.6 / hw, 0] }, [t.dofA.tex]);
      this.pass(this.blurProg, t.dofA, { uTex: 0, uDir: [0, 1.6 / hh] }, [t.dofB.tex]);
      this.pass(this.blurProg, t.dofB, { uTex: 0, uDir: [3.2 / hw, 0] }, [t.dofA.tex]);
      this.pass(this.blurProg, t.dofA, { uTex: 0, uDir: [0, 3.2 / hh] }, [t.dofB.tex]);
    }
    // 泛光
    this.pass(this.brightProg, t.halfA, { uTex: 0, uThreshold: p.threshold === undefined ? 1.1 : p.threshold }, [t.scene.tex]);
    this.pass(this.blurProg, t.halfB, { uTex: 0, uDir: [1 / hw, 0] }, [t.halfA.tex]);
    this.pass(this.blurProg, t.halfA, { uTex: 0, uDir: [0, 1 / hh] }, [t.halfB.tex]);
    this.pass(this.blurProg, t.qA, { uTex: 0, uDir: [1 / hw, 0] }, [t.halfA.tex]);
    this.pass(this.blurProg, t.qB, { uTex: 0, uDir: [2 / t.qA.w, 0] }, [t.qA.tex]);
    this.pass(this.blurProg, t.qA, { uTex: 0, uDir: [0, 2 / t.qA.h] }, [t.qB.tex]);
    this.pass(this.blurProg, t.eA, { uTex: 0, uDir: [1 / t.qA.w, 0] }, [t.qA.tex]);
    this.pass(this.blurProg, t.eB, { uTex: 0, uDir: [2 / t.eA.w, 0] }, [t.eA.tex]);
    this.pass(this.blurProg, t.eA, { uTex: 0, uDir: [0, 2 / t.eA.h] }, [t.eB.tex]);
    this.pass(this.composeProg, null, {
      uScene: 0, uBloomA: 1, uBloomB: 2, uBloomC: 3, uVol: 4, uDof: 6,
      uBloom: p.bloom === undefined ? 0.6 : p.bloom, uVignette: p.vignette || 0, uExposure: p.exposure || 1,
      uTime: f.time, uFade: p.fade || 0, uFadeCol: p.fadeCol || [1, 1, 1], uFocus: p.focus || 3,
      uAperture: p.aperture || 0, uSat: p.sat === undefined ? 1 : p.sat, uVolGain: p.volGain === undefined ? 1 : p.volGain,
      uGrain: p.grain === undefined ? 0.01 : p.grain, uWB: p.wb || [1, 1, 1], uLift: p.lift || [0, 0, 0], uGain: p.gain || [1, 1, 1]
    }, [t.scene.tex, t.halfA.tex, t.qA.tex, t.eA.tex, t.volA.tex, null, p.aperture > 0 ? t.dofA.tex : t.scene.tex]);
    gl.activeTexture(gl.TEXTURE0);
  };

  // ---------------------------------------------------------------- 文字画布
  WS.textCanvas = function (w, h, draw) {
    var c = document.createElement('canvas');
    c.width = w; c.height = h;
    var g = c.getContext('2d');
    draw(g, w, h);
    return c;
  };
  WS.FONT = '"SF Pro Display", "Helvetica Neue", "PingFang SC", "Segoe UI", Arial, sans-serif';
})();
