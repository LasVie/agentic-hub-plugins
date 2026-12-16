"""Collect bounded, on-device image observations in the normalized photo frame."""

from __future__ import annotations

import hashlib
import json
import math
import os
import platform
import re
import signal
import subprocess
import tempfile
import time
from pathlib import Path


SCHEMA = 'gaussian-studio/vision-v1'
PHOTO_ID = re.compile(r'[a-f0-9]{64}\Z')
LABEL = re.compile(r'[a-z0-9_]{1,64}\Z')
VISUAL_PROBE = Path(__file__).with_name('visual-probe-arm64')
VISUAL_PROBE_SHA256 = '84ed332839d5b647b6566280424cbbccae6bc2d021a349c55a9ebab527770187'
VISUAL_SEMANTICS = Path(__file__).with_name('visual_semantics.py')
UNKNOWN = {'status': 'unknown', 'category': 'unknown', 'imageIds': [], 'evidence': [], 'features': []}
FACIAL_POINTS = ('right-eye', 'left-eye', 'nose', 'right-mouth', 'left-mouth')


def _number(value, lower, upper):
    return type(value) in (int, float) and math.isfinite(value) and lower <= value <= upper


def _point(value, lower, upper):
    return isinstance(value, list) and len(value) == 2 and all(_number(number, lower, upper) for number in value)


def _observation(raw):
    if not isinstance(raw, dict) or raw.get('state') != 'observed':
        return None
    labels = []
    for item in raw.get('labels', [])[:12]:
        if (isinstance(item, dict) and isinstance(item.get('label'), str)
                and LABEL.fullmatch(item['label']) and _number(item.get('confidence'), 0, 1)):
            labels.append({'label': item['label'], 'confidence': round(item['confidence'], 5)})
    observed = {'labels': labels, 'faces': 0}
    faces = raw.get('faces')
    if type(faces) is int and 0 < faces <= 50 and _point(raw.get('center'), 0, 1) and _number(raw.get('area'), 0, 1):
        observed.update(faces=faces, center=raw['center'], area=raw['area'], eyesVisible=False,
                        faceSource='apple-vision')
        for key, lower, upper in (('yawDeg', -180, 180), ('pitchDeg', -180, 180), ('rollDeg', -180, 180),
                                  ('symmetry', 0, 1)):
            if _number(raw.get(key), lower, upper):
                observed[key] = raw[key]
        up = raw.get('up2d')
        if raw.get('eyesVisible') is True and _point(up, -1, 1) and math.hypot(*up) > 0.01:
            observed.update(eyesVisible=True, up2d=up)
    return observed


def _select_paths(photo_paths, prefer_ids, limit):
    paths = {}
    for value in photo_paths:
        path = Path(value).absolute()
        if PHOTO_ID.fullmatch(path.stem) and path.is_file() and not path.is_symlink():
            paths.setdefault(path.stem, path)
    ordered = list(paths)
    if len(ordered) <= limit:
        return list(paths.values())
    preferred = [photo_id for photo_id in dict.fromkeys(prefer_ids) if photo_id in paths][:limit // 2]
    targets = [photo_id for photo_id in ordered if photo_id not in preferred]
    number = limit - len(preferred)
    selected = [targets[round(index * (len(targets) - 1) / max(number - 1, 1))] for index in range(number)]
    return [paths[photo_id] for photo_id in preferred + selected]


def _run(command, *, limit, cancel=None, isolate_process_group=True):
    environment = {key: os.environ[key] for key in ('HOME', 'TMPDIR', 'LANG') if key in os.environ}
    environment['PATH'] = '/usr/bin:/bin:/usr/sbin:/sbin'
    with subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                          start_new_session=isolate_process_group, env=environment) as process:
        deadline = time.monotonic() + limit
        try:
            while time.monotonic() < deadline and not (cancel and cancel()):
                try:
                    stdout, _ = process.communicate(timeout=0.25 if cancel else min(limit, 1))
                    return stdout if process.returncode == 0 else None
                except subprocess.TimeoutExpired:
                    continue
        finally:
            if process.poll() is None:
                try:
                    if isolate_process_group:
                        os.killpg(process.pid, signal.SIGKILL)
                    else:
                        process.kill()
                except ProcessLookupError:
                    pass
                process.wait()
    return None


def _read_observations(output, valid_ids):
    observations = {}
    for line in (output or b'').splitlines():
        try:
            record = json.loads(line)
        except (ValueError, UnicodeError):
            continue
        if isinstance(record, dict) and isinstance(record.get('id'), str) and record['id'] in valid_ids:
            observed = _observation(record)
            if observed is not None:
                observations[record['id']] = observed
    return observations


