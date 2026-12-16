import {clamp, cross, dot, magnitude, sub, unit, vector} from './view-geometry.mjs';

const DEGREES = 180 / Math.PI;
const SUPPORT_CONE = 25;
const DWELL_MS = 680;
const EVENT_SPACING_MS = 1600;

export function angleBetween(first, second) {
  return Math.acos(clamp(dot(first, second), -1, 1)) * DEGREES;
}

export function classifyNavigation(previous, current) {
  if (!previous || previous.revisionId !== current.revisionId) return current.annotationId ? 'selection' : 'orbit';
  if (previous.annotationId !== current.annotationId) return 'selection';
  if (previous.comparison?.referenceStep !== current.comparison?.referenceStep ||
      previous.comparison?.currentStep !== current.comparison?.currentStep) return 'selection';
  const referenceDistance = Math.max(previous.zoom, current.zoom, 1e-8);
  const actions = [];
  if (angleBetween(previous.direction, current.direction) >= 9) actions.push('orbit');
  if (magnitude(sub(previous.target, current.target)) >= referenceDistance * .04) actions.push('pan');
  if (Math.abs(previous.zoom - current.zoom) >= referenceDistance * .08) actions.push('zoom');
  return actions.length > 1 ? 'mixed' : actions[0];
}

export function analyzeView(alignment, orientation, eye, fallbackCenter) {
  const center = alignment?.summary?.angularCoverage?.center ?? fallbackCenter;
  if (!vector(center) || !vector(eye) || !vector(orientation?.up) || !vector(orientation?.front)) return null;
  const offset = sub(eye, center);
  if (magnitude(offset) <= 1e-8) return null;
  const direction = unit(offset);
  const height = clamp(dot(direction, orientation.up), -1, 1);
  const right = cross(orientation.up, orientation.front);
  const azimuth = (Math.atan2(dot(direction, right), dot(direction, orientation.front)) * DEGREES + 360) % 360;
  const elevation = Math.asin(height) * DEGREES;
  const ranked = (alignment.cameras ?? []).flatMap(camera => {
    if (!vector(camera.position)) return [];
    const arm = sub(camera.position, center);
    if (magnitude(arm) <= 1e-8) return [];
    const ray = unit(arm);
    // Measures viewpoint proximity to cameras that looked toward the measured centre.
    // It does not establish visibility or completeness of any individual surface.
    if (vector(camera.forward) && dot(unit(camera.forward), ray) > -.25) return [];
    return [{id: camera.id, angle: angleBetween(direction, ray), azimuth: (Math.atan2(dot(ray, right), dot(ray, orientation.front)) * DEGREES + 360) % 360}];
  }).sort((a, b) => a.angle - b.angle || a.id.localeCompare(b.id));
  const closest = ranked[0]?.angle ?? null;
  const supporting = ranked.filter(camera => camera.angle <= SUPPORT_CONE).length;
  const status = closest === null ? 'unavailable' : supporting >= 2 ? 'supported' : closest <= 45 ? 'limited' : 'gap';
  return {direction, azimuth, elevation, closest, supporting, status, ranked, nearby: ranked.slice(0, 3)};
}

const labels = {
  supported: '多个相邻拍摄角度', limited: '邻近视角稀少', gap: '当前方向缺少邻近视角', unavailable: '当前无法测量',
};
const degreeText = value => Number.isFinite(value) ? `${Math.round(value)}°` : '—';

