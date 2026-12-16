const TAU = Math.PI * 2;
const laneKinds = new Set(['arterial', 'avenue', 'street', 'quay']);
const colors = {
  road: '#46576a',
  sidewalk: '#929fa5',
  survey: '#9da8aa',
  stop: '#e2e9e3',
  crossing: '#dfebe9c8',
  yellow: '#d6ac60c9',
  lane: '#d3e2e2aa',
};

const cross = (x, y, u, v) => x * v - y * u;
const along = (arm, x, y) => x * arm.dx + y * arm.dy;

export function boundsOf(points) {
  let x = Infinity, y = Infinity, right = -Infinity, bottom = -Infinity;
  for (const [px, py] of points) {
    x = Math.min(x, px);
    y = Math.min(y, py);
    right = Math.max(right, px);
    bottom = Math.max(bottom, py);
  }
  return { x, y, w: right - x, h: bottom - y };
}

const overlaps = (a, b, padding = 0) => a.x < b.x + b.w + padding && a.x + a.w > b.x - padding &&
  a.y < b.y + b.h + padding && a.y + a.h > b.y - padding;

export function indexGeometry(items, boundsFor, cell = 256) {
  const bins = new Map();
  const key = (x, y) => x + ',' + y;
  function visit(area, fn) {
    const left = Math.floor(area.x / cell), right = Math.floor((area.x + area.w) / cell);
    const top = Math.floor(area.y / cell), bottom = Math.floor((area.y + area.h) / cell);
    for (let x = left; x <= right; x++) {
      for (let y = top; y <= bottom; y++) fn(key(x, y));
    }
  }
  for (const item of items) {
    const bounds = boundsFor(item);
    const entry = { item, bounds };
    visit(bounds, bucket => {
      if (!bins.has(bucket)) bins.set(bucket, []);
      bins.get(bucket).push(entry);
    });
  }
  return area => {
    const candidates = new Set();
    visit(area, bucket => {
      for (const entry of bins.get(bucket) ?? []) candidates.add(entry);
    });
    return [...candidates].filter(({ bounds }) => overlaps(bounds, area, 1e-6)).map(({ item }) => item);
  };
}

function areaOf(ring) {
  return ring.reduce((area, [x, y], i) => {
    const [u, v] = ring[(i + 1) % ring.length];
    return area + cross(x, y, u, v);
  }, 0);
}

function traceRing(ctx, ring, reverse = false) {
  if (!ring.length) return;
  const point = i => ring[reverse ? ring.length - 1 - i : i];
  ctx.moveTo(...point(0));
  for (let i = 1; i < ring.length; i++) ctx.lineTo(...point(i));
  ctx.closePath();
}

export function traceRings(ctx, rings) {
  for (const [index, ring] of rings.entries()) {
    traceRing(ctx, ring, (areaOf(ring) < 0) === (index === 0));
  }
}

export function containsPoint(rings, x, y) {
  let inside = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [ax, ay] = ring[j], [bx, by] = ring[i];
      if ((ay > y) !== (by > y) && x < ax + (bx - ax) * (y - ay) / (by - ay)) inside = !inside;
    }
  }
  return inside;
}

function hull(points) {
  const ordered = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const chain = list => {
    const result = [];
    for (const p of list) {
      while (result.length > 1) {
        const a = result.at(-2), b = result.at(-1);
        if (cross(b[0] - a[0], b[1] - a[1], p[0] - a[0], p[1] - a[1]) > 1e-4) break;
        result.pop();
      }
      result.push(p);
    }
    return result.slice(0, -1);
  };
  return [...chain(ordered), ...chain(ordered.reverse())];
}

function armPoint(arm, offset, side) {
  return [arm.x + arm.dx * offset - arm.dy * side, arm.y + arm.dy * offset + arm.dx * side];
}

