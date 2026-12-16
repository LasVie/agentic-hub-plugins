const locale = new Intl.NumberFormat('zh-CN', {maximumFractionDigits: 1});
const smallNumber = new Intl.NumberFormat('zh-CN', {maximumFractionDigits: 3});
const clean = value => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const digits = (value, unit = '') => clean(value) ? `${locale.format(value)}${unit}` : '—';
const duration = value => clean(value) && value >= 1000 ? digits(value / 1000, ' 秒') : digits(value, ' ms');
const stages = {aligning: '正在配准', checkpoint: '配准完成 · 待复核', training: '正在优化', complete: '已完成重建',
  cancelled: '已停止 · 保留记录', error: '运行中止 · 查看诊断'};
const lanes = {stage: '正在复核重建', exploration: '正在分析当前视点', answer: '正在回答问题'};
const outcomes = {commented: '已核对本机证据', unavailable: '本机角色暂不可用', error: '本次请求未完成',
  busy: '本机角色繁忙', cancelled: '上次请求已取消', invalid: '本次结果待核对'};

export function frameCadence() {
  let start, previous, count = 0;
  const intervals = [];
  return {
    reset() { start = previous = undefined; count = 0; intervals.length = 0; },
    sample(now) {
      if (previous === undefined || now < previous) {
        start = previous = now;
        count = 0;
        intervals.length = 0;
        return null;
      }
      const interval = now - previous;
      if (!interval) return null;
      count += 1;
      if (intervals.length < 240) intervals.push(interval);
      previous = now;
      const window = now - start;
      if (window < 800) return null;
      const frameIntervalMs = window / count;
      const p95FrameIntervalMs = count >= 10 && count === intervals.length
        ? intervals.sort((a, b) => a - b)[Math.ceil(count * .95) - 1] : undefined;
      start = now;
      count = 0;
      intervals.length = 0;
      return {rate: 1000 / frameIntervalMs, frameIntervalMs, p95FrameIntervalMs, sampledAt: now};
    },
  };
}

function reconstruction({run, alignment, snapshot, archive}) {
  const {summary} = alignment ?? {};
  const snapshots = (run?.snapshots ?? []).slice(-36);
  const latest = snapshots.at(-1);
  const measure = run?.metrics?.at(-1);
  const preview = Boolean(alignment?.preview);
  const optimizing = run?.stage === 'training' && !preview;
  const chosen = snapshot && snapshot.step !== latest?.step;
  const train = !preview && (optimizing || Boolean(snapshot));
  const record = chosen || !optimizing || latest?.step > measure?.step ? snapshot : measure ?? snapshot;
  const features = run?.featureStats;
  const status = stages[run?.stage] ?? '等待照片';
  const measurements = train && summary ? [
    clean(summary.registered) && clean(summary.total) ? `${digits(summary.registered)}/${digits(summary.total)} 相机` : '',
    clean(summary.meanReprojectionError) ? `${smallNumber.format(summary.meanReprojectionError)} px` : '',
  ].filter(Boolean) : [];
  const caption = [archive ? '历史版本' : '', preview && run?.stage !== 'aligning' ? '正在查看配准记录' : status,
    ...measurements].filter(Boolean).join(' · ');
  return {
    caption, tier: optimizing ? 'active' : run?.stage === 'aligning' ? 'active' : run?.stage === 'complete' ? 'ready' : 'idle',
    fields: train ? [
      [chosen ? '所选快照' : '训练步数', clean(record?.step ?? run?.step) && clean(run?.steps) ? `${digits(record?.step ?? run.step)} / ${digits(run.steps)}` : '—'],
      ['高斯数量', digits(record?.count)],
      [optimizing && !chosen ? '优化速度' : '上次配准', optimizing && !chosen ? digits(run?.performance?.stepsPerSecond, ' 步/秒')
        : clean(run?.alignmentSeconds) ? duration(run.alignmentSeconds * 1000) : '—'],
    ] : [
      ['已配准相机', clean(summary?.registered) && clean(summary?.total) ? `${digits(summary.registered)} / ${digits(summary.total)}` : '—'],
      ['重投影误差', clean(summary?.meanReprojectionError) ? `${smallNumber.format(summary.meanReprojectionError)} px` : '—'],
      [clean(summary?.points) || !clean(features?.verifiedPairs) ? '稀疏点' : '已验证图像对', digits(summary?.points ?? features?.verifiedPairs)],
    ],
    traceName: train ? '已保存高斯数量' : '已保存配准相机',
    trace: train ? snapshots.filter(item => clean(item.step) && clean(item.count)).map(item => [item.step, item.count])
      : (run?.alignmentFrames ?? []).slice(-24).filter(item => clean(item.frame) && clean(item.registered)).map(item => [item.frame, item.registered]),
  };
}

