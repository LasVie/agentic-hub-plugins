/* Original LumaLop local renderer. Normalized face coordinates use a top-left origin. */
(() => {
  "use strict";
  const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
  const mix = (a, b, t) => a + (b - a) * t;
  const signed = (v) => clamp(Number(v) || 0, -100, 100) / 100;
  const positive = (v) => Math.max(0, signed(v));
  const channelNames = [
    "red",
    "orange",
    "yellow",
    "green",
    "cyan",
    "blue",
    "purple",
    "magenta",
  ];
  const centers = [0, 30, 58, 120, 180, 225, 270, 310];
  const size = (source) => [
    source.naturalWidth || source.videoWidth || source.width,
    source.naturalHeight || source.videoHeight || source.height,
  ];
  function canvas(w, h) {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    return c;
  }
  const enabled = (p, k) => Math.abs(Number(p[k]) || 0) > 0.001;
  const smooth = (a, b, x) => {
    const u = clamp((x - a) / (b - a));
    return u * u * (3 - 2 * u);
  };

  function curves(points) {
    const sorted = (Array.isArray(points) ? points : [])
      .filter((p) => Array.isArray(p) && p.every(Number.isFinite))
      .map(([x, y]) => [clamp(x), clamp(y)])
      .sort((a, b) => a[0] - b[0]);
    if (!sorted.length) return null;
    if (sorted[0][0] > 0) sorted.unshift([0, 0]);
    if (sorted.at(-1)[0] < 1) sorted.push([1, 1]);
    const lut = new Float32Array(256);
    let j = 0;
    for (let i = 0; i < 256; i++) {
      const x = i / 255;
      while (j + 2 < sorted.length && x > sorted[j + 1][0]) j++;
      const [a, b] = sorted[j],
        [c, d] = sorted[j + 1] || sorted[j];
      lut[i] = mix(b, d, clamp((x - a) / (c - a || 1)));
    }
    return lut;
  }
  function curveAt(lut, x) {
    if (!lut) return x;
    const t = clamp(x) * 255,
      i = t | 0;
    return mix(lut[i], lut[Math.min(255, i + 1)], t - i);
  }
  function prepare(p) {
    const hsl = channelNames
      .map((key, i) => {
        const a = p.hsl?.[key] || {};
        return [
          centers[i],
          signed(a.hue),
          signed(a.saturation),
          signed(a.lightness),
        ];
      })
      .filter((a) => a[1] || a[2] || a[3]);
    const master = curves(p.curves?.master),
      channels = ["red", "green", "blue"].map((k) => curves(p.curves?.[k]));
    return {
      ev: 2 ** clamp(Number(p.exposure) || 0, -3, 3),
      brightness: signed(p.brightness) * 0.24,
      contrast: 2 ** (signed(p.contrast) * 1.4),
      highlights: signed(p.highlights) * 0.25,
      shadows: signed(p.shadows) * 0.25,
      temp: signed(p.temperature) * 0.14,
      tint: signed(p.tint) * 0.1,
      saturation: 1 + signed(p.saturation),
      vibrance: signed(p.vibrance),
      hue: signed(p.hue) * 0.5,
      sCurve: signed(p.curve),
      master,
      channels,
      hsl,
    };
  }
  function colorAt(r, g, b, p) {
    const lum = r * 0.2126 + g * 0.7152 + b * 0.0722;
    // The EV gain is applied in linear light; inverse transfer restores display RGB.
    const transfer = (x) => {
      const lin = x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
      const y = lin * p.ev;
      return y <= 0.0031308 ? y * 12.92 : 1.055 * y ** (1 / 2.4) - 0.055;
    };
    const lift =
      p.brightness + p.shadows * (1 - lum) ** 2 + p.highlights * lum ** 2;
    const shaped = (x) => {
      const v = clamp((x - 0.5) * p.contrast + 0.5 + lift);
      return curveAt(p.master, clamp(v + p.sCurve * (2 * v - 1) * v * (1 - v)));
    };
    const warmth = 1 - Math.abs(2 * lum - 1) * 0.78;
    r = shaped(
      (p.ev === 1 ? r : transfer(r)) + (p.temp + p.tint * 0.5) * warmth,
    );
    g = shaped((p.ev === 1 ? g : transfer(g)) - p.tint * warmth);
    b = shaped(
      (p.ev === 1 ? b : transfer(b)) + (-p.temp + p.tint * 0.5) * warmth,
    );
    const hi = Math.max(r, g, b),
      lo = Math.min(r, g, b),
      chroma = hi - lo,
      light = (hi + lo) / 2;
    let hue = 0;
    if (chroma) {
      hue =
        hi === r
          ? ((g - b) / chroma) % 6
          : hi === g
            ? (b - r) / chroma + 2
            : (r - g) / chroma + 4;
      hue = (hue / 6 + 1) % 1;
    }
    const sat = chroma / (1 - Math.abs(2 * light - 1) || 1);
    let hueDelta = p.hue,
      satAdjust = 0,
      lightAdjust = 0;
    for (const [center, dh, ds, dl] of p.hsl) {
      const d = Math.abs(hue * 360 - center);
      const w =
        (1 - smooth(3, 46, Math.min(d, 360 - d))) * smooth(0.03, 0.16, sat);
      hueDelta += (dh * w) / 8;
      satAdjust += ds * w;
      lightAdjust += dl * w * 0.22;
    }
    let outSat = clamp(
      sat * (p.saturation + satAdjust) * (1 + p.vibrance * (1 - sat)),
    );
    let outL = clamp(light + lightAdjust),
      h = hue + hueDelta;
    const fromHsl = (n) => {
      const k = (((n + h * 12) % 12) + 12) % 12;
      return (
        outL -
        outSat *
          Math.min(outL, 1 - outL) *
          Math.max(-1, Math.min(k - 3, 9 - k, 1))
      );
    };
    return [
      curveAt(p.channels[0], fromHsl(0)),
      curveAt(p.channels[1], fromHsl(8)),
      curveAt(p.channels[2], fromHsl(4)),
    ];
  }

  function polygon(ctx, points, w, h, dy = 0) {
    if (!points || points.length < 3) return;
    ctx.beginPath();
    points.forEach(([x, y], i) =>
      i ? ctx.lineTo(x * w, (y + dy) * h) : ctx.moveTo(x * w, (y + dy) * h),
    );
    ctx.closePath();
    ctx.fill();
  }
  function ellipse(ctx, x, y, rx, ry) {
    if (rx <= 0 || ry <= 0) return;
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, 2 * Math.PI);
    ctx.fill();
  }
  function regionMask(face, kind, w, h) {
    const mask = canvas(w, h),
      ctx = mask.getContext("2d");
    if (!face?.bbox) return mask;
    const b = face.bbox,
      p = face.points || {},
      x = b.x * w,
      y = b.y * h,
      bw = b.w * w,
      bh = b.h * h;
    ctx.fillStyle = "#fff";
    const blur = (px) => {
      ctx.filter = px > 0.35 ? "blur(" + px.toFixed(2) + "px)" : "none";
    };
    if (kind === "skin" || kind === "face") {
      blur(Math.max(0.5, bw * 0.012));
      const line = p.faceContour || [];
      if (line.length >= 5) {
        const first = line[0],
          last = line.at(-1);
        ctx.beginPath();
        ctx.moveTo(first[0] * w, first[1] * h);
        line.slice(1).forEach((q) => ctx.lineTo(q[0] * w, q[1] * h));
        ctx.bezierCurveTo(
          last[0] * w,
          (b.y - b.h * 0.2) * h,
          first[0] * w,
          (b.y - b.h * 0.2) * h,
          first[0] * w,
          first[1] * h,
        );
        ctx.fill();
      } else ellipse(ctx, x + bw * 0.5, y + bh * 0.5, bw * 0.46, bh * 0.52);
      if (kind === "skin") {
        ctx.globalCompositeOperation = "destination-out";
        blur(Math.max(0.5, bw * 0.012));
        for (const k of [
          "leftEye",
          "rightEye",
          "outerLips",
          "leftEyebrow",
          "rightEyebrow",
        ])
          polygon(ctx, p[k], w, h);
      }
    } else if (kind === "lips") {
      blur(Math.max(0.4, bw * 0.006));
      polygon(ctx, p.outerLips, w, h);
      ctx.globalCompositeOperation = "destination-out";
      polygon(ctx, p.innerLips, w, h);
    } else if (kind === "eyes") {
      // Shade the lid immediately above each eye, protecting the eye interior.
      for (const eye of [p.leftEye, p.rightEye])
        if (eye?.length) {
          ctx.globalCompositeOperation = "source-over";
          blur(Math.max(0.5, bw * 0.013));
          polygon(ctx, eye, w, h, -b.h * 0.032);
          ctx.globalCompositeOperation = "destination-out";
          blur(0.45);
          polygon(ctx, eye, w, h);
        }
    } else if (kind === "underEye" || kind === "features") {
      const eyes = [p.leftEye, p.rightEye].filter(eye => eye?.length >= 3);
      if (eyes.length !== 2) return mask;
      const centers = eyes.map(eye => eye.reduce((c, q) =>
        [c[0] + q[0] * w / eye.length, c[1] + q[1] * h / eye.length], [0, 0]));
      centers.sort((a, b) => a[0] - b[0]);
      const dx = centers[1][0] - centers[0][0], dy = centers[1][1] - centers[0][1];
      const distance = Math.hypot(dx, dy), angle = Math.atan2(dy, dx);
      if (distance < 2) return mask;
      if (kind === "underEye") {
        // Follow the eye axis even in a tilted portrait. Keep the lash line outside the lift.
        for (const [cx, cy] of centers) {
          ctx.save();
          ctx.translate(cx, cy);
          ctx.rotate(angle);
          blur(Math.max(0.55, distance * 0.037));
          ellipse(ctx, 0, distance * 0.166, distance * 0.178, distance * 0.068);
          ctx.restore();
        }
        ctx.globalCompositeOperation = "destination-out";
        for (const eye of eyes) polygon(ctx, eye, w, h);
      } else {
        blur(Math.max(0.5, distance * 0.019));
        for (const points of [...eyes, p.leftEyebrow, p.rightEyebrow, p.outerLips])
          polygon(ctx, points, w, h);
      }
    } else if (kind === "cheeks") {
      const eyes = [p.leftEye, p.rightEye].filter((e) => e?.length);
      if (eyes.length === 2) {
        for (const eye of eyes) {
          const cx = eye.reduce((s, q) => s + q[0], 0) / eye.length,
            cy = eye.reduce((s, q) => s + q[1], 0) / eye.length;
          blur(Math.max(1, bw * 0.045));
          ellipse(ctx, cx * w, (cy + b.h * 0.23) * h, bw * 0.095, bh * 0.047);
        }
      }
    }
    return mask;
  }
  function maskSize(w, h) {
    const s = Math.min(1, 768 / Math.max(w, h));
    return [Math.max(1, Math.round(w * s)), Math.max(1, Math.round(h * s))];
  }
  function channelAtlas(inputs, w, h) {
    const out = canvas(w, h),
      ctx = out.getContext("2d");
    ctx.fillStyle = "black";
    ctx.fillRect(0, 0, w, h);
    const colors = ["red", "#00ff00", "blue"];
    inputs.forEach((src, i) => {
      if (!src) return;
      const a = canvas(w, h),
        g = a.getContext("2d");
      g.fillStyle = "black";
      g.fillRect(0, 0, w, h);
      g.drawImage(src, 0, 0, w, h);
      g.globalCompositeOperation = "multiply";
      g.fillStyle = colors[i];
      g.fillRect(0, 0, w, h);
      ctx.globalCompositeOperation = "lighter";
      ctx.drawImage(a, 0, 0);
    });
    return out;
  }
  let lastMasks;
  function faceMaps(face, w, h) {
    if (
      lastMasks &&
      lastMasks.face === face &&
      lastMasks.w === w &&
      lastMasks.h === h
    )
      return lastMasks;
    const rgb = channelAtlas(
      ["skin", "lips", "eyes"].map((k) => regionMask(face, k, w, h)),
      w,
      h,
    );
    const cheek = channelAtlas(["cheeks", "underEye", "features"].map(k => regionMask(face, k, w, h)), w, h);
    lastMasks = { face, w, h, rgb, cheek };
    return lastMasks;
  }
  function heal(source, w, h, spots) {
    if (!spots?.length) return source;
    const out = canvas(w, h),
      ctx = out.getContext("2d");
    ctx.drawImage(source, 0, 0, w, h);
    for (const spot of spots.slice(-160)) {
      if (![spot.x, spot.y, spot.r].every(Number.isFinite)) continue;
      const radius = clamp(spot.r, 0.001, 0.12) * Math.min(w, h),
        cx = spot.x * w,
        cy = spot.y * h;
      const sx = Number.isFinite(spot.sx)
        ? spot.sx * w
        : clamp(cx + radius * 2.4, radius, w - radius);
      const sy = Number.isFinite(spot.sy)
        ? spot.sy * h
        : clamp(cy - radius * 0.55, radius, h - radius);
      const d = Math.ceil(radius * 2),
        patch = canvas(d, d),
        g = patch.getContext("2d");
      g.drawImage(
        out,
        sx - radius,
        sy - radius,
        2 * radius,
        2 * radius,
        0,
        0,
        d,
        d,
      );
      const falloff = g.createRadialGradient(
        d / 2,
        d / 2,
        d * 0.2,
        d / 2,
        d / 2,
        d * 0.5,
      );
      falloff.addColorStop(0, "white");
      falloff.addColorStop(1, "transparent");
      g.globalCompositeOperation = "destination-in";
      g.fillStyle = falloff;
      g.fillRect(0, 0, d, d);
      ctx.drawImage(patch, cx - radius, cy - radius, 2 * radius, 2 * radius);
    }
    return out;
  }

  // A single palette feeds both renderers. Zero preserves the original rose makeup.
  function makeupPalette(shade) {
    const t = signed(shade);
    const blend = (rose, coral, plum) => rose.map((v, i) =>
      mix(v, t >= 0 ? coral[i] : plum[i], Math.abs(t)));
    return {
      lip: blend([0.72, 0.22, 0.34], [0.90, 0.31, 0.17], [0.57, 0.19, 0.49]),
      cheek: blend([0.88, 0.40, 0.44], [0.96, 0.52, 0.32], [0.75, 0.34, 0.54]),
    };
  }
  // Estimate the local complexion from the selected portrait. The sample
  // guides the shadow lift and keeps dark strands crossing the face intact.
  function cheekSample(image, face) {
    const points = face?.points, lips = points?.outerLips;
    if (!lips?.length || !points.leftEye?.length || !points.rightEye?.length) return null;
    const mean = list => list.reduce((s, p) => [s[0]+p[0]/list.length, s[1]+p[1]/list.length], [0, 0]);
    const mouth = mean(lips), centers = [mean(points.leftEye), mean(points.rightEye)];
    const [iw, ih] = size(image), scale = Math.min(1, 112/Math.max(iw, ih));
    const w = Math.max(1, Math.round(iw*scale)), h = Math.max(1, Math.round(ih*scale));
    const data = pixelData(image, w, h), channels = [[], [], []];
    for (const eye of centers) {
      const cx = eye[0]*.78 + mouth[0]*.22, cy = eye[1]*.53 + mouth[1]*.47;
      for (const dx of [-.025, 0, .025]) for (const dy of [-.025, 0, .025]) {
        const x = Math.floor(clamp(cx+dx*face.bbox.w, 0, .99999)*w);
        const y = Math.floor(clamp(cy+dy*face.bbox.h, 0, .99999)*h), i = (y*w+x)*4;
        for (let ch=0; ch<3; ch++) channels[ch].push(data[i+ch]/255);
      }
    }
    return channels.map(values => values.sort((a,b)=>a-b)[values.length>>1]);
  }
  const portraitKeys = ["toneEven", "spotFade", "underEye", "faceFill", "featureDetail", "hairDetail"];
  const VERT = `#version 300 es
  in vec2 pos;out vec2 uv;void main(){uv=vec2(pos.x*.5+.5,.5-pos.y*.5);gl_Position=vec4(pos,0,1);}`;
  const FRAG = `#version 300 es
  precision highp float;
  in vec2 uv;out vec4 result;
  uniform sampler2D original,src,faces,weights,cheeks,grade,localGrade;
  uniform vec2 resolution;uniform vec3 lipColor,cheekColor;uniform vec4 box,detail,portrait,look,canvasFx;
  uniform vec4 skinWork;uniform vec2 textureWork;uniform vec3 cheekSampleColor;
  uniform float gradeProtect,sideLight,backgroundTemp,styleStrength,warp,hasLocal,regionalOnly,makeupTexture;
  const vec3 LUMA=vec3(.2126,.7152,.0722);
  vec3 lut(sampler2D table,vec3 c){vec3 p=clamp(c,0.,1.)*31.;float lo=floor(p.b);float hi=min(31.,lo+1.);
    return mix(texture(table,vec2((lo*32.+p.r+.5)/1024.,(p.g+.5)/32.)).rgb,
               texture(table,vec2((hi*32.+p.r+.5)/1024.,(p.g+.5)/32.)).rgb,fract(p.b));}
  float noise(vec2 p){vec3 p3=fract(vec3(p.xyx)*.1031);p3+=dot(p3,p3.yzx+33.33);return fract((p3.x+p3.y)*p3.z);}
  void main(){vec4 raw=texture(original,uv);vec3 w=texture(weights,uv).rgb;
    vec2 f=(uv-box.xy)/max(box.zw,vec2(.001));float region=smoothstep(.12,.37,f.y)*(1.-smoothstep(.69,1.0,f.y))*(1.-smoothstep(.35,.55,abs(f.x-.5)));
    vec2 at=uv+vec2((f.x-.5)*box.z*region*warp*.15*(1.-w.r),0.);
    vec4 sample0=texture(src,at);vec3 originalRGB=sample0.rgb,c=originalRGB;vec3 masks=texture(faces,at).rgb;
    vec3 zones=texture(cheeks,at).rgb;
    float blush=zones.r;
    if(detail.x+abs(detail.y)+detail.z+portrait.x+look.x>0.0001){
      vec2 stepv=vec2(1.)/resolution*max(1.,min(resolution.x,resolution.y)/450.);vec3 avg=vec3(0.),bilateral=vec3(0.);float sumw=.0;
      for(int i=0;i<8;i++){float angle=float(i)*.78539816;vec2 d=vec2(cos(angle),sin(angle))*stepv;vec3 n=texture(src,at+d*2.).rgb;
        avg+=n;float k=exp(-dot(n-c,n-c)*90.);bilateral+=n*k;sumw+=k;}
      avg/=8.;bilateral=(bilateral+c)/(sumw+1.);vec3 high=c-avg;
      c+=high*(detail.x*1.6+detail.y*.95);c=mix(c,avg,detail.z*.75);
      c=mix(c,bilateral,portrait.x*masks.r*.89);c+=max(avg-.5,vec3(0.))*look.x*.24;
    }
    if(skinWork.x+skinWork.y+skinWork.z+skinWork.w+textureWork.x+textureWork.y>.0001){
      float y=dot(originalRGB,LUMA), guide=dot(cheekSampleColor,LUMA);
      float skin=masks.r*(1.-smoothstep(.19,.36,abs((originalRGB.r-originalRGB.b)-(cheekSampleColor.r-cheekSampleColor.b))))
                         *smoothstep(guide*.32,guide*.56,y);
      float cap=1.-smoothstep(.75,1.05,length((f-vec2(.5,.2))/vec2(.94,1.08)));
      float hair=textureWork.y*w.b*cap*(1.-smoothstep(.05,.38,masks.r+zones.b+masks.g))
                 *(1.-smoothstep(guide*.62,guide*.86,y));
      if(skin+hair+zones.b>.003){
        float faceWidth=box.z*resolution.x;
        vec2 fineStep=vec2(max(1.,faceWidth*.006))/resolution;
        vec2 wideStep=vec2(max(2.,faceWidth*.035))/resolution;
        vec3 fine=vec3(0.),base=originalRGB;float total=1.;
        for(int i=0;i<4;i++){
          float angle=float(i)*1.5707963;vec2 direction=vec2(cos(angle),sin(angle));
          fine+=texture(src,at+direction*fineStep).rgb*.25;
        }
        for(int i=0;i<8;i++){
          float angle=float(i)*.78539816;vec3 n=texture(src,at+vec2(cos(angle),sin(angle))*wideStep).rgb;
          vec3 d=n-fine;float k=exp(-dot(d,d)*46.);base+=n*k;total+=k;
        }
        base/=total;vec3 band=base-fine;float mid=dot(band,LUMA);
        float excess=(fine.r-fine.g)-(base.r-base.g);
        float spot=skinWork.y*skin*smoothstep(.009,.070,excess)*smoothstep(-.015,.035,mid);
        float lift=skinWork.w*skin*.13*pow(max(0.,1.-y),1.25)*smoothstep(.035,.16,y);
        lift+=skinWork.z*skin*zones.g*clamp((guide-y)*.60+mid*.30,0.,.115);
        float edges=clamp(dot(originalRGB-fine,LUMA),-.045,.045);
        float detailLight=edges*(zones.b*textureWork.x*.94+hair*1.45);
        // Hair detail follows locally measured strands and adds a small lift in dark head regions.
        detailLight+=hair*smoothstep(.018,.22,y)*(1.-smoothstep(.35,.62,y))*.035;
        c+=skinWork.x*skin*clamp(band-vec3(mid*.62),vec3(-.065),vec3(.065))*.80;
        c+=spot*clamp(band,vec3(-.085),vec3(.085))*.90;
        c+=vec3(lift+detailLight);
      }
    }
    if(regionalOnly>.5){result=vec4(mix(raw.rgb,c,styleStrength*(1.-w.r)),raw.a);return;}
    c=mix(lut(grade,c),c,gradeProtect*masks.r);
    c+=vec3(1.,.24,-.72)*portrait.y*masks.r*.088;
    float lipY=dot(c,LUMA);
    vec3 pigment=clamp(vec3(lipY)+(lipColor-dot(lipColor,LUMA))*.62,0.,1.);
    float neutralGlint=(1.-smoothstep(.046,.20,max(c.r,max(c.g,c.b))-min(c.r,min(c.g,c.b))))*smoothstep(.42,.73,lipY);
    c=mix(c,mix(lipColor*(.45+lipY),pigment,makeupTexture),
      portrait.z*masks.g*.53*(1.-makeupTexture*neutralGlint));
    c=mix(c,cheekColor*(.52+dot(c,LUMA)),portrait.w*blush*.63);
    c=mix(c,vec3(.43,.28,.37)*(.6+dot(c,LUMA)),look.y*masks.b*.52);
    c+=vec3(1.,.14,-.85)*backgroundTemp*(1.-w.b)*.10;
    c*=1.+.30*sideLight*(1.-2.*uv.x);
    float vignette=smoothstep(.25,.73,distance(uv,vec2(.5)));c*=1.-look.w*vignette*.60;
    c+=vec3((noise(floor(uv*canvasFx.xy))-.5)*look.z*.115);
    if(hasLocal>.5)c=mix(c,lut(localGrade,c),w.g);
    c=mix(raw.rgb,c,styleStrength*(1.-w.r));result=vec4(clamp(c,0.,1.),raw.a);
  }`;
  let gpu,
    gpuFailed = false;
  function initGpu() {
    const surface = canvas(1, 1),
      g = surface.getContext("webgl2", {
        alpha: true,
        premultipliedAlpha: false,
        antialias: false,
        preserveDrawingBuffer: true,
      });
    if (!g) return null;
    function shader(type, code) {
      const s = g.createShader(type);
      g.shaderSource(s, code);
      g.compileShader(s);
      if (!g.getShaderParameter(s, g.COMPILE_STATUS))
        throw Error(g.getShaderInfoLog(s));
      return s;
    }
    const pr = g.createProgram();
    g.attachShader(pr, shader(g.VERTEX_SHADER, VERT));
    g.attachShader(pr, shader(g.FRAGMENT_SHADER, FRAG));
    g.linkProgram(pr);
    if (!g.getProgramParameter(pr, g.LINK_STATUS))
      throw Error(g.getProgramInfoLog(pr));
    g.useProgram(pr);
    const v = g.createBuffer();
    g.bindBuffer(g.ARRAY_BUFFER, v);
    g.bufferData(
      g.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
      g.STATIC_DRAW,
    );
    const n = g.getAttribLocation(pr, "pos");
    g.enableVertexAttribArray(n);
    g.vertexAttribPointer(n, 2, g.FLOAT, false, 0, 0);
    const loc = Object.fromEntries(
      [
        "original",
        "src",
        "faces",
        "weights",
        "cheeks",
        "grade",
        "localGrade",
        "resolution",
        "lipColor",
        "cheekColor",
        "box",
        "detail",
        "portrait",
        "skinWork",
        "textureWork",
        "cheekSampleColor",
        "look",
        "canvasFx",
        "backgroundTemp",
        "sideLight",
        "gradeProtect",
        "styleStrength",
        "warp",
        "hasLocal",
        "regionalOnly",
        "makeupTexture",
      ].map((k) => [k, g.getUniformLocation(pr, k)]),
    );
    const tex = Array.from({ length: 7 }, (_, i) => {
      const t = g.createTexture();
      g.activeTexture(g.TEXTURE0 + i);
      g.bindTexture(g.TEXTURE_2D, t);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.LINEAR);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE);
      return t;
    });
    [
      "original",
      "src",
      "faces",
      "weights",
      "cheeks",
      "grade",
      "localGrade",
    ].forEach((k, i) => g.uniform1i(loc[k], i));
    surface.addEventListener("webglcontextlost", (e) => {
      e.preventDefault();
      gpu = null;
      gpuFailed = true;
    });
    return {
      g,
      surface,
      loc,
      tex,
      max: g.getParameter(g.MAX_TEXTURE_SIZE),
      texSources: [],
    };
  }
  const colorKeys = [
    "exposure",
    "brightness",
    "contrast",
    "highlights",
    "shadows",
    "temperature",
    "tint",
    "saturation",
    "vibrance",
    "hue",
    "curve",
    "curves",
    "hsl",
  ];
  const tableCache = new Map();
  function colorTable(params) {
    const key = JSON.stringify(colorKeys.map((k) => params[k] ?? 0));
    if (tableCache.has(key)) return tableCache.get(key);
    const n = 32,
      a = new Uint8Array(n * n * n * 4),
      p = prepare(params);
    for (let g = 0; g < n; g++)
      for (let b = 0; b < n; b++)
        for (let r = 0; r < n; r++) {
          const c = colorAt(r / (n - 1), g / (n - 1), b / (n - 1), p),
            offset = (g * n * n + b * n + r) * 4;
          a[offset] = Math.round(c[0] * 255);
          a[offset + 1] = Math.round(c[1] * 255);
          a[offset + 2] = Math.round(c[2] * 255);
          a[offset + 3] = 255;
        }
    if (tableCache.size >= 6) tableCache.delete(tableCache.keys().next().value);
    tableCache.set(key, a);
    return a;
  }
  function drawGpu(target, source, working, p, opt, faceMaps, weights, box, complexion) {
    const { g, surface, loc, tex, max, texSources } = gpu,
      w = target.width,
      h = target.height;
    if (w > max || h > max || size(source).some((n) => n > max)) return false;
    if (surface.width !== w) surface.width = w;
    if (surface.height !== h) surface.height = h;
    g.viewport(0, 0, w, h);
    const sources = [
      source,
      working,
      faceMaps.rgb,
      weights,
      faceMaps.cheek,
      colorTable(p),
      colorTable(opt.localParams || {}),
    ];
    sources.forEach((img, i) => {
      g.activeTexture(g.TEXTURE0 + i);
      g.bindTexture(g.TEXTURE_2D, tex[i]);
      if (i >= 5) {
        if (texSources[i] !== img)
          g.texImage2D(
            g.TEXTURE_2D,
            0,
            g.RGBA,
            1024,
            32,
            0,
            g.RGBA,
            g.UNSIGNED_BYTE,
            img,
          );
      } else if (i <= 1 || texSources[i] !== img)
        g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, img);
      texSources[i] = img;
    });
    const palette = makeupPalette(p.makeupShade);
    g.uniform3fv(loc.lipColor, palette.lip);
    g.uniform3fv(loc.cheekColor, palette.cheek);
    g.uniform3fv(loc.cheekSampleColor, complexion || [0, 0, 0]);
    g.uniform4f(loc.skinWork, ...portraitKeys.slice(0,4).map(k => complexion ? positive(p[k]) : 0));
    g.uniform2f(loc.textureWork, complexion ? positive(p.featureDetail) : 0,
      complexion && opt.personMask ? positive(p.hairDetail) : 0);
    g.uniform2f(loc.resolution, w, h);
    g.uniform4f(loc.box, box.x, box.y, box.w, box.h);
    g.uniform4f(
      loc.detail,
      positive(p.sharpness),
      signed(p.clarity),
      positive(p.softness),
      0,
    );
    g.uniform4f(
      loc.portrait,
      positive(p.skinSmooth),
      signed(p.skinTone),
      positive(p.lip),
      positive(p.blush),
    );
    g.uniform4f(
      loc.look,
      positive(p.glow),
      positive(p.eye),
      positive(p.grain),
      signed(p.vignette),
    );
    const [sw, sh] = opt.nativeSize || size(source);
    g.uniform4f(loc.canvasFx, sw, sh, 0, 0);
    g.uniform1f(
      loc.backgroundTemp,
      opt.personMask ? signed(p.backgroundTemp) : 0,
    );
    g.uniform1f(loc.styleStrength, clamp((p.styleIntensity ?? 100) / 100));
    g.uniform1f(loc.gradeProtect, positive(p.gradeProtect));
    g.uniform1f(loc.sideLight, signed(p.sideLight));
    g.uniform1f(loc.warp, signed(p.reshape));
    g.uniform1f(loc.hasLocal, opt.localMask && opt.localParams ? 1 : 0);
    g.uniform1f(loc.regionalOnly, opt.regionalOnly ? 1 : 0);
    g.uniform1f(loc.makeupTexture, positive(p.makeupTexture));
    g.drawArrays(g.TRIANGLE_STRIP, 0, 4);
    if (g.getError() !== g.NO_ERROR) return false;
    const ctx = target.getContext("2d");
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(surface, 0, 0);
    return true;
  }
  function pixelData(image, w, h) {
    const c = canvas(w, h),
      g = c.getContext("2d", { willReadFrequently: true });
    g.drawImage(image, 0, 0, w, h);
    return g.getImageData(0, 0, w, h).data;
  }
  function tableSample(table, r, g, b, out) {
    const x = clamp(r) * 31,
      y = clamp(g) * 31,
      z = clamp(b) * 31;
    const x0 = x | 0,
      y0 = y | 0,
      z0 = z | 0,
      fx = x - x0,
      fy = y - y0,
      fz = z - z0;
    const base = (y0 * 1024 + z0 * 32 + x0) * 4,
      dx = x0 < 31 ? 4 : 0,
      dy = y0 < 31 ? 4096 : 0,
      dz = z0 < 31 ? 128 : 0;
    for (let k = 0; k < 3; k++) {
      const i = base + k;
      const a = mix(
        mix(table[i], table[i + dx], fx),
        mix(table[i + dy], table[i + dy + dx], fx),
        fy,
      );
      const b0 = mix(
        mix(table[i + dz], table[i + dz + dx], fx),
        mix(table[i + dz + dy], table[i + dz + dy + dx], fx),
        fy,
      );
      out[k] = mix(a, b0, fz) / 255;
    }
  }
  function drawCpu(target, source, working, p, opt, maps, weights, box, complexion) {
    const w = target.width,
      h = target.height,
      ctx = target.getContext("2d"),
      raw = pixelData(source, w, h),
      pixels = source === working ? raw : pixelData(working, w, h);
    const mw = weights.width,
      mh = weights.height,
      face = pixelData(maps.rgb, mw, mh),
      mask = pixelData(weights, mw, mh),
      cheek = pixelData(maps.cheek, mw, mh);
    const dst = ctx.createImageData(w, h),
      out = dst.data,
      grade = colorTable(p),
      lg = colorTable(opt.localParams || {});
    const sharp = positive(p.sharpness),
      clarity = signed(p.clarity),
      soft = positive(p.softness),
      sm = positive(p.skinSmooth),
      glow = positive(p.glow);
    const palette = makeupPalette(p.makeupShade);
    const ss = signed(p.skinTone),
      lip = positive(p.lip),
      blush = positive(p.blush),
      eye = positive(p.eye),
      makeupTexture = positive(p.makeupTexture),
      war = signed(p.reshape);
    const bt = opt.personMask ? signed(p.backgroundTemp) : 0,
      sg = positive(p.gradeProtect),
      sl = signed(p.sideLight),
      vg = signed(p.vignette),
      grain = positive(p.grain),
      strength = clamp((p.styleIntensity ?? 100) / 100);
    const local = Boolean(opt.localParams && opt.localMask),
      d = Math.max(1, Math.round(Math.min(w, h) / 225)),
      a = [0, 0, 0],
      l = [0, 0, 0];
    const [ow, oh] = opt.nativeSize || size(source);
    const [even, spotFade, underEye, fill, features, hairDetail] = portraitKeys.map(k=>positive(p[k]));
    const luma = (r,g,b) => r*.2126+g*.7152+b*.0722;
    const guide = complexion ? luma(...complexion) : 0;
    const ring = (radius, count) => Array.from({length:count}, (_,i) =>
      [Math.round(radius*Math.cos(i*2*Math.PI/count)), Math.round(radius*Math.sin(i*2*Math.PI/count))]);
    const fineRing = ring(Math.max(1,box.w*w*.006),4), wideRing = ring(Math.max(2,box.w*w*.035),8);
    const fine = [0,0,0], base = [0,0,0];
    for (let y = 0; y < h; y++) {
      const v = (y + 0.5) / h,
        fy = (v - box.y) / (box.h || 1),
        wy = smooth(0.12, 0.37, fy) * (1 - smooth(0.69, 1, fy)),
        my = Math.min(mh - 1, Math.floor(v * mh));
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4,
          u = (x + 0.5) / w,
          mi = (my * mw + Math.min(mw - 1, Math.floor(u * mw))) * 4,
          protect = mask[mi] / 255;
        if (protect === 1 || strength === 0) {
          out[i] = raw[i];
          out[i + 1] = raw[i + 1];
          out[i + 2] = raw[i + 2];
          out[i + 3] = raw[i + 3];
          continue;
        }
        const fx = (u - box.x) / (box.w || 1),
          shift =
            box.w *
            war *
            0.15 *
            (fx - 0.5) *
            wy *
            (1 - smooth(0.35, 0.55, Math.abs(fx - 0.5))) *
            (1 - protect);
        const xx = Math.round(clamp(x + shift * w, 0, w - 1)),
          j = (y * w + xx) * 4;
        const fm =
          (my * mw + Math.min(mw - 1, Math.floor(((xx + 0.5) * mw) / w))) * 4;
        const sk = face[fm] / 255,
          lp = face[fm + 1] / 255,
          ey = face[fm + 2] / 255,
          bh = cheek[fm] / 255;
        const r = pixels[j] / 255,
          g = pixels[j + 1] / 255,
          b = pixels[j + 2] / 255;
        a[0] = r;
        a[1] = g;
        a[2] = b;
        if (sharp || clarity || soft || sm || glow) {
          const neighbors = [
            (Math.max(0, y - d) * w + xx) * 4,
            (Math.min(h - 1, y + d) * w + xx) * 4,
            (y * w + Math.max(0, xx - d)) * 4,
            (y * w + Math.min(w - 1, xx + d)) * 4,
          ];
          const avg = [0, 0, 0],
            bil = [r, g, b];
          let sum = 1;
          for (const n of neighbors) {
            const nr = pixels[n] / 255,
              ng = pixels[n + 1] / 255,
              nb = pixels[n + 2] / 255;
            const k = Math.exp(
              -90 * ((nr - r) ** 2 + (ng - g) ** 2 + (nb - b) ** 2),
            );
            sum += k;
            avg[0] += nr * 0.25;
            avg[1] += ng * 0.25;
            avg[2] += nb * 0.25;
            bil[0] += nr * k;
            bil[1] += ng * k;
            bil[2] += nb * k;
          }
          for (let k = 0; k < 3; k++) {
            a[k] += (a[k] - avg[k]) * (sharp * 1.6 + clarity * 0.95);
            a[k] = mix(a[k], avg[k], soft * 0.75);
            a[k] =
              mix(a[k], bil[k] / sum, sm * sk * 0.89) +
              Math.max(avg[k] - 0.5, 0) * glow * 0.24;
          }
        }
        if (complexion) {
          const lum = luma(r,g,b);
          const skin = sk * (1-smooth(.19,.36,Math.abs((r-b)-(complexion[0]-complexion[2]))))
                          * smooth(guide*.32,guide*.56,lum);
          const cap = 1-smooth(.75,1.05,Math.hypot((fx-.5)/.94,(fy-.2)/1.08));
          const feature = cheek[fm+2]/255;
          const hair = hairDetail*(mask[mi+2]/255)*cap*(1-smooth(.05,.38,sk+feature+lp))
                      *(1-smooth(guide*.62,guide*.86,lum));
          if (skin+hair+feature>.003) {
            fine.fill(0); base[0]=r; base[1]=g; base[2]=b;
            let total=1;
            for (const [dx,dy] of fineRing) {
              const n=(clamp(y+dy,0,h-1)*w+clamp(xx+dx,0,w-1))*4;
              for(let c=0;c<3;c++) fine[c]+=pixels[n+c]/1020;
            }
            for (const [dx,dy] of wideRing) {
              const n=(clamp(y+dy,0,h-1)*w+clamp(xx+dx,0,w-1))*4;
              const nr=pixels[n]/255,ng=pixels[n+1]/255,nb=pixels[n+2]/255;
              const weight=Math.exp(-46*((nr-fine[0])**2+(ng-fine[1])**2+(nb-fine[2])**2));
              base[0]+=nr*weight; base[1]+=ng*weight; base[2]+=nb*weight;
              total+=weight;
            }
            for(let c=0;c<3;c++) base[c]=base[c]/total-fine[c];
            const mid=luma(...base), excess=base[1]-base[0];
            const spot=spotFade*skin*smooth(.009,.070,excess)*smooth(-.015,.035,mid);
            const lift=fill*skin*.13*(1-lum)**1.25*smooth(.035,.16,lum)
                      +underEye*skin*(cheek[fm+1]/255)*clamp((guide-lum)*.60+mid*.30,0,.115);
            const edges=clamp(lum-luma(...fine),-.045,.045);
            const detailLight=edges*(feature*features*.94+hair*1.45)
                         +hair*smooth(.018,.22,lum)*(1-smooth(.35,.62,lum))*.035;
            for(let c=0;c<3;c++) a[c]+=even*skin*clamp(base[c]-mid*.62,-.065,.065)*.80
                        +spot*clamp(base[c],-.085,.085)*.90+lift+detailLight;
          }
        }
        if (opt.regionalOnly) {
          for(let c=0;c<3;c++) out[i+c]=mix(raw[i+c],a[c]*255,strength*(1-protect));
          out[i+3]=raw[i+3];
          continue;
        }
        const guard = sg * sk;
        const r0 = a[0],
          g0 = a[1],
          b0 = a[2];
        tableSample(grade, r0, g0, b0, a);
        if (guard) {
          a[0] = mix(a[0], r0, guard);
          a[1] = mix(a[1], g0, guard);
          a[2] = mix(a[2], b0, guard);
        }
        a[0] += ss * sk * 0.088;
        a[1] += ss * sk * 0.02112;
        a[2] -= ss * sk * 0.06336;
        for (const [amount, shade, bias] of [
          [lip * lp * 0.53, palette.lip, 0.45],
          [blush * bh * 0.63, palette.cheek, 0.52],
          [eye * ey * 0.52, [0.43, 0.28, 0.37], 0.6],
        ]) {
          if (amount) {
            const lum = luma(...a), q = bias + lum;
            const texture = shade===palette.lip ? makeupTexture : 0;
            const glint = texture ? (1-smooth(.046,.20,Math.max(...a)-Math.min(...a)))*smooth(.42,.73,lum) : 0;
            const pigmentLum = texture ? luma(...shade) : 0;
            for (let k = 0; k < 3; k++) {
              const target = texture ? mix(q*shade[k],clamp(lum+(shade[k]-pigmentLum)*.62),texture) : q*shade[k];
              a[k] = mix(a[k],target,amount*(1-texture*glint));
            }
          }
        }
        const back = bt * (1 - mask[mi + 2] / 255) * 0.1;
        a[0] += back;
        a[1] += back * 0.14;
        a[2] -= back * 0.85;
        const dark = vg
          ? 1 - vg * smooth(0.25, 0.73, Math.hypot(u - 0.5, v - 0.5)) * 0.6
          : 1;
        let noise = 0;
        if (grain) {
          let seed =
            (Math.imul(Math.floor(u * ow), 374761393) +
              Math.imul(Math.floor(v * oh), 668265263)) |
            0;
          seed = Math.imul(seed ^ (seed >>> 13), 1274126177);
          noise =
            (((seed ^ (seed >>> 16)) >>> 0) / 4294967296 - 0.5) * grain * 0.115;
        }
        for (let k = 0; k < 3; k++)
          a[k] = a[k] * (1 + 0.3 * sl * (1 - 2 * u)) * dark + noise;
        if (local) {
          tableSample(lg, a[0], a[1], a[2], l);
          for (let k = 0; k < 3; k++)
            a[k] = mix(a[k], l[k], mask[mi + 1] / 255);
        }
        for (let k = 0; k < 3; k++)
          out[i + k] = mix(raw[i + k], a[k] * 255, strength * (1 - protect));
        out[i + 3] = raw[i + 3];
      }
    }
    ctx.putImageData(dst, 0, 0);
  }
  const empty = { x: -2, y: -2, w: 0.01, h: 0.01 };
  function renderTo(target, source, p = {}, opt = {}) {
    if (!target?.width || !target.height || !size(source).every((n) => n > 0))
      throw Error("图像尺寸无效。");
    const ctx = target.getContext("2d"),
      w = target.width,
      h = target.height;
    const nonzero = Object.entries(p).some(
      ([k, value]) =>
        k !== "styleIntensity" &&
        (typeof value === "object" ? value != null : Number(value) !== 0),
    );
    if (
      (!nonzero &&
        !opt.healSpots?.length &&
        !(opt.localParams && opt.localMask)) ||
      Number(p.styleIntensity) === 0
    ) {
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(source, 0, 0, w, h);
      return { backend: "canvas-original" };
    }
    const [mw, mh] = maskSize(w, h),
      fs = opt.faces || [],
      selected = Number.isInteger(opt.selectedFace) ? opt.selectedFace : 0;
    const face = fs[selected],
      maps = faceMaps(face, mw, mh);
    const weights = channelAtlas(
        [opt.protectMask, opt.localMask, opt.personMask],
        mw,
        mh,
      ),
      box = face?.bbox || empty;
    const working = heal(source, w, h, opt.healSpots);
    const complexion = face && portraitKeys.some(k=>enabled(p,k)) ? cheekSample(working,face) : null;
    opt={...opt, regionalOnly: !opt.localMask && !opt.healSpots?.length &&
      Object.entries(p).every(([k,v])=>k==="styleIntensity" || portraitKeys.includes(k) || v===0)};
    if (!gpu && !gpuFailed && !opt.forceCpu) {
      try {
        gpu = initGpu();
        gpuFailed = !gpu;
      } catch {
        gpuFailed = true;
      }
    }
    if (
      gpu &&
      !opt.forceCpu &&
      drawGpu(target, source, working, p, opt, maps, weights, box, complexion)
    )
      return { backend: "webgl2" };
    drawCpu(target, source, working, p, opt, maps, weights, box, complexion);
    return { backend: "canvas-cpu" };
  }
  async function analyze(source, { signal } = {}) {
    const [ow, oh] = size(source);
    if (!ow || !oh) throw Error("请先导入照片。");
    const scale = Math.min(1, 900 / Math.max(ow, oh)),
      small = canvas(
        Math.max(1, Math.round(ow * scale)),
        Math.max(1, Math.round(oh * scale)),
      );
    const g = small.getContext("2d");
    g.fillStyle = "white";
    g.fillRect(0, 0, small.width, small.height);
    g.drawImage(source, 0, 0, small.width, small.height);
    const blob = await new Promise((resolve) =>
      small.toBlob(resolve, "image/jpeg", 0.91),
    );
    if (!blob) throw Error("无法准备分析图。");
    const send = () => fetch("/api/vision", {
      method: "POST",
      headers: { "Content-Type": "image/jpeg" },
      body: blob,
      signal,
    });
    let response = await send();
    // Two native Vision workers are available per App instance. A new import
    // can overlap reference detection. Resend the same reduced image only
    // when the local service reports its workers are temporarily occupied.
    for (const delay of [250, 550, 1000, 1500]) {
      if (response.status !== 429) break;
      await new Promise(resolve => setTimeout(resolve, delay));
      signal?.throwIfAborted();
      response = await send();
    }
    const state = await response.json();
    if (!response.ok || state.error)
      throw Error(state.error || "本机人像分析暂不可用。");
    if (state.personMask) {
      const img = new Image();
      img.src = state.personMask;
      await img.decode();
      const c = canvas(img.naturalWidth, img.naturalHeight);
      c.getContext("2d").drawImage(img, 0, 0);
      state.personMask = c;
    }
    if (!Array.isArray(state.faces)) throw Error("人像分析回执无效。");
    return state;
  }
  window.LumaEngine = Object.freeze({ renderTo, analyze, regionMask });
})();
