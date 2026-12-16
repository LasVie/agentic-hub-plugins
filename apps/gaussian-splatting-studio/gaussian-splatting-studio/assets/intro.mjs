export const INTRO_SECONDS = 4.88;

const TAU = Math.PI * 2;
const ease = value => {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
};
const mix = (a, b, t) => a + (b - a) * t;
const clip = (value, low, high) => Math.max(low, Math.min(high, value));
const strip = value => Math.round(value).toLocaleString('zh-CN');
const phases = [
  {at: 0, title: '多角度采集', detail: '四个虚拟视点拍摄同一铸件'},
  {at: .88, title: '相机与稀疏结构', detail: '相机光线指向相同的空间位置'},
  {at: 1.85, title: '光点塑形', detail: '示意高斯逐层勾勒螺旋与凹槽'},
  {at: 3.85, title: '重建结果探索', detail: '转动视角，核对轮廓与纹理'},
];
const views = [
  {base: [-1.68, .99, .43], yaw: -.26, tilt: -.14, roll: -.09, capture: [-.61, -.17], color: [218, 186, 150]},
  {base: [1.58, 1.04, -.20], yaw: .47, tilt: .22, roll: .12, capture: [.88, -.09], color: [151, 216, 204]},
  {base: [-1.44, -.72, -.12], yaw: -.45, tilt: .21, roll: .13, capture: [-1.05, .20], color: [171, 191, 229]},
  {base: [1.49, -.69, .38], yaw: .22, tilt: -.15, roll: -.13, capture: [.27, .29], color: [224, 170, 118]},
];
const color = ([r, g, b], alpha) => `rgba(${r},${g},${b},${alpha.toFixed(3)})`;

