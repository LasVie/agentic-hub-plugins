import { durationText } from './timeline.mjs';

const format = new Intl.NumberFormat('zh-CN', {maximumFractionDigits: 2});
const units = (number, suffix = '') => Number.isFinite(number) ? `${format.format(number)}${suffix}` : '不可用';
const memory = value => Number.isFinite(value) ? `${format.format(value / (1024 ** 3))} GiB` : '不可用';
const percent = number => units(number, '%');
const measuredTime = value => durationText(value) || '不可用';

function seriesOf(run) {
  const byStep = new Map();
  for (const point of [...(run?.snapshots ?? []), ...(run?.metrics ?? [])]) {
    if (!Number.isFinite(point.step) || !Number.isFinite(point.count)) continue;
    const elapsedSeconds = Number.isFinite(point.elapsedSeconds) ? point.elapsedSeconds : byStep.get(point.step)?.elapsedSeconds;
    byStep.set(point.step, {step: point.step, count: point.count, elapsedSeconds});
  }
  return [...byStep.values()].sort((a, b) => a.step - b.step).slice(-72);
}

function drawPlot(canvas, samples, axis, field, color, baseline) {
  const {width, height} = canvas.getBoundingClientRect();
  if (!width || !height) return;
  const ratio = Math.min(devicePixelRatio || 1, 1.6);
  const pixels = [Math.max(1, Math.round(width * ratio)), Math.max(1, Math.round(height * ratio))];
  if (canvas.width !== pixels[0] || canvas.height !== pixels[1]) [canvas.width, canvas.height] = pixels;
  const context = canvas.getContext('2d');
  context.setTransform(pixels[0] / width, 0, 0, pixels[1] / height, 0, 0);
  context.clearRect(0, 0, width, height);
  const pad = 5;
  const values = samples.map(point => point[field]);
  const maximum = Math.max(baseline ?? 0, ...values);
  const minimum = baseline !== undefined ? 0 : Math.max(0, Math.min(...values) * .93);
  const start = samples[0][axis];
  const extent = Math.max(.001, samples.at(-1)[axis] - start);
  const map = sample => [pad + (width - 2 * pad) * (sample[axis] - start) / extent,
    height - pad - (height - 2 * pad) * (sample[field] - minimum) / Math.max(1, maximum - minimum)];
  context.strokeStyle = '#7892ae33';
  context.lineWidth = 1;
  for (const y of [height * .2, height * .52, height * .84]) {
    context.beginPath();
    context.moveTo(pad, y);
    context.lineTo(width - pad, y);
    context.stroke();
  }
  const path = samples.map(map);
  const first = path[0];
  const last = path.at(-1);
  if (path.length > 1) {
    const shade = context.createLinearGradient(0, 0, 0, height);
    shade.addColorStop(0, `rgba(${color},.24)`);
    shade.addColorStop(1, `rgba(${color},0)`);
    context.beginPath();
    context.moveTo(first[0], height);
    path.forEach(([x, y]) => context.lineTo(x, y));
    context.lineTo(last[0], height);
    context.closePath();
    context.fillStyle = shade;
    context.fill();
    context.beginPath();
    context.moveTo(...first);
    path.slice(1).forEach(([x, y]) => context.lineTo(x, y));
    context.strokeStyle = `rgb(${color})`;
    context.lineWidth = 1.6;
    context.stroke();
  }
  context.beginPath();
  context.arc(...last, 2.3, 0, Math.PI * 2);
  context.fillStyle = `rgb(${color})`;
  context.fill();
}

function rows(root, values) {
  root.replaceChildren(...values.map(([label, value, help]) => {
    const row = document.createElement('div');
    const term = document.createElement('dt');
    const definition = document.createElement('dd');
    term.textContent = label;
    if (help) term.title = help;
    definition.textContent = value;
    row.append(term, definition);
    return row;
  }));
}

