import {angleBetween} from './viewpoint.mjs';
import {clamp, cross, dot, magnitude, perspective, sub, unit, vector} from './view-geometry.mjs';

const PHOTO_ID = /^[a-f0-9]{64}$/;
const MEASUREMENT = 'gaussian-studio/region-inspection-v1';
const RADIAL_BANDS = [.25, .5, .75, 1];
const boundCount = value => Number.isSafeInteger(value) && value >= 0;
const validStep = value => Number.isInteger(value) && value >= 1 && value <= 30000;
const format = new Intl.NumberFormat('zh-CN', {maximumFractionDigits: 1});

export function photoBearing(position, surface, source) {
  if (!vector(position) || !vector(surface) || !vector(source)) return undefined;
  const view = sub(position, surface), camera = sub(source, surface);
  return magnitude(view) > 1e-8 && magnitude(camera) > 1e-8 ? angleBetween(unit(view), unit(camera)) : undefined;
}

export function photoDisplayRoll(camera, worldUp) {
  if (!vector(camera?.forward) || !vector(camera.up) || !vector(worldUp)) return 0;
  const forward = unit(camera.forward), right = unit(cross(forward, camera.up));
  const up = cross(right, forward);
  const horizontal = dot(worldUp, right), vertical = dot(worldUp, up);
  return Math.hypot(horizontal, vertical) > .25 ? -Math.atan2(horizontal, vertical) : 0;
}

export function sourcePhotos(item, cameras, eye, lookupPhoto, worldUp) {
  if (!item?.evidence?.photoIds?.length || !Array.isArray(cameras)) return [];
  const cameraById = new Map(cameras.map(camera => [camera.id, camera]));
  return item.evidence.photoIds.flatMap(id => {
    if (typeof id !== 'string' || !PHOTO_ID.test(id)) return [];
    const camera = cameraById.get(id), photo = lookupPhoto?.(id);
    if (!camera || !vector(camera.position) || !photo || photo.url !== `/api/photo/${id}`) return [];
    return [{id, url: photo.url, name: String(photo.name || '已配准来源照片').slice(0, 140), position: camera.position,
             bearing: photoBearing(eye, item.position, camera.position), roll: photoDisplayRoll(camera, worldUp)}];
  }).sort((a, b) => (a.bearing ?? Infinity) - (b.bearing ?? Infinity));
}

function markScreen(item, orbit, width, height) {
  const frame = orbit.frame;
  const anchor = perspective(frame, width, height).point(item.position);
  if (!anchor || anchor[0] < 0 || anchor[0] > width || anchor[1] < 0 || anchor[1] > height) return null;
  const focal = height / (2 * Math.tan(frame.fov * Math.PI / 360));
  return {x: anchor[0], y: anchor[1], radius: clamp(focal * item.radius / anchor[2], 22, Math.min(width, height) * .17)};
}

export function inspectionRequest(revisionId, item, step, comparisonStep, checkpoints) {
  if (typeof revisionId !== 'string' || !revisionId || !item?.id || !validStep(step) || !checkpoints.includes(step)) return null;
  const request = {revisionId, annotationId: item.id, step};
  if (validStep(comparisonStep) && comparisonStep !== step && checkpoints.includes(comparisonStep)) request.comparisonStep = comparisonStep;
  return request;
}

function validRegion(region) {
  return region && Number.isFinite(region.radius) && region.radius > 0
    && ['centres', 'totalCentres', 'occupiedCells', 'totalCells'].every(key => boundCount(region[key]))
    && region.centres <= region.totalCentres && region.occupiedCells <= region.totalCells
    && (region.radialBands === undefined || (
      Array.isArray(region.radialBands) && region.radialBands.length === RADIAL_BANDS.length
      && region.radialBands.every((band, index) => band?.maxRadiusFraction === RADIAL_BANDS[index] && boundCount(band.centres))
      && region.radialBands.reduce((sum, band) => sum + band.centres, 0) === region.centres));
}

