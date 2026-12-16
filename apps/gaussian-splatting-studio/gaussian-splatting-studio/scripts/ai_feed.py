"""Bounded stage commentary, with independent persisted WorkSwarm App Role history."""

from __future__ import annotations

from collections import deque
from dataclasses import dataclass, replace
from datetime import datetime, timezone
import math
import re
from statistics import median
from threading import Event, Thread
from time import monotonic

from assistant_history import RECENT_MESSAGES
from telemetry import training_performance


MAX_ATTEMPTS = 96
DEFAULT_INTERVAL = 12
MIN_INTERVAL = 10
MAX_INTERVAL = 60
PHOTO_ID = re.compile(r'photo-[0-9a-f]{12}\Z')
FINDING_ID = re.compile(r'gap-[1-9][0-9]?(?:-bearing)?\Z')
LABELS = {
    'images': '处理照片', 'keypoints': '图像特征点', 'verified-pairs': '已验证照片对', 'inliers': '匹配内点',
    'registered': '已配准照片', 'total': '本轮照片', 'points': '稀疏点', 'components': '独立配准组',
    'reprojection': '平均重投影误差（像素）', 'gap': '相机方位间隔（度）', 'bearing': '间隔中心方位（度）',
    'unregistered': '尚未配准的照片', 'step': '已测训练步', 'budget': '总步数', 'splats': '高斯基元数',
    'prior-splats': '此前基元数', 'rate': '实际步速（步/秒）', 'eta': '预计剩余秒数',
    'cpu-rss': '处理进程峰值常驻内存（MiB）', 'cpu': '进程组 CPU（单核心百分比）',
    'snapshots': '已验证快照', 'elapsed': '已运行秒数',
}


@dataclass(frozen=True)
class Focus:
    intent: str
    label: str
    text: str
    evidence: tuple
    targets: tuple
    assessment: str = 'informational'


@dataclass(frozen=True)
class Check:
    key: str
    phase: str
    focuses: tuple
    step: int | None = None
    elapsed: float | None = None

    def prompt(self):
        rows = []
        for letter, focus in zip('ABC', self.focuses):
            facts = '，'.join(f'{LABELS[row["kind"]]}={row["value"]}' for row in focus.evidence)
            rows.append(f'{letter}：{focus.label}（{facts}）')
        return '从以下观察选择最值得优先告诉用户的一项。只回复一个候选字母。\n' + '\n'.join(rows)

    def pick(self, value):
        if not isinstance(value, str) or len(value) > 32:
            return None
        match = re.fullmatch(r'(?:ACTION\s*=\s*)?([ABC])', value.strip())
        index = ord(match[1]) - ord('A') if match else len(self.focuses)
        return self.focuses[index] if index < len(self.focuses) else None


def new_feed():
    return {'state': 'pending', 'message': '等待实际重建测量。', 'entries': [], 'attempted': []}


def restore_feed(run):
    feed = run.get('aiFeed')
    if not isinstance(feed, dict):
        feed = run['aiFeed'] = new_feed()
    if feed.get('state') == 'running':
        feed.update(state='failed', message='上一轮助手检查已中断，已验证记录仍可查看。')
    return feed


def _value(number, upper, integral=False):
    allowed = {int} if integral else {int, float}
    return number if type(number) in allowed and 0 <= number <= upper and math.isfinite(number) else None


def _row(kind, number, identity=None):
    return {'id': identity or f'metric-{kind}', 'kind': kind, 'value': number}


def _focus(intent, label, text, evidence, *targets, assessment='informational'):
    return Focus(intent, label, text, tuple(evidence), targets, assessment)


