#!/usr/bin/env python3
"""Build a sparse camera model and train real Brush splats in an isolated run."""

import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
import hashlib
from itertools import combinations
import json
import math
import os
from pathlib import Path
import re
import shutil
import signal
import sqlite3
import subprocess
import sys
from tempfile import TemporaryDirectory
from threading import Event
import time

from canonical_pose import PoseFrames

MAX_PHOTOS = 100
MAX_PHOTO_BYTES = 32 * 1024 * 1024
MAX_PHOTO_PIXELS = 50_000_000
IMAGE_EDGE = 1440
MAX_PREVIEW_POINTS = 6000
ALIGNMENT_PREVIEW_POINTS = 2500
MAX_ALIGNMENT_FRAMES = 24
MAX_TRACK_SAMPLE = 1_200
MAX_TRACK_LINKS = 40
MAX_SPLATS = 400_000
MAX_PLY_BYTES = 48 * 1024 * 1024
MAX_STEPS = 30_000
MAX_SNAPSHOTS = 36
BRUSH_SHA256 = '8380ed40cce870025393e1ea0257e0752351c67a409d827b76dc75ec3a999a71'
REQUIRED_PLY_FIELDS = {
    'x', 'y', 'z', 'scale_0', 'scale_1', 'scale_2',
    'rot_0', 'rot_1', 'rot_2', 'rot_3', 'opacity', 'f_dc_0', 'f_dc_1', 'f_dc_2',
}
PHOTO_NAME = re.compile(r'([a-f0-9]{64})\.(jpe?g|png)')
STEP_FILE = re.compile(r'export_(\d+)\.ply')
PUBLISHED_STEP_FILE = re.compile(r'step-(\d+)\.ply')
REFINE_LINE = re.compile(rb' INFO +brush_cli\] Refine iter (\d+), (\d+) splats\.\s*$')
WORKER_CANCELLED = Event()


