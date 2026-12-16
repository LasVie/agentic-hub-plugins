export const clamp = (value, minimum, maximum) => Math.max(minimum, Math.min(maximum, value));
export const add = (a, b) => a.map((value, index) => value + b[index]);
export const sub = (a, b) => a.map((value, index) => value - b[index]);
export const scale = (a, size) => a.map(value => value * size);
export const magnitude = a => Math.hypot(...a);
export const dot = (a, b) => a.reduce((sum, value, index) => sum + value * b[index], 0);
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const unit = a => scale(a, 1 / (magnitude(a) || 1));
export const vector = value => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);

export function perspective(frame, width, height) {
  const {eye, right, up, forward, near, far, fov} = frame;
  const focal = height / (2 * Math.tan(fov * Math.PI / 360));
  const viewPoint = world => {
    const relative = sub(world, eye);
    return [dot(relative, right), dot(relative, up), dot(relative, forward)];
  };
  const screen = ([x, y, depth]) => [width / 2 + x * focal / depth, height / 2 - y * focal / depth, depth];
  const point = world => {
    const camera = viewPoint(world);
    return camera[2] >= near && camera[2] <= far ? screen(camera) : null;
  };
  const segment = (start, end) => {
    let a = viewPoint(start);
    let b = viewPoint(end);
    if ((a[2] < near && b[2] < near) || (a[2] > far && b[2] > far)) return null;
    const clipped = (first, second) => {
      const depth = clamp(first[2], near, far);
      if (depth === first[2]) return first;
      const factor = (depth - first[2]) / (second[2] - first[2]);
      return [first[0] + (second[0] - first[0]) * factor, first[1] + (second[1] - first[1]) * factor, depth];
    };
    const original = a;
    a = clipped(a, b);
    b = clipped(b, original);
    return [screen(a), screen(b)];
  };
  return {point, segment};
}

export function cameraFrustum(camera, size) {
  if (!vector(camera.position) || !vector(camera.forward) || !vector(camera.up)) return null;
  const front = unit(camera.forward);
  const right = unit(cross(front, camera.up));
  const up = cross(right, front);
  if (magnitude(up) < .1) return null;
  const [width, height] = camera.size ?? [];
  const [fx, fy] = camera.focal ?? [];
  const [cx, cy] = camera.principal ?? [width / 2, height / 2];
  const hasIntrinsics = [width, height, fx, fy, cx, cy].every(Number.isFinite)
    && Math.min(width, height, fx, fy) > 0;
  const base = add(camera.position, scale(front, size));
  const coordinates = hasIntrinsics
    ? [[-cx / fx, cy / fy], [(width - cx) / fx, cy / fy],
       [(width - cx) / fx, (cy - height) / fy], [-cx / fx, (cy - height) / fy]]
    : [[-.55, .4], [.55, .4], [.55, -.4], [-.55, -.4]];
  const corners = coordinates.map(([x, y]) => add(base, add(scale(right, x * size), scale(up, y * size))));
  const edges = corners.flatMap((corner, index) => [
    [camera.position, corner], [corner, corners[(index + 1) % corners.length]],
  ]);
  return {anchor: camera.position, corners, edges};
}

function distanceToSegment(x, y, [a, b]) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lengthSquared = dx ** 2 + dy ** 2;
  const t = lengthSquared ? clamp(((x - a[0]) * dx + (y - a[1]) * dy) / lengthSquared, 0, 1) : 0;
  return {distance: Math.hypot(x - a[0] - dx * t, y - a[1] - dy * t), depth: a[2] + (b[2] - a[2]) * t};
}

function hitFrustum(frustum, projection, x, y) {
  let closest = null;
  for (const [start, end] of frustum.edges) {
    const projected = projection.segment(start, end);
    if (!projected) continue;
    const hit = distanceToSegment(x, y, projected);
    if (!closest || hit.distance < closest.distance) closest = hit;
  }
  return closest;
}

export function pickCamera(canvas, orbit, alignment, clientX, clientY) {
  const {width, height, left, top} = canvas.getBoundingClientRect();
  const x = clientX - left;
  const y = clientY - top;
  if (!(width > 0 && height > 0 && x >= 0 && x <= width && y >= 0 && y <= height)) return null;
  const projection = perspective(orbit.frame, width, height);
  let closest = null;
  for (const camera of alignment?.cameras ?? []) {
    const frustum = cameraFrustum(camera, orbit.radius * .14);
    const hit = frustum && hitFrustum(frustum, projection, x, y);
    if (!hit || hit.distance > 9) continue;
    const better = !closest || hit.distance < closest.hit.distance - .25
      || (Math.abs(hit.distance - closest.hit.distance) <= .25 && hit.depth < closest.hit.depth);
    if (better) closest = {camera, hit};
  }
  return closest?.camera ?? null;
}

function stroke(context, segment, color, width = 1) {
  if (!segment) return;
  context.beginPath();
  context.strokeStyle = color;
  context.lineWidth = width;
  context.moveTo(segment[0][0], segment[0][1]);
  context.lineTo(segment[1][0], segment[1][1]);
  context.stroke();
}