def _features(run, attempted):
    data = run.get('featureStats') or {}
    images = _value(data.get('images'), 100, True)
    count = _value(data.get('keypoints'), 100_000_000, True)
    pairs = _value(data.get('verifiedPairs'), 4950, True)
    inliers = _value(data.get('inlierMatches'), 1_000_000_000, True)
    if images is None or count is None or images < 3:
        return None
    main = _focus('alignment_features', '说明提取到的图像特征',
                  f'已在 {images} 张照片中记录 {count:,} 个图像特征点。相机位置要等候相邻图像匹配后才能确定。',
                  [_row('images', images), _row('keypoints', count)], {'kind': 'photos'})
    if pairs is not None and inliers is not None:
        if 'align-matching' in attempted:
            return None
        if pairs:
            text = f'几何校验已通过 {pairs:,} 对照片，记录 {inliers:,} 个匹配内点。接下来用这些观测求解相机位置。'
            assessment = 'informational'
        else:
            text = '当前几何校验记录了 0 对通过的照片。请检查相邻照片是否清晰并保留了同一片区域。'
            assessment = 'attention'
        matching = _focus('alignment_matches', '核对通过几何校验的照片对', text,
                          [_row('verified-pairs', pairs), _row('inliers', inliers)], {'kind': 'photos'},
                          assessment=assessment)
        return Check('align-matching', 'aligning', (main, matching))
    if 'align-features' in attempted:
        return None
    if count:
        sample = _focus('feature_detail', '核对当前已提取的每张照片平均特征数',
                        f'已处理 {images} 张照片，平均每张记录约 {round(count / images):,} 个特征点。'
                        '可等到相邻照片通过几何校验后再判断是否足以配准。',
                        [_row('images', images), _row('keypoints', count)], {'kind': 'photos'})
    else:
        sample = _focus('feature_detail', '检查未记录图像特征的输入',
                        '当前已处理的照片中没有记录可用特征。可检查是否失焦、过曝，或缺少纹理。',
                        [_row('images', images), _row('keypoints', count)], {'kind': 'photos'}, assessment='attention')
    return Check('align-features', 'aligning', (main, sample))


def _alignment(run, alignment):
    if run['stage'] == 'aligning':
        frames = run.get('alignmentFrames') or []
        if not frames:
            return None
        data = frames[-1]
        links = ({'kind': 'alignment-frame', 'frame': data['frame']},)
    else:
        if not alignment:
            return None
        data = alignment.get('summary') or {}
        links = ({'kind': 'alignment'},)
    total = _value(data.get('total'), 100, True)
    registered = _value(data.get('registered'), 100, True)
    points = _value(data.get('points'), 100_000_000, True)
    if total is None or registered is None or points is None or not 2 <= registered <= total:
        return None
    final = run['stage'] == 'checkpoint'
    components = _value(data.get('components'), 100, True) if final else None
    error = _value(data.get('meanReprojectionError'), 10_000) if final else None
    findings = run.get('findings') or [] if final else []
    assessment = ('normal' if final and not findings and registered == total and components == 1
                  and error is not None and error <= 2 else 'informational')
    if final:
        state = f'配准已完成：{registered} / {total} 张照片进入主组件，记录了 {points:,} 个稀疏点。'
        if assessment == 'normal':
            state += '当前配准测量未发现需要干预的问题。'
    else:
        state = f'目前已配准 {registered} / {total} 张照片，求解器记录了 {points:,} 个稀疏点。可回看这段配准过程。'
    measured = [_row('registered', registered), _row('total', total), _row('points', points)]
    if assessment == 'normal':
        measured.extend([_row('components', components), _row('reprojection', error)])
    summary = _focus('alignment_progress', '说明相机和稀疏结构的配准结果', state, measured, *links,
                     assessment=assessment)
    choices = [summary]
    gap = _gap_focus(findings)
    if gap:
        choices.append(gap)
    if error is not None and components is not None:
        text = f'本轮记录 {components} 个配准组件，平均重投影误差为 {error:.2f} 像素。可在配准记录中核对已匹配的观测。'
        needs_review = components > 1 or error > 2
        if needs_review:
            text += '建议先检查配准分组或重拍与相邻画面重叠较少的照片。'
        choices.append(_focus('alignment_quality', '核对重投影测量与配准分组', text,
                              [_row('components', components), _row('reprojection', error)], *links,
                              assessment='attention' if needs_review else assessment))
    elif not final:
        choices.append(_focus('alignment_frame', '回看当前实测的配准画面',
                              f'这个真实配准画面含有 {registered} 个已求解的相机位置和 {points:,} 个稀疏点。'
                              '其余照片仍待求解，当前画面用于检查过程。',
                              [_row('registered', registered), _row('points', points)], *links))
    if len(choices) < 3 and final and total > registered:
        photo = next((item for item in findings if PHOTO_ID.fullmatch(item.get('id', ''))), None)
        target = {'kind': 'finding', 'id': photo['id']} if photo else {'kind': 'photos'}
        choices.append(_focus('alignment_review_photos', '复查未配准的源照片',
                              f'本轮有 {total - registered} 张照片未进入主组件。可核对拍摄清晰度和相邻视角重叠。',
                              [_row('total', total), _row('registered', registered)], target, assessment='attention'))
    key = 'checkpoint' if final else 'align-poses'
    if not final and key in run['aiFeed']['attempted']:
        key = f'align-frame-{data["frame"]}'
    return Check(key, run['stage'], tuple(choices[:3]))