function randomSequence(initial) {
  let seed = initial;
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

// An original, ribbed metal spiral. This geometry and its virtual views are illustrative App artwork.
// They are deliberately independent of uploaded photographs, WorkSwarm AI and the reconstruction engine.
function copperSpiral(progress, phi) {
  const angle = progress * 10.88 - 1.19;
  const r = .185 * Math.exp(progress * 1.98);
  const scallop = .82 + .18 * Math.sin(Math.PI * progress);
  const rib = 1 + .091 * Math.cos(progress * 49 * TAU) + .023 * Math.cos(progress * 103 * TAU);
  const bevel = progress > .977 ? Math.sqrt(1 - ((progress - .977) / .023) ** 2) : 1;
  const tube = (.075 + r * .33) * scallop * rib * Math.max(.045, bevel);
  const aperture = phi + progress * .49;
  const a = Math.cos(angle), b = Math.sin(angle);
  const sideX = Math.cos(angle + .15), sideY = Math.sin(angle + .15);
  return {
    x: .11 + r * a + tube * Math.cos(aperture) * sideX,
    y: .17 + (r * b + tube * Math.cos(aperture) * sideY) * 1.07,
    z: tube * Math.sin(aperture) * .88 + .09 * Math.sin(angle * 1.28),
    nx: Math.cos(aperture) * sideX, ny: Math.cos(aperture) * sideY, nz: Math.sin(aperture),
    grain: rib - 1, u: progress,
  };
}

function buildArtwork() {
  const random = randomSequence(43267);
  const samples = [];
  for (let row = 0; row < 118; row += 1) {
    for (let side = 0; side < 28; side += 1) {
      const u = (row + random() * .92) / 118;
      const sample = copperSpiral(u, (side + random() * .89) * TAU / 28);
      const source = Math.floor(random() * views.length);
      samples.push({...sample, source,
        delay: 1.58 + .69 * (sample.y + 1.2) / 2.5 + .75 * u + random() * .62,
        jitter: .68 + random() * .64, trail: -1.4 + random() * 2.8,
        startX: -41 + 82 * random(), startY: -25 + 50 * random(), sheen: random()});
    }
  }
  const sparse = [];
  for (let index = 0; index < 132; index += 1) {
    const point = samples[Math.floor((index + .1 * random()) * samples.length / 132)];
    sparse.push({point, start: .86 + .68 * random()});
  }
  const rows = 148, columns = 34;
  const ring = Array.from({length: rows + 1}, (_, row) =>
    Array.from({length: columns}, (_, col) => copperSpiral(row / rows, col * TAU / columns)));
  const surfaces = Array.from({length: rows * columns}, (_, index) => {
    const row = Math.floor(index / columns), col = index % columns;
    const after = (col + 1) % columns;
    return [ring[row][col], ring[row + 1][col], ring[row + 1][after], ring[row][after]];
  });
  return {samples, sparse, surfaces};
}

const art = buildArtwork();
const miniatures = new WeakMap();
const detailTargets = [
  {point: copperSpiral(.87, 1.09), label: '铸件外缘的细纹', end: [185, -108], side: 1},
  {point: copperSpiral(.51, 1.64), label: '螺旋内侧的凹面', end: [-185, 77], side: -1},
];

export function introSceneState(time) {
  const t = clip(Number.isFinite(time) ? time : 0, 0, INTRO_SECONDS);
  const phase = phases.findLastIndex(item => t >= item.at);
  const sparse = art.sparse.reduce((total, point) => total + Number(t >= point.start), 0);
  const splats = art.samples.reduce((total, point) => total + Number(t >= point.delay + .62), 0);
  return {t, phase, cameraCount: views.length, sparse, splats, totalSplats: art.samples.length};
}

function camera(yaw, pitch, focal = 500, distance = 5.35) {
  const sy = Math.sin(yaw), cy = Math.cos(yaw), sp = Math.sin(pitch), cp = Math.cos(pitch);
  const rotate = (x, y, z) => {
    const depth = -x * sy + z * cy;
    return [x * cy + z * sy, y * cp - depth * sp, y * sp + depth * cp];
  };
  const point = (x, y, z) => {
    const [a, b, c] = rotate(x, y, z);
    const depth = distance - c;
    const scale = focal / depth;
    return [a * scale, -b * scale, depth, scale];
  };
  return {point, rotate};
}

function bronze(view, sample, strength = 0) {
  const [x, y, z] = view.rotate(sample.nx, sample.ny, sample.nz);
  const warm = Math.max(0, -.46 * x + .59 * y + .63 * z);
  const rim = Math.max(0, .69 * x + .20 * y - .57 * z);
  const specular = warm ** 13;
  const shade = .30 + .69 * warm + sample.grain * .38;
  return [
    clip(184 * shade + 113 * specular + 36 * rim + strength * 34, 0, 255),
    clip(98 * shade + 128 * specular + 109 * rim + strength * 21, 0, 255),
    clip(62 * shade + 110 * specular + 126 * rim + strength * 16, 0, 255),
  ].map(Math.round);
}

function path(context, points) {
  context.beginPath();
  points.forEach(([x, y], index) => index ? context.lineTo(x, y) : context.moveTo(x, y));
}

function stroke(context, points, style, width = 1) {
  path(context, points);
  context.strokeStyle = style;
  context.lineWidth = width;
  context.stroke();
}

function disk(context, x, y, radius, style) {
  context.beginPath();
  context.arc(x, y, radius, 0, TAU);
  context.fillStyle = style;
  context.fill();
}

function surfaces(context, view, opacity, progressive = 1) {
  if (opacity < .01) return;
  const home = [];
  for (const face of art.surfaces) {
    const [sample, top, other] = face;
    if (sample.u > progressive) continue;
    const coords = face.map(vertex => view.point(vertex.x, vertex.y, vertex.z));
    const [a, b, c] = coords;
    if ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) >= 0) continue;
    const normal = {nx: (sample.nx + other.nx) * .5, ny: (sample.ny + other.ny) * .5,
                    nz: (sample.nz + other.nz) * .5, grain: (sample.grain + top.grain) * .5};
    home.push({coords, depth: coords.reduce((sum, p) => sum + p[2], 0), rgb: bronze(view, normal)});
  }
  home.sort((a, b) => b.depth - a.depth);
  context.save();
  context.globalAlpha = opacity;
  for (const {coords, rgb} of home) {
    path(context, coords);
    context.closePath();
    context.fillStyle = `rgb(${rgb.join(',')})`;
    context.fill();
    context.strokeStyle = context.fillStyle;
    context.lineWidth = .76;
    context.stroke();
  }
  context.restore();
}

