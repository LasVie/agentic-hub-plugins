import { Orbit, drawAlignment, pickCamera } from './orbit.mjs';
import { mountWorkspace } from './workspace.mjs';
import { durationText, mountTimeline } from './timeline.mjs';
import { createIntro } from './intro.mjs';
import { mountCapture } from './capture.mjs';
import { mountViewCube } from './view-cube.mjs';
import { drawGaussianCentres } from './gaussian-centres.mjs';
import { mountTelemetry } from './telemetry.mjs';
import { mountAIActivity } from './ai-activity.mjs';
import { analyzeView, mountViewpoint } from './viewpoint.mjs';
import { mountKnowledge } from './object-knowledge.mjs';
import { annotationItems, mountAnnotations } from './annotations.mjs';
import { mountCheckpointCompare } from './checkpoint-compare.mjs';
import { mountViewportInspector } from './viewport-inspector.mjs';
import { mountLiveInstruments } from './live-instruments.mjs';
import { mountSceneContext } from './scene-context.mjs';

const element = id => document.getElementById(id);
const workspace = element('workspace');
const layout = mountWorkspace(workspace);
const stage = element('stage');
const telemetry = mountTelemetry(element('telemetry-panel'));
const instruments = mountLiveInstruments(element('live-instruments'));
const aiActivity = mountAIActivity(element('assistant-panel'), {openTarget, toggle: updateFeedPreference, setIntervalSeconds: updateCommentaryInterval});
const pointCanvas = element('point-canvas');
const splatCanvas = element('splat-canvas');
const input = element('photos-input');
const dialog = element('photo-dialog');
const riskDialog = element('risk-dialog');
let comparisonContext;
const comparison = mountCheckpointCompare(stage, {
  makeRenderer: async canvas => (await import('./gaussian-renderer.mjs')).createGaussianRenderer(canvas),
  url: apiUrl, notify: toast, onContext: value => {
    comparisonContext = value;
    manuallyExplored = true;
    updateViewpoint(orbit);
  },
});
let introPlaying = false;
let introOverlay = false;
let introReveal;
let introOpener;
const introDialog = element('cinematic-opening');
const introSkip = element('skip-opening');
const introMotion = matchMedia('(prefers-reduced-motion: reduce)');
const motionPreference = 'gaussian-studio:reduce-motion';
let reduceMotion = false;
try { reduceMotion = localStorage.getItem(motionPreference) === '1'; } catch { /* Optional browser preference. */ }
const motionReduced = () => reduceMotion || introMotion.matches;
const intro = createIntro(element('intro-art'), playing => {
  const wasPlaying = introPlaying;
  introPlaying = playing;
  if (!playing && introOverlay && wasPlaying) endIntroOverlay();
}, {fullSurface: true});
const welcomeArt = createIntro(element('welcome-art'), () => {});
const introSessionKey = 'gaussian-studio:cinematic-seen';
const viewButtons = Array.from(document.querySelectorAll('[data-view]'));
const phaseNames = {aligning: '正在对齐照片', checkpoint: '检查相机覆盖', training: '正在优化三维高斯', complete: '重建完成', cancelled: '运行已停止', error: '重建未完成'};
const phaseOrder = ['photos', 'aligning', 'checkpoint', 'training', 'complete'];
const photoStatus = {registered: '已配准', unregistered: '未配准', rejected: '照片不可用'};
const actionNames = {continue: '可继续优化', review_photos: '复核来源照片', capture_more: '补充拍摄', recheck_alignment: '重新检查对齐'};
const metricLabels = {'metric-total': '照片总数', 'metric-registered': '已配准相机', 'metric-points': '稀疏特征点', 'metric-components': '解算组件', 'metric-mean-reprojection': '平均重投影误差'};
const isWorking = run => Boolean(run && (run.stage === 'aligning' || run.stage === 'training' || run.advice?.state === 'running'));
const nfmt = new Intl.NumberFormat('zh-CN', {maximumFractionDigits: 3});
const timeFormat = new Intl.DateTimeFormat('zh-CN', {month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'});
const number = value => Number.isFinite(value) ? nfmt.format(value) : '—';

let project;
let revision;
let localBusy = false;
let view = 'result';
let selectedEntry = null;
let frameOverride;
let frameRequest = 0;
let frameStatus;
let frameLoading = false;
let overlay = false;
let orientationKey;
let confirmedOperation;
let selectedBins = [];
let selectedPhoto;
let selectedFinding;
let fittedRun;
let renderer;
let rendererImport;
let desiredSnapshot;
let visibleSnapshot;
let failedSnapshot;
let pendingSnapshot;
let renderStatus;
let pollTimer;
let statusError;
let toastTimer;
let photoSignature;
let evidenceSignature;
let revisionSignature;
let photoToolsSignature;
let cameraTransition;
let alignmentIdentity;
let centreTransition;
let centreSample;
let sceneFrame;
let sceneRaf = 0;
let alignmentCache;
let firstRender = true;
let checkpointShown;
let manuallyExplored = false;
let nearbyPhotos = new Set();
let featurePhotos = new Set();
let featuresVisible = true;
let narrativeFeature;
let featureScope;
let featureSignature;
let markerStates = new Map();
let motionTimer;
let previousViewFrame;
let connectionFrame = 0;
let lastConnectionUpdate = 0;
let isolation;
const returnToScene = document.createElement('button');
returnToScene.className = 'quiet isolation-reset';
returnToScene.type = 'button';
returnToScene.textContent = '恢复全部高斯';
returnToScene.hidden = true;
returnToScene.addEventListener('click', () => setIsolation(null));
stage.append(returnToScene);
let confirmedSelection = Promise.resolve();
const annotationsLayer = mountAnnotations(stage, {
  onSelect: id => selectFeature(id, {inspect: true}),
  onPhoto: (photoId, id) => {
    selectFeature(id);
    const photo = photoById(photoId);
    if (photo) openPhoto(photo);
  },
});
const inspector = mountViewportInspector(stage, {
  lookupPhoto: photoById,
  onSelect: id => selectFeature(id, {reveal: false}),
  onMatch: (photoId, feature) => focusFeature(photoId, feature),
  onOpenPhoto: id => openTarget({kind: 'photo', id}),
  onClean: clean => {
    stage.classList.toggle('scene-clean', clean);
    if (clean) { inspector.hide(); comparison.close(); setIsolation(null); }
    updateViewport();
  },
  onInspect: body => post('/api/inspect-region', body),
  onIsolate: setIsolation,
});
let inspectorSummary;
let inspectorStep;
const knowledge = mountKnowledge({openTarget, previewPose, acceptPose, ask: askObject, readConversation});
const sceneContext = mountSceneContext(stage, {
  openTarget, inspect: id => selectFeature(id, {inspect: true, reveal: false}),
  pointToPhoto: moveToPhoto,
});
const viewpoint = mountViewpoint({
  hud: element('viewpoint-hud'), diagram: element('viewpoint-diagram'), photos: fillNearbyPhotos,
  onExplore: payload => {
    void confirmedSelection.then(() => {
      if (revision || activeRun()?.id !== payload.revisionId ||
          payload.annotationId && payload.annotationId !== narrativeFeature) return;
      if (payload.annotationId && markerStates.get(payload.annotationId) !== 'onscreen') delete payload.annotationId;
      return post('/api/exploration/view', payload).then(refresh);
    }).catch(() => {});
  },
  onNearby: ids => {
    nearbyPhotos = ids;
    for (const item of element('photo-strip').querySelectorAll('[data-photo-id]')) {
      item.classList.toggle('is-view-nearby', ids.has(item.dataset.photoId));
    }
  },
});

function apiUrl(path) {
  if (typeof path !== 'string' || !/^\/api\/[a-z0-9/_-]+(?:\?download=1)?$/.test(path)) {
    throw new Error('工作区返回了无法识别的资源路径。');
  }
  return path;
}

async function request(path, options) {
  let response;
  try { response = await fetch(path, {cache: 'no-store', ...options}); }
  catch { throw new Error('本机工作区暂时无法连接。'); }
  const value = await response.json().catch(() => null);
  if (!response.ok || value === null) throw new Error(value?.error || '本机工作区暂时无法响应。');
  return value;
}

function post(path, data = {}) {
  return request(path, {method: 'POST', headers: {'X-Studio-Request': '1', 'Content-Type': 'application/json'}, body: JSON.stringify(data)});
}

function readConversation(revisionId, before, limit) {
  const query = new URLSearchParams({limit: String(limit)});
  if (revisionId) query.set('revisionId', revisionId);
  if (Number.isSafeInteger(before)) query.set('before', String(before));
  return request(`/api/assistant/history?${query}`);
}

function message(id, value) {
  const node = element(id);
  if (node.textContent !== value) node.textContent = value;
}

function pressed(node, yes) {
  node.setAttribute('aria-pressed', String(yes));
}

function button(text, className = 'quiet') {
  const node = document.createElement('button');
  node.type = 'button';
  node.className = className;
  node.textContent = text;
  return node;
}

function toast(text) {
  const node = element('toast');
  message('toast', text);
  node.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => { node.hidden = true; }, 5200);
}

function activeRun() {
  return revision ?? project?.run;
}

function shownAlignment() {
  if (frameStatus && selectedEntry?.startsWith('alignment-')) return undefined;
  return frameOverride?.alignment ?? activeRun()?.alignment;
}

function activeSnapshot() {
  if (selectedEntry?.startsWith('alignment-')) return undefined;
  const snapshots = activeRun()?.snapshots ?? [];
  return snapshots.find(item => `snapshot-${item.step}` === selectedEntry) ?? snapshots.at(-1);
}

function rotationChanged(orbit) {
  renderer?.position(orbit);
  comparison.follow(orbit);
  updateViewCube(orbit);
  renderFeatureProjection(orbit);
  updateViewpoint(orbit);
  const now = performance.now();
  if (view === 'gaussian' && !pointCanvas.hidden && centreSample) {
    const mix = centreTransition && !motionReduced() ? Math.min(1, (now - centreTransition.started) / 390) : 1;
    drawGaussianCentres(pointCanvas, orbit, centreSample, centreTransition?.previous, mix * (2 - mix));
    if (mix === 1) centreTransition = undefined;
  } else {
    const overScene = !splatCanvas.hidden && overlay;
    const mode = view === 'result' && splatCanvas.hidden ? 'alignment' : view;
    const options = overScene ? {showPoints: false, showCameras: true, showCoverage: false} : {};
    if (!motionReduced() && cameraTransition?.end > now) options.highlightedCameras = cameraTransition.ids;
    else if (view === 'coverage') options.highlightedCameras = nearbyPhotos;
    if (mode === 'alignment' && !motionReduced() && cameraTransition?.previousPoints) {
      options.previousPoints = cameraTransition.previousPoints;
      options.pointsMix = Math.min(1, (now - cameraTransition.started) / 360);
    }
    options.showConnections = !overScene && ['alignment','coverage'].includes(mode);
    drawAlignment(pointCanvas, orbit, shownAlignment(), mode, selectedBins, selectedPhoto, options);
  }
}

function animateScene() {
  if (sceneRaf || motionReduced()) return;
  const draw = now => {
    sceneRaf = 0;
    rotationChanged(orbit);
    if (!pointCanvas.hidden && (view === 'gaussian' && centreTransition || cameraTransition?.end > now)) {
      sceneRaf = requestAnimationFrame(draw);
    }
  };
  sceneRaf = requestAnimationFrame(draw);
}

function trackCameraChanges(run, alignment) {
  if (!run || !alignment || alignmentIdentity?.alignment === alignment) return;
  const key = `${run.id}:${alignment.coordinateFrame ?? 'final'}`;
  const current = new Set((alignment.cameras ?? []).map(camera => camera.id));
  if (alignmentIdentity?.key === key && !motionReduced()) {
    const added = new Set([...current].filter(id => !alignmentIdentity.ids.has(id)));
    const previousPoints = alignmentIdentity.alignment.points;
    if (added.size || previousPoints?.length !== alignment.points?.length) {
      const started = performance.now();
      cameraTransition = {ids: added, previousPoints, started, end: started + (added.size ? 690 : 360)};
      animateScene();
    }
  } else cameraTransition = undefined;
  alignmentIdentity = {alignment, key, ids: current};
}

function pickPhoto(canvas, event) {
  if (view === 'gaussian' || view === 'result' && !overlay && !splatCanvas.hidden) return;
  const camera = pickCamera(canvas, orbit, shownAlignment(), event.clientX, event.clientY);
  if (!camera) return;
  const source = project?.photos?.find(item => item.id === camera.id);
  openPhoto(source ?? {id: camera.id, name: '本次配准的来源照片', url: `/api/photo/${camera.id}`});
  fillPhotos();
  rotationChanged(orbit);
}

const updateViewCube = mountViewCube(element('view-cube'), name => {
  manuallyExplored = true;
  orbit.setViewPreset(name, {animate: !motionReduced()});
  element('scene-view').value = name;
});
const orbit = new Orbit([pointCanvas, splatCanvas], rotationChanged, pickPhoto);
for (const canvas of [pointCanvas, splatCanvas]) {
  canvas.addEventListener('pointermove', event => { if (event.buttons) markExplored(); });
  canvas.addEventListener('wheel', markExplored, {passive: true});
  canvas.addEventListener('keydown', markExplored);
}

function markExplored() {
  manuallyExplored = true;
  element('scene-view').value = '';
}

function canonicalPose(run, alignment = shownAlignment()) {
  return alignment?.canonicalPose ?? (!alignment?.preview ? run?.canonicalPose : undefined);
}

function effectiveOrientation(run, alignment) {
  const matches = !alignment?.preview || (alignment.coordinateFrame && alignment.coordinateFrame === run?.alignment?.coordinateFrame);
  return (matches ? run?.orientation : null) ?? canonicalPose(run, alignment)?.orientation ?? null;
}

function fitRun(run) {
  const alignment = shownAlignment();
  if (!alignment) return;
  const frameKey = `${run.id}:${alignment.coordinateFrame ?? 'final'}`;
  const pose = canonicalPose(run, alignment);
  const existing = effectiveOrientation(run, alignment);
  const storedOrientation = JSON.stringify([existing, pose?.state]);
  if (fittedRun === frameKey) {
    if (orientationKey !== storedOrientation) {
      orientationKey = storedOrientation;
      orbit.setOrientation(existing);
      if (pose?.state === 'ready' && !manuallyExplored) orbit.reset();
    }
    return;
  }
  if (!fittedRun?.startsWith(`${run.id}:`)) manuallyExplored = false;
  fittedRun = frameKey;
  orientationKey = storedOrientation;
  const coverage = alignment.summary?.angularCoverage;
  const points = alignment.points ?? [];
  const center = coverage?.center ?? [0, 0, 0];
  const distances = points.map(point => Math.hypot(...center.map((value, axis) => point[axis] - value))).sort((a, b) => a - b);
  const spread = distances[Math.floor(Math.max(0, distances.length - 1) * .87)];
  const size = Math.max(.001, spread || coverage?.radius || 1);
  const cameras = alignment.cameras ?? [];
  const dot = (a, b) => a.reduce((sum, value, i) => sum + value * b[i], 0);
  const planeNormal = coverage?.available ? coverage.basis?.[2] : undefined;
  const upSign = Math.sign(cameras.reduce((sum, camera) => sum + (planeNormal && camera.up ? dot(planeNormal, camera.up) : 0), 0)) || 1;
  const targetScore = camera => {
    const toward = center.map((value, i) => value - camera.position[i]);
    const distance = Math.hypot(...toward) || 1;
    const alignment = Math.max(0, dot(toward, camera.forward) / distance);
    const elevation = planeNormal ? Math.abs(dot(toward, planeNormal) / distance) : 0;
    const upright = planeNormal && camera.up ? Math.max(.12, upSign * dot(camera.up, planeNormal)) : 1;
    return alignment ** 3 * (1 - .75 * elevation) * upright * (camera.observations ?? 1);
  };
  const camera = cameras.find(item => item.id === pose?.cameraId)
    ?? cameras.reduce((best, item) => !best || targetScore(item) > targetScore(best) ? item : best, undefined);
  orbit.fit(center, size, camera, coverage?.basis, existing);
}

async function loadSnapshot(path) {
  if (!path || path === visibleSnapshot || path === failedSnapshot || path === pendingSnapshot?.path) return;
  const ticket = {path};
  pendingSnapshot = ticket;
  renderStatus = '正在载入真实高斯快照…';
  updateViewport();
  try {
    rendererImport ??= import('./gaussian-renderer.mjs').then(module => module.createGaussianRenderer(splatCanvas));
    renderer ??= await rendererImport;
    const wantsSnapshot = () => desiredSnapshot === path && pendingSnapshot === ticket;
    if (!wantsSnapshot()) return;
    const prior = centreSample;
    const loaded = await renderer.load(path, wantsSnapshot);
    if (!loaded || !wantsSnapshot()) return;
    const current = renderer.centres();
    const frameKey = activeRun()?.id;
    centreTransition = current && prior && frameKey === sceneFrame && !motionReduced()
      ? {previous: prior, started: performance.now()} : undefined;
    centreSample = current;
    sceneFrame = frameKey;
    visibleSnapshot = path;
    failedSnapshot = undefined;
    renderStatus = undefined;
    updateViewport();
    renderer.position(orbit);
    if (!motionReduced()) {
      animateScene();
      stage.classList.remove('checkpoint-arrived');
      requestAnimationFrame(() => stage.classList.add('checkpoint-arrived'));
    }
  } catch (error) {
    if (desiredSnapshot !== path || pendingSnapshot !== ticket) return;
    failedSnapshot = path;
    renderStatus = error.message === 'webgl2' ? '此浏览器无法启动 WebGL 2。仍可检查稀疏点云或导出 PLY。' : '无法显示此高斯快照。仍可检查实测点云或导出 PLY。';
    updateViewport();
  } finally {
    if (pendingSnapshot === ticket) pendingSnapshot = undefined;
  }
}

function changeView(next) {
  if ((next === 'result' || next === 'gaussian') && selectedEntry?.startsWith('alignment-')) {
    clearFrame();
    selectedEntry = null;
  }
  view = next;
  updateViewport();
}

function updateViewport() {
  const run = activeRun();
  const alignment = shownAlignment();
  trackCameraChanges(run, alignment);
  const snapshot = activeSnapshot();
  const photoCount = project?.photos?.length ?? 0;
  workspace.classList.toggle('quiet-motion', motionReduced());
  stage.dataset.motionPhase = run?.stage === 'aligning' ? 'aligning' : run?.stage === 'training' ? 'training' : 'idle';
  stage.classList.toggle('is-ai-checking', run?.aiFeed?.state === 'running' || run?.advice?.state === 'running');
  const welcome = element('welcome');
  element('intro-launch').hidden = !run && !photoCount;
  const resultPath = snapshot ? apiUrl(snapshot.url) : undefined;
  const hasAnyGaussians = Boolean(run?.snapshots?.length);
  if (!alignment && !frameStatus && ['alignment','coverage'].includes(view)) view = 'result';
  if (!hasAnyGaussians && view === 'gaussian') view = 'result';
  desiredSnapshot = ['result','gaussian'].includes(view) ? resultPath : undefined;
  for (const node of viewButtons) {
    const value = node.dataset.view;
    node.disabled = value === 'gaussian' ? !hasAnyGaussians : value !== 'result' && !alignment;
    pressed(node, value === view);
  }
  const visible = visibleSnapshot ? run?.snapshots?.find(item => item.url === visibleSnapshot) : undefined;
  inspectorStep = visible?.step;
  const usingSplat = view === 'result' && Boolean(visible);
  if (isolation && (!usingSplat || desiredSnapshot !== isolation.url)) clearIsolation();
  const usingCentres = view === 'gaussian' && Boolean(visible && centreSample);
  const usingAlignment = !['gaussian'].includes(view) && Boolean(alignment) && !usingSplat;
  const drawing = usingSplat || usingCentres || usingAlignment;
  splatCanvas.hidden = !usingSplat;
  const hasOverlay = Boolean(usingSplat && overlay && alignment);
  pointCanvas.hidden = !usingAlignment && !hasOverlay && !usingCentres;
  pointCanvas.classList.toggle('is-overlay', hasOverlay);
  pointCanvas.tabIndex = hasOverlay ? -1 : 0;
  element('overlay-switch').hidden = !usingSplat || !alignment;
  element('scene-view').hidden = !drawing;
  element('view-cube').hidden = !drawing;
  element('stage-nav').hidden = !drawing;
  element('viewport-legend').hidden = !(view === 'coverage' && usingAlignment) && !hasOverlay;
  renderer?.visible(usingSplat);
  comparison.update({id: run?.id, history: run?.snapshots, snapshot: visible,
    visible: usingSplat && !isolation && !stage.classList.contains('scene-clean'), orbit});
  welcome.hidden = Boolean(drawing || run);
  element('replay-intro').hidden = welcome.hidden;
  const aids = drawing || !welcome.hidden;
  element('capture-tools').hidden = !aids && element('recording-status').hidden;
  element('panel-capture-png').disabled = !aids;
  stage.classList.toggle('has-model', usingSplat || usingCentres);
  element('viewport-actions').hidden = !drawing;
  element('save-front').disabled = !run || localBusy || Boolean(alignment?.preview || frameOverride);
  element('clear-orientation').hidden = !run?.orientation;
  element('clear-orientation').disabled = localBusy || Boolean(frameOverride);
  const aligning = run?.stage === 'aligning';
  element('capture-status').hidden = !aligning;
  if (aligning) {
    const features = run.featureStats;
    const native = Number.isFinite(features?.verifiedPairs) ? ` · ${number(features.verifiedPairs)} 对通过几何验证` : '';
    message('capture-status-text', alignment?.preview ? `配准进行中 · ${number(alignment.summary?.registered)} / ${number(alignment.summary?.total)} 张` : `${run.message || '正在计算照片共同特征与对应关系'}${native}`);
  }
  const waiting = desiredSnapshot && visibleSnapshot !== desiredSnapshot ? renderStatus : undefined;
  const emptyCentres = view === 'gaussian' && !usingCentres && visibleSnapshot === desiredSnapshot ? '此快照暂时没有可显示的高斯点位。' : '';
  const notice = frameStatus || waiting || emptyCentres || (!drawing && run && !aligning ? run.message : '');
  element('stage-notice').hidden = !notice;
  if (notice) message('stage-notice', notice);
  const caption = usingSplat ? `${number(visible.step)} 步 · ${number(visible.count)} 个高斯 · PLY` : usingCentres ?
    `${number(visible.step)} 步 · 高斯点位 ${number(centreSample.sampled)} / ${number(centreSample.count)}` : usingAlignment ?
    (view === 'coverage' ? '实测相机覆盖' : `${alignment.preview ? '对齐中间结果' : '稀疏特征点'} · ${number(alignment.points?.length)} 个采样点`) :
    photoCount ? `已导入 ${number(photoCount)} 张来源照片` : '等待照片';
  message('viewport-caption', caption);
  updateRenderMetrics();
  rotationChanged(orbit);
  if (desiredSnapshot) void loadSnapshot(desiredSnapshot);
  if (!welcome.hidden) welcomeArt.render();
}

function fillEvidence(run) {
  const alignment = shownAlignment();
  const coverage = alignment?.summary?.angularCoverage;
  const signature = JSON.stringify([run?.id, alignment?.summary, run?.stage, run?.findings, run?.advice, run?.inputsChanged, run?.comparison, selectedBins, selectedFinding, project?.previous, project?.ai, Boolean(revision), localBusy]);
  if (signature === evidenceSignature) return;
  evidenceSignature = signature;
  element('evidence-intro').hidden = Boolean(alignment);
  const measured = element('measured');
  measured.hidden = !alignment;
  const comparison = run?.comparison;
  element('recapture-comparison').hidden = !comparison;
  if (comparison) {
    const removed = comparison.removed ? ` · 移出 ${number(comparison.removed)} 张` : '';
    message('comparison-text', `补拍 ${number(comparison.added)} 张，${number(comparison.registeredAdded)} 张完成配准${removed}。相机数 ${number(comparison.registeredBefore)} → ${number(comparison.registeredAfter)}。`);
  }
  const coveragePanel = element('coverage-panel');
  coveragePanel.hidden = !alignment;
  const bars = element('coverage-bars');
  bars.replaceChildren();
  const findings = run?.findings ?? [];
  element('findings').hidden = !findings.length;
  const list = element('finding-list');
  list.replaceChildren();
  if (alignment) {
    const summary = alignment.summary;
    const stats = [
      ['已配准相机', `${number(summary.registered)} / ${number(summary.total)}`],
      ['稀疏特征点', number(summary.points)],
      ['重投影误差', Number.isFinite(summary.meanReprojectionError) ? `${number(summary.meanReprojectionError)} px` : '—'],
      ['解算组件', number(summary.components)],
    ];
    fillMeasures(measured, stats);
    if (coverage?.available) {
      for (let bin = 0; bin < coverage.binCount; bin += 1) {
        const observed = coverage.occupied.includes(bin);
        const control = button(String(bin + 1), observed ? 'observed' : '');
        const start = Math.round(360 * bin / coverage.binCount);
        const end = Math.round(360 * (bin + 1) / coverage.binCount);
        control.title = `${start}°–${end}°，${observed ? '存在已配准相机' : '缺少已配准相机'}`;
        control.setAttribute('aria-label', control.title);
        pressed(control, selectedBins.includes(bin));
        control.addEventListener('click', () => {
          selectedBins = [bin];
          selectedFinding = undefined;
          changeView('coverage');
          fillEvidence(run);
          bars.children[bin]?.focus();
        });
        bars.append(control);
      }
      message('coverage-summary', `${coverage.occupied.length} / ${coverage.binCount} 个方向有已配准相机。方向以本轮相机运动平面为准，不能据此确定目标表面是否重建完整。`);
    } else {
      message('coverage-summary', '相机分布不足以测出稳定的方向平面。请从更多不同角度补拍。');
    }
  }
  for (const finding of findings) {
    const node = document.createElement('li');
    if (finding.kind !== 'coverage' && finding.kind !== 'photo') {
      node.className = 'muted';
      node.textContent = finding.message;
      list.append(node);
      continue;
    }
    const control = button(finding.message);
    pressed(control, finding.id === selectedFinding?.id);
    control.addEventListener('click', () => showFinding(finding));
    node.append(control);
    list.append(node);
  }
  const advice = run?.advice;
  const requestButton = element('request-advice');
  requestButton.hidden = Boolean(revision) || run?.stage !== 'checkpoint' || !findings.length || run?.inputsChanged || advice?.state === 'success';
  const aiUnavailable = project?.ai?.status === 'unavailable';
  requestButton.disabled = localBusy || advice?.state === 'running' || aiUnavailable;
  message('advisor-note', aiUnavailable ? project.ai.message : findings.length ? '助手根据本轮测量检查缺少覆盖的方向或需重拍的照片。' : '本轮尚无需要助手检查的配准线索。');
  const result = element('advice-result');
  result.replaceChildren();
  result.hidden = !advice || advice.state === 'idle';
  if (advice?.state === 'success') {
    const heading = document.createElement('strong');
    heading.textContent = actionNames[advice.action] ?? '诊断已返回';
    result.append(heading);
    for (const text of [advice.explanation, advice.question]) {
      if (!text) continue;
      const paragraph = document.createElement('p');
      paragraph.textContent = text;
      result.append(paragraph);
    }
    for (const evidenceId of advice.evidence_ids ?? []) {
      const finding = findings.find(item => item.id === evidenceId || `${item.id}-bearing` === evidenceId);
      if (finding) {
        const link = button(finding.kind === 'photo' ? '核对来源照片' : '核对补拍线索');
        link.addEventListener('click', () => showFinding(finding, true));
        result.append(link);
      } else if (metricLabels[evidenceId]) {
        const label = document.createElement('span');
        label.textContent = `${metricLabels[evidenceId]} `;
        result.append(label);
      }
    }
  } else if (advice?.state === 'running' || advice?.state === 'failed') {
    result.textContent = advice.message || (advice.state === 'running' ? '正在等待 WorkSwarm 返回诊断。' : 'WorkSwarm 未能完成本次诊断。');
  }
}

function showFinding(finding, fromAssistant = false) {
  clearFrame();
  selectedEntry = null;
  selectedFinding = finding;
  if (finding.bins?.length) {
    selectedBins = finding.bins;
    changeView('coverage');
    if (!fromAssistant) layout.open('diagnostics');
  } else if (finding.photoId) {
    const source = project?.photos?.find(item => item.id === finding.photoId);
    openPhoto(source ?? {id: finding.photoId, name: '此版来源照片', url: `/api/photo/${finding.photoId}`});
  }
  display();
}

function fillRevisions() {
  const revisions = project?.previous ?? [];
  const signature = JSON.stringify([project?.run?.id, project?.run?.stage, revisions, revision?.id]);
  if (revisionSignature === signature) return;
  revisionSignature = signature;
  const wrapper = element('revisions');
  wrapper.replaceChildren();
  if (!project?.run && !revisions.length) {
    const empty = document.createElement('p');
    empty.className = 'muted';
    empty.textContent = '开始对齐后，运行版本和已完成的快照会保留在这里。';
    wrapper.append(empty);
    return;
  }
  const current = button(`当前重建${project?.run ? ` · ${phaseNames[project.run.stage] ?? '已保存'}` : ''}`);
  pressed(current, !revision);
  current.addEventListener('click', () => setRevision(undefined));
  wrapper.append(current);
  for (const item of revisions) {
    const date = new Date(item.created);
    const when = Number.isNaN(date.valueOf()) ? '' : timeFormat.format(date);
    const control = button(`${when} · ${phaseNames[item.stage] ?? '历史记录'}${item.count ? ` · ${item.count} 个快照` : ''}`);
    pressed(control, item.id === revision?.id);
    control.addEventListener('click', () => { void getRevision(item.id); });
    wrapper.append(control);
  }
}

function setRevision(next) {
  revisionRequest += 1;
  revision = next;
  selectedEntry = null;
  clearFrame();
  selectedPhoto = undefined;
  selectedBins = [];
  selectedFinding = undefined;
  view = 'result';
  display();
}

let revisionRequest = 0;
async function getRevision(id) {
  const requestId = ++revisionRequest;
  try {
    const result = await request(apiUrl(`/api/revisions/${id}`));
    if (requestId === revisionRequest) setRevision(result);
  } catch (error) { toast(error.message); }
}

function fillMeasures(container, stats) {
  container.replaceChildren(...stats.map(([label, value]) => {
    const group = document.createElement('div');
    const term = document.createElement('dt');
    term.textContent = label;
    const data = document.createElement('dd');
    data.textContent = value;
    group.append(term, data);
    return group;
  }));
}

function updateRenderMetrics() {
  const rendering = !splatCanvas.hidden;
  const render = rendering ? renderer?.statistics() : null;
  const rate = render?.rate;
  const valid = rendering && Number.isFinite(rate);
  element('render-measure').hidden = !valid;
  if (valid) message('render-fps', `${Math.round(rate)} FPS`);
  return {rendering, framesPerSecond: valid ? rate : undefined, render};
}

function updateIndicators(run) {
  const {rendering, framesPerSecond, render} = updateRenderMetrics();
  telemetry.update({run, system: project?.system, diskFree: project?.trainingLimits?.freeBytes, rendering, framesPerSecond});
  aiActivity.update({run, available: project?.ai, schedule: project?.aiSchedule,
    enabled: project?.aiFeedEnabled !== false, locked: !project || localBusy || Boolean(revision)});
  const reading = !revision && run?.inputsChanged ? undefined : run;
  const state = reading?.exploration ?? project?.exploration;
  const result = (state?.entries ?? []).findLast(entry => entry.annotationId === narrativeFeature
    && entry.annotationId && entry.source === 'workswarm-app-role' && entry.textMode === 'verified-choice');
  if (result !== inspectorSummary) {
    inspectorSummary = result;
    renderFeatureProjection(orbit);
  }
  knowledge.update({run, pose: canonicalPose(run), state, available: project?.ai, enabled: project?.aiFeedEnabled !== false,
    archive: Boolean(revision), feature: selectedFeature(), schedule: project?.aiSchedule,
    historyScope: project ? reading?.id ?? null : undefined,
    historyStatus: reading?.assistantHistory ?? project?.assistantHistory});
  workspace.dataset.activity = project?.aiSchedule?.inFlight || [run?.aiFeed?.state, run?.advice?.state, state?.state].includes('running') ? 'interpreting'
    : state?.recognition?.state === 'observing' ? 'recognizing'
    : ['aligning','training'].includes(run?.stage) ? run.stage : 'idle';
  instruments.update({run, alignment:shownAlignment(), snapshot:activeSnapshot(), system:project?.system, render, rendering,
    schedule:project?.aiSchedule, assistant:state, availability:project?.ai, enabled:project?.aiFeedEnabled !== false,
    archive:Boolean(revision)});
}

function openTarget(target) {
  if (target.kind === 'annotation') {
    selectFeature(target.id, {inspect: true, reveal: false});
    if (markerStates.get(target.id) !== 'onscreen') focusFeature();
    return;
  }
  if (target.kind === 'photo') {
    const photo = photoById(target.id);
    if (photo) openPhoto(photo);
    return;
  }
  if (target.kind === 'orientation') { revealAnalysis('pose-panel'); return; }
  const run = activeRun();
  if (!run) return;
  if (target.kind === 'alignment-frame' && run.alignmentFrames?.some(item => item.frame === target.frame)) chooseEntry(`alignment-${target.frame}`);
  else if (target.kind === 'snapshot' && run.snapshots?.some(item => item.step === target.step)) chooseEntry(`snapshot-${target.step}`);
  else if (target.kind === 'finding') {
    const finding = run.findings?.find(item => item.id === target.id || `${item.id}-bearing` === target.id);
    if (finding) showFinding(finding, true);
  } else if (target.kind === 'alignment') changeView('alignment');
  else if (target.kind === 'coverage') changeView('coverage');
  else if (target.kind === 'metrics') layout.open('telemetry');
  else if (target.kind === 'photos') layout.open('photos');
  else if (target.kind === 'export') layout.open('exports');
}

function updateViewpoint(camera) {
  const run = activeRun();
  const alignment = shownAlignment();
  const data = alignment?.cameras?.length ? analyzeView(alignment, camera.orientation, camera.frame.eye, camera.center) : null;
  const available = ['available','healthy','pending','running'].includes(project?.ai?.status);
  const active = !revision && !alignment?.preview && run?.aligned && !run.inputsChanged && !introOverlay
    && ['checkpoint','training','complete'].includes(run.stage) && run.id === project?.run?.id;
  const feature = featuresVisible && markerStates.get(narrativeFeature) === 'onscreen' ? narrativeFeature : undefined;
  const {eye, target} = camera.frame;
  const navigation = manuallyExplored || feature ? {
    target: [...target], zoom: Math.hypot(...eye.map((value, index) => value - target[index])), comparison: comparisonContext,
  } : undefined;
  viewpoint.update(data, run?.id, Boolean(active && available && project.aiFeedEnabled !== false), feature, navigation);
  const reading = run?.inputsChanged && !revision ? project?.exploration : run?.exploration;
  sceneContext.update({data, items: featureItems(), selectedId: narrativeFeature, markerStates, entries: reading?.entries ?? [],
    enabled: !introOverlay && !stage.classList.contains('scene-clean')});
}

function featureItems() {
  const run = activeRun(), alignment = shownAlignment();
  if (!run?.annotations || !alignment) return [];
  return annotationItems(run.annotations, alignment.coordinateFrame ?? (alignment.preview ? undefined : 'final'));
}

function selectedFeature() {
  return featureItems().find(item => item.id === narrativeFeature);
}

function clearIsolation() {
  if (!isolation) return;
  renderer?.isolate(null);
  isolation = undefined;
  returnToScene.hidden = true;
}

function setIsolation(item) {
  if (!item) { clearIsolation(); updateViewport(); return true; }
  if (splatCanvas.hidden || visibleSnapshot !== desiredSnapshot || item.id !== narrativeFeature) return false;
  comparison.close();
  if (!renderer?.isolate(item)) return false;
  isolation = {id: item.id, url: visibleSnapshot};
  returnToScene.hidden = false;
  updateViewport();
  return true;
}

function highlightFeaturePhotos(ids) {
  const key = ids.join(',');
  if (key === Array.from(featurePhotos).join(',')) return;
  featurePhotos = new Set(ids);
  for (const item of document.querySelectorAll('[data-photo-id]')) {
    item.classList.toggle('is-feature-evidence', featurePhotos.has(item.dataset.photoId));
  }
}

function revealAnalysis(destination) {
  layout.open('knowledge', true);
  const target = element(destination);
  if (target.tagName === 'DETAILS') target.open = true;
  target.scrollIntoView({block: 'nearest', behavior: motionReduced() ? 'instant' : 'smooth'});
}

function selectFeature(id, {inspect = false, reveal = true} = {}) {
  const run = activeRun();
  if (id && !featureItems().some(item => item.id === id)) return;
  if (isolation && isolation.id !== id) {
    clearIsolation();
    updateViewport();
  }
  narrativeFeature = id || undefined;
  renderFeatureProjection(orbit);
  updateViewpoint(orbit);
  updateIndicators(run);
  if (id && inspect) inspector.show(id);
  if (id && reveal) revealAnalysis('feature-inspector');
  if (!run?.aligned || revision || run.inputsChanged) return;
  const scope = run.id;
  const selection = narrativeFeature ?? null;
  confirmedSelection = confirmedSelection.catch(() => {}).then(async () => {
    if (activeRun()?.id !== scope || revision || (narrativeFeature ?? null) !== selection) return;
    try { await post('/api/exploration/selection', {revisionId: scope, annotationId: selection}); }
    catch (error) {
      if ((narrativeFeature ?? null) === selection) toast(error.message);
      throw error;
    }
  });
  void confirmedSelection.catch(() => {});
}

function focusFeature(photoId, feature = selectedFeature()) {
  if (!feature) return;
  const cameras = shownAlignment()?.cameras ?? [];
  const eyes = orbit.frame.eye;
  const nearest = camera => Math.hypot(...camera.position.map((value, index) => value - eyes[index]));
  const source = cameras.filter(camera => (!photoId || camera.id === photoId) && feature.evidence.photoIds.includes(camera.id))
    .sort((first, second) => nearest(first) - nearest(second))[0];
  if (!source) return;
  featuresVisible = true;
  if (view === 'coverage') changeView('result');
  markExplored();
  orbit.highlight(source.position, {animate: !motionReduced(), ...(photoId ? {anchor: feature.position} : {})});
}

function updateEvidenceConnection(now) {
  connectionFrame = 0;
  if (now - lastConnectionUpdate < 29 && workspace.dataset.interacting === 'true') {
    connectionFrame = requestAnimationFrame(updateEvidenceConnection);
    return;
  }
  lastConnectionUpdate = now;
  const wire = element('evidence-connection');
  const analysisLead = element('scene-analysis-lead');
  const anchor = stage.querySelector('.scene-annotation.is-selected:not([hidden]) .scene-annotation-pin');
  if (!anchor || !featurePhotos.size || introOverlay) {
    wire.hidden = analysisLead.hidden = true;
    return;
  }
  const bounds = workspace.getBoundingClientRect();
  const explorer = element('explorer').getBoundingClientRect();
  const guide = element('feature-inspector').closest('.knowledge-flow').getBoundingClientRect();
  const nodes = document.querySelectorAll('#nearby-photo-list .is-feature-evidence,#viewport-inspector-film [aria-pressed="true"],#explorer .is-feature-evidence,#feature-evidence [data-photo-id]');
  const candidates = Array.from(nodes, item => ({item, box:item.getBoundingClientRect()})).filter(({item,box}) => {
    const clip = item.closest('#explorer') ? explorer : item.closest('.stage') ? stage.getBoundingClientRect() : guide;
    if (!featurePhotos.has(item.dataset.photoId)) return false;
    return box.width > 0 && box.height > 0 && box.top >= clip.top && box.bottom <= clip.bottom;
  });
  const pin = anchor.getBoundingClientRect();
  const x = pin.left + pin.width / 2, y = pin.top + pin.height / 2;
  const reading = element('scene-reading').getBoundingClientRect();
  const rect = stage.getBoundingClientRect();
  const hasReading = reading.width > 0 && reading.height > 0 && inspectorSummary?.annotationId === narrativeFeature;
  analysisLead.hidden = !hasReading;
  if (hasReading) {
    const dx = reading.left - x, dy = reading.top + 13 - y;
    analysisLead.style.setProperty('--lead-x', `${x - rect.left}px`);
    analysisLead.style.setProperty('--lead-y', `${y - rect.top}px`);
    analysisLead.style.setProperty('--lead-width', `${Math.hypot(dx,dy)}px`);
    analysisLead.style.setProperty('--lead-angle', `${Math.atan2(dy,dx)}rad`);
  }
  const source = candidates.find(({item}) => item.dataset.photoId === selectedPhoto) ?? candidates[0];
  if (!source) { wire.hidden = true; return; }
  const fromX = source.box.left < x ? source.box.right : source.box.left;
  const fromY = source.box.top + source.box.height / 2;
  wire.style.setProperty('--link-x', `${fromX - bounds.left}px`);
  wire.style.setProperty('--link-y', `${fromY - bounds.top}px`);
  wire.style.setProperty('--link-length', `${Math.hypot(x - fromX, y - fromY)}px`);
  wire.style.setProperty('--link-angle', `${Math.atan2(y - fromY, x - fromX)}rad`);
  wire.hidden = false;
}

function renderFeatureProjection(camera) {
  const run = activeRun();
  const alignment = shownAlignment();
  if (featureScope !== run?.id) {
    narrativeFeature = undefined;
    featureScope = run?.id;
  }
  const canvas = splatCanvas.hidden ? pointCanvas : splatCanvas;
  const clean = stage.classList.contains('scene-clean');
  const modelVisible = !canvas.hidden && !introOverlay;
  const visible = featuresVisible && modelVisible && !clean && view !== 'coverage';
  const viewportFrame = camera.frame;
  const frame = [viewportFrame.eye, viewportFrame.target].flat().map(value => value.toFixed(4)).join(',');
  if (previousViewFrame !== undefined && frame !== previousViewFrame && !motionReduced()) {
    workspace.dataset.interacting = 'true';
    clearTimeout(motionTimer);
    motionTimer = setTimeout(() => { delete workspace.dataset.interacting; }, 440);
  }
  previousViewFrame = frame;
  markerStates = annotationsLayer.render({orbit: camera, viewport: canvas, alignment, annotations: run?.annotations,
    visible, selectedId: narrativeFeature, selectedPhoto});
  if (!connectionFrame && (narrativeFeature || !element('evidence-connection').hidden)) {
    connectionFrame = requestAnimationFrame(updateEvidenceConnection);
  }
  const items = featureItems();
  inspector.update({revisionId: run?.id, items, selectedId: narrativeFeature, orbit: camera, viewport: canvas, alignment,
    markerStates, visible: modelVisible, clean, step: view === 'result' || view === 'gaussian' ? inspectorStep : undefined,
    checkpoints: run?.snapshots, annotationSummary: inspectorSummary, isolationId: isolation?.id,
    canIsolate: !clean && !splatCanvas.hidden && visibleSnapshot === desiredSnapshot});
  element('toggle-annotations').hidden = introOverlay || clean || !items.length;
  pressed(element('toggle-annotations'), featuresVisible);
  const selected = items.find(item => item.id === narrativeFeature);
  const state = selected ? markerStates.get(selected.id) : undefined;
  const key = JSON.stringify([items, state, narrativeFeature, run?.annotations?.state, Boolean(run?.aligned)]);
  if (key === featureSignature) return;
  featureSignature = key;
  const status = selected
    ? state === 'occluded' ? '此方向的稀疏观测提示可能遮挡。请查看关联原片。'
      : state === 'outside-evidence' ? '当前视角偏离标注所用照片。可前往实测拍摄视点。'
      : state !== 'onscreen' ? '所选标注当前未显示。可前往实测拍摄视点。'
      : '已选择场景位置。可核对原片，或向助手询问此处。'
    : items.length ? '选择标注以联动场景、来源照片与助手。'
      : run?.annotations?.state === 'pending' ? '正在核对来源照片和三维观测。'
        : run?.aligned ? '本轮配准暂无可核实的三维标注。' : '配准后可检查带照片证据的三维位置。';
  message('feature-status', status);
  const list = element('feature-list');
  const priorFocus = list.contains(document.activeElement) ? document.activeElement.dataset.featureId : undefined;
  list.replaceChildren(...items.map(item => {
    const control = button(item.label);
    control.dataset.featureId = item.id;
    pressed(control, item.id === narrativeFeature);
    control.addEventListener('click', () => selectFeature(item.id));
    return control;
  }));
  if (priorFocus) Array.from(list.children).find(item => item.dataset.featureId === priorFocus)?.focus({preventScroll:true});
  element('clear-feature').hidden = !narrativeFeature;
  const evidence = element('feature-evidence');
  evidence.replaceChildren();
  evidence.hidden = !selected;
  highlightFeaturePhotos(selected?.evidence?.photoIds ?? []);
  if (!selected) return;
  const detail = document.createElement('span');
  detail.textContent = `${number(selected.evidence.support)} 张照片支持`;
  const focus = button('前往拍摄视点');
  focus.addEventListener('click', () => focusFeature());
  evidence.append(detail, focus, ...selected.evidence.photoIds.slice(0,3).map((id,index) => {
    const control = button(`原片 ${index + 1}`);
    control.dataset.photoId = id;
    control.addEventListener('click', () => openTarget({kind:'photo', id}));
    return control;
  }));
}

function photoById(id) {
  if (!/^[a-f\d]{64}$/.test(id ?? '')) return null;
  return project?.photos?.find(photo => photo.id === id) ?? (activeRun()?.photoIds?.includes(id)
    ? {id, name: '本轮来源照片', url: `/api/photo/${id}`} : null);
}

function fillNearbyPhotos(ids) {
  const items = ids.map(photoById).filter(Boolean);
  element('nearby-sources').hidden = !items.length;
  message('scene-photos-count', items.length ? `${items.length} 张原片` : '');
  element('nearby-photo-list').replaceChildren(...items.map((photo, index) => {
    const control = button('', 'quiet');
    control.title = `查看邻近拍摄视角 ${photo.name}`;
    control.setAttribute('aria-label', control.title);
    control.dataset.photoId = photo.id;
    control.classList.toggle('is-feature-evidence', featurePhotos.has(photo.id));
    const image = document.createElement('img');
    image.src = apiUrl(photo.url);
    image.loading = 'lazy';
    image.alt = '';
    const label = document.createElement('span');
    label.textContent = `原片 ${index + 1}`;
    control.append(image, label);
    control.addEventListener('click', () => openPhoto(photo));
    return control;
  }));
  element('viewpoint-sources').replaceChildren(...items.map((photo, index) => {
    const control = button(`视点 ${index + 1}`);
    control.title = `前往拍摄方向 · ${photo.name}`;
    control.addEventListener('click', () => moveToPhoto(photo.id));
    return control;
  }));
}

function moveToPhoto(id) {
  const camera = shownAlignment()?.cameras?.find(item => item.id === id);
  if (!camera) return;
  markExplored();
  selectedPhoto = id;
  orbit.highlight(camera.position, {animate: !motionReduced()});
  fillPhotos();
  fillPhotoTools(activeRun());
}

function previewPose(candidate) {
  if (!orbit.setOrientation(candidate.orientation)) return;
  manuallyExplored = true;
  orbit.reset();
}

function acceptPose(candidate) {
  void mutate(async () => {
    const run = activeRun();
    if (!run?.aligned) return;
    await post('/api/orientation', {revisionId: run.id, orientation: candidate.orientation});
    run.orientation = candidate.orientation;
    previewPose(candidate);
    toast('已保存确认的作品朝向。');
  });
}

async function askObject(question) {
  const run = activeRun();
  if (revision) return false;
  try {
    await confirmedSelection;
    if (activeRun()?.id !== run?.id || revision) return false;
    const annotationId = !run?.inputsChanged ? selectedFeature()?.id : undefined;
    await post('/api/exploration/ask', {revisionId: run?.inputsChanged ? null : run?.id ?? null, question,
      ...(annotationId ? {annotationId} : {})});
    await refresh();
    return true;
  } catch (error) {
    toast(error.message);
    return false;
  }
}

function updateFeedPreference(enabled) {
  void mutate(() => post('/api/ai-feed', {enabled}));
}

function updateCommentaryInterval(intervalSeconds) {
  void mutate(() => post('/api/ai-feed', {intervalSeconds}));
}

function makeEntries(run) {
  const alignment = (run?.alignmentFrames ?? []).map(item => ({
    id: `alignment-${item.frame}`, stage: 'alignment', label: `对齐 ${item.frame}`,
    detail: `原生配准 · ${number(item.registered)} / ${number(item.total)} 张 · ${number(item.points)} 个特征点`,
    elapsedSeconds: item.elapsedSeconds,
  }));
  if (run?.aligned && run.alignment) alignment.push({
    id: 'alignment-final', stage: 'alignment', label: '对齐结果',
    detail: `完成配准 · ${number(run.alignment.summary?.registered)} 张 · ${number(run.alignment.summary?.points)} 个特征点`,
    elapsedSeconds: run.alignmentSeconds,
  });
  const snapshots = (run?.snapshots ?? []).map(item => ({
    id: `snapshot-${item.step}`, stage: 'training', label: `${number(item.step)} 步`,
    detail: `${number(item.step)} 步 · ${number(item.count)} 个高斯`, elapsedSeconds: item.elapsedSeconds,
  }));
  return [...alignment, ...snapshots];
}

function clearFrame() {
  frameRequest += 1;
  frameOverride = undefined;
  frameStatus = undefined;
  frameLoading = false;
}

function chooseEntry(id) {
  const run = activeRun();
  if (!run) return;
  clearFrame();
  selectedEntry = id;
  selectedBins = [];
  selectedFinding = undefined;
  if (id.startsWith('snapshot-')) {
    failedSnapshot = undefined;
    renderStatus = undefined;
    if (view !== 'gaussian') view = 'result';
    display();
    return;
  }
  view = 'alignment';
  const source = run.alignmentFrames?.find(item => `alignment-${item.frame}` === id);
  if (!source) { display(); return; }
  const current = frameRequest;
  frameLoading = true;
  frameStatus = '正在读取保存的配准记录…';
  display();
  void request(apiUrl(source.url)).then(alignment => {
    if (frameRequest !== current) return;
    frameOverride = {alignment};
    frameStatus = undefined;
    frameLoading = false;
    display();
  }).catch(() => {
    if (frameRequest !== current) return;
    frameLoading = false;
    frameStatus = '无法读取该条配准记录，请选择其他快照。';
    display();
  });
}

function followLatest() {
  clearFrame();
  selectedEntry = null;
  const run = activeRun();
  if (view !== 'gaussian') view = !run?.snapshots?.length && run?.alignment ? 'alignment' : 'result';
  failedSnapshot = undefined;
  renderStatus = undefined;
  display();
}

const timeline = mountTimeline(element('snapshots'), {select: chooseEntry, follow: followLatest, settled: () => !frameLoading && !pendingSnapshot});

function selectedSteps() {
  const presets = element('quality-preset');
  const custom = element('steps');
  const {min = 100, max = 30000} = project?.trainingLimits ?? {};
  custom.min = String(min);
  custom.max = String(max);
  const isCustom = presets.value === 'custom';
  custom.hidden = !isCustom;
  for (const option of presets.options) {
    const value = Number(option.value);
    if (Number.isFinite(value)) option.disabled = value < min || value > max;
  }
  const steps = Number(isCustom ? custom.value : presets.value);
  const ok = Number.isInteger(steps) && steps >= min && steps <= max;
  element('quality-error').hidden = ok;
  custom.setAttribute('aria-invalid', String(isCustom && !ok));
  if (!ok) message('quality-error', `请输入 ${number(min)} 至 ${number(max)} 之间的整数。`);
  return ok ? steps : undefined;
}

function fillTransport(run) {
  const photoCount = project?.photos?.length ?? 0;
  const active = project?.run;
  const working = isWorking(active);
  const validQuality = selectedSteps() !== undefined;
  const canStart = project?.configured && photoCount >= 3 && validQuality;
  const last = activeSnapshot();
  const stagePhase = phaseOrder.indexOf(run?.stage);
  const phase = stagePhase >= 0 ? stagePhase : run?.snapshots?.length ? 3 : run?.alignment ? 2 : 0;
  for (const node of document.querySelectorAll('[data-phase]')) {
    const index = phaseOrder.indexOf(node.dataset.phase);
    node.classList.toggle('passed', index < phase);
    if (index === phase) node.setAttribute('aria-current', 'step');
    else node.removeAttribute('aria-current');
  }
  message('run-title', `${revision ? '历史版本 · ' : ''}${phaseNames[run?.stage] || (photoCount ? '准备对齐照片' : '导入照片开始')}`);
  const latest = run?.metrics?.at(-1);
  const steps = Math.max(run?.step ?? 0, latest?.step ?? 0);
  const elapsed = isWorking(run) ? durationText(run?.elapsedSeconds) : '';
  const clock = elapsed ? ` · ${elapsed}` : '';
  const training = run?.stage === 'training';
  element('run-live-summary').hidden = !training;
  if (training) {
    message('run-live-step', `${number(steps)} / ${number(run.steps)} 步`);
    message('run-live-throughput', Number.isFinite(run.performance?.stepsPerSecond) ? `${number(run.performance.stepsPerSecond)} 步/秒` : '采样步速');
    message('run-live-remaining', Number.isFinite(run.performance?.etaSeconds) ? `约余 ${durationText(run.performance.etaSeconds)}` : '剩余待估');
  }
  message('run-message', run?.inputsChanged && !revision && !working ? '照片已变更。重新对齐会创建新版本，已有快照保留在版本面板。' :
    run?.message ? `${run.message}${clock}` : photoCount && photoCount < 3 ? '还需要至少 3 张具有共同细节的照片。' : '');
  const checkpoint = active?.stage === 'checkpoint' && !active?.inputsChanged;
  const canRetrain = Boolean(run?.canRetrain && !working && run.stage !== 'checkpoint');
  element('align').hidden = Boolean(revision || working || checkpoint);
  element('align').textContent = active ? '重新对齐' : '开始对齐';
  element('align').disabled = Boolean(localBusy || !canStart);
  element('steps-label').hidden = Boolean(working || checkpoint || revision && !canRetrain);
  if (element('steps-label').hidden) element('quality-error').hidden = true;
  element('train').hidden = !checkpoint || Boolean(revision);
  element('train').disabled = Boolean(localBusy || working || !project?.configured || active?.alignment?.summary?.registered < 3);
  element('train').textContent = active?.findings?.length ? '检查并开始优化' : '开始优化';
  element('retrain').hidden = !canRetrain;
  element('retrain').disabled = localBusy || !validQuality || !project?.configured;
  element('cancel').hidden = !working || Boolean(revision);
  element('cancel').disabled = localBusy;
  element('cancel').textContent = active?.advice?.state === 'running' ? '取消诊断' : '取消运行';
  element('export').hidden = !last;
  if (last) element('export').href = apiUrl(`${last.url}?download=1`);
  element('export-project').hidden = !active || Boolean(revision);
  element('export-project').href = '/api/export';
  element('panel-export-ply').hidden = !last;
  element('panel-export-report').hidden = !active || Boolean(revision);
  message('exports-note', last ? `可导出 ${number(last.step)} 步的原始高斯 PLY，以及当前视口画面。项目诊断 JSON 保留本轮采集和求解结果。` : '形成有效视口后，可以保存 PNG 和短片。已发布的高斯快照可导出 PLY。');
  timeline.render(run?.id, makeEntries(run), selectedEntry);
}

function photoDetail(item) {
  const evidence = shownAlignment()?.photos?.find(photo => photo.id === item.id);
  if (!evidence) return '尚无此照片的配准测量。';
  const status = photoStatus[evidence.status] || '状态未知';
  const size = evidence.width && evidence.height ? ` · ${evidence.width} × ${evidence.height}` : '';
  const blur = Number.isFinite(evidence.blur) ? ` · 锐度测量 ${number(evidence.blur)}` : '';
  const brightness = Number.isFinite(evidence.brightness) ? ` · 亮度测量 ${number(evidence.brightness)}` : '';
  return `${status}${size}${blur}${brightness}${evidence.reason ? ` · ${evidence.reason}` : ''}`;
}

function openPhoto(item) {
  if (!item) return;
  selectedPhoto = item.id;
  message('photo-title', item.name);
  const image = element('photo-preview');
  image.src = apiUrl(item.url);
  image.alt = item.name;
  message('photo-info', photoDetail(item));
  element('focus-photo').hidden = !shownAlignment()?.cameras?.some(camera => camera.id === item.id);
  element('remove-photo').hidden = !project?.photos?.some(photo => photo.id === item.id) || Boolean(revision);
  element('remove-photo').disabled = localBusy || isWorking(project?.run);
  if (!dialog.open) dialog.showModal();
}

function fillPhotos() {
  const current = project?.photos ?? [];
  const photos = revision?.photoIds?.map((id, index) => current.find(item => item.id === id) ?? {id, name: `此版本照片 ${index + 1}`, url: `/api/photo/${id}`}) ?? current;
  const statuses = new Map(shownAlignment()?.photos?.map(item => [item.id, item.status]));
  const signature = JSON.stringify([photos, [...statuses], selectedPhoto]);
  if (signature === photoSignature) return;
  photoSignature = signature;
  message('photo-count', number(photos.length));
  const film = element('photo-strip');
  if (!photos.length) {
    const empty = document.createElement('p');
    empty.className = 'empty';
    empty.textContent = '导入后可逐张检查来源照片和配准状态。';
    film.replaceChildren(empty);
    return;
  }
  film.replaceChildren(...photos.map(photo => {
    const control = button('', 'photo');
    control.classList.toggle('marked', selectedPhoto === photo.id);
    control.classList.toggle('is-view-nearby', nearbyPhotos.has(photo.id));
    control.classList.toggle('is-feature-evidence', featurePhotos.has(photo.id));
    control.dataset.photoId = photo.id;
    control.setAttribute('aria-label', `${photo.name}，${photoStatus[statuses.get(photo.id)] ?? '尚未配准'}`);
    const image = document.createElement('img');
    image.src = apiUrl(photo.url);
    image.loading = 'lazy';
    image.alt = '';
    const label = document.createElement('span');
    label.textContent = photo.name;
    control.append(image, label);
    const status = statuses.get(photo.id);
    if (status) {
      const badge = document.createElement('b');
      badge.textContent = photoStatus[status] ?? '';
      badge.classList.toggle('missing', status !== 'registered');
      control.append(badge);
    }
    control.addEventListener('click', () => openPhoto(photo));
    const wrap = document.createElement('div');
    wrap.setAttribute('role', 'listitem');
    wrap.append(control);
    return wrap;
  }));
}

function inspectCamera(camera) {
  const source = project?.photos?.find(item => item.id === camera.id);
  openPhoto(source ?? {id: camera.id, name: '本次配准的来源照片', url: `/api/photo/${camera.id}`});
}

function fillPhotoTools(run) {
  const alignment = shownAlignment();
  const photos = alignment?.photos ?? [];
  const cameras = alignment?.cameras ?? [];
  const signature = JSON.stringify([run?.id, run?.previewRevision, selectedEntry, alignment?.summary, selectedPhoto, project?.photos]);
  if (signature === photoToolsSignature) return;
  photoToolsSignature = signature;
  const names = new Map((project?.photos ?? []).map(photo => [photo.id, photo]));
  const photoName = (id, order) => names.get(id) ?? {id, name: `本轮照片 ${number(order + 1)}`, url: `/api/photo/${id}`};
  const records = photos.slice().sort((first, second) => Number(first.status === 'registered') - Number(second.status === 'registered'));
  message('quality-note', photos.length ? `${number(photos.length)} 张照片的配准与测量记录。` : '导入照片并开始配准后，可逐张查看用于解算的图像和实测质量。');
  message('camera-note', cameras.length ? `${number(cameras.length)} 台已配准相机。选择标记可核对来源照片。` : '相机成功配准后，可在这里选择视角并查看对应照片。');
  const make = (row, label, detail, activate) => {
    const control = button('', 'quiet photo-diagnostic');
    const name = document.createElement('strong');
    const status = document.createElement('span');
    name.textContent = label;
    status.textContent = detail;
    control.append(name, status);
    control.title = label;
    pressed(control, row.id === selectedPhoto);
    control.addEventListener('click', activate);
    return control;
  };
  element('photo-quality-list').replaceChildren(...records.map((item, i) => {
    const source = photoName(item.id, i);
    const status = photoStatus[item.status] ?? '待核对';
    const dimensions = item.width && item.height ? ` · ${number(item.width)} × ${number(item.height)}` : '';
    return make(item, source.name, status + dimensions, () => openPhoto(source));
  }));
  element('camera-list').replaceChildren(...cameras.map((camera, i) => {
    const source = photoName(camera.id, i);
    return make(camera, source.name, `${number(camera.observations)} 个参与观测的特征点`, () => {
      selectedPhoto = camera.id;
      changeView('coverage');
      orbit.highlight(camera.position, {animate: !motionReduced()});
      inspectCamera(camera);
      fillPhotoTools(run);
    });
  }));
}

function display() {
  const run = activeRun();
  fitRun(run);
  const status = element('system-status');
  status.classList.toggle('ready', Boolean(project?.configured && !statusError));
  status.classList.toggle('problem', Boolean(statusError || (project && !project.configured)));
  message('system-status', statusError ?? project?.dependencies?.message ?? '正在连接本机工作区');
  const importLocked = !project || localBusy || isWorking(project?.run) || Boolean(revision);
  for (const control of document.querySelectorAll('[data-pick-photos]')) control.disabled = importLocked;
  fillEvidence(run);
  fillRevisions();
  fillPhotoTools(run);
  message('project-context', run ? `${revision ? '历史版本' : '当前版本'} · ${run.id.slice(0, 8)}` : '重建项目');
  fillTransport(run);
  fillPhotos();
  updateViewport();
  updateIndicators(run);
}

let runningRefresh;
async function refresh() {
  if (runningRefresh) return runningRefresh;
  runningRefresh = (async () => {
    try {
      const next = await request('/api/state?light=1');
      if (next.run && (next.run.aligned || next.run.previewRevision)) {
        const preview = next.run.previewRevision ?? 'final';
        if (alignmentCache?.id !== next.run.id || alignmentCache?.preview !== preview) {
          const detail = await request(apiUrl(`/api/revisions/${next.run.id}`));
          alignmentCache = {id: next.run.id, preview, alignment: detail.alignment};
        }
        next.run.alignment = alignmentCache.alignment;
      }
      statusError = undefined;
      if (!revision && project?.run?.id && next.run?.id !== project.run.id) {
        selectedEntry = null;
        clearFrame();
        selectedPhoto = undefined;
        selectedBins = [];
        selectedFinding = undefined;
      }
      project = next;
      if (!revision && next.run?.stage === 'checkpoint' && checkpointShown !== next.run.id) {
        checkpointShown = next.run.id;
        const mainGap = next.run.findings?.find(item => item.kind === 'coverage' && item.bins?.length);
        if (mainGap) {
          selectedBins = mainGap.bins;
          selectedFinding = mainGap;
          view = 'coverage';
        }
      }
      if (firstRender) {
        firstRender = false;
        if (next.run?.alignment && !next.run.snapshots?.length) view = 'coverage';
        let played = false;
        try {
          played = sessionStorage.getItem(introSessionKey) === '1';
          sessionStorage.setItem(introSessionKey, '1');
        } catch { /* The opening can still be skipped in runtimes with storage disabled. */ }
        if (!played && !motionReduced()) startIntroOverlay();
      }
      display();
    } catch (error) {
      statusError = /[\p{Script=Han}]/u.test(error.message) ? error.message : '未能读取本机工作区状态，可刷新重试。';
      display();
    }
  })();
  try { await runningRefresh; } finally { runningRefresh = undefined; }
}

async function poll() {
  await refresh();
  clearTimeout(pollTimer);
  const interval = project?.run?.stage === 'aligning' ? 300 : isWorking(project?.run) ? 950 : 2500;
  pollTimer = window.setTimeout(poll, document.hidden ? 4000 : interval);
}

async function mutate(operation) {
  if (localBusy) return;
  localBusy = true;
  display();
  try { await operation(); } catch (error) { toast(error.message); }
  finally {
    await refresh();
    localBusy = false;
    display();
  }
}

function importPhotos(files) {
  if (!files.length || !project || revision || isWorking(project.run)) return;
  void mutate(async () => {
    let imported = 0;
    let duplicates = 0;
    const failures = [];
    for (const file of files) {
      if (!/\.(jpe?g|png)$/i.test(file.name) && !['image/jpeg', 'image/png'].includes(file.type)) {
        failures.push(`${file.name}：仅支持 JPG 和 PNG`);
        continue;
      }
      try {
        const result = await request('/api/photos', {method: 'POST', headers: {'X-Studio-Request': '1', 'Content-Type': file.type || 'application/octet-stream', 'X-Photo-Name': encodeURIComponent(file.name)}, body: file});
        if (result.duplicate) duplicates += 1;
        else imported += 1;
      } catch (error) { failures.push(`${file.name}：${error.message}`); }
    }
    const summary = [`导入 ${imported} 张`, duplicates ? `${duplicates} 张已经存在` : '', failures.length ? `${failures.length} 张失败。${failures[0]}` : ''].filter(Boolean).join('，');
    toast(summary);
  });
}

for (const control of document.querySelectorAll('[data-pick-photos]')) control.addEventListener('click', () => input.click());
input.addEventListener('change', () => {
  importPhotos(Array.from(input.files));
  input.value = '';
});
for (const eventName of ['dragover', 'dragenter']) stage.addEventListener(eventName, event => {
  if (!event.dataTransfer?.types.includes('Files')) return;
  event.preventDefault();
  if (!localBusy && !isWorking(project?.run) && !revision) stage.classList.add('import-target');
});
stage.addEventListener('dragleave', event => {
  if (!stage.contains(event.relatedTarget)) stage.classList.remove('import-target');
});
stage.addEventListener('drop', event => {
  if (!event.dataTransfer?.types.includes('Files')) return;
  event.preventDefault();
  stage.classList.remove('import-target');
  importPhotos(Array.from(event.dataTransfer.files));
});
for (const control of viewButtons) control.addEventListener('click', () => changeView(control.dataset.view));
element('show-pose').addEventListener('click', () => revealAnalysis('pose-panel'));
element('show-viewpoint').addEventListener('click', () => {
  stage.classList.toggle('scene-coverage-open');
  if (stage.classList.contains('scene-coverage-open') || stage.clientWidth > 600)
    element('viewpoint-diagram').querySelector('button')?.focus({preventScroll: true});
});
element('clear-feature').addEventListener('click', () => selectFeature(null));
workspace.addEventListener('scroll', () => {
  if (narrativeFeature && !connectionFrame) connectionFrame = requestAnimationFrame(updateEvidenceConnection);
}, true);
element('toggle-annotations').addEventListener('click', () => {
  featuresVisible = !featuresVisible;
  renderFeatureProjection(orbit);
  updateViewpoint(orbit);
});
element('reset-view').addEventListener('click', () => {
  orbit.reset();
  element('scene-view').value = '';
});
element('scene-view').addEventListener('change', event => {
  if (event.target.value) {
    manuallyExplored = true;
    orbit.setViewPreset(event.target.value, {animate: !motionReduced()});
  }
  else orbit.reset();
});
element('camera-overlay').addEventListener('change', event => {
  overlay = event.target.checked;
  updateViewport();
});
element('roll-left').addEventListener('click', () => orbit.rotateHorizon(-Math.PI / 8));
element('roll-right').addEventListener('click', () => orbit.rotateHorizon(Math.PI / 8));
element('save-front').addEventListener('click', () => { void mutate(async () => {
  const run = activeRun();
  if (!run) return;
  const previous = effectiveOrientation(run, shownAlignment());
  orbit.setFront({alignUp: true});
  const corrected = orbit.orientation;
  try { await post('/api/orientation', {revisionId: run.id, orientation: corrected}); }
  catch (error) { orbit.setOrientation(previous); throw error; }
  run.orientation = corrected;
  toast('当前正面和竖直方向已保存。');
}); });
element('clear-orientation').addEventListener('click', () => { void mutate(async () => {
  const run = activeRun();
  if (!run) return;
  await post('/api/orientation', {revisionId: run.id, orientation: null});
  run.orientation = null;
  orbit.setOrientation(effectiveOrientation(run, shownAlignment()));
  orbit.reset();
}); });
function closeIntroOverlay() {
  if (!introOverlay) return;
  introOverlay = false;
  const reveal = introReveal;
  introReveal = undefined;
  introDialog.close();
  reveal?.cancel();
  if (introPlaying) intro.stop();
  updateViewport();
  introOpener?.focus({preventScroll: true});
  introOpener = undefined;
}

function endIntroOverlay() {
  if (motionReduced() || typeof introDialog.animate !== 'function') {
    closeIntroOverlay();
    return;
  }
  introReveal = introDialog.animate([
    {opacity: 1, clipPath: 'inset(0 round 0)'},
    {opacity: 0, clipPath: 'inset(1.4% 1% round 12px)'},
  ], {duration: 320, easing: 'cubic-bezier(.22,.65,.34,1)', fill: 'forwards'});
  const reveal = introReveal;
  void reveal.finished.then(() => { if (introReveal === reveal) closeIntroOverlay(); }, () => {});
}

function startIntroOverlay(opener) {
  if (introOverlay) return;
  introOpener = opener;
  introOverlay = true;
  const motion = !motionReduced();
  introDialog.dataset.motion = String(motion);
  introSkip.querySelector('span').textContent = motion ? '跳过开场' : '返回项目';
  introDialog.showModal();
  if (motion) intro.play();
  else intro.render();
}

for (const id of ['intro-launch', 'replay-intro']) {
  element(id).addEventListener('click', event => startIntroOverlay(event.currentTarget));
}
introSkip.addEventListener('click', closeIntroOverlay);
introDialog.addEventListener('cancel', event => {
  event.preventDefault();
  closeIntroOverlay();
});
introMotion.addEventListener('change', () => {
  if (introMotion.matches && (introPlaying || introReveal)) closeIntroOverlay();
  updateViewport();
});
element('comparison-baseline').addEventListener('click', () => {
  const id = activeRun()?.comparison?.baselineRevision;
  if (id) { layout.open('history'); void getRevision(id); }
});
element('quality-preset').addEventListener('change', () => {
  fillTransport(activeRun());
  if (!element('steps').hidden) element('steps').focus();
});
element('steps').addEventListener('input', () => fillTransport(activeRun()));
element('align').addEventListener('click', () => { void mutate(async () => {
  const recaptureNote = selectedFinding?.message?.slice(0, 240);
  const steps = selectedSteps();
  if (steps === undefined) return;
  await post('/api/align', {steps, recaptureNote});
  setRevision(undefined);
}); });
function requireConfirmation(operation, findings, title) {
  if (!findings?.length) { void mutate(operation); return; }
  confirmedOperation = operation;
  message('risk-title', title);
  message('risk-message', findings[0].message || '当前采集诊断显示部分方向或照片缺少可用观测。');
  riskDialog.showModal();
}

element('train').addEventListener('click', () => {
  const operation = async () => { await post('/api/train', {acceptRisk: true}); followLatest(); changeView('result'); };
  requireConfirmation(operation, project?.run?.findings, '继续优化当前照片？');
});
element('retrain').addEventListener('click', () => {
  const run = activeRun();
  const steps = selectedSteps();
  if (!run?.canRetrain || steps === undefined) return;
  const operation = async () => {
    await post('/api/retrain', {revisionId: run.id, steps, acceptRisk: true});
    setRevision(undefined);
    changeView('result');
  };
  requireConfirmation(operation, run.findings, '使用保存的配准重新训练？');
});
riskDialog.addEventListener('close', () => {
  const operation = confirmedOperation;
  confirmedOperation = undefined;
  if (riskDialog.returnValue === 'continue' && operation) void mutate(operation);
  riskDialog.returnValue = 'close';
});
element('cancel').addEventListener('click', () => { void mutate(() => post('/api/cancel')); });
element('request-advice').addEventListener('click', () => { void mutate(() => post('/api/advice')); });
element('focus-photo').addEventListener('click', () => {
  const camera = shownAlignment()?.cameras?.find(item => item.id === selectedPhoto);
  if (!camera) return;
  dialog.close();
  changeView('coverage');
  orbit.highlight(camera.position, {animate: !motionReduced()});
  pointCanvas.focus();
});
element('remove-photo').addEventListener('click', () => { void mutate(async () => {
  await post('/api/photo/remove', {id: selectedPhoto});
  selectedPhoto = undefined;
  dialog.close();
}); });
const capture = mountCapture({
  pictureButton: element('capture-png'), clipButton: element('capture-clip'),
  getCanvas: () => !splatCanvas.hidden ? splatCanvas : !pointCanvas.hidden ? pointCanvas : element('welcome').hidden ? null : element('welcome-art'),
  getOverlay: () => overlay && !splatCanvas.hidden && !pointCanvas.hidden ? pointCanvas : null,
  getCaption: () => element('welcome').hidden ? element('viewport-caption').textContent : '开场演示 · 照片到高斯场景',
  captureFrame: consume => !splatCanvas.hidden && (renderer?.captureFrame(consume) ?? false),
  onClip: recording => {
    element('recording-status').hidden = !recording;
    message('panel-capture-clip', recording ? '停止录制并保存' : '录制视口短片');
    updateViewport();
  },
  toast,
});
element('panel-capture-png').addEventListener('click', capture.picture);
element('panel-capture-clip').addEventListener('click', () => capture.isRecording() ? capture.stop() : capture.record());
element('panel-export-ply').addEventListener('click', () => element('export').click());
element('panel-export-report').addEventListener('click', () => element('export-project').click());
const navMode = Array.from(document.querySelectorAll('[data-nav-mode]'));
for (const control of navMode) control.addEventListener('click', () => {
  const value = control.dataset.navMode;
  if (!orbit.setNavigationMode(value)) return;
  stage.dataset.navigation = value;
  message('viewport-navigation-hint', value === 'pan'
    ? '拖动平移 · 滚动缩放 · F 聚焦'
    : '拖动旋转 · Shift + 拖动平移 · 滚动缩放 · F 聚焦');
  for (const button of navMode) pressed(button, button.dataset.navMode === value);
});
element('motion-toggle').checked = reduceMotion;
element('motion-toggle').addEventListener('change', event => {
  reduceMotion = event.target.checked;
  try { localStorage.setItem(motionPreference, reduceMotion ? '1' : '0'); } catch { /* Optional browser preference. */ }
  if (motionReduced()) {
    centreTransition = undefined;
    cameraTransition = undefined;
    if (introPlaying || introReveal) closeIntroOverlay();
  }
  updateViewport();
});
window.setInterval(() => {
  if (!document.hidden && project) updateIndicators(activeRun());
}, 1100);
new ResizeObserver(() => {
  renderer?.resize();
  comparison.resize();
  welcomeArt.render();
  rotationChanged(orbit);
}).observe(stage);
new ResizeObserver(() => { if (introOverlay) intro.render(); }).observe(introDialog);
const stageHead = stage.querySelector('.stage-head');
new ResizeObserver(() => {
  stage.style.setProperty('--stage-head-bottom', `${stageHead.offsetTop + stageHead.offsetHeight}px`);
}).observe(stageHead);
void poll();