def _gap_focus(findings):
    for item in findings:
        identity = item.get('id', '')
        if not FINDING_ID.fullmatch(identity) or not item.get('bins'):
            continue
        gap = _value(item.get('degrees'), 360, True)
        bearing = _value(item.get('bearing'), 360, True)
        if gap is None or gap < 45:
            continue
        rows = [_row('gap', gap, identity)]
        if bearing is not None:
            rows.append(_row('bearing', bearing, f'{identity}-bearing'))
        return _focus('recapture_gap', '优先查看实际测得的相机视角缺口',
                      f'已配准相机之间存在约 {gap}° 的方位空档。可沿图中标记的扇区补拍与相邻照片重叠的画面。',
                      rows, {'kind': 'finding', 'id': identity}, assessment='attention')
    return None


def _train(run, performance):
    phase = run['stage']
    finish = phase == 'complete'
    steps = _value(run.get('steps'), 30_000, True)
    snapshots = run.get('snapshots') or []
    if not steps or (finish and not snapshots):
        return None
    latest_snapshot = snapshots[-1] if snapshots else {}
    current = latest_snapshot
    if not finish:
        live = next((item for item in reversed(run.get('metrics', []))
                     if item.get('source') == 'brush-refinement'
                     and _value(item.get('step'), steps, True)
                     and _value(item.get('count'), 400_000, True)), None)
        if live and live['step'] > current.get('step', 0):
            current = live
    if not current:
        return None
    step = _value(current.get('step'), steps, True)
    count = _value(current.get('count'), 400_000, True)
    if not step or not count or (finish and step != steps):
        return None
    exact_snapshot = latest_snapshot.get('step') == step
    target = {'kind': 'snapshot', 'step': step} if exact_snapshot else {'kind': 'metrics'}
    rows = [_row('step', step), _row('budget', steps), _row('splats', count), _row('snapshots', len(snapshots))]
    if finish:
        text = f'优化已完成 {step:,} 步。最终校样含 {count:,} 个高斯基元，已验证 {len(snapshots)} 份快照，可查看或导出。'
        assessment = 'normal' if run.get('aligned') and not run.get('findings') else 'informational'
        choices = [_focus('complete_export', '说明完成结果与可用导出', text, rows, target, {'kind': 'export'},
                          assessment=assessment)]
    else:
        if exact_snapshot:
            text = f'最新校样已验证：第 {step:,} / {steps:,} 步，包含 {count:,} 个高斯基元。可对照快照检查外观。'
        else:
            text = f'求解器记录了第 {step:,} / {steps:,} 步的测量和 {count:,} 个高斯基元。新校样须完成验证后才能查看。'
        choices = [_focus('training_progress', '说明当前已验证的优化进展', text, rows, target)]
    gap = _gap_focus(run.get('findings') or []) if finish else None
    if gap:
        choices.append(gap)
    rate = _value(performance.get('stepsPerSecond'), 100_000)
    eta = _value(performance.get('etaSeconds'), 86400 * 7)
    if not finish and rate and eta is not None:
        choices.append(_focus('training_rate', '说明实际步速与当前时长估计',
                              f'近期观测到约 {rate:.1f} 步/秒，按现有步速估计约剩 {round(eta)} 秒。步速可随模型变化。',
                              [_row('rate', rate), _row('eta', eta)], {'kind': 'metrics'}))
    previous = snapshots[0] if snapshots else {}
    previous_count = _value(previous.get('count'), 400_000, True)
    previous_step = _value(previous.get('step'), steps, True)
    if len(choices) < 3 and exact_snapshot and previous_step and previous_step < step and previous_count and count != previous_count:
        choices.append(_focus('training_compare', '对照两个真实高斯校样',
                              f'第 {previous_step:,} 步校样含 {previous_count:,} 个基元，第 {step:,} 步为 {count:,} 个。'
                              '可打开两份校样，从同一视角核对外观。',
                              [_row('prior-splats', previous_count), _row('splats', count), _row('step', step)],
                              {'kind': 'snapshot', 'step': previous_step}, target))
    resource = run.get('resource') or {}
    ram = _value(resource.get('peakRssBytes'), 1024**5)
    cpu = _value(resource.get('cpuCorePercent'), 12_800)
    if len(choices) < 3 and ram:
        mib = round(ram / 1024**2)
        choices.append(_focus('training_resource', '核对目前测得的本机内存占用',
                              f'重建进程组峰值 CPU 常驻内存约 {mib:,} MiB。',
                              [_row('cpu-rss', mib)], {'kind': 'metrics'}))
    elif len(choices) < 3 and not finish and cpu is not None:
        choices.append(_focus('training_resource', '核对最近一次 CPU 进程组测量',
                              f'最近一次重建进程组 CPU 采样约为 {cpu:.1f}%，以一个逻辑核心为 100%。',
                              [_row('cpu', cpu)], {'kind': 'metrics'}))
    if finish and len(choices) == 1:
        choices.append(_focus('complete_replay', '指出哪里能核对本次实际校样',
                              f'本次保留 {len(snapshots)} 份经过校验的高斯校样，结束于第 {step:,} 步。'
                              '打开最终校样可从不同角度检查模型。',
                              [_row('snapshots', len(snapshots)), _row('step', step)], target))
    elif len(choices) == 1:
        elapsed = _value(current.get('elapsedSeconds'), 86400 * 7)
        if elapsed is not None:
            choices.append(_focus('training_elapsed', '说明求解器最近一次采样的进度和用时',
                                  f'求解器在运行约 {round(elapsed)} 秒时记录了第 {step:,} 步。可在训练测量中核对进度。',
                                  [_row('elapsed', round(elapsed)), _row('step', step)], {'kind': 'metrics'}))
    keys = ('train-first', 'train-middle', 'train-late')
    key = 'complete' if finish else keys[2 if step * 5 >= steps * 4 else 1 if step * 2 >= steps else 0]
    elapsed = _value(current.get('elapsedSeconds'), 86400 * 7)
    if not finish:
        feed = run['aiFeed']
        if step <= feed.get('lastTrainingStep', 0):
            return None
        if key in feed['attempted']:
            key = f'train-step-{step}'
    return Check(key, phase, tuple(choices), step, elapsed)