function device({system, render, rendering}, now) {
  const current = rendering && clean(render?.rate) && render.rate > 0;
  const memory = system?.unifiedUsedBytes, total = system?.unifiedTotalBytes;
  const validMemory = clean(memory) && clean(total) && memory <= total && total > 0;
  const measured = clean(system?.measuredAt);
  const fresh = measured && now / 1000 - system.measuredAt < 8;
  const cpu = clean(system?.cpuPercent) && system.cpuPercent <= 100 ? system.cpuPercent : null;
  const gpu = clean(system?.gpuPercent) && system.gpuPercent <= 100 ? system.gpuPercent : null;
  return {
    caption: measured ? fresh ? '最近设备采样' : '设备采样未刷新' : '等待设备采样',
    tier: fresh ? 'ready' : 'idle',
    fields: {'cpu': digits(cpu, '%'),
      'memory': validMemory ? `${digits(memory / 2 ** 30)} / ${digits(total / 2 ** 30)} GiB` : '—',
      'fps': current ? digits(render.rate, ' FPS') : rendering ? '采样中' : '—',
      'gpu': gpu === null ? '不可采样' : digits(gpu, '%')},
    cpuSample: fresh && cpu !== null ? [system.measuredAt * 1000, cpu] : null,
    memorySample: fresh && validMemory ? [system.measuredAt * 1000, 100 * memory / total] : null,
    sample: current && clean(render.sampledAt) && clean(render.frameIntervalMs) && render.frameIntervalMs > 0
      ? [render.sampledAt, render.frameIntervalMs] : null,
    slow: current ? render.p95FrameIntervalMs : undefined,
  };
}

function storedTimings(run, assistant) {
  const measures = [];
  for (const records of [run?.aiFeed?.entries, assistant?.entries]) {
    const ids = new Set();
    for (const entry of (records ?? []).slice(-32).reverse()) {
      if (!entry || typeof entry !== 'object') continue;
      const stamp = Date.parse(entry.createdAt);
      if (!entry.id || ids.has(entry.id) || entry.source !== 'workswarm-app-role' || entry.textMode !== 'verified-choice'
          || !clean(entry.elapsedMs) || !Number.isFinite(stamp)) continue;
      ids.add(entry.id);
      measures.push({stamp, elapsed:entry.elapsedMs, role:entry.roleMs});
    }
  }
  return measures.sort((a,b) => a.stamp - b.stamp).slice(-32);
}

function role({schedule, run, assistant, availability, enabled, archive}) {
  const lane = schedule?.inFlight;
  const busy = Boolean(lane || !archive && [assistant?.state, run?.aiFeed?.state, run?.advice?.state].includes('running'));
  const waiting = schedule?.questionPending === true;
  const last = schedule?.lastResult;
  const recent = schedule?.latency;
  const saved = recent?.count > 0 ? [] : storedTimings(run, assistant);
  const values = saved.map(item => item.elapsed).sort((a,b) => a - b);
  const median = values.length ? (values[Math.floor((values.length - 1) / 2)] + values[Math.floor(values.length / 2)]) / 2 : undefined;
  const ready = availability?.status && !['unavailable', 'failed'].includes(availability.status);
  const caption = busy ? lanes[lane] ?? '正在核对本机证据'
    : waiting ? '问题等待本机角色' : enabled === false ? '自动复核已暂停'
      : availability?.status && !ready ? '本机角色暂不可用'
        : outcomes[last?.status] ?? (ready ? '已就绪 · 等待证据' : '等待本机角色');
  return {
    caption, tier: busy || waiting ? 'active' : ready && enabled !== false ? 'ready' : 'idle',
    fields: {'last-request': duration(last ? last.elapsedMs : saved.at(-1)?.elapsed),
      'last-role': duration(last ? last.roleMs : saved.at(-1)?.role), 'median-role': duration(recent?.medianMs ?? median)},
    historyName: saved.length ? '当前所示项目已保存请求完整耗时' : '本会话成功请求完整耗时',
    history: (saved.length ? saved.map(item => item.elapsed) : recent?.historyMs ?? []).slice(-32)
      .map((elapsed, index) => [index, elapsed]).filter(([, value]) => clean(value)),
    trace: clean(recent?.count) && recent.count > 0 ? `近期 ${digits(recent.count)} 次成功请求 · P95 ${duration(recent.p95Ms)}`
      : saved.length ? `已保存 ${saved.length} 次实测 · P95 ${duration(values[Math.ceil(values.length * .95) - 1])}`
        : '本次会话 · 尚无成功耗时记录',
  };
}

export function instrumentReadings(data, now = Date.now()) {
  return {geometry: reconstruction(data), device: device(data, now), role: role(data)};
}