function drawCoverage(context, coverage, orbit, projection, selectedBins) {
  if (!coverage?.available || !vector(coverage.center) || !vector(coverage.basis?.[0])
      || !vector(coverage.basis?.[1]) || !Number.isInteger(coverage.binCount) || coverage.binCount < 1) return;
  const radius = Math.max(orbit.radius * .4, coverage.radius || 0);
  const [first, second] = coverage.basis;
  const ring = angle => add(coverage.center,
    add(scale(first, radius * Math.cos(angle)), scale(second, radius * Math.sin(angle))));
  const length = Math.PI * 2 / coverage.binCount;
  const part = length / 12;
  const highlighted = new Set(selectedBins ?? []);
  const occupied = new Set(coverage.occupied ?? []);
  for (let bin = 0; bin < coverage.binCount; bin += 1) {
    const selected = highlighted.has(bin);
    const color = selected ? '#ffd298' : occupied.has(bin) ? '#79d0bcab' : '#b394ef7a';
    const start = bin * length;
    for (let index = 1; index < 12; index += 1) {
      stroke(context, projection.segment(ring(start + index * part), ring(start + (index + 1) * part)), color,
             selected ? 2.5 : 1.4);
    }
    const projected = projection.point(ring(start + length / 2));
    if (projected) {
      context.fillStyle = color;
      context.font = '11px ui-monospace, monospace';
      context.fillText(`${Math.round(start * 180 / Math.PI)}°`, projected[0] + 5, projected[1] - 4);
    }
  }
}

function drawPoints(context, points, orbit, projection, width, height, opacity) {
  for (const point of points) {
    const projected = projection.point(point.slice(0, 3));
    if (!projected) continue;
    const [x, y, depth] = projected;
    if (x < 0 || x > width || y < 0 || y > height) continue;
    const size = clamp(orbit.radius / depth * 5, .8, 2.7);
    context.fillStyle = `rgba(${point.slice(3, 6).join(',')},${opacity})`;
    context.fillRect(x, y, size, size);
  }
}

function drawConnections(context, connections, cameras, projection, selectedPhoto) {
  const byId = new Map(cameras.filter(camera => vector(camera.position)).map(camera => [camera.id, camera.position]));
  for (const {a, b, sharedTracks} of connections) {
    if (a === b || !Number.isFinite(sharedTracks) || sharedTracks < 1 || !byId.has(a) || !byId.has(b)) continue;
    const selected = a === selectedPhoto || b === selectedPhoto;
    const opacity = clamp(.12 + Math.log2(sharedTracks) * .018, .12, .34);
    const color = selected ? '#ffd2988f' : `rgba(136, 186, 222, ${opacity})`;
    stroke(context, projection.segment(byId.get(a), byId.get(b)), color, selected ? 1.3 : .9);
  }
}

function drawCameras(context, cameras, orbit, projection, selectedPhoto, coverageView, highlightedCameras) {
  for (const camera of cameras) {
    const frustum = cameraFrustum(camera, orbit.radius * .14);
    if (!frustum) continue;
    const highlight = camera.id === selectedPhoto;
    const added = highlightedCameras?.has(camera.id);
    const color = highlight ? '#ffd298' : added ? '#9deaff' : coverageView ? '#8de8d376' : '#b8caff57';
    for (const [start, end] of frustum.edges) stroke(context, projection.segment(start, end), color, highlight || added ? 1.8 : .8);
    const anchor = projection.point(frustum.anchor);
    if (anchor) {
      context.fillStyle = highlight ? '#ffd298' : added ? '#9deaff' : '#8de8d3';
      context.fillRect(anchor[0] - 1.5, anchor[1] - 1.5, 3, 3);
    }
  }
}

export function drawAlignment(canvas, orbit, alignment, view, selectedBins, selectedPhoto, options = {}) {
  if (canvas.hidden) return;
  const {width, height} = canvas.getBoundingClientRect();
  if (!width || !height) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  const pixelWidth = Math.round(width * dpr);
  const pixelHeight = Math.round(height * dpr);
  if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
    canvas.width = pixelWidth;
    canvas.height = pixelHeight;
  }
  const context = canvas.getContext('2d');
  if (!context) return;
  context.setTransform(pixelWidth / width, 0, 0, pixelHeight / height, 0, 0);
  context.clearRect(0, 0, width, height);
  if (!alignment) return;
  const projection = perspective(orbit.frame, width, height);
  const coverageView = view === 'coverage';
  const cameras = alignment.cameras ?? [];
  if (options.showCoverage ?? coverageView) drawCoverage(context, alignment.summary?.angularCoverage, orbit, projection, selectedBins);
  if (options.showConnections) drawConnections(context, alignment.connections ?? [], cameras, projection, selectedPhoto);
  if (options.showPoints ?? true) {
    const opacity = coverageView ? .38 : .88;
    const transition = view === 'alignment' && Array.isArray(options.previousPoints) && Number.isFinite(options.pointsMix);
    const mix = transition ? clamp(options.pointsMix, 0, 1) : 1;
    if (mix < 1) drawPoints(context, options.previousPoints, orbit, projection, width, height, opacity * (1 - mix));
    if (mix > 0) drawPoints(context, alignment.points ?? [], orbit, projection, width, height, opacity * mix);
  }
  if (options.showCameras ?? true) drawCameras(context, cameras, orbit, projection, selectedPhoto, coverageView, options.highlightedCameras);
}