function roadFrame(road, surveyed) {
  const length = Math.hypot(road.x2 - road.x, road.y2 - road.y);
  const grade = Number(road.grade ?? road.level ?? 0);
  const width = Math.max(4, road.width);
  const sidewalk = grade === 0 ? Math.min(8, width * (road.kind === 'service' ? .13 : .18)) : 0;
  const angle = Math.atan2(road.y2 - road.y, road.x2 - road.x);
  const frame = {
    ...road, surveyed, width, sidewalk, grade, length, angle, fromCut: 0, toCut: 0,
    fromMarkClearance: 0, toMarkClearance: 0,
    fromCrossing: null, toCrossing: null, turnArrows: [],
    bounds: boundsOf([[road.x, road.y], [road.x2, road.y2]]),
  };
  frame.dx = Math.cos(angle);
  frame.dy = Math.sin(angle);
  return frame;
}

function roadArm(road, first) {
  return {
    road, first, x: first ? road.x : road.x2, y: first ? road.y : road.y2,
    dx: first ? road.dx : -road.dx, dy: first ? road.dy : -road.dy,
    angle: (road.angle + (first ? TAU : 3 * Math.PI)) % TAU,
    half: road.width / 2, cut: 0, boundary: 0,
  };
}

function measuredExit(arm, rings) {
  const distances = [];
  for (const ring of rings) {
    for (let i = 0; i < ring.length; i++) {
      const [ax, ay] = ring[i];
      const [bx, by] = ring[(i + 1) % ring.length];
      const dx = bx - ax, dy = by - ay;
      const divisor = cross(arm.dx, arm.dy, dx, dy);
      if (Math.abs(divisor) < 1e-7) continue;
      const x = ax - arm.x, y = ay - arm.y;
      const beyond = cross(x, y, dx, dy) / divisor;
      const fraction = cross(x, y, arm.dx, arm.dy) / divisor;
      if (beyond > .1 && fraction >= 0 && fraction <= 1) distances.push(beyond);
    }
  }
  return Math.min(...distances);
}

function setCorner(a, b) {
  const sin = cross(a.dx, a.dy, b.dx, b.dy);
  if (sin < .12) return;
  const cosine = along(a, b.dx, b.dy);
  const setbackA = (b.half + a.half * cosine) / sin;
  const setbackB = (a.half + b.half * cosine) / sin;
  a.boundary = Math.max(a.boundary, setbackA);
  b.boundary = Math.max(b.boundary, setbackB);
}

const normalizedSource = road => (road.source || road.name).toUpperCase().replace(/[ .-]/g, '');

function turnDirection(street, names) {
  if (street.startsWith('VANNESS') && names.has('BROADWAY')) return -1;
  if (street === 'THEEMBARCADERO' && names.has('WASHINGTON')) return 1;
  return 0;
}

const enters = arm => arm.road.oneway !== (arm.first ? 'F' : 'T');

function upstreamArrow(armsByNode, start) {
  const key = normalizedSource(start.road);
  const visited = new Set();
  const target = Math.min(34, Math.max(24, start.road.width * .75 + 6));
  let travelled = 0, arm = start;
  while (arm && !visited.has(arm.road) && travelled <= target + 30) {
    const road = arm.road;
    const offset = Math.max(5.5, target - travelled, (arm.first ? road.fromCut : road.toCut) + 2);
    if (offset + 5.5 < road.length && road.width >= 7) {
      const point = armPoint(arm, offset, 0);
      return {
        road, x: arm.first ? offset : road.length - offset, side: arm.first ? 1 : -1,
        northSouth: point[1] - start.y,
      };
    }
    visited.add(road);
    travelled += road.length;
    const outerNode = arm.first ? road.to : road.from;
    const following = (armsByNode.get(outerNode + '|' + road.grade) ?? [])
      .filter(other => enters(other) && !visited.has(other.road) && normalizedSource(other.road) === key);
    arm = following.reduce((best, next) => !best ||
      along(arm,next.dx,next.dy) > along(arm,best.dx,best.dy) ? next : best, null);
  }
  return null;
}

function placeDocumentedTurns(armsByNode) {
  for (const arms of armsByNode.values()) {
    if (arms[0].road.grade !== 0) continue;
    const names = new Set(arms.map(a => normalizedSource(a.road)));
    if (!names.has('BROADWAY') && !names.has('WASHINGTON')) continue;
    // The municipal drawings identify southbound Van Ness and northbound
    // Embarcadero. A separate layout cue survives split centerline approach tails.
    const placed = new Set();
    for (const arm of arms) {
      const street = normalizedSource(arm.road);
      const northSouth = turnDirection(street, names);
      if (!northSouth || placed.has(street) || !enters(arm)) continue;
      const mark = upstreamArrow(armsByNode, arm);
      if (!mark || mark.northSouth * northSouth < 6) continue;
      mark.road.turnArrows.push({ x: mark.x, side: mark.side, junction: arm.road[arm.first ? 'from' : 'to'] });
      placed.add(street);
    }
  }
}