function drawTrace(canvas, points, color, {maximum, maxGap} = {}) {
  const {width, height} = canvas.getBoundingClientRect();
  if (!width || !height) return;
  const ratio = Math.min(globalThis.devicePixelRatio || 1, 1.5);
  const physicalWidth = Math.max(1, Math.round(width * ratio));
  const physicalHeight = Math.max(1, Math.round(height * ratio));
  if (canvas.width !== physicalWidth) canvas.width = physicalWidth;
  if (canvas.height !== physicalHeight) canvas.height = physicalHeight;
  const context = canvas.getContext('2d');
  if (!context) return;
  context.setTransform(physicalWidth / width, 0, 0, physicalHeight / height, 0, 0);
  context.clearRect(0, 0, width, height);
  if (points.length === 0) return;
  const left = points[0][0], right = points.at(-1)[0];
  const ceiling = maximum ?? Math.max(1, ...points.map(row => row[1]));
  const position = ([at, value]) => [right > left ? 3 + (width - 6) * (at - left) / (right - left) : width / 2,
    height - 3 - (height - 6) * value / ceiling];
  const edge = position(points.at(-1));
  context.lineWidth = 1.2;
  context.strokeStyle = color;
  context.fillStyle = color;
  if (points.length > 1) {
    context.beginPath();
    context.moveTo(...position(points[0]));
    points.slice(1).forEach((point, index) => {
      if (maxGap && point[0] - points[index][0] > maxGap) context.moveTo(...position(point));
      else context.lineTo(...position(point));
    });
    context.stroke();
  }
  context.beginPath();
  context.arc(...edge, 2, 0, 2 * Math.PI);
  context.fill();
}

function tracePoints(previous, sample) {
  if (!sample || previous.length && sample[0] <= previous.at(-1)[0]) return previous;
  return [...previous.filter(point => point[0] >= sample[0] - 60_000).slice(-39), sample];
}

export function mountLiveInstruments(root) {
  if (!root) return {update() {}};
  const field = Object.fromEntries(Array.from(root.querySelectorAll('[data-instrument]'), node => [node.dataset.instrument, node]));
  const summaries = ['diagnostics', 'telemetry', 'assistant'].map(id => root.querySelector(`#quick-${id}`));
  const panels = Array.from(root.querySelectorAll('.instrument'));
  const traces = Object.fromEntries(Array.from(root.querySelectorAll('[data-trace]'), canvas => [canvas.dataset.trace, canvas]));
  const set = (target, value) => { if (target.textContent !== value) target.textContent = value; };
  const histories = {geometry: [], frames: [], cpu: [], memory: [], role: []};
  const config = {
    geometry: {color:'#edb87d'}, frames: {color:'#8ee2ca', maxGap:4000}, cpu: {color:'#e8b18d', maximum:100, maxGap:8000},
    memory: {color:'#a6c6fc', maximum:100, maxGap:8000}, role: {color:'#d3adf2'},
  };
  const observer = new ResizeObserver(entries => {
    for (const {target} of entries) paint(target.dataset.trace);
  });
  for (const canvas of Object.values(traces)) observer.observe(canvas);

  function paint(name) {
    const settings = config[name];
    drawTrace(traces[name], histories[name], settings.color, settings);
  }

  function present(name, points, label, display) {
    if (histories[name] !== points) {
      histories[name] = points;
      paint(name);
    }
    const caption = points.length ? `${label}，${points.length} 个样本，最新 ${display(points.at(-1)[1])}` : `${label} · 等待采样`;
    if (traces[name].title !== caption) {
      traces[name].title = caption;
      traces[name].setAttribute('aria-label', caption);
    }
  }

  let geometryKey, roleKey;
  function update(data) {
    const readings = instrumentReadings(data);
    [readings.geometry, readings.device, readings.role].forEach((item, index) => {
      set(summaries[index], item.caption);
      if (panels[index].dataset.state !== item.tier) panels[index].dataset.state = item.tier;
    });
    ['main', 'detail', 'rate'].forEach((key, index) => {
      const [label, value] = readings.geometry.fields[index];
      set(field[`geometry-${key}-label`], label);
      set(field[`geometry-${key}`], value);
    });
    for (const [key, value] of Object.entries({...readings.device.fields, ...readings.role.fields})) set(field[key], value);
    set(field['role-trace'], readings.role.trace);
    const nextGeometry = readings.geometry.trace;
    set(field['geometry-trace'], nextGeometry.length ? `${readings.geometry.traceName} · ${nextGeometry.length} 点`
      : `${readings.geometry.traceName} · 等待采样`);
    const key = JSON.stringify(nextGeometry);
    present('geometry', key !== geometryKey ? nextGeometry : histories.geometry, readings.geometry.traceName, digits);
    geometryKey = key;
    const roleTrace = readings.role.history;
    const currentRoleKey = JSON.stringify(roleTrace);
    present('role', currentRoleKey !== roleKey ? roleTrace : histories.role, readings.role.historyName, duration);
    roleKey = currentRoleKey;
    present('cpu', tracePoints(histories.cpu, readings.device.cpuSample), '系统 CPU 利用率，最近约一分钟', value => digits(value, '%'));
    present('memory', tracePoints(histories.memory, readings.device.memorySample), '物理统一内存已用占比，最近约一分钟', value => digits(value, '%'));
    const frame = readings.device.sample;
    present('frames', tracePoints(histories.frames, frame), '可见 WebGL 平均帧间隔，最近约一分钟', duration);
    const trace = field['frame-trace'];
    set(trace, frame ? `帧间隔 ${duration(frame[1])}`
      : histories.frames.length ? '帧间隔 · 保留最近实测' : '帧间隔 · 等待采样');
    const p95 = readings.device.slow;
    trace.title = `相邻 WebGL 渲染完成事件的间隔${clean(p95) ? `；当前采样 P95 ${duration(p95)}` : ''}`;
  }
  return {update};
}