function miniatureCanvas(context, index) {
  let textures = miniatures.get(context);
  if (!textures) { textures = []; miniatures.set(context, textures); }
  if (textures[index]) return textures[index];
  const canvas = context.canvas?.ownerDocument?.createElement('canvas');
  const thumbnail = canvas?.getContext('2d');
  if (!thumbnail) return undefined;
  canvas.width = 172;
  canvas.height = 118;
  const light = thumbnail.createRadialGradient(69, 37, 4, 86, 64, 103);
  light.addColorStop(0, '#66524d');
  light.addColorStop(.52, '#242c36');
  light.addColorStop(1, '#0a111c');
  thumbnail.fillStyle = light;
  thumbnail.fillRect(0, 0, canvas.width, canvas.height);
  thumbnail.translate(85, 54);
  thumbnail.fillStyle = '#151922';
  thumbnail.beginPath();
  thumbnail.ellipse(1, 44, 59, 11, -.05, 0, TAU);
  thumbnail.fill();
  surfaces(thumbnail, camera(...views[index].capture, 183), 1);
  textures[index] = canvas;
  return canvas;
}

function cardFrame(home, index, time, view, spread) {
  const appear = ease((time - index * .075) / .49);
  const dissolve = ease((time - .97 - index * .095) / 1.21);
  const offset = 1.21 - .23 * appear - .28 * dissolve;
  const center = home.base.map((value, axis) => value * offset * (axis === 0 ? spread : 1) + (axis === 2 ? 1.1 * dissolve : 0));
  const sx = Math.cos(home.yaw), sy = Math.sin(home.yaw), roll = home.roll + .18 * dissolve;
  const halfway = mix(.51, .62, appear) * (1 - .17 * dissolve);
  const corners = [[-1, 1], [1, 1], [1, -1], [-1, -1]].map(([x, y]) => {
    const across = halfway * (x * Math.cos(roll) - .69 * y * Math.sin(roll));
    const height = halfway * (x * Math.sin(roll) + .69 * y * Math.cos(roll));
    return view.point(center[0] + across * sx, center[1] + height,
                      center[2] + across * sy + height * home.tilt);
  });
  return {center: view.point(...center), corners, opacity: appear * (1 - dissolve), home};
}

function triangleImage(context, image, source, destination) {
  const [s, u, v] = source, [a, b, c] = destination;
  const [ux, uy, vx, vy] = [u[0] - s[0], u[1] - s[1], v[0] - s[0], v[1] - s[1]];
  const inverse = 1 / (ux * vy - uy * vx);
  const x1 = b[0] - a[0], x2 = c[0] - a[0], y1 = b[1] - a[1], y2 = c[1] - a[1];
  const xx = (x1 * vy - x2 * uy) * inverse, xy = (-x1 * vx + x2 * ux) * inverse;
  const yx = (y1 * vy - y2 * uy) * inverse, yy = (-y1 * vx + y2 * ux) * inverse;
  context.save();
  path(context, destination);
  context.closePath();
  context.clip();
  context.transform(xx, yx, xy, yy, a[0] - xx * s[0] - xy * s[1], a[1] - yx * s[0] - yy * s[1]);
  context.drawImage(image, 0, 0);
  context.restore();
}