function junctionFor(arms, junctionPolygon) {
  let distinct = 0;
  for (const [i, a] of arms.entries()) {
    const b = arms[(i + 1) % arms.length];
    const angle = (b.angle - a.angle + TAU) % TAU;
    if (angle > .25) distinct++;
    setCorner(a, b);
  }
  const actualJunction = arms.length >= 3 && distinct >= 3;
  const names = new Set(arms.map(a => normalizedSource(a.road)));
  const marksCrossing = actualJunction && names.size >= 2;
  for (const a of arms) {
    const maxCut = Math.min(a.road.length * .42, a.half * 1.5 + 3);
    const exit = junctionPolygon ? measuredExit(a, junctionPolygon.rings) : Infinity;
    const measured = Number.isFinite(exit) && exit < a.road.width * 2.2
      ? exit : 0;
    const joinCut = actualJunction ? Math.max(a.half * .64, a.boundary + 1) : a.half * .22;
    a.cut = Math.max(0, Math.min(maxCut, joinCut, measured || Infinity));
    const key = a.first ? 'from' : 'to';
    a.road[key + 'Cut'] = a.cut;
    a.road[key + 'MarkClearance'] = actualJunction ? Math.max(a.cut + 2.3, a.boundary + 1, measured + 1.2) : 0;
    if (marksCrossing && a.road.grade === 0 && a.road.width >= 7 && laneKinds.has(a.road.kind)) {
      const sidewalkSpace = Math.max(.6, a.road.sidewalk * .45);
      const crossAt = Math.max(a.cut + sidewalkSpace, a.boundary + .8, measured + .5);
      if (crossAt + 4.5 < a.road.length * .43) {
        a.road[key + 'Crossing'] = { node: a.road[key], offset: crossAt };
      }
    }
  }
  const points = size => arms.flatMap(a => [
    armPoint(a, a.cut, a.half + a.road.sidewalk * size),
    armPoint(a, a.cut, -a.half - a.road.sidewalk * size),
  ]);
  return {
    surveyed: arms.every(a => a.road.surveyed),
    grade: arms[0].road.grade,
    asphalt: hull(points(0)), sidewalk: hull(points(1)),
    isJunction: actualJunction, x: arms[0].x, y: arms[0].y,
  };
}

function armStrip(road, extra = 0) {
  const half = road.width / 2 + extra;
  return [
    armPoint(road, road.fromCut, -half),
    armPoint(road, road.length - road.toCut, -half),
    armPoint(road, road.length - road.toCut, half),
    armPoint(road, road.fromCut, half),
  ];
}

function crossingWidth(road) {
  return Math.min(7, Math.max(2.7, road.width * .15));
}

function finalizeMarkings(road) {
  if (road.fromCrossing && road.toCrossing &&
      road.length - road.fromCrossing.offset - road.toCrossing.offset < 2 * crossingWidth(road) + 9) {
    road.toCrossing = null;
  }
  const setback = crosswalk => crosswalk ? crosswalk.offset + crossingWidth(road) + 2.6 : 0;
  road.markStart = Math.max(road.fromCut + 1.8, road.fromMarkClearance, setback(road.fromCrossing));
  road.markEnd = road.length - Math.max(road.toCut + 1.8, road.toMarkClearance, setback(road.toCrossing));
}