class WorkError(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


def emit(event, **data):
    print(json.dumps({'event': event, **data}, ensure_ascii=False, allow_nan=False), flush=True)


def progress(stage, phase, **data):
    emit('progress', stage=stage, phase=phase, **data)


def sha256(path):
    with path.open('rb') as source:
        return hashlib.file_digest(source, 'sha256').hexdigest()


def write_json(path, value):
    pending = path.with_suffix('.json.pending')
    with pending.open('w', encoding='utf-8') as output:
        json.dump(value, output, ensure_ascii=False, allow_nan=False, separators=(',', ':'))
        output.write('\n')
    pending.replace(path)


def vector(values):
    return [round(float(value), 7) for value in values]


def select_primary_image(opened, expected_format):
    frames = getattr(opened, 'n_frames', 1)
    if expected_format == 'JPEG' and opened.format == 'MPO' and frames == 2:
        # Some cameras store an ordinary JPEG together with an embedded preview.
        # Do not choose a frame from a stereoscopic or similarly sized pair.
        width, height = opened.size
        opened.seek(1)
        preview_width, preview_height = opened.size
        opened.seek(0)
        if preview_width * 2 <= width and preview_height * 2 <= height:
            return None
        return '照片包含多个完整画面，请只保留主画面。'
    if opened.format != expected_format:
        return '扩展名与图片内容不符。'
    if frames != 1:
        return '请选择静态照片。'
    return None


def calibration_exif(opened, image_api):
    # Preserve lens and camera calibration metadata without copying GPS/XMP.
    source = opened.getexif()
    exif = image_api.Exif()
    for tag in (271, 272):
        if tag in source:
            exif[tag] = source[tag]
    lens = source.get_ifd(34665)
    focal = {tag: lens.get(tag, source.get(tag)) for tag in (37386, 41989)}
    focal = {tag: value for tag, value in focal.items() if value is not None}
    if focal:
        exif[34665] = focal
    return exif.tobytes()


def prepare_photos(source_dir, target_dir, np, image_api, image_ops):
    sources = sorted(path for path in source_dir.iterdir() if path.is_file())
    if not 3 <= len(sources) <= MAX_PHOTOS:
        raise WorkError('photo_count', '请提供 3 至 100 张 JPEG 或 PNG 照片。')
    target_dir.mkdir()
    photos = []
    names = []
    seen_ids = set()
    for source in sources:
        matched = PHOTO_NAME.fullmatch(source.name)
        if not matched or source.is_symlink():
            raise WorkError('photo_path', '输入照片列表中出现无效文件。')
        photo_id, extension = matched.groups()
        if photo_id in seen_ids:
            raise WorkError('photo_duplicate', '输入照片列表中出现重复文件。')
        seen_ids.add(photo_id)
        photo = {'id': photo_id, 'status': 'rejected', 'width': None, 'height': None,
                 'blur': None, 'brightness': None}
        photos.append(photo)
        if source.stat().st_size > MAX_PHOTO_BYTES:
            photo['reason'] = '单张照片超过 32 MiB。'
            continue
        if sha256(source) != photo_id:
            raise WorkError('photo_changed', '导入后检测到照片内容已变化。请重新导入。')
        try:
            with image_api.open(source, formats=('JPEG', 'PNG')) as opened:
                expected_format = 'PNG' if extension == 'png' else 'JPEG'
                if reason := select_primary_image(opened, expected_format):
                    photo['reason'] = reason
                    continue
                if opened.width * opened.height > MAX_PHOTO_PIXELS:
                    photo['reason'] = '单张照片超过 5000 万像素。'
                    continue
                oriented = image_ops.exif_transpose(opened).convert('RGB')
                photo['width'], photo['height'] = oriented.size
                if min(oriented.size) < 96:
                    photo['reason'] = '照片较短边小于 96 像素。'
                    continue
                oriented.thumbnail((IMAGE_EDGE, IMAGE_EDGE), image_api.Resampling.LANCZOS)
                grey = oriented.convert('L')
                grey.thumbnail((640, 640), image_api.Resampling.LANCZOS)
                pixels = np.asarray(grey, dtype=np.float32)
                laplacian = (pixels[1:-1, :-2] + pixels[1:-1, 2:] + pixels[:-2, 1:-1]
                             + pixels[2:, 1:-1] - 4 * pixels[1:-1, 1:-1])
                photo['blur'] = round(float(laplacian.var()), 4)
                photo['brightness'] = round(float(pixels.mean()), 4)
                normalized = f'{photo_id}.jpg'
                oriented.save(target_dir / normalized, quality=92, exif=calibration_exif(opened, image_api))
                photo['status'] = 'unregistered'
                names.append(normalized)
        except (OSError, ValueError, image_api.DecompressionBombError):
            photo['reason'] = '照片损坏、无法读取或尺寸异常。'
    return photos, names


def camera_coverage(cameras, locations, np):
    bins = 12
    origin = np.median(locations, axis=0) if len(locations) else np.zeros(3)
    directions = np.array([item['position'] for item in cameras]) - origin if cameras else []
    radius = float(np.median(np.linalg.norm(directions, axis=1))) if len(directions) else 1.0
    basis = np.eye(3)
    occupied = []
    reliable = False
    if len(directions) >= 3 and radius > 1e-8:
        _, values, basis = np.linalg.svd(directions, full_matrices=False)
        if values[0] > 1e-8 and values[1] / values[0] >= 0.15:
            reliable = True
            x, y = directions @ basis[0], directions @ basis[1]
            occupied = sorted({int((math.atan2(v, u) % math.tau) / math.tau * bins) % bins
                               for u, v in zip(x, y) if math.hypot(u, v) > radius * 0.05})
    return {'occupied': occupied, 'empty': sorted(set(range(bins)) - set(occupied)) if reliable else [],
            'center': vector(origin), 'radius': round(max(radius, 1e-8), 7), 'binCount': bins,
            'basis': [vector(axis) for axis in basis], 'available': reliable}


def shared_track_links(model, point_ids, registered):
    stride = max(1, math.ceil(len(point_ids) / MAX_TRACK_SAMPLE))
    occurrences = Counter()
    selected = point_ids[::stride]
    for point_id in selected:
        identifiers = sorted({item.image_id for item in model.points3D[point_id].track.elements
                              if item.image_id in registered})
        occurrences.update(combinations(identifiers, 2))
    strongest = sorted(occurrences.items(), key=lambda item: (-item[1], item[0]))[:MAX_TRACK_LINKS]
    return [{'a': registered[a], 'b': registered[b], 'sharedTracks': count}
            for (a, b), count in strongest if count >= 2], len(selected)


def feature_statistics(database, matched=False):
    values = {}
    try:
        with sqlite3.connect(database.as_uri() + '?mode=ro', uri=True, timeout=1) as connection:
            images, count = connection.execute('SELECT COUNT(*), COALESCE(SUM(rows), 0) FROM keypoints').fetchone()
            values.update(images=images, keypoints=count)
            if matched:
                pairs, inliers = connection.execute(
                    'SELECT COUNT(*), COALESCE(SUM(rows), 0) FROM two_view_geometries WHERE rows > 0').fetchone()
                values.update(verifiedPairs=pairs, inlierMatches=inliers)
    except sqlite3.Error:
        # Supplemental counters may be unavailable on another native build.
        pass
    return values


def alignment_record(photos, model, components, np, preview=False):
    cameras = []
    points = []
    locations = np.empty((0, 3))
    error = None
    links, link_sample_size = [], 0
    if model is not None:
        native_ids = {}
        for image_id in sorted(model.reg_image_ids()):
            image = model.images[image_id]
            camera = model.cameras[image.camera_id]
            camera_to_world = image.cam_from_world().inverse()
            native_ids[image_id] = Path(image.name).stem
            cameras.append({'id': native_ids[image_id],
                            'position': vector(camera_to_world.translation),
                            'forward': vector(camera_to_world.rotation.matrix()[:, 2]),
                            'up': vector(-camera_to_world.rotation.matrix()[:, 1]),
                            'focal': vector([camera.focal_length_x, camera.focal_length_y]),
                            'principal': vector([camera.principal_point_x, camera.principal_point_y]),
                            'size': [camera.width, camera.height],
                            'observations': image.num_points3D})
        point_ids = sorted(model.points3D)
        if point_ids:
            limit = ALIGNMENT_PREVIEW_POINTS if preview else MAX_PREVIEW_POINTS
            stride = math.ceil(len(point_ids) / limit)
            samples = [model.points3D[index] for index in point_ids[::stride]]
            points = [vector(point.xyz) + [int(v) for v in point.color] for point in samples]
            locations = np.asarray([point.xyz for point in samples])
            links, link_sample_size = shared_track_links(model, point_ids, native_ids)
        reprojection = float(model.compute_mean_reprojection_error())
        if math.isfinite(reprojection):
            error = round(reprojection, 5)
    registered = {camera['id'] for camera in cameras}
    for photo in photos:
        if photo['id'] in registered:
            photo['status'] = 'registered'
        elif photo['status'] == 'unregistered':
            if preview:
                photo['status'] = 'pending'
            else:
                photo['reason'] = '照片未与主重建组件对齐。'
    return {'schema': 'gaussian-studio/alignment-v1', 'photos': photos,
            'cameras': cameras, 'points': points, 'connections': links,
            'connectionsSampleSize': link_sample_size,
            'summary': {'total': len(photos), 'registered': len(cameras),
                        'points': model.num_points3D() if model is not None else 0,
                        'components': components, 'meanReprojectionError': error,
                        'angularCoverage': camera_coverage(cameras, locations, np)}}


def publish_alignment(run, photos, model, components, np):
    write_json(run / 'alignment.json', alignment_record(photos, model, components, np))
    emit('alignment', path='alignment.json')


def mapping_preview_callbacks(snapshot_dir, run, photos, pycolmap, np, pose_frames=None, visual_pending=None):
    """Read only native snapshots whose writes have finished before the COLMAP callback."""
    snapshot_dir.mkdir()
    output_dir = run / 'alignment-previews'
    output_dir.mkdir()
    component = 0
    frame = 0
    best_registered = 0
    consumed = set()

    def start_component():
        nonlocal component
        component += 1

    def publish_preview():
        nonlocal frame, best_registered
        if frame >= MAX_ALIGNMENT_FRAMES:
            return
        snapshots = sorted(path for path in snapshot_dir.iterdir() if path.name.isdecimal()
                           and path.is_dir() and path.name not in consumed)
        for snapshot in snapshots:
            if not all((snapshot / f'{name}.bin').is_file()
                       for name in ('rigs', 'cameras', 'frames', 'images', 'points3D')):
                continue
            consumed.add(snapshot.name)
            try:
                model = pycolmap.Reconstruction(snapshot)
                registered = len(model.reg_image_ids())
                if registered < 3 or registered <= best_registered or model.num_points3D() == 0:
                    continue
                candidate = alignment_record([photo.copy() for photo in photos], model, 1, np, preview=True)
                next_frame = frame + 1
                candidate.update(preview=True, component=component, coordinateFrame=f'candidate-{component}')
                if pose_frames:
                    if visual_pending and visual_pending.done():
                        pose_frames.visual = visual_pending.result()
                    pose_frames.publish(candidate, component)
                name = f'frame-{next_frame}.json'
                write_json(output_dir / name, candidate)
            except (OSError, ValueError, RuntimeError) as error:
                print(f'COLMAP preview unavailable: {type(error).__name__}', file=sys.stderr)
                continue
            frame = next_frame
            best_registered = registered
            emit('alignment_preview', path=f'alignment-previews/{name}', frame=frame,
                 component=component, registered=registered, total=len(photos),
                 points=candidate['summary']['points'])
            if frame >= MAX_ALIGNMENT_FRAMES:
                break

    return start_component, publish_preview


def align(photos_path, run):
    import numpy as np
    from PIL import Image, ImageOps
    import pycolmap

    if (run / 'posed').exists():
        raise WorkError('alignment_exists', '当前版本已有照相机解算，请继续训练或新建重建版本。')
    progress('align', 'preflight')
    Image.MAX_IMAGE_PIXELS = MAX_PHOTO_PIXELS
    threads = min(8, os.cpu_count() or 1)
    with TemporaryDirectory(prefix='.align-', dir=run) as temp, ThreadPoolExecutor(max_workers=1) as observer:
        work = Path(temp)
        image_dir = work / 'normalized'
        photos, names = prepare_photos(photos_path, image_dir, np, Image, ImageOps)
        if len(names) < 3:
            publish_alignment(run, photos, None, 0, np)
            raise WorkError('too_few_valid', '可读取的照片不足 3 张，请补拍后重试。')
        visual_pending = observer.submit(observe_normalized, [image_dir / name for name in names])
        database = work / 'features.db'
        mapper_outputs = work / 'models'
        mapper_outputs.mkdir()
        extraction = pycolmap.FeatureExtractionOptions()
        extraction.num_threads = threads
        extraction.max_image_size = IMAGE_EDGE
        extraction.sift.max_num_features = 4096
        reader = pycolmap.ImageReaderOptions()
        reader.camera_model = 'SIMPLE_RADIAL'
        progress('align', 'features')
        pycolmap.extract_features(database, image_dir, image_names=names, reader_options=reader,
                                  extraction_options=extraction, device=pycolmap.Device.cpu)
        matching = pycolmap.FeatureMatchingOptions()
        matching.num_threads = threads
        progress('align', 'matching', features=feature_statistics(database))
        pycolmap.match_exhaustive(database, matching_options=matching, device=pycolmap.Device.cpu)
        options = pycolmap.IncrementalPipelineOptions()
        options.num_threads = threads
        options.min_model_size = 3
        options.random_seed = 42
        snapshot_dir = work / 'mapping-snapshots'
        options.snapshot_path = snapshot_dir
        options.snapshot_frames_freq = math.ceil(len(names) / MAX_ALIGNMENT_FRAMES)
        pose_frames = PoseFrames({"state": "pending"})
        start_component, publish_preview = mapping_preview_callbacks(snapshot_dir, run, photos, pycolmap, np,
                                                                     pose_frames, visual_pending)
        progress('align', 'mapping', features=feature_statistics(database, matched=True))
        models = pycolmap.incremental_mapping(database, image_dir, mapper_outputs, options=options,
                                              initial_image_pair_callback=start_component,
                                              next_image_callback=publish_preview)
        if not models:
            publish_alignment(run, photos, None, 0, np)
            raise WorkError('poses_missing', '未解算出连通的相机位置。请补拍相邻视角并检查照片清晰度。')
        best_id, model = max(models.items(), key=lambda item: (len(item[1].reg_image_ids()),
                                                              item[1].num_points3D(), -item[0]))
        if len(model.reg_image_ids()) < 3 or model.num_points3D() < 50:
            publish_alignment(run, photos, model, len(models), np)
            raise WorkError('poses_sparse', '主重建组件的照片或稀疏观测过少，暂时无法进行可靠的高斯训练。')
        progress('align', 'undistort')
        posed = work / 'posed'
        undistort = pycolmap.UndistortCameraOptions()
        undistort.max_image_size = IMAGE_EDGE
        pycolmap.undistort_images(posed, mapper_outputs / str(best_id), image_dir,
                                 undistort_options=undistort, num_threads=threads)
        training_model = pycolmap.Reconstruction(posed / 'sparse')
        for image_id in training_model.reg_image_ids():
            image = training_model.images[image_id]
            if not (posed / 'images' / image.name).is_file():
                raise WorkError('posed_image_missing', '去畸变后的训练照片缺失，解算未保存。')
        if len(training_model.reg_image_ids()) != len(model.reg_image_ids()):
            raise WorkError('posed_count', '去畸变后的相机数量与解算结果不一致。')
        # Record raw reconstruction error and undistorted camera calibration in the same world frame.
        visual = visual_pending.result()
        pose_frames.visual = visual
        record = alignment_record(photos, training_model, len(models), np)
        pose_frames.publish(record)
        recognition = visual.get('recognition')
        if isinstance(recognition, dict):
            record['visualRecognition'] = recognition
        raw_error = float(model.compute_mean_reprojection_error())
        record['summary']['meanReprojectionError'] = round(raw_error, 5) if math.isfinite(raw_error) else None
        retained = work / 'training-input'
        retained.mkdir()
        for output in ('images', 'sparse'):
            (posed / output).rename(retained / output)
        retained.rename(run / 'posed')
        write_json(run / 'alignment.json', record)
    emit('alignment', path='alignment.json')
    progress('align', 'complete')


def observe_normalized(paths):
    """Optional local visual cues must not prevent real alignment from completing."""
    try:
        from visual_observer import observe_photos
        result = observe_photos(paths, cancel=WORKER_CANCELLED.is_set, isolate_process_group=False,
                                include_captions=False)
        return result if isinstance(result, dict) else {}
    except (ImportError, OSError, RuntimeError, ValueError):
        return {}


def inspect_annotations(run, prefer_ids=(), observe_faces=True):
    """Read the retained undistorted solve and return evidence without changing the revision."""
    import numpy as np
    import pycolmap
    from annotations import frame_of, measure, result

    with (run / 'alignment.json').open(encoding='utf-8') as source:
        alignment = json.load(source)
    sparse = run / 'posed' / 'sparse'
    images = run / 'posed' / 'images'
    if (not sparse.is_dir() or not sparse.resolve().is_relative_to(run) or
            any(not (sparse / (name + '.bin')).is_file() or (sparse / (name + '.bin')).is_symlink()
                for name in ('cameras', 'images', 'points3D'))):
        return result(frame_of(alignment))
    model = pycolmap.Reconstruction(sparse)
    registered = {item['id']: item for item in alignment.get('cameras', [])}
    sources = {}
    files = []
    for image_id in model.reg_image_ids():
        image = model.images[image_id]
        name = Path(image.name)
        known = registered.get(name.stem)
        if not known or not PHOTO_NAME.fullmatch(name.name) or name.parent != Path('.'):
            continue
        camera = model.cameras[image.camera_id]
        if (camera.model.name not in {'PINHOLE', 'SIMPLE_PINHOLE'} or
                known.get('size') != [camera.width, camera.height] or
                not np.allclose(known['focal'], [camera.focal_length_x, camera.focal_length_y], atol=1.e-5) or
                not np.allclose(known['principal'], [camera.principal_point_x, camera.principal_point_y], atol=1.e-5)):
            continue
        stored_pose = image.cam_from_world().inverse()
        axes = stored_pose.rotation.matrix()
        if (not np.allclose(known['position'], stored_pose.translation, atol=1.e-5) or
                not np.allclose(known['forward'], axes[:, 2], atol=1.e-5) or
                not np.allclose(known['up'], -axes[:, 1], atol=1.e-5)):
            continue
        sources[image_id] = name.stem, image
        path = images / name.name
        if path.is_file() and not path.is_symlink() and path.resolve().is_relative_to(run):
            files.append(path)

    # The sample retains independently matched source image pixels for every
    # point. These differ from merely projecting a point into another view.
    point_ids = sorted(model.points3D)
    stride = max(1, math.ceil(len(point_ids) / 8000))
    tracks = []
    for identity in point_ids[::stride]:
        point = model.points3D[identity]
        if not math.isfinite(point.error) or point.error > 4:
            continue
        matches = {}
        for detection in point.track.elements:
            entry = sources.get(detection.image_id)
            if not entry:
                continue
            key, image = entry
            uv = image.points2D[detection.point2D_idx].xy
            if np.all(np.isfinite(uv)):
                matches[key] = uv
        if len(matches) >= 2:
            tracks.append((point.xyz, matches))

    landmarks = {}
    if observe_faces and files:
        from visual_observer import observe_calibrated_landmarks
        landmarks = observe_calibrated_landmarks(files, prefer_ids=prefer_ids,
                                                cancel=WORKER_CANCELLED.is_set, isolate_process_group=False)
    return measure(alignment, tracks, landmarks, np)


def gaussian_layout(source, size):
    """Read the shared, bounded binary layout and leave the stream at the first vertex."""
    if size > MAX_PLY_BYTES:
        raise ValueError('PLY exceeds snapshot limit')
    if source.readline(64).rstrip() != b'ply':
        raise ValueError('not a PLY')
    if source.readline(64).rstrip() != b'format binary_little_endian 1.0':
        raise ValueError('unsupported PLY encoding')
    count = 0
    fields = []
    for _ in range(96):
        look = source.readline(256)
        if look.rstrip() == b'end_header':
            break
        if not look.endswith(b'\n'):
            raise ValueError('incomplete header')
        tokens = look.decode('ascii').strip().split()
        if tokens[:2] == ['element', 'vertex'] and len(tokens) == 3 and not count:
            count = int(tokens[2])
        elif tokens[:2] in (['property', 'float'], ['property', 'float32']) and len(tokens) == 3 and count:
            fields.append(tokens[2])
        elif tokens[:1] not in (['comment'], ['obj_info']):
            raise ValueError('unsupported PLY field')
    else:
        raise ValueError('incomplete header')
    if not 1 <= count <= MAX_SPLATS or len(set(fields)) != len(fields) or not REQUIRED_PLY_FIELDS <= set(fields):
        raise ValueError('invalid Gaussian layout or count')
    if source.tell() + 4 * count * len(fields) != size:
        raise ValueError('incomplete PLY data')
    return count, fields


def read_ply(path, validate_values=True):
    """Accept only complete, bounded binary Gaussian PLY written by the pinned trainer."""
    import numpy as np

    with path.open('rb') as source:
        count, fields = gaussian_layout(source, os.fstat(source.fileno()).st_size)
        if validate_values:
            values = np.fromfile(source, dtype='<f4', count=count * len(fields))
            if values.size != count * len(fields) or not np.isfinite(values).all():
                raise ValueError('invalid Gaussian numeric data')
    return count


def stop_process(process):
    if process.poll() is not None:
        return
    process.terminate()
    try:
        process.wait(timeout=3)
    except subprocess.TimeoutExpired:
        process.kill()
        process.wait()


def checkpoint_schedule(steps):
    interval = max(25, min(250, math.ceil(steps / 25)))
    candidates = list(range(interval, steps, interval))
    early, remaining = candidates[:4], candidates[4:]
    stride = max(1, math.ceil(len(remaining) / (MAX_SNAPSHOTS - len(early) - 1)))
    return interval, set(early + remaining[::stride] + [steps])


def collect_snapshots(export_dir, output_dir, steps, exported, *, chosen=None, report=None, started=None):
    candidates = []
    for source in export_dir.iterdir():
        if matched := STEP_FILE.fullmatch(source.name):
            candidates.append((int(matched.group(1)), source))
    for step, source in sorted(candidates):
        if step in exported or not 1 <= step <= steps:
            continue
        publish = chosen is None or step in chosen
        try:
            count = read_ply(source, validate_values=publish)
        except (ValueError, OSError):
            # The pinned trainer writes the export in place. Revisit on the next poll.
            continue
        if not publish:
            # This unadvertised export belongs to the current private trainer directory.
            source.unlink()
            continue
        filename = f'step-{step}.ply'
        destination = output_dir / filename
        retained = destination.exists()
        if retained:
            try:
                count = read_ply(destination)
            except (OSError, ValueError) as error:
                raise WorkError('retained_snapshot_invalid', '已保留的校样无法读取，请在新的重建版本中继续。') from error
            source.unlink()
        else:
            source.replace(destination)
        exported.add(step)
        event = {'step': step, 'count': count, 'path': f'snapshots/{filename}'}
        if retained:
            event['retained'] = True
        if started is not None:
            event['elapsedSeconds'] = round(time.monotonic() - started, 3)
        emit('snapshot', **event)
        if report is None:
            progress('train', 'training', step=step, total=steps)
        else:
            report(step, count, 'validated-snapshot')


def read_brush_refinements(stream, steps):
    """Read a real Brush refinement count, retaining any incomplete line for the next poll."""
    while line := stream.readline():
        if not line.endswith(b'\n'):
            stream.seek(-len(line), os.SEEK_CUR)
            return
        if match := REFINE_LINE.search(line):
            step, count = map(int, match.groups())
            if 1 <= step <= steps and 1 <= count <= MAX_SPLATS:
                yield step, count


def train(run, brush, steps):
    if not 100 <= steps <= MAX_STEPS:
        raise WorkError('training_steps', f'训练步数必须在 100 至 {MAX_STEPS} 之间。')
    if not brush.is_file() or not os.access(brush, os.X_OK):
        raise WorkError('brush_missing', '未找到可执行的 Brush 本地运行组件。')
    if sha256(brush) != BRUSH_SHA256:
        raise WorkError('brush_checksum', 'Brush 文件的校验值与固定版本不一致。请重新准备本地运行组件。')
    if not (run / 'posed' / 'sparse' / 'cameras.bin').is_file() or not (run / 'alignment.json').is_file():
        raise WorkError('posed_missing', '当前版本没有完整、可训练的照相机解算。')
    snapshots = run / 'snapshots'
    snapshots.mkdir(exist_ok=True)
    interval, chosen = checkpoint_schedule(steps)
    existing = {int(match.group(1)) for path in snapshots.iterdir()
                if (match := PUBLISHED_STEP_FILE.fullmatch(path.name))}
    if len(existing | chosen) > MAX_SNAPSHOTS:
        raise WorkError('snapshot_capacity', '当前版本已保留其他步数的校样，请在新的重建版本中训练。')
    exported = set()
    started = time.monotonic()
    last_step = 0
    progress('train', 'training', step=0, total=steps, maxOutputSnapshots=MAX_SNAPSHOTS)

    def report(step, count, source):
        nonlocal last_step
        if step >= last_step:
            last_step = step
            metrics = {'splatCount': count, 'elapsedSeconds': round(time.monotonic() - started, 3),
                       'source': source}
            progress('train', 'training', step=step, total=steps, metrics=metrics)

    with TemporaryDirectory(prefix='.train-', dir=run) as temp:
        work = Path(temp)
        argv = [str(brush), str(run / 'posed'), '--total-steps', str(steps),
                '--export-every', str(interval), '--export-path', str(work),
                '--max-splats', str(MAX_SPLATS), '--max-resolution', str(IMAGE_EDGE),
                '--sh-degree', '1', '--seed', '42']
        env = os.environ.copy()
        env['NO_COLOR'] = '1'
        env['RUST_LOG'] = 'brush_cli=info,brush_process=warn'
        env['RUST_LOG_STYLE'] = 'never'
        log_path = run / 'brush.log'
        with log_path.open('ab') as log, log_path.open('rb') as telemetry:
            telemetry.seek(0, os.SEEK_END)
            # CubeCL writes its autotune cache relative to the working directory.
            process = subprocess.Popen(argv, cwd=work, stdin=subprocess.DEVNULL,
                                       stdout=log, stderr=log, env=env)
            try:
                while process.poll() is None:
                    for step, count in read_brush_refinements(telemetry, steps):
                        report(step, count, 'brush-refinement')
                    collect_snapshots(work, snapshots, steps, exported, chosen=chosen,
                                      report=report, started=started)
                    time.sleep(0.35)
                for step, count in read_brush_refinements(telemetry, steps):
                    report(step, count, 'brush-refinement')
                collect_snapshots(work, snapshots, steps, exported, chosen=chosen,
                                  report=report, started=started)
            finally:
                stop_process(process)
        if process.returncode:
            raise WorkError('brush_failed', 'Brush 本地训练失败。请查看诊断日志与设备状态。')
        if steps not in exported:
            raise WorkError('snapshot_missing', '训练未产生完整的最终高斯文件，已保留此前的有效校样。')
    progress('train', 'complete', step=steps, total=steps, maxOutputSnapshots=MAX_SNAPSHOTS)


def cancel(_signum, _frame):
    WORKER_CANCELLED.set()
    raise WorkError('cancelled', '重建已取消。已完成的校样仍可使用。')


def main():
    parser = argparse.ArgumentParser(description='离线照相机解算与高斯训练')
    modes = parser.add_subparsers(dest='mode', required=True)
    alignment = modes.add_parser('align')
    alignment.add_argument('--photos', type=Path, required=True)
    alignment.add_argument('--run', type=Path, required=True)
    training = modes.add_parser('train')
    training.add_argument('--run', type=Path, required=True)
    training.add_argument('--brush', type=Path, required=True)
    training.add_argument('--steps', type=int, required=True)
    annotations = modes.add_parser('annotations')
    annotations.add_argument('--run', type=Path, required=True)
    annotations.add_argument('--prefer', action='append', default=[])
    annotations.add_argument('--geometry-only', action='store_true')
    args = parser.parse_args()
    signal.signal(signal.SIGTERM, cancel)
    signal.signal(signal.SIGINT, cancel)
    try:
        run = args.run.resolve(strict=True)
        if args.mode == 'align':
            align(args.photos.resolve(strict=True), run)
        elif args.mode == 'train':
            train(run, args.brush.resolve(), args.steps)
        else:
            record = inspect_annotations(run, args.prefer, not args.geometry_only)
            print(json.dumps(record, ensure_ascii=False, allow_nan=False))
    except WorkError as error:
        emit('error', code=error.code, message=str(error))
        return 130 if error.code == 'cancelled' else 1
    except ModuleNotFoundError:
        emit('error', code='runtime_missing', message='缺少本地重建依赖。请完成运行组件安装。')
        return 1
    except (OSError, ValueError, RuntimeError, MemoryError) as error:
        print(f'{type(error).__name__}: {error}', file=sys.stderr)
        emit('error', code='native_failure', message='本地重建失败。请检查诊断记录、可用内存和磁盘空间。')
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