export function mountViewpoint({hud, diagram, photos, onExplore, onNearby}) {
  let latest, raster = 0, dwell, packet, sent, cooldown = 0, previousPhotos = '', previousMarkers = '';
  const azimuth = hud.querySelector('[data-angle="azimuth"]');
  const elevation = hud.querySelector('[data-angle="elevation"]');
  const phrase = hud.querySelector('[data-view-support]');
  const arrow = diagram.querySelector('.viewpoint-bearing');
  const coverage = diagram.querySelector('[data-coverage-phrase]');
  const markers = diagram.querySelector('.viewpoint-markers');

  function draw() {
    raster = 0;
    const view = latest?.view;
    hud.hidden = !view;
    diagram.hidden = !view;
    if (!view) {
      if (previousPhotos) {
        onNearby(new Set());
        photos([]);
      }
      previousPhotos = previousMarkers = '';
      return;
    }
    hud.dataset.support = view.status;
    diagram.dataset.support = view.status;
    azimuth.textContent = degreeText(Math.round(view.azimuth) % 360);
    elevation.textContent = degreeText(view.elevation);
    phrase.textContent = labels[view.status];
    hud.style.setProperty('--view-bearing', `${view.azimuth}deg`);
    arrow.style.setProperty('--bearing', `${view.azimuth}deg`);
    coverage.textContent = `${labels[view.status]} · ${SUPPORT_CONE}° 内 ${view.supporting} 台 · 最近 ${degreeText(view.closest)}`;
    const idList = view.nearby.map(camera => camera.id);
    const current = `${latest.revisionId}/${idList.join('/')}`;
    const emphasized = new Set(idList);
    const markerKey = view.ranked.map(camera => `${camera.id}:${Math.round(camera.azimuth)}`).sort().join('/');
    if (current !== previousPhotos || markerKey !== previousMarkers) {
      previousMarkers = markerKey;
      markers.replaceChildren(...view.ranked.map(camera => {
        const marker = document.createElement('i');
        marker.style.setProperty('--bearing', `${camera.azimuth}deg`);
        if (emphasized.has(camera.id)) marker.className = 'is-near';
        return marker;
      }));
    }
    if (current !== previousPhotos) {
      previousPhotos = current;
      onNearby(emphasized);
      photos(idList);
    }
  }

  function submitIfStill() {
    dwell = undefined;
    if (!latest?.eligible || document.hidden || !packet || packet.revisionId !== latest.revisionId) return;
    const wait = cooldown - performance.now();
    if (wait > 0) {
      dwell = setTimeout(submitIfStill, wait);
      return;
    }
    const {view, revisionId, annotationId, zoom, target, kind, comparison} = packet;
    sent = {...packet, direction: view.direction};
    packet = undefined;
    cooldown = performance.now() + EVENT_SPACING_MS;
    onExplore({revisionId, azimuth: view.azimuth, elevation: view.elevation,
      direction: view.direction, cameraIds: view.nearby.map(camera => camera.id),
      navigation: {kind, zoom, target},
      ...(comparison ? {comparison} : {}),
      ...(annotationId ? {annotationId} : {})});
  }

  function update(view, revisionId, eligible, annotationId, navigation) {
    const prior = latest;
    const changed = revisionId !== prior?.revisionId || Boolean(view) !== Boolean(prior?.view)
      || (view && Math.round(view.azimuth * 2) !== Math.round(prior.view.azimuth * 2))
      || (view && Math.round(view.elevation * 2) !== Math.round(prior.view.elevation * 2))
      || (view && view.closest !== prior.view.closest) || eligible !== prior?.eligible || annotationId !== prior?.annotationId;
    latest = view ? {view, revisionId, eligible, annotationId} : undefined;
    if (changed && !raster) raster = requestAnimationFrame(draw);
    if (!eligible || !view || document.hidden) {
      packet = undefined;
      clearTimeout(dwell);
      dwell = undefined;
      return;
    }
    if (!navigation || !vector(navigation.target) || !Number.isFinite(navigation.zoom)) return;
    const candidate = {view, revisionId, annotationId, direction: view.direction, zoom: navigation.zoom, target: navigation.target,
      comparison: navigation.comparison};
    const kind = classifyNavigation(sent, candidate);
    if (!kind) {
      packet = undefined;
      return;
    }
    packet = {...candidate, kind};
    if (!dwell) dwell = setTimeout(submitIfStill, DWELL_MS);
  }

  document.addEventListener('visibilitychange', () => {
    clearTimeout(dwell);
    dwell = undefined;
    if (document.hidden) packet = undefined;
  });

  return {update, support: () => latest?.view};
}