export function prepareStreets(city) {
  const rawFootprints = city.streetSurfaces ?? [];
  const footprints = rawFootprints.map(([kind, id, rings]) => ({
    kind, id, rings, bounds: boundsOf(rings[0]),
  }));
  const footprintIndex = indexGeometry(footprints.filter(p => p.kind !== 2), p => p.bounds);
  const spanIds = new Set([...(city.bridges ?? []), ...(city.piers ?? [])].map(s => s.id));
  const roadList = city.roads.filter(r => !spanIds.has(r.source) && (r.grade ?? r.level ?? 0) >= 0);
  const armsByNode = new Map();
  const frames = roadList.map(road => {
    const mx = (road.x + road.x2) / 2, my = (road.y + road.y2) / 2;
    const position = { x: mx, y: my, w: 0, h: 0 };
    const surveyed = road.surveyed ?? (Number(road.grade ?? road.level ?? 0) === 0 &&
      footprintIndex(position).some(p => containsPoint(p.rings, mx, my)));
    const frame = roadFrame(road, surveyed);
    for (const [node, first] of [[road.from, true], [road.to, false]]) {
      const key = node + '|' + frame.grade;
      if (!armsByNode.has(key)) armsByNode.set(key, []);
      armsByNode.get(key).push(roadArm(frame, first));
    }
    return frame;
  });
  const joints = [];
  for (const arms of armsByNode.values()) {
    if (arms.length < 2) continue;
    arms.sort((a, b) => a.angle - b.angle);
    const a = arms[0];
    const location = { x: a.x, y: a.y, w: 0, h: 0 };
    const junctionPolygon = a.road.grade === 0 && footprintIndex(location).find(p =>
      p.kind === 1 && containsPoint(p.rings, a.x, a.y));
    const joint = junctionFor(arms, junctionPolygon);
    if (joint.asphalt.length < 3) continue;
    joints.push({ ...joint, bounds: boundsOf(joint.sidewalk.length ? joint.sidewalk : joint.asphalt) });
  }
  for (const frame of frames) {
    frame.asphalt = armStrip(frame);
    frame.walk = armStrip(frame, frame.sidewalk);
    finalizeMarkings(frame);
  }
  placeDocumentedTurns(armsByNode);
  const grow = ({ x, y, w, h }, pad) => ({ x: x - pad, y: y - pad, w: w + 2 * pad, h: h + 2 * pad });
  return {
    frames, joints, footprints, footprintIndex,
    frameIndex: indexGeometry(frames, f => grow(f.bounds, f.width / 2 + f.sidewalk + 6)),
    jointIndex: indexGeometry(joints, j => grow(j.bounds, 6)),
  };
}

function surface(ctx, geometry, fill) {
  ctx.beginPath();
  for (const polygon of geometry) traceRing(ctx, polygon, areaOf(polygon) < 0);
  ctx.fillStyle = fill;
  ctx.fill();
}