def recognition_summary(observations):
    """Translate only corroborated, object-specific classifier observations into UI categories."""
    signals = (
        ('sculpture', 'statue', 'statue', 0.12),
        ('bridge', 'bridge', 'bridge', 0.18),
        ('building', 'building', 'building', 0.23),
        ('bottle', 'bottle', 'bottle', 0.22),
        ('bowl', 'bowl', 'bowl', 0.23),
        ('vessel', 'vase', 'vase', 0.23),
        ('dice', 'dice', 'dice', 0.24),
    )
    corroborated = []
    for category, native, display, threshold in signals:
        matches = [(photo_id, label['confidence']) for photo_id, record in observations.items()
                   for label in record['labels'][:5] if label['label'] == native and label['confidence'] >= threshold]
        if len(matches) >= max(2, math.ceil(len(observations) * 0.075)):
            corroborated.append((len(matches), sum(score for _, score in matches) / len(matches), category, display, matches))
    if not corroborated:
        return dict(UNKNOWN)
    count, _, category, label, matches = max(corroborated)
    samples = [photo_id for photo_id, _ in sorted(matches, key=lambda item: item[1], reverse=True)[:8]]
    features = []
    if category == 'sculpture':
        face_ids = {photo_id for photo_id, record in observations.items() if record.get('faces') == 1
                    and record.get('eyesVisible') and record['area'] >= 0.018 and record.get('symmetry', 0) >= 0.65}
        if len(face_ids) >= 2:
            category = 'face-sculpture'
            features = ['facial-landmarks']
            samples = list(dict.fromkeys([photo_id for photo_id in observations if photo_id in face_ids][:4] + samples))[:8]
    return {'status': 'likely', 'category': category, 'imageIds': samples,
            'evidence': [{'label': label, 'source': 'apple-vision', 'count': count}], 'features': features}


def _private_visual_dependencies():
    home = Path(os.environ.get('GAUSSIAN_STUDIO_HOME') or
                Path.home() / 'Library' / 'Application Support' / 'Gaussian Splatting Studio').expanduser()
    runtime = home / 'runtime'
    visual = runtime / 'visual'
    python = runtime / 'venv' / 'bin' / 'python'
    if not python.is_file() or not visual.is_dir() or visual.is_symlink() or not VISUAL_SEMANTICS.is_file():
        return None
    return python, visual


def _caption_samples(observations, category):
    if category in ('sculpture', 'face-sculpture'):
        scores = [(max((label['confidence'] for label in record['labels'] if label['label'] == 'statue'), default=0), photo_id)
                  for photo_id, record in observations.items()]
        return [photo_id for score, photo_id in sorted(scores, reverse=True)[:16] if score >= .09]
    if category == 'unknown':
        samples = list(observations)
        count = min(len(samples), 8)
        return [samples[round(index * (len(samples) - 1) / max(count - 1, 1))] for index in range(count)]
    return []


def _measure_semantics(paths, observations, work, process_options, *, landmarks=False, caption_ids=()):
    dependencies = _private_visual_dependencies()
    if dependencies is None or not (landmarks or caption_ids):
        return {}
    python, visual = dependencies
    request = work / 'recognition-request.json'
    request.write_text(json.dumps({'paths': [str(path) for path in paths if path.stem in observations
                                            and (landmarks or path.stem in caption_ids)],
                                   'landmarks': landmarks,
                                   'captionIds': caption_ids}), encoding='utf-8')
    output = _run([str(python), '-I', '-B', str(VISUAL_SEMANTICS), str(visual), str(request)],
                  limit=28 if landmarks else 45, **process_options)
    try:
        result = json.loads(output or b'{}')
    except (ValueError, UnicodeError):
        return {}
    return result if isinstance(result, dict) else {}


def _merge_landmarks(observations, new):
    if not isinstance(new, dict):
        return
    for photo_id, detector in new.items():
        if photo_id not in observations or not isinstance(detector, dict) or detector.get('frontalEvidence') is not True:
            continue
        checked = _observation(dict(detector, state='observed', labels=[]))
        if (checked and checked.get('eyesVisible') and checked.get('symmetry', 0) >= .77
                and _number(detector.get('landmarkScore'), .8, 1)):
            checked.pop('labels')
            checked.update(faceSource='yunet', frontalEvidence=True, landmarkScore=detector['landmarkScore'])
            landmarks = detector.get('landmarks')
            if isinstance(landmarks, dict) and all(_point(landmarks.get(key), 0, 1) for key in FACIAL_POINTS):
                checked['landmarks'] = {key: landmarks[key] for key in FACIAL_POINTS}
            bounds = detector.get('faceBounds')
            if (isinstance(bounds, list) and len(bounds) == 4 and all(_number(x, 0, 1) for x in bounds)
                    and bounds[0] < bounds[2] and bounds[1] < bounds[3]):
                checked['faceBounds'] = bounds
            observations[photo_id] = dict(checked, labels=observations[photo_id]['labels'])