function drawVirtualFrame(context, card, index) {
  if (card.opacity < .007) return;
  const {corners, home} = card;
  const [a, b, c, d] = corners;
  context.save();
  context.globalAlpha = card.opacity;
  context.shadowColor = color(home.color, .5);
  context.shadowBlur = 9;
  path(context, [...corners, a]);
  context.fillStyle = '#292736';
  context.fill();
  context.shadowBlur = 0;
  const texture = miniatureCanvas(context, index);
  if (texture) {
    const w = texture.width, h = texture.height;
    triangleImage(context, texture, [[0, 0], [w, 0], [w, h]], [a, b, c]);
    triangleImage(context, texture, [[0, 0], [w, h], [0, h]], [a, c, d]);
  }
  stroke(context, [...corners, a], color(home.color, .76), 1);
  context.fillStyle = color(home.color, .87);
  context.font = '10px ui-monospace, monospace';
  context.fillText(`视点 ${'ABCD'[index]}`, d[0], d[1] + 13);
  context.restore();
}

function optics(context, time, view) {
  const stable = ease((time - 2.0) / 1.8);
  const glow = context.createRadialGradient(-29, -39, 6, 1, -2, 221);
  glow.addColorStop(0, `rgba(170,111,107,${mix(.13, .26, stable)})`);
  glow.addColorStop(.58, 'rgba(64,78,120,.12)');
  glow.addColorStop(1, 'rgba(21,22,39,0)');
  context.fillStyle = glow;
  context.fillRect(-242, -249, 484, 466);
  for (let lane = -6; lane <= 6; lane += 1) {
    const x = lane * .26;
    stroke(context, [view.point(x, -1.37, -1.72), view.point(x, -1.37, 1.70)], 'rgba(151,187,216,.12)');
    stroke(context, [view.point(-1.56, -1.37, x), view.point(1.56, -1.37, x)], 'rgba(151,187,216,.10)');
  }
  const dial = Array.from({length: 100}, (_, index) => {
    const angle = index * TAU / 99;
    return view.point(Math.cos(angle) * 1.72, -1.35, Math.sin(angle) * 1.22);
  });
  stroke(context, dial, `rgba(159,207,202,${mix(.13, .27, stable)})`, 1.15);
  const plate = view.point(.03, -1.28, .04);
  context.save();
  context.translate(plate[0], plate[1]);
  context.scale(1, .28);
  const reflection = context.createRadialGradient(0, 0, 0, 0, 0, 147);
  reflection.addColorStop(0, `rgba(220,142,102,${.21 * stable})`);
  reflection.addColorStop(.54, `rgba(105,172,187,${.09 * stable})`);
  reflection.addColorStop(1, 'rgba(61,82,120,0)');
  context.fillStyle = reflection;
  context.fillRect(-148, -148, 296, 296);
  context.restore();
}

function drawSurvey(context, time, view, cards) {
  const fade = ease((time - .64) / .35) * (1 - ease((time - 1.95) / .80));
  if (fade > .01) {
    for (let index = 0; index < views.length; index += 1) {
      const card = cards[index];
      const anchor = card.center;
      for (const ray of [13, 45, 77, 106]) {
        const {point} = art.sparse[(ray + 5 * index) % art.sparse.length];
        const hit = view.point(point.x, point.y, point.z);
        const coverage = ease((time - .66 - .065 * index) / .63);
        const p = [mix(anchor[0], hit[0], coverage), mix(anchor[1], hit[1], coverage)];
        stroke(context, [anchor, p], color(card.home.color, .38 * fade), .9);
        disk(context, p[0], p[1], 1.15, color(card.home.color, .81 * fade));
      }
    }
  }
  const linger = 1 - ease((time - 2.57) / .94);
  if (linger < .01) return;
  for (let index = 0; index < art.sparse.length; index += 1) {
    const {point, start} = art.sparse[index];
    const amount = ease((time - start) / .19) * linger;
    if (amount < .02) continue;
    const [x, y] = view.point(point.x, point.y, point.z);
    const rgb = index % 3 ? [187, 225, 226] : [242, 179, 134];
    disk(context, x, y, index % 8 ? 1.06 : 1.8, color(rgb, .88 * amount));
  }
}

