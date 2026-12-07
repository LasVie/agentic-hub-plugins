/*
 * 蜂巢第一天 · 基础库
 * 数学（列主序矩阵、四元数）、缓动与关键帧、GL 程序/网格/渲染目标、程序化几何（圆角盒、旋转体、扫掠、倒角挤出）。
 * 经典脚本（沙箱 iframe 中不能用 ES module），挂在 window.WS。
 */
(function () {
  'use strict';

  var WS = window.WS = {};

  // ---------------------------------------------------------------- 向量
  var V = WS.v3 = {
    add: function (a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; },
    sub: function (a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; },
    scale: function (a, s) { return [a[0] * s, a[1] * s, a[2] * s]; },
    mul: function (a, b) { return [a[0] * b[0], a[1] * b[1], a[2] * b[2]]; },
    dot: function (a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; },
    cross: function (a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; },
    len: function (a) { return Math.hypot(a[0], a[1], a[2]); },
    dist: function (a, b) { return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]); },
    norm: function (a) { var l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; },
    lerp: function (a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; },
    madd: function (a, b, s) { return [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s]; }
  };

  // ---------------------------------------------------------------- 矩阵（列主序）
  var M = WS.m4 = {
    identity: function () { return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]); },
    mul: function (a, b) {
      var o = new Float32Array(16);
      for (var c = 0; c < 4; c++) {
        var b0 = b[c * 4], b1 = b[c * 4 + 1], b2 = b[c * 4 + 2], b3 = b[c * 4 + 3];
        o[c * 4] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
        o[c * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
        o[c * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
        o[c * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
      }
      return o;
    },
    chain: function () {
      var m = arguments[0];
      for (var i = 1; i < arguments.length; i++) m = M.mul(m, arguments[i]);
      return m;
    },
    translate: function (x, y, z) {
      if (Array.isArray(x)) { z = x[2]; y = x[1]; x = x[0]; }
      var m = M.identity(); m[12] = x; m[13] = y; m[14] = z; return m;
    },
    scale: function (x, y, z) {
      if (Array.isArray(x)) { z = x[2]; y = x[1]; x = x[0]; }
      var m = M.identity(); m[0] = x; m[5] = y === undefined ? x : y; m[10] = z === undefined ? x : z; return m;
    },
    rotX: function (a) { var c = Math.cos(a), s = Math.sin(a), m = M.identity(); m[5] = c; m[6] = s; m[9] = -s; m[10] = c; return m; },
    rotY: function (a) { var c = Math.cos(a), s = Math.sin(a), m = M.identity(); m[0] = c; m[2] = -s; m[8] = s; m[10] = c; return m; },
    rotZ: function (a) { var c = Math.cos(a), s = Math.sin(a), m = M.identity(); m[0] = c; m[1] = s; m[4] = -s; m[5] = c; return m; },
    fromQuat: function (q) {
      var x = q[0], y = q[1], z = q[2], w = q[3];
      return new Float32Array([
        1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w), 0,
        2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w), 0,
        2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y), 0,
        0, 0, 0, 1]);
    },
    trs: function (p, q, s) {
      var m = M.fromQuat(q || [0, 0, 0, 1]);
      if (s !== undefined) {
        var sx = Array.isArray(s) ? s[0] : s, sy = Array.isArray(s) ? s[1] : s, sz = Array.isArray(s) ? s[2] : s;
        m[0] *= sx; m[1] *= sx; m[2] *= sx; m[4] *= sy; m[5] *= sy; m[6] *= sy; m[8] *= sz; m[9] *= sz; m[10] *= sz;
      }
      m[12] = p[0]; m[13] = p[1]; m[14] = p[2];
      return m;
    },
    perspective: function (fovy, aspect, near, far) {
      var f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far), m = new Float32Array(16);
      m[0] = f / aspect; m[5] = f; m[10] = (far + near) * nf; m[11] = -1; m[14] = 2 * far * near * nf;
      return m;
    },
    ortho: function (l, r, b, t, n, f) {
      var m = M.identity();
      m[0] = 2 / (r - l); m[5] = 2 / (t - b); m[10] = -2 / (f - n);
      m[12] = -(r + l) / (r - l); m[13] = -(t + b) / (t - b); m[14] = -(f + n) / (f - n);
      return m;
    },
    lookAt: function (eye, target, up) {
      var z = V.norm(V.sub(eye, target)), x = V.norm(V.cross(up || [0, 1, 0], z)), y = V.cross(z, x);
      return new Float32Array([
        x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0,
        -V.dot(x, eye), -V.dot(y, eye), -V.dot(z, eye), 1
      ]);
    },
    apply: function (m, p) {
      var x = p[0], y = p[1], z = p[2];
      return [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];
    },
    applyDir: function (m, p) {
      var x = p[0], y = p[1], z = p[2];
      return [m[0] * x + m[4] * y + m[8] * z, m[1] * x + m[5] * y + m[9] * z, m[2] * x + m[6] * y + m[10] * z];
    },
    project: function (m, p) {
      var x = p[0], y = p[1], z = p[2];
      var w = m[3] * x + m[7] * y + m[11] * z + m[15];
      return [(m[0] * x + m[4] * y + m[8] * z + m[12]) / w, (m[1] * x + m[5] * y + m[9] * z + m[13]) / w,
        (m[2] * x + m[6] * y + m[10] * z + m[14]) / w, w];
    },
    invert: function (m) {
      var a = m, o = new Float32Array(16);
      var a00 = a[0], a01 = a[1], a02 = a[2], a03 = a[3], a10 = a[4], a11 = a[5], a12 = a[6], a13 = a[7];
      var a20 = a[8], a21 = a[9], a22 = a[10], a23 = a[11], a30 = a[12], a31 = a[13], a32 = a[14], a33 = a[15];
      var b00 = a00 * a11 - a01 * a10, b01 = a00 * a12 - a02 * a10, b02 = a00 * a13 - a03 * a10;
      var b03 = a01 * a12 - a02 * a11, b04 = a01 * a13 - a03 * a11, b05 = a02 * a13 - a03 * a12;
      var b06 = a20 * a31 - a21 * a30, b07 = a20 * a32 - a22 * a30, b08 = a20 * a33 - a23 * a30;
      var b09 = a21 * a32 - a22 * a31, b10 = a21 * a33 - a23 * a31, b11 = a22 * a33 - a23 * a32;
      var det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
      if (!det) return M.identity();
      det = 1 / det;
      o[0] = (a11 * b11 - a12 * b10 + a13 * b09) * det; o[1] = (a02 * b10 - a01 * b11 - a03 * b09) * det;
      o[2] = (a31 * b05 - a32 * b04 + a33 * b03) * det; o[3] = (a22 * b04 - a21 * b05 - a23 * b03) * det;
      o[4] = (a12 * b08 - a10 * b11 - a13 * b07) * det; o[5] = (a00 * b11 - a02 * b08 + a03 * b07) * det;
      o[6] = (a32 * b02 - a30 * b05 - a33 * b01) * det; o[7] = (a20 * b05 - a22 * b02 + a23 * b01) * det;
      o[8] = (a10 * b10 - a11 * b08 + a13 * b06) * det; o[9] = (a01 * b08 - a00 * b10 - a03 * b06) * det;
      o[10] = (a30 * b04 - a31 * b02 + a33 * b00) * det; o[11] = (a21 * b02 - a20 * b04 - a23 * b00) * det;
      o[12] = (a11 * b07 - a10 * b09 - a12 * b06) * det; o[13] = (a00 * b09 - a01 * b07 + a02 * b06) * det;
      o[14] = (a31 * b01 - a30 * b03 - a32 * b00) * det; o[15] = (a20 * b03 - a21 * b01 + a22 * b00) * det;
      return o;
    },
    // 法线矩阵：左上 3x3 的逆转置。
    normal3: function (m) {
      var a = m[0], b = m[1], c = m[2], d = m[4], e = m[5], f = m[6], g = m[8], h = m[9], i = m[10];
      var A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
      var det = a * A + b * B + c * C || 1;
      return new Float32Array([
        A / det, B / det, C / det,
        -(b * i - c * h) / det, (a * i - c * g) / det, -(a * h - b * g) / det,
        (b * f - c * e) / det, -(a * f - c * d) / det, (a * e - b * d) / det
      ]);
    }
  };

  // ---------------------------------------------------------------- 四元数 [x, y, z, w]
  var Q = WS.quat = {
    identity: function () { return [0, 0, 0, 1]; },
    axisAngle: function (axis, a) {
      var n = V.norm(axis), s = Math.sin(a / 2);
      return [n[0] * s, n[1] * s, n[2] * s, Math.cos(a / 2)];
    },
    mul: function (a, b) {
      return [
        a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
        a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
        a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
        a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]
      ];
    },
    // 偏航（绕 y）→ 俯仰（绕 x）→ 横滚（绕 z）。
    euler: function (yaw, pitch, roll) {
      return Q.mul(Q.mul(Q.axisAngle([0, 1, 0], yaw || 0), Q.axisAngle([1, 0, 0], pitch || 0)), Q.axisAngle([0, 0, 1], roll || 0));
    },
    rotate: function (q, v) {
      var x = q[0], y = q[1], z = q[2], w = q[3];
      var cx = y * v[2] - z * v[1] + w * v[0], cy = z * v[0] - x * v[2] + w * v[1], cz = x * v[1] - y * v[0] + w * v[2];
      return [v[0] + 2 * (y * cz - z * cy), v[1] + 2 * (z * cx - x * cz), v[2] + 2 * (x * cy - y * cx)];
    },
    slerp: function (a, b, t) {
      var d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3], s = 1;
      if (d < 0) { d = -d; s = -1; }
      if (d > 0.9995) {
        var r = [a[0] + (b[0] * s - a[0]) * t, a[1] + (b[1] * s - a[1]) * t, a[2] + (b[2] * s - a[2]) * t, a[3] + (b[3] * s - a[3]) * t];
        var l = Math.hypot(r[0], r[1], r[2], r[3]);
        return [r[0] / l, r[1] / l, r[2] / l, r[3] / l];
      }
      var th = Math.acos(d), sn = Math.sin(th), wa = Math.sin((1 - t) * th) / sn, wb = Math.sin(t * th) / sn * s;
      return [a[0] * wa + b[0] * wb, a[1] * wa + b[1] * wb, a[2] * wa + b[2] * wb, a[3] * wa + b[3] * wb];
    }
  };

  // ---------------------------------------------------------------- 缓动、关键帧、噪声
  var E = WS.ease = {
    clamp: function (x, a, b) { a = a === undefined ? 0 : a; b = b === undefined ? 1 : b; return x < a ? a : x > b ? b : x; },
    lerp: function (a, b, t) { return a + (b - a) * t; },
    smooth: function (a, b, x) { var t = E.clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); },
    smoother: function (a, b, x) { var t = E.clamp((x - a) / (b - a)); return t * t * t * (t * (t * 6 - 15) + 10); },
    inOut: function (t) { t = E.clamp(t); return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; },
    inOutSine: function (t) { t = E.clamp(t); return -(Math.cos(Math.PI * t) - 1) / 2; },
    out: function (t) { t = E.clamp(t); return 1 - Math.pow(1 - t, 3); },
    in: function (t) { t = E.clamp(t); return t * t * t; },
    outBack: function (t, c) { t = E.clamp(t); c = c === undefined ? 1.7 : c; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); },
    outElastic: function (t) {
      t = E.clamp(t);
      if (t === 0 || t === 1) return t;
      return Math.pow(2, -9 * t) * Math.sin((t * 8 - 0.75) * (2 * Math.PI) / 3.2) + 1;
    },
    // 0→1→0 的钟形（a 起、m 峰、b 止）。
    pulse: function (a, m, b, x) { return x < m ? E.smooth(a, m, x) : 1 - E.smooth(m, b, x); },
    window: function (a, b, fade, x) { return E.smooth(a - fade, a, x) * (1 - E.smooth(b, b + fade, x)); }
  };

  /*
   * 关键帧轨道：keys = [[t, value, ease?], ...]，value 可为数字或数组。
   * 每段使用“到达该键”的缓动（默认 inOut 三次），键之间保持即为停顿。
   */
  WS.track = function (keys, defEase) {
    defEase = defEase || 'inOut';
    return function (t) {
      if (t <= keys[0][0]) return keys[0][1];
      for (var i = 1; i < keys.length; i++) {
        if (t <= keys[i][0]) {
          var a = keys[i - 1], b = keys[i];
          var u = (t - a[0]) / Math.max(1e-6, b[0] - a[0]);
          var ez = b[2] || defEase;
          u = typeof ez === 'function' ? ez(u) : E[ez](u);
          if (Array.isArray(a[1])) {
            var out = [];
            for (var k = 0; k < a[1].length; k++) out.push(a[1][k] + (b[1][k] - a[1][k]) * u);
            return out;
          }
          return a[1] + (b[1] - a[1]) * u;
        }
      }
      return keys[keys.length - 1][1];
    };
  };

  WS.rng = function (seed) {
    var s = seed >>> 0 || 1;
    return function () { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 4294967296; };
  };

  // 一维平滑值噪声（确定性，用于手持感、呼吸起伏等）。
  WS.noise1 = function (x, seed) {
    var i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f);
    function h(n) { var s = Math.sin((n + (seed || 0) * 17.13) * 127.1) * 43758.5453; return s - Math.floor(s); }
    return (h(i) * (1 - u) + h(i + 1) * u) * 2 - 1;
  };

  // Catmull-Rom 样条（经过各点），t ∈ [0, 1]。
  WS.spline = function (pts, t) {
    var n = pts.length - 1, f = E.clamp(t) * n, i = Math.min(n - 1, Math.floor(f)), u = f - i;
    var p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(n, i + 2)];
    var out = [];
    for (var k = 0; k < p1.length; k++) {
      var a = p0[k], b = p1[k], c = p2[k], d = p3[k];
      out.push(0.5 * ((2 * b) + (-a + c) * u + (2 * a - 5 * b + 4 * c - d) * u * u + (-a + 3 * b - 3 * c + d) * u * u * u));
    }
    return out;
  };

  WS.rgb = function (hex, k) {
    var n = parseInt(hex.replace('#', ''), 16), s = k === undefined ? 1 : k;
    // sRGB → 线性
    function lin(c) { c /= 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }
    return [lin((n >> 16) & 255) * s, lin((n >> 8) & 255) * s, lin(n & 255) * s];
  };

  // ---------------------------------------------------------------- GL 工具
  function compile(gl, type, src, label) {
    var sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      var log = gl.getShaderInfoLog(sh);
      var m = /0:(\d+)/.exec(log), lines = src.split('\n'), at = m ? +m[1] : 0;
      throw new Error((label || '') + ' ' + log + '\n' + lines.slice(Math.max(0, at - 3), at + 2).join('\n'));
    }
    return sh;
  }

  function Program(gl, vs, fs, label) {
    var p = gl.createProgram();
    gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, vs, label + ':vs'));
    gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs, label + ':fs'));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(label + ' ' + gl.getProgramInfoLog(p));
    var uniforms = {};
    var count = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (var i = 0; i < count; i++) {
      var info = gl.getActiveUniform(p, i);
      uniforms[info.name.replace(/\[0\]$/, '')] = { loc: gl.getUniformLocation(p, info.name), type: info.type, size: info.size };
    }
    this.gl = gl; this.p = p; this.uniforms = uniforms; this.label = label;
  }
  Program.prototype.use = function (values) {
    this.gl.useProgram(this.p);
    if (values) this.set(values);
    return this;
  };
  Program.prototype.set = function (values) {
    var gl = this.gl;
    for (var name in values) {
      var u = this.uniforms[name];
      if (!u) continue;
      var v = values[name];
      switch (u.type) {
        case gl.FLOAT: if (u.size > 1) gl.uniform1fv(u.loc, v); else gl.uniform1f(u.loc, v); break;
        case gl.FLOAT_VEC2: gl.uniform2fv(u.loc, v); break;
        case gl.FLOAT_VEC3: gl.uniform3fv(u.loc, v); break;
        case gl.FLOAT_VEC4: gl.uniform4fv(u.loc, v); break;
        case gl.FLOAT_MAT3: gl.uniformMatrix3fv(u.loc, false, v); break;
        case gl.FLOAT_MAT4: gl.uniformMatrix4fv(u.loc, false, v); break;
        case gl.INT_VEC4: gl.uniform4iv(u.loc, v); break;
        default: if (u.size > 1) gl.uniform1iv(u.loc, v); else gl.uniform1i(u.loc, v);
      }
    }
    return this;
  };
  WS.Program = Program;

  /*
   * 网格：location 0 位置、1 法线、2 uv、3 辅助向量（如蜜蜂身体上的单位方向）。
   */
  function Mesh(gl, g) {
    this.gl = gl;
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    function attr(loc, data, size) {
      var b = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.bufferData(gl.ARRAY_BUFFER, data instanceof Float32Array ? data : new Float32Array(data), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
    }
    var n = g.pos.length / 3;
    attr(0, g.pos, 3);
    attr(1, g.nrm, 3);
    if (g.uv && g.uv.length === n * 2) attr(2, g.uv, 2); else { gl.disableVertexAttribArray(2); gl.vertexAttrib2f(2, 0, 0); }
    if (g.aux && g.aux.length === n * 3) attr(3, g.aux, 3); else { gl.disableVertexAttribArray(3); gl.vertexAttrib3f(3, 0, 0, 0); }
    var ib = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(g.idx), gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    this.count = g.idx.length;
    this.bounds = boundsOf(g.pos);
  }
  Mesh.prototype.draw = function () {
    var gl = this.gl;
    gl.bindVertexArray(this.vao);
    gl.drawElements(gl.TRIANGLES, this.count, gl.UNSIGNED_INT, 0);
  };
  WS.Mesh = Mesh;

  function boundsOf(pos) {
    var mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
    for (var i = 0; i < pos.length; i += 3) {
      for (var k = 0; k < 3; k++) { if (pos[i + k] < mn[k]) mn[k] = pos[i + k]; if (pos[i + k] > mx[k]) mx[k] = pos[i + k]; }
    }
    return { min: mn, max: mx };
  }

  // 渲染目标：颜色纹理（可选浮点）+ 可选深度纹理。
  WS.target = function (gl, w, h, o) {
    o = o || {};
    var t = { w: w, h: h };
    t.fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb);
    if (!o.depthOnly) {
      t.tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t.tex);
      if (o.float) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
      else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t.tex, 0);
    }
    if (o.depth) {
      t.depth = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t.depth);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, w, h, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      if (o.compare) {
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
      }
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, t.depth, 0);
      if (o.depthOnly) { gl.drawBuffers([gl.NONE]); gl.readBuffer(gl.NONE); }
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return t;
  };

  // 画布文字/图形 → 纹理（同源画布，不受沙箱跨域限制）。
  WS.canvasTexture = function (gl, canvas, mips) {
    var tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    if (mips !== false) {
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      var ext = gl.getExtension('EXT_texture_filter_anisotropic');
      if (ext) gl.texParameterf(gl.TEXTURE_2D, ext.TEXTURE_MAX_ANISOTROPY_EXT, 8);
    } else {
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    }
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  };
  WS.updateCanvasTexture = function (gl, tex, canvas) {
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.generateMipmap(gl.TEXTURE_2D);
  };

  // ---------------------------------------------------------------- 几何
  var G = WS.geom = {};

  function geom() { return { pos: [], nrm: [], uv: [], idx: [] }; }

  // 由三角面重算平滑法线（顶点共享时）。
  G.computeNormals = function (g) {
    var n = new Float32Array(g.pos.length), p = g.pos, idx = g.idx;
    for (var i = 0; i < idx.length; i += 3) {
      var a = idx[i] * 3, b = idx[i + 1] * 3, c = idx[i + 2] * 3;
      var ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
      var vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
      var nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      for (var k = 0; k < 3; k++) { var o = idx[i + k] * 3; n[o] += nx; n[o + 1] += ny; n[o + 2] += nz; }
    }
    for (i = 0; i < n.length; i += 3) {
      var l = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1;
      n[i] /= l; n[i + 1] /= l; n[i + 2] /= l;
    }
    g.nrm = Array.prototype.slice.call(n);
    return g;
  };

  G.transform = function (g, m) {
    var out = { pos: [], nrm: [], uv: g.uv ? g.uv.slice() : [], idx: g.idx.slice() };
    if (g.aux) out.aux = g.aux.slice();
    var nm = M.normal3(m);
    for (var i = 0; i < g.pos.length; i += 3) {
      var p = M.apply(m, [g.pos[i], g.pos[i + 1], g.pos[i + 2]]);
      out.pos.push(p[0], p[1], p[2]);
      var x = g.nrm[i], y = g.nrm[i + 1], z = g.nrm[i + 2];
      var nx = nm[0] * x + nm[3] * y + nm[6] * z, ny = nm[1] * x + nm[4] * y + nm[7] * z, nz = nm[2] * x + nm[5] * y + nm[8] * z;
      var l = Math.hypot(nx, ny, nz) || 1;
      out.nrm.push(nx / l, ny / l, nz / l);
    }
    return out;
  };

  G.merge = function (list) {
    var out = { pos: [], nrm: [], uv: [], idx: [] }, base = 0;
    list.forEach(function (g) {
      var n = g.pos.length / 3;
      for (var i = 0; i < g.pos.length; i++) { out.pos.push(g.pos[i]); out.nrm.push(g.nrm[i]); }
      if (g.uv && g.uv.length === n * 2) for (i = 0; i < g.uv.length; i++) out.uv.push(g.uv[i]);
      else for (i = 0; i < n * 2; i++) out.uv.push(0);
      for (i = 0; i < g.idx.length; i++) out.idx.push(g.idx[i] + base);
      base += n;
    });
    return out;
  };

  G.sphere = function (seg, rings) {
    var g = geom();
    for (var j = 0; j <= rings; j++) {
      var v = j / rings, phi = v * Math.PI;
      for (var i = 0; i <= seg; i++) {
        var u = i / seg, th = u * Math.PI * 2;
        var x = Math.sin(phi) * Math.sin(th), y = Math.cos(phi), z = Math.sin(phi) * Math.cos(th);
        g.pos.push(x, y, z); g.nrm.push(x, y, z); g.uv.push(u, 1 - v);
      }
    }
    for (j = 0; j < rings; j++) {
      for (i = 0; i < seg; i++) {
        var a = j * (seg + 1) + i, b = a + seg + 1;
        g.idx.push(a, b, a + 1, b, b + 1, a + 1);
      }
    }
    return g;
  };

  // 圆角盒：中心在原点，尺寸 sx/sy/sz，圆角半径 r。每个面的 uv 覆盖整个面。
  G.box = function (sx, sy, sz, r, seg) {
    var g = geom(), hx = sx / 2, hy = sy / 2, hz = sz / 2;
    r = Math.max(0, Math.min(r || 0, hx, hy, hz));
    seg = r > 0 ? (seg || 4) : 1;
    var h = [hx, hy, hz], inner = [hx - r, hy - r, hz - r];
    function coords(ax) {
      var c = [], k;
      if (r <= 0) return [-h[ax], h[ax]];
      for (k = 0; k <= seg; k++) c.push(-inner[ax] - r * Math.cos(k / seg * Math.PI / 2));
      for (k = 0; k <= seg; k++) {
        var x = inner[ax] + r * Math.sin(k / seg * Math.PI / 2);
        if (k === 0 && Math.abs(x - c[c.length - 1]) < 1e-6) continue;
        c.push(x);
      }
      return c;
    }
    // 面：法线轴 n、符号 s、两个切向轴 u/v。
    var faces = [[2, 1, 0, 1], [2, -1, 0, 1], [0, 1, 2, 1], [0, -1, 2, 1], [1, 1, 0, 2], [1, -1, 0, 2]];
    faces.forEach(function (f) {
      var na = f[0], s = f[1], ua = f[2], va = f[3];
      var us = coords(ua), vs = coords(va), base = g.pos.length / 3;
      for (var j = 0; j < vs.length; j++) {
        for (var i = 0; i < us.length; i++) {
          var p = [0, 0, 0];
          p[na] = s * h[na]; p[ua] = us[i]; p[va] = vs[j];
          var q = [Math.max(-inner[0], Math.min(inner[0], p[0])), Math.max(-inner[1], Math.min(inner[1], p[1])), Math.max(-inner[2], Math.min(inner[2], p[2]))];
          var d = V.sub(p, q), n = V.len(d) > 1e-9 ? V.norm(d) : (function () { var z = [0, 0, 0]; z[na] = s; return z; })();
          var pp = r > 0 ? V.madd(q, n, r) : p;
          if (r <= 0) { n = [0, 0, 0]; n[na] = s; }
          g.pos.push(pp[0], pp[1], pp[2]); g.nrm.push(n[0], n[1], n[2]);
          var uu = (us[i] + h[ua]) / (2 * h[ua]), vv = (vs[j] + h[va]) / (2 * h[va]);
          // 让每个面从外侧看 uv 不镜像。
          if ((na === 2 && s < 0) || (na === 0 && s > 0) || (na === 1 && s < 0)) uu = 1 - uu;
          g.uv.push(uu, vv);
        }
      }
      var cols = us.length;
      for (j = 0; j < vs.length - 1; j++) {
        for (i = 0; i < cols - 1; i++) {
          var a = base + j * cols + i, b = a + 1, c = a + cols, d2 = c + 1;
          // 检查绕序：(b - a) × (c - a) 应与面法线同向。
          var pa = g.pos.slice(a * 3, a * 3 + 3), pb = g.pos.slice(b * 3, b * 3 + 3), pc = g.pos.slice(c * 3, c * 3 + 3);
          var cr = V.cross(V.sub(pb, pa), V.sub(pc, pa)), nn = [0, 0, 0]; nn[na] = s;
          if (V.dot(cr, nn) >= 0) g.idx.push(a, b, c, b, d2, c); else g.idx.push(a, c, b, b, c, d2);
        }
      }
    });
    return g;
  };

  /*
   * 旋转体：profile = [[r, y, sharp?], ...]（自下而上），绕 y 轴旋转。
   * sharp 的点复制为两侧法线，形成折边。opts: { seg, phase, flat (按扇区平直法线，用于六边形) }。
   */
  G.lathe = function (profile, opts) {
    opts = opts || {};
    var seg = opts.seg || 32, phase = opts.phase || 0, g = geom();
    var pts = [];
    for (var i = 0; i < profile.length; i++) {
      var p = profile[i], prev = profile[Math.max(0, i - 1)], next = profile[Math.min(profile.length - 1, i + 1)];
      function nrm(a, b) { var dr = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dr, dy) || 1; return [dy / l, -dr / l]; }
      if (p[2] && i > 0 && i < profile.length - 1) {
        pts.push([p[0], p[1], nrm(prev, p)]);
        pts.push([p[0], p[1], nrm(p, next)]);
      } else {
        var na = i > 0 ? nrm(prev, p) : nrm(p, next), nb = i < profile.length - 1 ? nrm(p, next) : na;
        var n = [na[0] + nb[0], na[1] + nb[1]], l = Math.hypot(n[0], n[1]) || 1;
        pts.push([p[0], p[1], [n[0] / l, n[1] / l]]);
      }
    }
    var total = 0, acc = [0];
    for (i = 1; i < pts.length; i++) { total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); acc.push(total); }
    var rows = pts.length;
    if (opts.flat) {
      for (var s = 0; s < seg; s++) {
        var a0 = phase + s / seg * Math.PI * 2, a1 = phase + (s + 1) / seg * Math.PI * 2, am = (a0 + a1) / 2;
        var base = g.pos.length / 3;
        for (i = 0; i < rows; i++) {
          var r = pts[i][0], y = pts[i][1], nr = pts[i][2][0], ny = pts[i][2][1];
          // 平直扇区：法线取扇区中线方向，点在多边形边上（外接半径 r）。
          [a0, a1].forEach(function (a) {
            g.pos.push(Math.sin(a) * r, y, Math.cos(a) * r);
            g.nrm.push(Math.sin(am) * nr, ny, Math.cos(am) * nr);
            g.uv.push(a / (Math.PI * 2), total ? acc[i] / total : 0);
          });
        }
        for (i = 0; i < rows - 1; i++) {
          var p0 = base + i * 2;
          g.idx.push(p0, p0 + 1, p0 + 2, p0 + 1, p0 + 3, p0 + 2);
        }
      }
    } else {
      for (i = 0; i < rows; i++) {
        for (s = 0; s <= seg; s++) {
          var a = phase + s / seg * Math.PI * 2;
          var rr = pts[i][0];
          g.pos.push(Math.sin(a) * rr, pts[i][1], Math.cos(a) * rr);
          g.nrm.push(Math.sin(a) * pts[i][2][0], pts[i][2][1], Math.cos(a) * pts[i][2][0]);
          g.uv.push(s / seg, total ? acc[i] / total : 0);
        }
      }
      for (i = 0; i < rows - 1; i++) {
        for (s = 0; s < seg; s++) {
          var q0 = i * (seg + 1) + s, q1 = q0 + seg + 1;
          g.idx.push(q0, q0 + 1, q1, q0 + 1, q1 + 1, q1);
        }
      }
    }
    return g;
  };

  // 圆角圆柱（带上下倒角的实心柱）：半径 r、高 h（0..h）、倒角 b。
  G.cylinder = function (r, h, b, seg) {
    b = Math.min(b || 0, r * 0.5, h * 0.5);
    var prof = [[0, 0]], k;
    if (b > 0) {
      for (k = 0; k <= 4; k++) { var a = -Math.PI / 2 + k / 4 * Math.PI / 2; prof.push([r - b + Math.cos(a) * b, b + Math.sin(a) * b]); }
      for (k = 0; k <= 4; k++) { a = k / 4 * Math.PI / 2; prof.push([r - b + Math.cos(a) * b, h - b + Math.sin(a) * b]); }
    } else {
      prof.push([r, 0, true], [r, h, true]);
    }
    prof.push([0, h]);
    // 封顶的中心点与边缘用折边，使平面法线正确。
    prof[1][2] = true; prof[prof.length - 2][2] = true;
    return G.lathe(prof, { seg: seg || 32 });
  };

  G.torus = function (R, r, segR, segr, arc) {
    var g = geom(); arc = arc || Math.PI * 2; segR = segR || 48; segr = segr || 16;
    for (var j = 0; j <= segR; j++) {
      var u = j / segR * arc;
      for (var i = 0; i <= segr; i++) {
        var v = i / segr * Math.PI * 2;
        var cx = Math.cos(u), cz = Math.sin(u);
        var nx = Math.cos(v) * cx, ny = Math.sin(v), nz = Math.cos(v) * cz;
        g.pos.push(cx * R + nx * r, ny * r, cz * R + nz * r); g.nrm.push(nx, ny, nz); g.uv.push(j / segR, i / segr);
      }
    }
    for (j = 0; j < segR; j++) {
      for (i = 0; i < segr; i++) {
        var a = j * (segr + 1) + i, b = a + segr + 1;
        g.idx.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
    return g;
  };

  G.plane = function (w, d, nx, nz) {
    var g = geom(); nx = nx || 1; nz = nz || 1;
    for (var j = 0; j <= nz; j++) {
      for (var i = 0; i <= nx; i++) {
        g.pos.push((i / nx - 0.5) * w, 0, (j / nz - 0.5) * d); g.nrm.push(0, 1, 0); g.uv.push(i / nx, 1 - j / nz);
      }
    }
    for (j = 0; j < nz; j++) {
      for (i = 0; i < nx; i++) {
        var a = j * (nx + 1) + i, b = a + nx + 1;
        g.idx.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
    return g;
  };

  // 竖直面片（XY 平面，法线 +z），中心在原点。
  G.quad = function (w, h) {
    return { pos: [-w / 2, -h / 2, 0, w / 2, -h / 2, 0, w / 2, h / 2, 0, -w / 2, h / 2, 0],
      nrm: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], uv: [0, 0, 1, 0, 1, 1, 0, 1], idx: [0, 1, 2, 0, 2, 3] };
  };

  // 参数化管（顶点着色器里沿贝塞尔曲线展开）：pos = (t, cos, sin)。
  G.tube = function (along, around) {
    var g = geom();
    for (var j = 0; j <= along; j++) {
      for (var i = 0; i <= around; i++) {
        var a = i / around * Math.PI * 2;
        g.pos.push(j / along, Math.cos(a), Math.sin(a)); g.nrm.push(0, Math.cos(a), Math.sin(a)); g.uv.push(j / along, i / around);
      }
    }
    for (j = 0; j < along; j++) {
      for (i = 0; i < around; i++) {
        var p = j * (around + 1) + i, q = p + around + 1;
        g.idx.push(p, q, p + 1, p + 1, q, q + 1);
      }
    }
    return g;
  };

  // 圆角多边形路径（逆时针顶点），每个角插入 seg 段圆弧。
  G.roundedPath = function (verts, radius, seg) {
    var out = [], n = verts.length; seg = seg || 8;
    for (var i = 0; i < n; i++) {
      var p = verts[i], a = verts[(i + n - 1) % n], b = verts[(i + 1) % n];
      var da = V.norm([a[0] - p[0], a[1] - p[1], 0]), db = V.norm([b[0] - p[0], b[1] - p[1], 0]);
      var ang = Math.acos(Math.max(-1, Math.min(1, V.dot(da, db))));
      var t = radius / Math.tan(ang / 2);
      var pa = [p[0] + da[0] * t, p[1] + da[1] * t], pb = [p[0] + db[0] * t, p[1] + db[1] * t];
      var bis = V.norm([da[0] + db[0], da[1] + db[1], 0]), cd = radius / Math.sin(ang / 2);
      var c = [p[0] + bis[0] * cd, p[1] + bis[1] * cd];
      var a0 = Math.atan2(pa[1] - c[1], pa[0] - c[0]), a1 = Math.atan2(pb[1] - c[1], pb[0] - c[0]);
      var d = a1 - a0;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      for (var k = 0; k <= seg; k++) {
        var aa = a0 + d * k / seg;
        out.push([c[0] + Math.cos(aa) * radius, c[1] + Math.sin(aa) * radius]);
      }
    }
    return out;
  };

  G.hexVerts = function (R, flatTop, cx, cy) {
    var out = [];
    for (var k = 0; k < 6; k++) {
      var a = (flatTop ? 0 : 30) * Math.PI / 180 + k * Math.PI / 3;
      out.push([(cx || 0) + Math.cos(a) * R, (cy || 0) + Math.sin(a) * R]);
    }
    return out;
  };

  // 圆角矩形截面（u 外向、v 法向），用于扫掠。返回 [[u, v, nu, nv], ...]（逆时针）。
  G.roundRectProfile = function (w, d, r, seg, u0, v0) {
    var pts = [], hw = w / 2, hd = d / 2; r = Math.min(r, hw, hd); seg = seg || 4;
    u0 = u0 || 0; v0 = v0 || 0;
    var corners = [[hw - r, hd - r, 0], [-hw + r, hd - r, Math.PI / 2], [-hw + r, -hd + r, Math.PI], [hw - r, -hd + r, Math.PI * 1.5]];
    corners.forEach(function (c) {
      for (var k = 0; k <= seg; k++) {
        var a = c[2] + k / seg * Math.PI / 2;
        pts.push([u0 + c[0] + Math.cos(a) * r, v0 + c[1] + Math.sin(a) * r, Math.cos(a), Math.sin(a)]);
      }
    });
    return pts;
  };

  /*
   * 沿 XY 平面内的闭合路径（逆时针）扫掠截面。截面点 [u, v, nu, nv]：u 沿路径外法向，v 沿 +z。
   * 截面本身闭合（首尾相接）。
   */
  G.sweep = function (path, profile, closedProfile) {
    var g = geom(), n = path.length, m = profile.length;
    var frames = [];
    for (var i = 0; i < n; i++) {
      var a = path[(i + n - 1) % n], p = path[i], b = path[(i + 1) % n];
      var t1 = V.norm([p[0] - a[0], p[1] - a[1], 0]), t2 = V.norm([b[0] - p[0], b[1] - p[1], 0]);
      var t = V.norm([t1[0] + t2[0], t1[1] + t2[1], 0]);
      var out = [t[1], -t[0]], n1 = [t1[1], -t1[0]];
      var miter = 1 / Math.max(0.3, out[0] * n1[0] + out[1] * n1[1]);
      frames.push({ p: p, o: out, k: miter });
    }
    var cols = closedProfile === false ? m : m + 1;
    for (i = 0; i <= n; i++) {
      var f = frames[i % n];
      for (var j = 0; j < cols; j++) {
        var q = profile[j % m];
        g.pos.push(f.p[0] + f.o[0] * q[0] * f.k, f.p[1] + f.o[1] * q[0] * f.k, q[1]);
        g.nrm.push(f.o[0] * q[2], f.o[1] * q[2], q[3]);
        g.uv.push(i / n, j / (cols - 1));
      }
    }
    for (i = 0; i < n; i++) {
      for (j = 0; j < cols - 1; j++) {
        var c0 = i * cols + j, c1 = c0 + cols;
        g.idx.push(c0, c1, c0 + 1, c0 + 1, c1, c1 + 1);
      }
    }
    return g;
  };

  // 多边形内缩（凸/星形轮廓，沿顶点平均法向）。
  function inset(path, d) {
    var n = path.length, out = [];
    for (var i = 0; i < n; i++) {
      var a = path[(i + n - 1) % n], p = path[i], b = path[(i + 1) % n];
      var t1 = V.norm([p[0] - a[0], p[1] - a[1], 0]), t2 = V.norm([b[0] - p[0], b[1] - p[1], 0]);
      var t = V.norm([t1[0] + t2[0], t1[1] + t2[1], 0]);
      out.push([p[0] - t[1] * d, p[1] + t[0] * d]);
    }
    return out;
  }

  /*
   * 倒角挤出：轮廓（逆时针、凸或星形）沿 +z 挤出 depth，四周倒角 bevel。
   * 正面（z = depth）uv 按轮廓包围盒归一化，可贴文字。
   */
  G.extrude = function (path, depth, bevel, bevelSeg) {
    bevel = Math.min(bevel || 0, depth / 2); bevelSeg = bevelSeg || 3;
    var prof = [], k;
    if (bevel > 0) {
      for (k = 0; k <= bevelSeg; k++) { var a = -Math.PI / 2 + k / bevelSeg * Math.PI / 2; prof.push([-bevel + Math.cos(a) * bevel, bevel + Math.sin(a) * bevel, Math.cos(a), Math.sin(a)]); }
      for (k = 0; k <= bevelSeg; k++) { a = k / bevelSeg * Math.PI / 2; prof.push([-bevel + Math.cos(a) * bevel, depth - bevel + Math.sin(a) * bevel, Math.cos(a), Math.sin(a)]); }
    } else {
      prof.push([0, 0, 1, 0], [0, depth, 1, 0]);
    }
    var side = G.sweep(path, prof, false);
    var capPath = bevel > 0 ? inset(path, bevel) : path;
    var mn = [1e9, 1e9], mx = [-1e9, -1e9];
    path.forEach(function (p) { mn[0] = Math.min(mn[0], p[0]); mn[1] = Math.min(mn[1], p[1]); mx[0] = Math.max(mx[0], p[0]); mx[1] = Math.max(mx[1], p[1]); });
    var cx = 0, cy = 0;
    capPath.forEach(function (p) { cx += p[0]; cy += p[1]; });
    cx /= capPath.length; cy /= capPath.length;
    function cap(z, nz) {
      var g = geom();
      g.pos.push(cx, cy, z); g.nrm.push(0, 0, nz); g.uv.push((cx - mn[0]) / (mx[0] - mn[0]), (cy - mn[1]) / (mx[1] - mn[1]));
      capPath.forEach(function (p) {
        g.pos.push(p[0], p[1], z); g.nrm.push(0, 0, nz);
        var u = (p[0] - mn[0]) / (mx[0] - mn[0]);
        g.uv.push(nz > 0 ? u : 1 - u, (p[1] - mn[1]) / (mx[1] - mn[1]));
      });
      for (var i = 0; i < capPath.length; i++) {
        var a = 1 + i, b = 1 + (i + 1) % capPath.length;
        if (nz > 0) g.idx.push(0, a, b); else g.idx.push(0, b, a);
      }
      return g;
    }
    return G.merge([side, cap(depth, 1), cap(0, -1)]);
  };

  // 由三角形或任意凸多边形挤出的直边棱柱（墙体填充等）。
  G.prism = function (path, depth) { return G.extrude(path, depth, 0); };

  WS.boundsOf = boundsOf;
})();