function line(ctx, x, y, u, v, color, width = 1) {
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(u, v);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

function drawTurnArrow(ctx, x, y, direction) {
  ctx.beginPath();
  ctx.moveTo(x + 5 * direction, y);
  ctx.lineTo(x, y);
  ctx.lineTo(x - 2 * direction, y + 3 * direction);
  ctx.moveTo(x - 2 * direction, y + 3 * direction);
  ctx.lineTo(x + 1.5 * direction, y + 3 * direction);
  ctx.moveTo(x - 2 * direction, y + 3 * direction);
  ctx.lineTo(x - 2 * direction, y + .1 * direction);
  ctx.strokeStyle = colors.lane;
  ctx.lineWidth = 1;
  ctx.stroke();
}

function drawCrossing(ctx, road, crossing, side) {
  if (!crossing) return;
  const band = crossingWidth(road);
  const half = road.width / 2;
  const anchor = side > 0 ? crossing.offset : road.length - crossing.offset;
  const x = side > 0 ? anchor : anchor - band;
  ctx.fillStyle = colors.crossing;
  const stripe = Math.min(2.25, Math.max(.54, road.width * .069));
  for (let y = -half + 1.15; y + stripe < half - 1.05; y += stripe * 1.85) {
    const inset = Math.abs(y) < road.width * .29 ? 0 : band * .12;
    ctx.fillRect(x + inset, y, band - inset * 2, stripe);
  }
  if (road.kind === 'arterial' || road.kind === 'avenue' || road.kind === 'quay') {
    const bx = side > 0 ? x + band + 1.7 : x - 1.7;
    const oneWay = road.oneway === 'F' || road.oneway === 'T';
    const lower = oneWay || side > 0 ? -half + .85 : .37;
    const upper = oneWay || side < 0 ? half - .85 : -.37;
    if (!oneWay || (road.oneway === 'F' ? side < 0 : side > 0)) {
      line(ctx, bx, lower, bx, upper, colors.stop, .64);
    }
  }
}

function drawMarkings(ctx, road) {
  if (road.length < 10 || road.kind === 'switchback' || road.grade !== 0 && road.kind === 'service') return;
  ctx.save();
  ctx.translate(road.x, road.y);
  ctx.rotate(road.angle);
  ctx.lineCap = 'butt';
  const start = road.markStart, end = road.markEnd;
  const half = road.width / 2;
  const oneWay = road.oneway === 'F' || road.oneway === 'T';
  if (end - start > 5 && laneKinds.has(road.kind) && road.width >= 8) {
    const major = road.kind !== 'street' && road.width >= 17;
    if (!oneWay) for (const y of major ? [-.65, .65] : [0]) line(ctx, start, y, end, y, colors.yellow, .6);
    if (major && road.width >= 24 || oneWay && road.width >= 9) {
      ctx.setLineDash([7, 9]);
      ctx.lineDashOffset = (road.x + road.y) % 16;
      const bars = oneWay ? [0] : [-half / 2, half / 2];
      for (const y of bars) line(ctx, start, y, end, y, colors.lane, .67);
      ctx.setLineDash([]);
    }
    if (major) {
      const curb = half - 1.6;
      for (const y of [-curb, curb]) line(ctx, start, y, end, y, '#c1d2dd66', .7);
    }
    for (let x = start + 17; x < end - 6; x += Math.max(20, road.length * .51)) {
      const y = Math.sin(road.x + x) * half * .58;
      ctx.fillStyle = '#52616c';
      ctx.beginPath();
      ctx.arc(x, y, 1.55, 0, TAU);
      ctx.fill();
      line(ctx, x - .8, y - .4, x + .8, y - .4, '#a9b5b565', .42);
    }
  }
  drawCrossing(ctx, road, road.fromCrossing, 1);
  drawCrossing(ctx, road, road.toCrossing, -1);
  for (const arrow of road.turnArrows) {
    const row = -arrow.side * half * .42;
    const divider = row + arrow.side * half * .37;
    const end = Math.max(0, Math.min(road.length, arrow.x + 6 * arrow.side));
    line(ctx, arrow.x, divider, end, divider, colors.lane, .63);
    drawTurnArrow(ctx, arrow.x, row, arrow.side);
  }
  ctx.restore();
}

function surveyMask(ctx, footprints) {
  ctx.beginPath();
  for (const shape of footprints) traceRings(ctx, shape.rings);
}

export function paintStreetSurfaces(ctx, plan, area, grade = 0) {
  const frames = plan.frameIndex(area).filter(r => r.grade === grade);
  const joints = plan.jointIndex(area).filter(j => j.grade === grade);
  const footprints = grade === 0 ? plan.footprintIndex(area) : [];
  ctx.save();
  if (footprints.length) {
    surveyMask(ctx, footprints);
    ctx.fillStyle = colors.survey;
    ctx.fill();
  }
  for (const surveyed of [false, true]) {
    const strips = frames.filter(r => r.surveyed === surveyed);
    const connectors = joints.filter(j => j.surveyed === surveyed);
    if (!strips.length && !connectors.length) continue;
    ctx.save();
    if (surveyed && footprints.length) {
      surveyMask(ctx, footprints);
      ctx.clip();
    }
    if (!surveyed && grade === 0) {
      surface(ctx, [...strips.map(r => r.walk), ...connectors.map(j => j.sidewalk)], colors.sidewalk);
    }
    const pavement = [...strips.map(r => r.asphalt), ...connectors.map(j => j.asphalt)];
    if (grade > 0) {
      ctx.save();
      ctx.translate(2.5 * grade, 2.5 * grade);
      surface(ctx, pavement, '#2634419b');
      ctx.restore();
      surface(ctx, [...strips.map(r => armStrip(r, 1.2)), ...connectors.map(j => j.asphalt)], '#74868a');
    }
    surface(ctx, pavement, grade > 0 ? '#3c4c67' : colors.road);
    for (const road of strips) drawMarkings(ctx, road);
    ctx.restore();
  }
  ctx.restore();
}