def next_check(run, alignment, performance):
    attempted = run['aiFeed']['attempted']
    stage = run.get('stage')
    if stage == 'aligning':
        check = _alignment(run, None)
        if check and (check.key in attempted or run['alignmentFrames'][-1]['frame'] <= run['aiFeed'].get('lastAlignmentFrame', 0)):
            check = None
        if check is None:
            check = _features(run, attempted)
    elif stage == 'checkpoint':
        check = _alignment(run, alignment)
    elif stage in {'training', 'complete'}:
        check = _train(run, performance)
    else:
        return None
    if not check or len(check.focuses) < 2 or check.key in attempted:
        return None
    history = run['aiFeed']['entries']
    if history and history[-1]['phase'] == check.phase:
        recent = history[-1]['intent']
        alternatives = tuple(focus for focus in check.focuses if focus.intent != recent)
        if len(alternatives) >= 2:
            check = replace(check, focuses=alternatives)
    return check


class FeedCoordinator:
    def __init__(self, project, commentary, configured, exploration=None):
        self.project = project
        self.commentary = commentary
        self.configured = configured
        self.exploration = exploration
        self.closing = Event()
        self.wake = Event()
        self.idle = Event()
        self.idle.set()
        self.active = None
        self.active_kind = None
        self.last_dispatch = -MAX_INTERVAL
        self.last_automatic_lane = None
        self.backoff_until = 0
        self.automatic_failures = 0
        self.latencies = deque(maxlen=32)
        self.last_result = None
        self.thread = Thread(target=self._loop, name='studio-ai-feed', daemon=True)

    def start(self):
        self.thread.start()

    def enabled(self):
        return self.project.data.get('aiFeedEnabled', True) is not False

    def interval(self):
        value = self.project.data.get('aiIntervalSeconds')
        return value if type(value) is int and MIN_INTERVAL <= value <= MAX_INTERVAL else DEFAULT_INTERVAL

    def public(self):
        with self.project.lock:
            samples = sorted(self.latencies)
            latency = None if not samples else {'count': len(samples), 'lastMs': self.latencies[-1],
                                                'medianMs': round(median(samples)),
                                                'p95Ms': samples[math.ceil(len(samples) * .95) - 1],
                                                'historyMs': list(self.latencies)}
            now = monotonic()
            due = max(self.last_dispatch + self.interval(), self.backoff_until)
            return {'intervalSeconds': self.interval(), 'minSeconds': MIN_INTERVAL, 'maxSeconds': MAX_INTERVAL,
                    'nextAutomaticInSeconds': max(0, math.ceil(due - now)) if self.enabled() else None,
                    'inFlight': self.active_kind, 'questionPending': bool(self.exploration and self.exploration.pending_question),
                    'latency': latency, 'lastResult': self.last_result}

    def set_interval(self, seconds):
        if type(seconds) is not int or not MIN_INTERVAL <= seconds <= MAX_INTERVAL:
            raise ValueError('请设置 10 至 60 秒的整数间隔。')
        with self.project.lock:
            self.project.data['aiIntervalSeconds'] = seconds
            self.project.save()
        self.wake.set()

    def interrupt_for_question(self):
        with self.project.lock:
            if self.active and self.active_kind in {'stage', 'exploration'}:
                self.active[2].set()
        self.wake.set()

    def set_enabled(self, enabled):
        with self.project.lock:
            self.project.data['aiFeedEnabled'] = enabled
            run = self._current()
            if run:
                feed = restore_feed(run) if run.get('aiFeed') is None else run['aiFeed']
                if enabled and feed['state'] == 'off':
                    feed.update(state='pending', message='等待下一次可用的实际测量。')
                    feed.pop('suppressedPhase', None)
                elif not enabled:
                    feed.update(state='off', message='阶段助手已关闭，已验证记录仍保留。')
            if not enabled:
                self.cancel()
                if self.exploration:
                    self.exploration.suspend()
            self.project.save()
        self.wake.set()

    def cancel(self, suppress=False):
        with self.project.lock:
            if suppress and (run := self._current()):
                feed = run.setdefault('aiFeed', new_feed())
                feed['suppressedPhase'] = run['stage']
                if feed['state'] != 'off':
                    feed.update(state='cancelled', message='本阶段的自动检查已暂停。')
                self.project.save()
            if self.active:
                self.active[2].set()
        self.wake.set()

    def stop(self):
        with self.project.lock:
            if self.closing.is_set():
                return
            self.closing.set()
            if self.active:
                revision, key, cancel = self.active
                cancel.set()
                if key != 'exploration':
                    feed = self.project.lookup(revision)['aiFeed']
                    if feed['state'] != 'off':
                        feed.update(state='cancelled', message='工作室已关闭，已验证记录仍保留。')
                        self.project.save()
        self.wake.set()
        if self.thread.is_alive():
            self.thread.join(timeout=2)

    def _current(self):
        if self.project.data.get('active'):
            return self.project.active()
        return None

    def _loop(self):
        while not self.closing.is_set():
            self.wake.clear()
            try:
                self.tick()
            except (OSError, ValueError, KeyError):
                # Busy/recovering projects are sampled again; never report assistant success here.
                pass
            self.wake.wait(1)

    def tick(self):
        if self._tick_exploration(priority=True):
            return
        with self.project.lock:
            if self.exploration and self.exploration.pending_question:
                return
            prefer_exploration = self.last_automatic_lane == 'stage'
        if prefer_exploration and self._tick_exploration(priority=False):
            return
        if not self._tick_stage() and not prefer_exploration:
            self._tick_exploration(priority=False)

    def _automatic_ready(self):
        now = monotonic()
        return now >= max(self.last_dispatch + self.interval(), self.backoff_until)

    def _begin(self, revision, key, kind):
        cancel = Event()
        at = monotonic()
        self.active = (revision, key, cancel)
        self.active_kind = kind
        self.idle.clear()
        if kind != 'answer':
            self.last_dispatch = at
            self.last_automatic_lane = kind
        return cancel, at

    def _finished(self, result, dispatch):
        now = monotonic()
        kind = self.active_kind
        self.active = None
        self.active_kind = None
        self.idle.set()
        status = result.get('status')
        took = round(max(0, now - dispatch) * 1000)
        if status == 'commented':
            self.latencies.append(took)
            self.automatic_failures = 0
            self.backoff_until = 0
        elif status in {'busy', 'error', 'unavailable'} and kind != 'answer':
            self.automatic_failures = min(4, self.automatic_failures + 1)
            self.backoff_until = now + min(120, self.interval() * 2 ** self.automatic_failures)
        self.last_result = {'kind': kind, 'status': status, 'elapsedMs': took}
        if type(result.get('roleMs')) is int:
            self.last_result['roleMs'] = result['roleMs']
        return took

    def _tick_exploration(self, *, priority):
        if self.exploration is None:
            return False
        project = self.project
        with project.lock:
            if project.closing or self.closing.is_set() or self.active:
                return False
            self.exploration.pump_recognition()
            run = self._current()
            if run and run.get('advice', {}).get('state') == 'running':
                return False
            if not priority and not self._automatic_ready():
                return False
            job = self.exploration.take(priority, self.configured(), self.enabled())
            if job is None:
                return False
            cancel, dispatch = self._begin(job[0], 'exploration', 'answer' if priority else 'exploration')
        try:
            result = self.commentary(job[2], cancel)
        except Exception:
            result = {'status': 'error', 'message': '未能核对本次 WorkSwarm 解说。'}
        with project.lock:
            elapsed = self._finished(result, dispatch)
            if not self.closing.is_set():
                self.exploration.finish(job, result, cancel.is_set(), elapsed_ms=elapsed)
        return True

    def _tick_stage(self):
        project = self.project
        with project.lock:
            run = self._current()
            if not run or not self.enabled() or project.closing or self.closing.is_set() or self.active:
                return
            feed = run.setdefault('aiFeed', new_feed())
            if run.get('advice', {}).get('state') == 'running':
                return
            if run.get('stage') not in {'aligning', 'checkpoint', 'training', 'complete'}:
                return
            if feed.get('suppressedPhase') == run['stage']:
                return
            if not self.configured():
                if feed['state'] != 'unavailable':
                    feed.update(state='unavailable', message='尚未配置工作室专用的本地 WorkSwarm 路由。')
                    project.save()
                return
            if not self._automatic_ready():
                return
            alignment = project.run_alignment(run) if run['stage'] == 'checkpoint' else None
            performance = training_performance(run, project.elapsed(run)) if run['stage'] == 'training' else {}
            check = next_check(run, alignment, performance)
            if not check:
                return
            feed['attempted'] = (feed['attempted'] + [check.key])[-MAX_ATTEMPTS:]
            if check.phase == 'training':
                feed['lastTrainingStep'] = check.step
            if check.phase == 'aligning' and check.key.startswith(('align-poses', 'align-frame-')):
                feed['lastAlignmentFrame'] = run['alignmentFrames'][-1]['frame']
            feed.update(state='running', message='WorkSwarm 本机助手正在解读这次实际测量。')
            project.save()
            cancel, dispatch = self._begin(run['id'], check.key, 'stage')
        try:
            result = self.commentary(check, cancel)
        except Exception:
            result = {'status': 'error', 'message': '未能验证本次 WorkSwarm 助手结果。'}
        with project.lock:
            elapsed = self._finished(result, dispatch)
            if self.closing.is_set() or feed['state'] == 'off':
                return True
            active = project.data.get('active') == run['id']
            if cancel.is_set() or not active or run['stage'] != check.phase:
                feed.update(state='cancelled', message='本次阶段检查已取消。已验证记录仍保留。')
            elif result.get('status') == 'commented' and result.get('focus') in check.focuses:
                focus = result['focus']
                entry = {'id': check.key, 'phase': check.phase,
                         'createdAt': datetime.now(timezone.utc).isoformat(timespec='seconds'),
                         'intent': focus.intent, 'assessment': focus.assessment, 'text': focus.text,
                         'evidence': focus.evidence, 'targets': focus.targets, 'elapsedMs': elapsed,
                         'source': 'workswarm-app-role', 'textMode': 'verified-choice'}
                if type(result.get('roleMs')) is int:
                    entry['roleMs'] = result['roleMs']
                try:
                    project.history.publish(run['id'], 'stage', entry)
                except OSError:
                    feed.update(state='failed', message='未能保存本机解说，请检查项目存储。')
                else:
                    feed['entries'] = (feed['entries'] + [entry])[-RECENT_MESSAGES:]
                    feed.update(state='healthy', message='最近一次本机助手结果已根据测量验证。')
            else:
                feed.update(state='unavailable' if result.get('status') == 'unavailable' else 'failed',
                            message=result.get('message') or '未取得可验证的本机助手结果。')
            project.save()
        return True