export function mountTelemetry(root) {
  const element = id => root.querySelector(`#${id}`);
  const progress = element('native-progress');
  const figures = element('runtime-series');
  let measurements = [];
  let timed = [];
  let total;
  let signature;
  function paint() {
    if (figures.hidden || !measurements.length) return;
    if (timed.length > 1) drawPlot(element('step-chart'), timed, 'elapsedSeconds', 'step', '255,205,155', total);
    const axis = timed.length === measurements.length ? 'elapsedSeconds' : 'step';
    drawPlot(element('splat-chart'), measurements, axis, 'count', '130,224,193');
  }
  const observer = new ResizeObserver(paint);
  observer.observe(figures);

  function update({run, system, diskFree, rendering, framesPerSecond}) {
    measurements = seriesOf(run);
    timed = measurements.filter(point => Number.isFinite(point.elapsedSeconds));
    const recent = measurements.at(-1);
    total = run?.steps || undefined;
    const current = Math.max(run?.step ?? 0, recent?.step ?? 0);
    const currentStep = total && (run.stage === 'training' || measurements.length) ? current : null;
    element('live-step-count').textContent = currentStep !== null ? `${units(currentStep)} / ${units(total)}` : '—';
    element('live-splat-count').textContent = recent ? units(recent.count) : '—';
    element('live-eta').textContent = run?.stage === 'training' ? measuredTime(run.performance?.etaSeconds) : '—';
    progress.hidden = currentStep === null;
    if (!progress.hidden) {
      progress.max = total;
      progress.value = Math.min(total, currentStep);
    }
    const currentSample = Math.round(framesPerSecond ?? 0);
    const key = JSON.stringify([run?.id, run?.resource, run?.elapsedSeconds, run?.trainingSeconds, run?.alignmentSeconds, run?.performance, run?.featureStats, system, diskFree, currentSample, rendering, measurements]);
    if (key === signature) return;
    signature = key;
    figures.hidden = measurements.length === 0;
    if (!figures.hidden) {
      const first = measurements[0];
      const range = timed.length === measurements.length
        ? `${measuredTime(first.elapsedSeconds)} – ${measuredTime(recent.elapsedSeconds)}`
        : '按优化步排列 · 未留存完整时间采样';
      element('chart-sample-range').textContent = `${units(measurements.length)} 个实测记录 · ${range}`;
      element('step-history').hidden = timed.length < 2;
      element('step-chart').setAttribute('aria-label', `步数实测曲线，${units(first.step)} 到 ${units(recent.step)} 步`);
      element('splat-chart').setAttribute('aria-label', `高斯数量实测曲线，${units(first.count)} 到 ${units(recent.count)} 个`);
      window.requestAnimationFrame(paint);
    }
    const process = run?.resource;
    const stageElapsed = ['aligning','training'].includes(run?.stage) ? run.elapsedSeconds : null;
    const sampleInfo = run?.performance?.sampleSeconds;
    const rates = [
      ['优化速度', units(run?.performance?.stepsPerSecond, ' 步/秒'), Number.isFinite(sampleInfo) ? `最近 ${units(sampleInfo)} 秒实测` : '实际步速采样未稳定'],
      ['当前阶段耗时', Number.isFinite(stageElapsed) ? measuredTime(stageElapsed) : '—'],
      ['上次配准', run?.alignmentSeconds === undefined ? '—' : measuredTime(run.alignmentSeconds)],
      ['上次训练', Number.isFinite(run?.trainingSeconds) ? measuredTime(run.trainingSeconds) : '—'],
    ];
    const feature = run?.featureStats;
    if (feature) {
      for (const [key, label] of [['images','特征图像'],['keypoints','实测关键点'],['verifiedPairs','验证图像对'],['inlierMatches','几何内点匹配']]) {
        if (Number.isFinite(feature[key])) rates.push([label, units(feature[key])]);
      }
    }
    rows(element('runtime-stage-measures'), rates);
    rows(element('runtime-measures'), [
      ['系统 CPU', percent(system?.cpuPercent), '全系统各逻辑核心平均利用率'],
      ['工作组 CPU（1 核 = 100%）', percent(process?.cpuCorePercent), '相对于一个逻辑核心，进程组总和可超过 100%'],
      ['工作进程驻留内存', memory(process?.rssBytes), '本 App 进程组取样总和'],
      ['已采样峰值', memory(process?.peakRssBytes)],
      ['系统已用统一内存', memory(system?.unifiedUsedBytes), '实测活跃、常驻和压缩器占用的物理页总和'],
      ['统一内存总量', memory(system?.unifiedTotalBytes)],
      ['GPU 利用率', Number.isFinite(system?.gpuPercent) ? percent(system.gpuPercent) : '当前不可采样', system?.gpuReason || '当前接口未提供可靠指标'],
      ['WebGL 渲染帧率', rendering && currentSample > 0 ? `${currentSample} 帧/秒` : rendering ? '等待采样' : '—', '仅统计可见三维场景完成的渲染帧'],
      ['项目磁盘可用', memory(diskFree ?? process?.freeBytes)],
    ]);
  }

  return {update};
}
