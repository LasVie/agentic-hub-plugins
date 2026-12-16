import {clamp, dot, perspective, sub, unit, vector} from './view-geometry.mjs';

const SCHEMA = 'gaussian-studio/annotations-v1';
const PHOTO_ID = /^[a-f0-9]{64}$/;
const ITEM_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const KINDS = ['face-eyes', 'face-nose', 'face-mouth', 'face-region', 'sparse-region'];
const TRIANGULATED = new Set(KINDS.slice(0, 3));
const LIMIT = 8;
const DEPTH_LIMIT = 1800;
const COVERAGE_COSINE = Math.cos(74 * Math.PI / 180);
const SPARSE_COVERAGE_COSINE = Math.cos(86 * Math.PI / 180);
const ORIGINAL_NEIGHBORHOOD_COSINE = Math.cos(17 * Math.PI / 180);

export function annotationItems(annotation, coordinateFrame) {
  if (annotation?.schema !== SCHEMA || annotation.state !== 'ready' || !Array.isArray(annotation.items)
      || typeof coordinateFrame !== 'string' || annotation.coordinateFrame !== coordinateFrame) return [];
  const seen = new Set();
  const items = [];
  for (const item of annotation.items.slice(0, LIMIT)) {
    if (!item || typeof item.id !== 'string' || !ITEM_ID.test(item.id) || seen.has(item.id) || !KINDS.includes(item.kind)
        || typeof item.label !== 'string' || !item.label.trim() || item.label.length > 40
        || !vector(item.position) || !Number.isFinite(item.radius) || item.radius <= 0
        || item.evidence?.method !== (TRIANGULATED.has(item.kind) ? 'multiview-landmarks' : 'sparse-structure')
        || !Array.isArray(item.evidence.photoIds)
        || !Number.isInteger(item.evidence.support) || item.evidence.support < 2) continue;
    const photoIds = item.evidence.photoIds;
    if (photoIds.length !== item.evidence.support || photoIds.length > LIMIT
        || !photoIds.every(value => typeof value === 'string' && PHOTO_ID.test(value))
        || new Set(photoIds).size !== photoIds.length) continue;
    seen.add(item.id);
    items.push({...item, evidence: {...item.evidence, photoIds}});
  }
  return items;
}

function onScreen(point, width, height) {
  return point && point[0] >= 0 && point[0] <= width && point[1] >= 0 && point[1] <= height;
}

function depthSamples(points, projection, width, height) {
  if (!Array.isArray(points) || !points.length) return [];
  const count = Math.min(points.length, DEPTH_LIMIT);
  const samples = [];
  for (let index = 0; index < count; index += 1) {
    const sample = points[Math.floor(index * points.length / count)];
    if (!Array.isArray(sample) || sample.length < 3) continue;
    const world = sample.slice(0, 3);
    if (!vector(world)) continue;
    const point = projection.point(world);
    if (onScreen(point, width, height)) samples.push(point);
  }
  return samples;
}

function behindSparseSurface(marker, samples, subjectRadius) {
  const [x, y, depth] = marker.anchor;
  const margin = Math.max(depth * .004, subjectRadius * .008, Math.min(marker.item.radius, subjectRadius * .14) * .48);
  const windowRadius = clamp(marker.pixelRadius * .65, 5, 13);
  const sectors = new Set();
  const cells = new Set();
  for (const [px, py, front] of samples) {
    if (front >= depth - margin || Math.abs(px - x) > windowRadius || Math.abs(py - y) > windowRadius) continue;
    const dx = px - x;
    const dy = py - y;
    if (dx * dx + dy * dy >= windowRadius * windowRadius) continue;
    cells.add(`${Math.floor(dx / 3)}:${Math.floor(dy / 3)}`);
    sectors.add((dx < 0 ? 1 : 0) + (dy < 0 ? 2 : 0));
    // A single sparse point, dense clump or tangent edge cannot hide a feature.
    if (cells.size >= 4 && sectors.size >= 3) return true;
  }
  return false;
}

function supportingAngle(marker, eye, cameraPositions) {
  if (!cameraPositions) return null;
  const {position, evidence} = marker.item;
  const eyesight = unit(sub(eye, position));
  let best = -1;
  for (const id of evidence.photoIds) {
    const camera = cameraPositions.get(id);
    if (camera) best = Math.max(best, dot(eyesight, unit(sub(camera, position))));
  }
  return best;
}