def observe_calibrated_landmarks(photo_paths, *, prefer_ids=(), cancel=None, isolate_process_group=True):
    """Find pixel anchors in the exact undistorted photographs used by the saved camera model."""
    paths = _select_paths(photo_paths, prefer_ids, 72)
    if not paths or platform.system() != 'Darwin' or platform.machine() != 'arm64':
        return {}
    with tempfile.TemporaryDirectory(prefix='gaussian-studio-landmarks-') as directory:
        observations = {path.stem: {'faces': 0, 'labels': []} for path in paths}
        options = {'cancel': cancel, 'isolate_process_group': isolate_process_group}
        detected = _measure_semantics(paths, observations, Path(directory), options, landmarks=True)
        _merge_landmarks(observations, detected.get('observations'))
        return {key: value for key, value in observations.items() if value.get('landmarks')}


def _merge_recognition(recognition, observations, captions):
    if not isinstance(captions, dict):
        return recognition
    category = recognition['category']
    candidates = []
    for source_categories, destination, related in (
        (('sculpture', 'face-sculpture'), 'buddha-head', ('buddha-head', 'buddha')),
        (('sculpture', 'face-sculpture'), 'skull', ('skull',)),
        (('unknown',), 'dice', ('dice',)),
        (('unknown',), 'bridge', ('bridge',)),
    ):
        if category not in source_categories:
            continue
        image_ids = [photo_id for photo_id, label in captions.items() if label in related and photo_id in observations]
        exact = [photo_id for photo_id in image_ids if captions[photo_id] == destination]
        if len(image_ids) >= 2 and exact:
            candidates.append((destination, exact, image_ids))
    if len(candidates) == 1:
        destination, exact, image_ids = candidates[0]
        return dict(recognition, status='likely', category=destination,
                    imageIds=list(dict.fromkeys(exact + image_ids + recognition['imageIds']))[:8],
                    evidence=recognition['evidence'] + [{'label': destination, 'source': 'smolvlm', 'count': len(image_ids)}])
    return recognition


def observe_photos(photo_paths, *, prefer_ids=(), limit=72, cancel=None, isolate_process_group=True,
                   include_captions=True, on_pose_ready=None):
    """Run the macOS classifier and landmark detector without transmitting images."""
    result = {'schema': SCHEMA, 'state': 'unavailable', 'engine': 'apple-vision',
              'observations': {}, 'recognition': dict(UNKNOWN)}
    paths = _select_paths(photo_paths, prefer_ids, min(max(int(limit), 1), 72))
    if not paths or platform.system() != 'Darwin' or platform.machine() != 'arm64' or (cancel and cancel()):
        return result
    try:
        probe_bytes = VISUAL_PROBE.read_bytes()
        if hashlib.sha256(probe_bytes).hexdigest() != VISUAL_PROBE_SHA256:
            return result
        with tempfile.TemporaryDirectory(prefix='gaussian-studio-vision-') as directory:
            work = Path(directory)
            probe = work / 'visual-probe'
            # ZIP extractors may clear executable bits. Run the verified bytes from a private directory.
            probe.write_bytes(probe_bytes)
            probe.chmod(0o700)
            options = {'cancel': cancel, 'isolate_process_group': isolate_process_group}
            output = _run([str(probe), *map(str, paths)], limit=45, **options)
            observations = _read_observations(output, {path.stem for path in paths})
            if observations:
                recognition = recognition_summary(observations)
                result.update(state='observed', observations=observations, recognition=recognition)
                if recognition['category'] in ('sculpture', 'face-sculpture'):
                    detected = _measure_semantics(paths, observations, work, options, landmarks=True)
                    _merge_landmarks(observations, detected.get('observations'))
                    recognition = recognition_summary(observations)
                    result['recognition'] = recognition
                if on_pose_ready is not None:
                    on_pose_ready(dict(result))
                if include_captions and not (cancel and cancel()):
                    caption_ids = _caption_samples(observations, recognition['category'])
                    enriched = _measure_semantics(paths, observations, work, options, caption_ids=caption_ids)
                    result['recognition'] = _merge_recognition(recognition, observations, enriched.get('captions'))
    except OSError:
        return result
    return result