function particles(context, time, view, cards, finished) {
  if (time < 1.48) return;
  const layers = Array.from({length: 22}, () => []);
  for (const sample of art.samples) {
    const flight = ease((time - sample.delay) / .62);
    const arrive = ease((time - sample.delay + .105) / .20);
    if (arrive < .015) continue;
    const [x, y, depth, scale] = view.point(sample.x, sample.y, sample.z);
    const card = cards[sample.source];
    const impulse = Math.sin(Math.PI * flight) * (11 + 15 * sample.jitter) * sample.trail;
    const finalX = mix(card.center[0] + sample.startX, x, flight) + impulse;
    const finalY = mix(card.center[1] + sample.startY, y, flight) - Math.abs(impulse) * .52;
    if (finished > .67 && flight > .99 && view.rotate(sample.nx, sample.ny, sample.nz)[2] < .10) continue;
    const radius = clip(scale * .014 * sample.jitter + (1 - flight) * 1.08, .67, 4.0);
    const metallic = bronze(view, sample, sample.sheen * .23);
    const highlight = sample.sheen > .981 && flight > .9;
    const opacity = arrive * (highlight ? .83 : mix(.79, .17 + .22 * sample.sheen, finished));
    layers[clip(Math.floor((depth - 3.46) * 6), 0, layers.length - 1)].push({finalX, finalY, radius,
      rgb: flight < .57 ? card.home.color : metallic, opacity, highlight, moving: flight < .99});
  }
  for (const layer of layers.reverse()) for (const splash of layer) {
    const {finalX, finalY, radius, rgb, opacity, highlight, moving} = splash;
    if (highlight || moving && radius > 2.05) disk(context, finalX, finalY, radius * 2.28, color(rgb, opacity * .105));
    context.beginPath();
    context.ellipse(finalX, finalY, radius * (moving ? 1.50 : 1.12), radius * .69, moving ? -.35 : .18, 0, TAU);
    context.fillStyle = color(rgb, opacity);
    context.fill();
  }
}

function captions(context, scene) {
  const {t, phase, cameraCount, sparse, splats} = scene;
  const y = 174;
  const summary = phase === 0 ? `${cameraCount} 个虚拟视点` : phase === 1 ? `${strip(sparse)} 个示意采样点`
    : phase === 2 ? `已定位 ${strip(splats)} / ${strip(scene.totalSplats)}` : `${strip(splats)} 个示意高斯`;
  context.fillStyle = '#a9c3cf';
  context.font = '10px system-ui, sans-serif';
  context.fillText('示意动画 · 原创螺旋铸件', -188, -184);
  context.fillStyle = '#d5a978';
  context.textAlign = 'right';
  context.fillText(summary, 188, -184);
  context.textAlign = 'left';
  stroke(context, [[-188, -175], [188, -175]], 'rgba(161,177,195,.23)');
  stroke(context, [[-188, y], [188, y]], 'rgba(161,177,195,.25)');
  stroke(context, [[-188, y], [mix(-188, 188, clip(t / INTRO_SECONDS, 0, 1)), y]], '#ddb38b', 1.25);
  context.font = '600 15px system-ui, sans-serif';
  context.fillStyle = '#ecded8';
  context.fillText(phases[phase].title, -188, 198);
  context.font = '10px system-ui, sans-serif';
  context.fillStyle = '#b3abbf';
  context.fillText(phases[phase].detail, -188, 216);
  for (let index = 0; index < phases.length; index += 1) {
    const tail = 188 - (phases.length - index) * 16;
    stroke(context, [[tail, 204], [tail + 11, 204]], index === phase ? '#e0b78b' : '#635b70', 1.6);
  }
}