export function projectAnnotations(items, orbit, width, height, points, cameras) {
  if (!items.length || !(width > 0 && height > 0)) return [];
  const frame = orbit.frame;
  const projection = perspective(frame, width, height);
  const focal = height / (2 * Math.tan(frame.fov * Math.PI / 360));
  const markers = items.map(item => {
    const anchor = projection.point(item.position);
    return {item, anchor, pixelRadius: anchor ? focal * item.radius / anchor[2] : 0,
            state: onScreen(anchor, width, height) ? 'onscreen' : 'offscreen'};
  });
  const candidates = markers.filter(marker => marker.state === 'onscreen');
  if (candidates.length) {
    const samples = depthSamples(points, projection, width, height);
    const cameraPositions = Array.isArray(cameras)
      ? new Map(cameras.filter(camera => vector(camera.position)).map(camera => [camera.id, camera.position])) : null;
    for (const marker of candidates) {
      const direction = supportingAngle(marker, frame.eye, cameraPositions);
      const regional = marker.item.kind === 'sparse-region';
      if (direction !== null && direction < (regional ? SPARSE_COVERAGE_COSINE : COVERAGE_COSINE)) {
        marker.state = 'outside-evidence';
      } else if (!(direction !== null && TRIANGULATED.has(marker.item.kind) && direction >= ORIGINAL_NEIGHBORHOOD_COSINE)
          && behindSparseSurface(marker, samples, orbit.radius)) {
        // Near an actual landmark source view, sparse points are weaker evidence than matching landmarks.
        marker.state = 'occluded';
      }
    }
  }
  return markers;
}

function intersect(a, b, padding = 0) {
  return a.x < b.x + b.w + padding && a.x + a.w + padding > b.x &&
    a.y < b.y + b.h + padding && a.y + a.h + padding > b.y;
}

function placeLabel(anchor, width, height, used, showPhoto, selected) {
  const [x, y] = anchor;
  const bounds = {left: 10, right: width - 10, top: height > 205 ? 57 : 12, bottom: height - (height > 205 ? 54 : 12)};
  const w = Math.min(showPhoto ? 166 : 112, Math.max(76, width * .47));
  const h = 32;
  const panel = width > 248 && height > 200 ? [{x: width - 97, y: 44, w: 97, h: 102}] : [];
  const offsets = [[19, -16], [-w - 19, -16], [19, -51], [-w - 19, -51], [19, 21], [-w - 19, 21],
                   [-w / 2, -48], [-w / 2, 19], [19, -84], [-w - 19, 56]];
  for (const [dx, dy] of offsets) {
    const rect = {x: clamp(x + dx, bounds.left, bounds.right - w),
                  y: clamp(y + dy, bounds.top, bounds.bottom - h), w, h};
    if (x > rect.x - 7 && x < rect.x + w + 7 && y > rect.y - 7 && y < rect.y + h + 7) continue;
    if ([...used, ...panel].every(other => !intersect(rect, other, 5))) return rect;
  }
  // Keep the explicit selection reachable in very crowded or narrow viewports.
  if (!selected) return null;
  return {x: bounds.left, y: bounds.bottom - h, w, h};
}

export function layoutAnnotations(markers, width, height, {selectedId, selectedPhoto, onPhoto} = {}) {
  if (width < 106 || height < 88) return [];
  const priority = marker => (marker.item.id === selectedId ? -40 : 0)
    + (marker.item.evidence.photoIds.includes(selectedPhoto) ? -12 : 0) + KINDS.indexOf(marker.item.kind);
  const backgrounds = [];
  const placements = [];
  const ordered = markers.filter(marker => marker.state === 'onscreen').sort((left, right) =>
    priority(left) - priority(right) || left.anchor[2] - right.anchor[2] || left.item.id.localeCompare(right.item.id));
  for (const marker of ordered) {
    const selected = marker.item.id === selectedId;
    const showPhoto = selected && typeof onPhoto === 'function' && width >= 200;
    const rect = placeLabel(marker.anchor, width, height, backgrounds, showPhoto, selected);
    if (!rect) continue;
    const [x, y] = marker.anchor;
    const endpoint = [clamp(x, rect.x, rect.x + rect.w), clamp(y, rect.y, rect.y + rect.h)];
    const [dx, dy] = [endpoint[0] - x, endpoint[1] - y];
    backgrounds.push(rect);
    placements.push({...marker, rect, selected, showPhoto,
                     length: Math.hypot(dx, dy), angle: Math.atan2(dy, dx)});
  }
  return placements;
}