export function checkedInspection(result, request, coordinateFrame) {
  if (!request || result?.schema !== MEASUREMENT || result.revisionId !== request.revisionId
      || result.annotationId !== request.annotationId || result.step !== request.step
      || (coordinateFrame && result.coordinateFrame !== coordinateFrame) || !validRegion(result.region)) return null;
  const other = result.comparison;
  if (request.comparisonStep === undefined) return other ? null : result;
  if (!other || other.step !== request.comparisonStep || !validRegion(other.region)
      || other.region.radius !== result.region.radius || other.region.totalCells !== result.region.totalCells
      || other.centresDelta !== result.region.centres - other.region.centres
      || other.occupiedCellsDelta !== result.region.occupiedCells - other.region.occupiedCells
      || !boundCount(other.sharedOccupiedCells)
      || other.sharedOccupiedCells > Math.min(result.region.occupiedCells, other.region.occupiedCells)) return null;
  return result;
}

export function mountViewportInspector(stage, {lookupPhoto, onSelect, onMatch, onOpenPhoto, onClean, onInspect, onIsolate} = {}) {
  const doc = stage.ownerDocument;
  const locate = id => stage.querySelector(`#${id}`);
  const get = name => locate(`viewport-inspector-${name}`);
  const openButton = locate('open-viewport-inspector'), cleanButton = locate('toggle-clean-scene');
  const panel = locate('viewport-detail-inspector'), spotlight = get('spotlight');
  const film = get('film'), photo = get('photo'), select = get('comparison');
  const measure = get('measure'), runMeasure = get('measure-run');
  let state = {}, active, open = false, chosenPhoto, comparison, photoKey, filmKey, stepKey;
  let referenceRoll = 0, photoFitKey;
  let measurementKey, measurementValue, measurementStatus = '';
  let isolationPending = false, isolationStatus = '';
  const requests = new Map();

  const text = (element, value) => { if (element.textContent !== value) element.textContent = value; };
  const items = () => state.items ?? [];
  const checkpoints = () => [...new Set((state.checkpoints ?? []).map(value => typeof value === 'object' ? value.step : value)
    .filter(validStep))].sort((a, b) => a - b);
  const currentFeature = () => items().find(item => item.id === active);
  const currentCamera = () => state.orbit?.frame;
  const frame = context => context.alignment?.coordinateFrame ?? 'final';
  const sourcesFor = item => sourcePhotos(item, state.alignment?.cameras, currentCamera()?.eye, lookupPhoto,
                                        state.orbit?.orientation?.up);
  const move = (photoId, item) => { if (photoId && item) onMatch?.(photoId, item); };

  function focusPanel() {
    get('title').focus({preventScroll: true});
  }

  function show(id, {focus = false, navigate = false, select = false} = {}) {
    if (!state.visible || state.clean || !items().length) return;
    const item = items().find(entry => entry.id === id) ?? currentFeature() ?? items()[0];
    const changed = active !== item.id;
    open = true;
    active = item.id;
    if (changed) {
      chosenPhoto = undefined;
      if (state.isolationId && state.isolationId !== active) void isolate(null);
    }
    if (select && state.selectedId !== active) onSelect?.(active);
    render();
    if (focus) focusPanel();
    if (navigate) move(chosenPhoto, item);
  }

  function hide(restoreFocus = false) {
    open = false;
    render();
    if (restoreFocus && !openButton.hidden) openButton.focus({preventScroll: true});
  }

  function travel(direction) {
    const index = items().findIndex(item => item.id === active);
    const item = items()[index + direction];
    if (item) show(item.id, {navigate: true, select: true});
  }

  function paintPhotos(sources) {
    const choice = sources.find(source => source.id === chosenPhoto) ?? sources[0];
    chosenPhoto = choice?.id;
    if (photoKey !== chosenPhoto) {
      photoKey = chosenPhoto;
      photo.hidden = !choice;
      photo.alt = choice?.name ?? '';
      if (choice) {
        photo.src = choice.url;
        get('reference').classList.remove('photo-arrived');
      } else photo.removeAttribute('src');
    }
    referenceRoll = choice?.roll ?? 0;
    const aligned = Math.abs(referenceRoll) >= .045;
    text(get('photo-name'), choice ? `${aligned ? '直立对照 · ' : ''}${choice.name}` : '当前细节的来源照片不可用');
    fitOriginal();
    const ordered = [...sources].sort((a, b) => a.id.localeCompare(b.id));
    const signature = ordered.map(item => item.id).join(',');
    if (filmKey !== signature) {
      filmKey = signature;
      film.replaceChildren(...ordered.map(item => {
        const button = doc.createElement('button');
        button.type = 'button';
        button.className = 'quiet';
        button.dataset.photoId = item.id;
        button.title = item.name;
        button.setAttribute('aria-label', item.name);
        const img = doc.createElement('img');
        img.alt = '';
        img.loading = 'lazy';
        img.src = item.url;
        button.append(img);
        button.addEventListener('click', () => { chosenPhoto = item.id; render(); move(item.id, currentFeature()); });
        return button;
      }));
    }
    for (const button of film.children) {
      const pressed = String(button.dataset.photoId === chosenPhoto);
      if (button.getAttribute('aria-pressed') !== pressed) button.setAttribute('aria-pressed', pressed);
    }
    film.hidden = ordered.length < 2;
    get('match').disabled = !choice;
    get('original').disabled = !choice;
    return choice;
  }

  function fitOriginal() {
    if (photo.hidden || !photo.naturalWidth || !photo.naturalHeight) return;
    const width = photo.clientWidth, height = photo.clientHeight;
    if (!width || !height) return;
    const roll = Math.abs(referenceRoll) >= .045 ? referenceRoll : 0;
    const key = `${photoKey}:${width}:${height}:${photo.naturalWidth}:${photo.naturalHeight}:${roll}`;
    if (key === photoFitKey) return;
    photoFitKey = key;
    const fit = Math.min(width / photo.naturalWidth, height / photo.naturalHeight);
    const cosine = Math.abs(Math.cos(roll)), sine = Math.abs(Math.sin(roll));
    const rotatedWidth = fit * (cosine * photo.naturalWidth + sine * photo.naturalHeight);
    const rotatedHeight = fit * (sine * photo.naturalWidth + cosine * photo.naturalHeight);
    const scale = Math.min(1, width / rotatedWidth, height / rotatedHeight);
    photo.style.setProperty('--reference-roll', `${roll.toFixed(5)}rad`);
    photo.style.setProperty('--reference-fit', scale.toFixed(4));
  }

  function mark(item) {
    const viewport = state.viewport;
    if (state.markerStates?.get(item.id) !== 'onscreen' || !state.orbit || !viewport) { spotlight.hidden = true; return; }
    const bounds = viewport.getBoundingClientRect(), parent = stage.getBoundingClientRect();
    const position = markScreen(item, state.orbit, bounds.width, bounds.height);
    spotlight.hidden = !position;
    if (!position) return;
    spotlight.style.setProperty('--spot-x', `${(position.x + bounds.left - parent.left).toFixed(1)}px`);
    spotlight.style.setProperty('--spot-y', `${(position.y + bounds.top - parent.top).toFixed(1)}px`);
    spotlight.style.setProperty('--spot-radius', `${position.radius.toFixed(1)}px`);
  }

  function rowsFor(value) {
    if (!value) return [];
    const formatDelta = delta => delta > 0 ? `+${format.format(delta)}` : format.format(delta);
    const {region, comparison: other} = value;
    const rows = [['测量检查点', `${format.format(value.step)} 步`],
                  ['区域中心数', `${format.format(region.centres)} / ${format.format(region.totalCentres)}`],
                  ['占用网格', `${format.format(region.occupiedCells)} / ${format.format(region.totalCells)}`]];
    if (other) rows.push(['中心数变化', formatDelta(other.centresDelta)],
                         ['占用格变化', formatDelta(other.occupiedCellsDelta)],
                         ['共有占用格', format.format(other.sharedOccupiedCells)]);
    return rows;
  }

  function paintRadial(region) {
    const series = region?.radialBands;
    const container = get('radial');
    container.hidden = !series || !region.centres;
    if (container.hidden) return;
    const chart = container.querySelector('[role="img"]');
    const descriptions = [];
    chart.replaceChildren(...series.map((band, index) => {
      const start = index === 0 ? 0 : RADIAL_BANDS[index - 1] * 100;
      const end = band.maxRadiusFraction * 100;
      const description = `${start}–${end}% 半径内 ${format.format(band.centres)} 个中心`;
      const segment = doc.createElement('i');
      segment.title = description;
      segment.style.width = `${band.centres / region.centres * 100}%`;
      descriptions.push(description);
      return segment;
    }));
    chart.setAttribute('aria-label', descriptions.join('；'));
  }

  function paintMeasure(item) {
    const available = checkpoints();
    const signature = JSON.stringify([state.revisionId, state.step, available]);
    if (signature !== stepKey) {
      stepKey = signature;
      if (comparison === state.step || !available.includes(comparison)) comparison = undefined;
      const option = (value, label) => {
        const node = doc.createElement('option');
        node.value = value;
        node.textContent = label;
        return node;
      };
      select.replaceChildren(option('', '单次测量'), ...available.filter(value => value !== state.step)
        .map(value => option(String(value), `${format.format(value)} 步`)));
      select.value = comparison === undefined ? '' : String(comparison);
    }
    const body = inspectionRequest(state.revisionId, item, state.step, comparison, available);
    measure.hidden = !onInspect || !body;
    if (measure.hidden) return;
    const identity = JSON.stringify([frame(state), body]);
    const current = requests.get(identity);
    const value = current?.result;
    const status = current?.error ?? (current?.pending ? '正在读取该检查点的中心数据' : '在固定空间范围内统计高斯中心和占用网格');
    if (measurementKey !== identity || measurementValue !== value) {
      measurementKey = identity;
      measurementValue = value;
      get('measure-result').replaceChildren(...rowsFor(value).flatMap(([label, number]) => {
        const term = doc.createElement('dt'), datum = doc.createElement('dd');
        term.textContent = label; datum.textContent = number;
        return [term, datum];
      }));
      paintRadial(value?.region);
    }
    if (measurementStatus !== status) { measurementStatus = status; text(get('measure-status'), status); }
    runMeasure.disabled = Boolean(current?.pending || value);
    text(runMeasure, value ? '测量完成' : '测量所选区域');
    const isolated = state.isolationId === item.id;
    get('isolation').hidden = !onIsolate || !(isolated || state.canIsolate && value?.region.centres > 0 || isolationStatus);
    const isolateButton = get('isolate');
    isolateButton.disabled = isolationPending || !isolated && !(state.canIsolate && value?.region.centres > 0);
    isolateButton.setAttribute('aria-pressed', String(isolated));
    text(isolateButton, isolated ? '恢复完整场景' : '仅显示测量区域');
    text(get('isolate-status'), isolationStatus || (isolated ? '区域预览已开启' : ''));
  }

  async function isolate(item) {
    if (!onIsolate || isolationPending) return;
    isolationPending = true;
    isolationStatus = '';
    render();
    try {
      if (await onIsolate(item) === false) throw new Error('区域预览未完成');
      if (item && (item.id !== active || !state.canIsolate)) await onIsolate(null);
    } catch {
      if (item) {
        try { await onIsolate(null); } catch { /* The renderer owns recovery of the unmodified scene. */ }
        isolationStatus = '无法开启区域预览，已请求恢复完整场景。';
      } else isolationStatus = '无法恢复完整场景，可再试一次。';
    } finally {
      isolationPending = false;
      render();
    }
  }

  async function inspect() {
    const body = inspectionRequest(state.revisionId, currentFeature(), state.step, comparison, checkpoints());
    if (!body || !onInspect) return;
    const coordinateFrame = frame(state);
    const identity = JSON.stringify([coordinateFrame, body]);
    if (requests.get(identity)?.pending || requests.get(identity)?.result) return;
    const entry = {pending: true};
    requests.set(identity, entry);
    if (requests.size > 18) requests.delete(requests.keys().next().value);
    render();
    try {
      const response = await onInspect(body);
      const value = checkedInspection(response?.inspection ?? response, body, coordinateFrame);
      if (!value) throw new Error('无法核对当前区域的测量');
      entry.result = value;
    } catch {
      entry.error = '当前区域暂时无法测量，可再试一次。';
    } finally {
      entry.pending = false;
      render();
    }
  }

  function render() {
    cleanButton.hidden = !state.visible || !onClean;
    cleanButton.setAttribute('aria-pressed', String(Boolean(state.clean)));
    openButton.hidden = !state.visible || !items().length || Boolean(state.clean);
    const item = currentFeature();
    panel.hidden = !open || openButton.hidden || !item;
    const focused = String(!panel.hidden);
    if (stage.dataset.detailInspector !== focused) stage.dataset.detailInspector = focused;
    openButton.setAttribute('aria-expanded', String(!panel.hidden));
    if (panel.hidden) { spotlight.hidden = true; return; }
    const sources = sourcesFor(item);
    const choice = paintPhotos(sources);
    text(get('title'), item.label);
    text(get('kind'), item.evidence.method === 'multiview-landmarks' ? '多视角三角测量' : '实测结构区域');
    const error = item.evidence.reprojectionPx, pointCount = item.evidence.pointCount;
    text(get('proof'), Number.isFinite(error) ? `中位重投影误差 ${format.format(error)} px`
      : boundCount(pointCount) ? `${format.format(pointCount)} 个实测稀疏点` : '来源照片支持此区域');
    text(get('sources'), `${format.format(item.evidence.support)} 张`);
    text(get('bearing'), Number.isFinite(choice?.bearing) ? `${format.format(choice.bearing)}°` : '—');
    const summary = state.annotationSummary?.annotationId === item.id ? state.annotationSummary.text
      : typeof state.annotationSummary === 'string' && state.selectedId === item.id ? state.annotationSummary : '';
    const snippet = typeof summary === 'string' ? summary.trim().slice(0, 132) : '';
    get('context').hidden = !snippet;
    text(get('context'), snippet);
    const index = items().findIndex(entry => entry.id === item.id);
    text(get('progress'), `${index + 1} / ${items().length} 处细节`);
    get('previous').disabled = index <= 0;
    get('next').disabled = index >= items().length - 1;
    mark(item);
    paintMeasure(item);
  }

  openButton.addEventListener('click', () => open ? hide(true) : show(state.selectedId, {focus: true, select: true}));
  get('close').addEventListener('click', () => hide(true));
  cleanButton.addEventListener('click', () => onClean?.(!state.clean));
  get('previous').addEventListener('click', () => travel(-1));
  get('next').addEventListener('click', () => travel(1));
  get('match').addEventListener('click', () => move(chosenPhoto, currentFeature()));
  get('original').addEventListener('click', () => { if (chosenPhoto) onOpenPhoto?.(chosenPhoto); });
  photo.addEventListener('load', () => { fitOriginal(); get('reference').classList.add('photo-arrived'); });
  photo.addEventListener('error', () => { photo.hidden = true; });
  select.addEventListener('change', () => { comparison = select.value === '' ? undefined : Number(select.value); render(); });
  runMeasure.addEventListener('click', () => void inspect());
  get('isolate').addEventListener('click', () => {
    const item = currentFeature();
    if (item && !get('isolate').disabled) void isolate(state.isolationId === item.id ? null : item);
  });
  panel.addEventListener('keydown', event => {
    if (event.key === 'Escape') { event.stopPropagation(); hide(true); }
  });

  return {
    update(next) {
      const previous = state;
      state = next;
      if (previous.revisionId !== next.revisionId || frame(previous) !== frame(next)) {
        requests.clear();
        active = undefined;
        open = false;
        chosenPhoto = undefined;
        comparison = undefined;
        isolationStatus = '';
      }
      if (open && next.selectedId !== previous.selectedId && items().some(item => item.id === next.selectedId)) {
        active = next.selectedId;
        chosenPhoto = undefined;
      }
      if (open && !currentFeature()) open = false;
      render();
    },
    show,
    hide,
  };
}
