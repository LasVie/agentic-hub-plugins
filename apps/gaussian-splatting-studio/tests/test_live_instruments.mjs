import assert from 'node:assert/strict';
import test from 'node:test';
import { frameCadence, instrumentReadings } from '../gaussian-splatting-studio/assets/live-instruments.mjs';

test('frame cadence measures real intervals across 800 ms windows and excludes paused time', () => {
  const cadence = frameCadence();
  for (let time = 0; time < 800; time += 20) assert.equal(cadence.sample(time), null);
  assert.deepEqual(cadence.sample(800), {rate: 50, frameIntervalMs: 20, p95FrameIntervalMs: 20, sampledAt: 800});
  for (let time = 820; time <= 1520; time += 20) assert.equal(cadence.sample(time), null);
  const slow = cadence.sample(1700);
  assert.equal(slow.frameIntervalMs, 900 / 37);
  assert.equal(slow.p95FrameIntervalMs, 20);
  cadence.reset();
  assert.equal(cadence.sample(91_000), null);
});

test('an idle project does not invent device, frame, geometry or role values', () => {
  const readings = instrumentReadings({});
  assert.equal(readings.geometry.caption, '等待照片');
  assert.deepEqual(readings.geometry.trace, []);
  assert.deepEqual(readings.device.fields, {cpu: '—', memory: '—', fps: '—', gpu: '不可采样'});
  assert.equal(readings.device.sample, null);
  assert.equal(readings.role.fields['last-request'], '—');
});

test('device and role fields use distinct verified timestamps and timings', () => {
  const system = {measuredAt: 50, cpuPercent: 0, unifiedUsedBytes: 19 * 2 ** 30, unifiedTotalBytes: 48 * 2 ** 30, gpuPercent: null};
  const render = {rate: 50, frameIntervalMs: 20, p95FrameIntervalMs: 22, sampledAt: 700};
  const schedule = {questionPending: true, inFlight: 'exploration', latency: {count: 3, medianMs: 1700, p95Ms: 5200,
    historyMs: [5200, 1700, 1700]},
    lastResult: {status: 'commented', elapsedMs: 5000, roleMs: 4300}};
  const readings = instrumentReadings({system, render, rendering: true, schedule, availability: {status: 'ready'}}, 51_000);
  assert.equal(readings.device.caption, '最近设备采样');
  assert.deepEqual(readings.device.fields, {cpu: '0%', memory: '19 / 48 GiB', fps: '50 FPS', gpu: '不可采样'});
  assert.deepEqual(readings.device.sample, [700, 20]);
  assert.deepEqual(readings.device.cpuSample, [50_000, 0]);
  assert.deepEqual(readings.device.memorySample, [50_000, 100 * 19 / 48]);
  assert.equal(readings.device.slow, 22);
  assert.equal(readings.role.caption, '正在分析当前视点');
  assert.deepEqual(readings.role.fields, {'last-request': '5 秒', 'last-role': '4.3 秒', 'median-role': '1.7 秒'});
  assert.deepEqual(readings.role.history, [[0, 5200], [1, 1700], [2, 1700]]);
  assert.match(readings.role.trace, /3 次成功请求/);
  const earlier = instrumentReadings({system, render, rendering: false, archive: true, assistant: {state: 'running'}}, 64_000);
  assert.equal(earlier.device.tier, 'idle');
  assert.equal(earlier.device.sample, null);
  assert.equal(earlier.device.cpuSample, null);
  assert.notEqual(earlier.role.tier, 'active');
});

test('alignment and optimization use verified stage measurements without mixing replay and live rates', () => {
  const alignment = {summary: {registered: 8, total: 12, points: 460, meanReprojectionError: .2679}};
  const run = {stage: 'aligning', alignmentFrames: [{frame: 2, registered: 4}, {frame: 3, registered: 8}]};
  const aligning = instrumentReadings({run, alignment}).geometry;
  assert.deepEqual(aligning.fields, [['已配准相机', '8 / 12'], ['重投影误差', '0.268 px'], ['稀疏点', '460']]);
  assert.deepEqual(aligning.trace, [[2, 4], [3, 8]]);
  const nativeRun = {...run, stage: 'training', steps: 5000, alignmentSeconds: 9, step: 2500,
    snapshots: [{step: 250, count: 100}, {step: 2000, count: 1100}], metrics: [{step: 2500, count: 1420}],
    performance: {stepsPerSecond: 122.5}};
  const current = instrumentReadings({run: nativeRun, alignment, snapshot: nativeRun.snapshots.at(-1)}).geometry;
  assert.equal(current.caption, '正在优化 · 8/12 相机 · 0.268 px');
  assert.deepEqual(current.fields, [['训练步数', '2,500 / 5,000'], ['高斯数量', '1,420'], ['优化速度', '122.5 步/秒']]);
  const replay = instrumentReadings({run: nativeRun, alignment, snapshot: nativeRun.snapshots[0]}).geometry;
  assert.deepEqual(replay.fields, [['所选快照', '250 / 5,000'], ['高斯数量', '100'], ['上次配准', '9 秒']]);
  assert.deepEqual(replay.trace, [[250, 100], [2000, 1100]]);
});

test('persisted exact timing survives reload and yields to a new measured session', () => {
  const ready = {source: 'workswarm-app-role', textMode: 'verified-choice'};
  const early = {...ready, id:'observed-early', createdAt:'2026-12-10T04:00:00Z', elapsedMs:4500, roleMs:4200};
  const late = {...ready, id:'observed-late', createdAt:'2026-12-10T04:00:05Z', elapsedMs:5700, roleMs:5500};
  const assistant = {entries:[early, late, {...late, source:'fixture-local'}, {...early, createdAt:'invalid'}, late, null]};
  const reopened = instrumentReadings({assistant}).role;
  assert.deepEqual(reopened.history, [[0,4500],[1,5700]]);
  assert.match(reopened.trace, /已保存 2 次实测/);
  assert.equal(reopened.fields['last-role'], '5.5 秒');
  assert.equal(reopened.fields['median-role'], '5.1 秒');
  const active = instrumentReadings({assistant, schedule:{latency:{count:1, medianMs:5600, p95Ms:5600, historyMs:[5600]},
    lastResult:{status:'commented', elapsedMs:5600, roleMs:5300}}}).role;
  assert.deepEqual(active.history, [[0,5600]]);
  assert.equal(active.fields['last-role'], '5.3 秒');
});