function setPosition(element, x, y) {
  element.style.transform = `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px)`;
}

export function mountAnnotations(stage, {onSelect, onPhoto} = {}) {
  const document = stage.ownerDocument;
  const create = (tag, className) => {
    const element = document.createElement(tag);
    element.className = className;
    return element;
  };
  const overlay = create('div', 'scene-annotations');
  overlay.setAttribute('role', 'group');
  overlay.setAttribute('aria-label', '场景证据标注');
  overlay.hidden = true;
  stage.append(overlay);
  const nodes = new Map();
  let inspectedPhoto;

  function addLabel(item) {
    const element = create('div', 'scene-annotation');
    const line = create('span', 'scene-annotation-line');
    const pin = create('span', 'scene-annotation-pin');
    line.setAttribute('aria-hidden', 'true');
    pin.setAttribute('aria-hidden', 'true');
    const label = create('div', 'scene-annotation-label');
    const select = create('button', 'scene-annotation-pick');
    select.type = 'button';
    select.addEventListener('click', () => onSelect?.(item.id));
    const photo = create('button', 'scene-annotation-photo');
    photo.type = 'button';
    photo.textContent = '照片';
    const node = {element, pin, line, label, select, photo, item};
    photo.addEventListener('click', () => {
      const ids = node.item.evidence.photoIds;
      onPhoto?.(ids.includes(inspectedPhoto) ? inspectedPhoto : ids[0], item.id);
    });
    label.append(select, photo);
    element.append(line, pin, label);
    overlay.append(element);
    nodes.set(item.id, node);
    return node;
  }

  function paint(placement, left, top) {
    const {item, anchor, rect, selected, showPhoto, length, angle, pixelRadius} = placement;
    const node = nodes.get(item.id) ?? addLabel(item);
    node.item = item;
    node.element.hidden = false;
    if (node.element.dataset.method !== item.evidence.method) node.element.dataset.method = item.evidence.method;
    if (node.selected !== selected) {
      node.selected = selected;
      node.element.classList.toggle('is-selected', selected);
      node.select.setAttribute('aria-pressed', String(selected));
    }
    if (node.select.textContent !== item.label) {
      node.select.textContent = item.label;
      node.select.title = item.label;
      node.photo.setAttribute('aria-label', `查看${item.label}的来源照片`);
    }
    if (node.photo.hidden !== !showPhoto) node.photo.hidden = !showPhoto;
    node.pin.style.setProperty('--feature-diameter', `${clamp(2 * pixelRadius, 9, 24).toFixed(1)}px`);
    setPosition(node.pin, left + anchor[0], top + anchor[1]);
    node.line.style.width = `${length.toFixed(2)}px`;
    node.line.style.transform = `translate(${(left + anchor[0]).toFixed(2)}px, ${(top + anchor[1]).toFixed(2)}px) rotate(${angle.toFixed(4)}rad)`;
    node.label.style.width = `${rect.w.toFixed(2)}px`;
    setPosition(node.label, left + rect.x, top + rect.y);
  }

  return {
    render({orbit, viewport, alignment, annotations, visible, selectedId, selectedPhoto, coordinateFrame}) {
      const frame = alignment?.coordinateFrame ?? (alignment?.preview ? undefined : coordinateFrame ?? 'final');
      const items = visible && orbit && viewport && alignment ? annotationItems(annotations, frame) : [];
      inspectedPhoto = selectedPhoto;
      if (!items.length) {
        overlay.hidden = true;
        for (const node of nodes.values()) node.element.remove();
        nodes.clear();
        return new Map();
      }
      overlay.hidden = false;
      const reference = overlay.getBoundingClientRect();
      const {width, height, left, top} = viewport.getBoundingClientRect();
      const markers = projectAnnotations(items, orbit, width, height, alignment.points, alignment.cameras);
      const placements = layoutAnnotations(markers, width, height, {selectedId, selectedPhoto, onPhoto});
      const present = new Set(placements.map(placement => placement.item.id));
      const retained = new Set(items.map(item => item.id));
      for (const [id, node] of nodes) {
        if (!retained.has(id)) { node.element.remove(); nodes.delete(id); }
        else if (!present.has(id)) node.element.hidden = true;
      }
      for (const placement of placements) paint(placement, left - reference.left, top - reference.top);
      overlay.hidden = !placements.length;
      return new Map(markers.map(marker => [marker.item.id, marker.state]));
    },
    destroy() { overlay.remove(); nodes.clear(); },
  };
}