function visibleDetails(context, time, view) {
  const alpha = ease((time - 4.02) / .52);
  if (alpha < .012) return;
  context.save();
  context.globalAlpha = alpha;
  for (const {point, label, end, side} of detailTargets) {
    const anchor = view.point(point.x, point.y, point.z);
    const elbow = [end[0] - side * 76, end[1]];
    stroke(context, [anchor, elbow, end], '#bfc9c994', .85);
    disk(context, anchor[0], anchor[1], 2.5, '#ffe2b7');
    context.fillStyle = '#e4d2c2';
    context.textAlign = side > 0 ? 'right' : 'left';
    context.font = '10px system-ui, sans-serif';
    context.fillText(label, end[0], end[1] - 5);
  }
  context.restore();
}

export function introComposition(width, height, fullSurface) {
  const wide = fullSurface && width / height >= 1.2;
  if (wide) return {x: width * .327, y: height * .505, scale: Math.min(width * .562, height * .91) / 462, spread: 1.08};
  if (fullSurface) return {x: width * .5, y: height * .439, scale: Math.min(width * .94, height * .645) / 462, spread: 1};
  return {x: width * .5, y: height * .5, scale: Math.min(width, height) / 462, spread: 1};
}

export function drawIntro(context, width, height, time, fullSurface = false) {
  const scene = introSceneState(time);
  const t = scene.t;
  const {x, y, scale, spread} = introComposition(width, height, fullSurface);
  context.clearRect(0, 0, width, height);
  context.save();
  context.translate(x, y);
  context.scale(scale, scale);
  const hero = ease((t - 2.45) / 2.43);
  const view = camera(mix(-.22, .50, hero), .075 + .135 * hero, mix(474, 535, hero));
  const cards = views.map((home, index) => cardFrame(home, index, t, view, spread));
  optics(context, t, view);
  drawSurvey(context, t, view, cards);
  for (const index of [2, 1, 0, 3]) drawVirtualFrame(context, cards[index], index);
  const formed = ease((t - 3.16) / .97);
  surfaces(context, view, formed * .97, ease((t - 2.9) / 1.05));
  particles(context, t, view, cards, formed);
  visibleDetails(context, t, view);
  captions(context, scene);
  context.restore();
}

export function createIntro(canvas, onPlaying, {fullSurface = false} = {}) {
  const context = canvas.getContext('2d');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let raf = 0;
  let time = INTRO_SECONDS;
  let generation = 0;

  function render() {
    if (canvas.hidden || !context) return;
    const {width, height} = canvas.getBoundingClientRect();
    if (!width || !height) return;
    const pixels = Math.min(1.5, devicePixelRatio || 1, Math.sqrt(2_200_000 / (width * height)));
    const targetWidth = Math.round(width * pixels), targetHeight = Math.round(height * pixels);
    if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
      canvas.width = targetWidth;
      canvas.height = targetHeight;
    }
    drawIntro(context, targetWidth, targetHeight, time, fullSurface);
  }

  function signal(active) {
    canvas.dataset.introPlaying = String(active);
    onPlaying(active);
  }

  function stop() {
    generation += 1;
    cancelAnimationFrame(raf);
    time = INTRO_SECONDS;
    signal(false);
    render();
  }

  function play() {
    if (!context || reducedMotion.matches) { stop(); return; }
    cancelAnimationFrame(raf);
    const current = ++generation;
    const start = performance.now();
    time = 0;
    signal(true);
    render();
    const frame = now => {
      if (current !== generation) return;
      time = Math.min(INTRO_SECONDS, (now - start) / 1000);
      render();
      if (time < INTRO_SECONDS) raf = requestAnimationFrame(frame);
      else signal(false);
    };
    raf = requestAnimationFrame(frame);
  }

  reducedMotion.addEventListener('change', () => { if (reducedMotion.matches) stop(); });
  return {play, stop, render};
}
