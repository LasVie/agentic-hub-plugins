"""Focused tests for recovery inputs and safe publication of real trainer snapshots."""

import contextlib
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import sqlite3
import struct
import sys
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import numpy as np
from PIL import Image, ImageFilter, ImageOps

SOURCE = Path(__file__).resolve().parents[1] / 'gaussian-splatting-studio' / 'scripts' / 'reconstruct.py'
sys.path.insert(0, str(SOURCE.parent))
SPEC = importlib.util.spec_from_file_location('studio_reconstruct', SOURCE)
worker = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(worker)


def write_mock_ply(path, *, incomplete=False, nonfinite=False):
    fields = sorted(worker.REQUIRED_PLY_FIELDS)
    properties = ''.join(f'property float {field}\n' for field in fields)
    header = f'ply\nformat binary_little_endian 1.0\nelement vertex 1\n{properties}end_header\n'
    values = [float('nan') if nonfinite else 1.0] * len(fields)
    data = struct.pack('<' + 'f' * len(values), *values)
    path.write_bytes(header.encode('ascii') + (data[:-1] if incomplete else data))


class WorkerContractTests(unittest.TestCase):
    def test_feature_statistics_counts_verified_geometry_rows_only(self):
        with TemporaryDirectory() as directory:
            database = Path(directory) / 'features.db'
            with sqlite3.connect(database) as connection:
                connection.executescript('CREATE TABLE keypoints (rows INTEGER);'
                                         'INSERT INTO keypoints VALUES (250), (160);'
                                         'CREATE TABLE two_view_geometries (rows INTEGER);'
                                         'INSERT INTO two_view_geometries VALUES (0), (23), (11);')
            self.assertEqual(worker.feature_statistics(database), {'images': 2, 'keypoints': 410})
            self.assertEqual(worker.feature_statistics(database, matched=True),
                             {'images': 2, 'keypoints': 410, 'verifiedPairs': 2, 'inlierMatches': 34})
            self.assertEqual(worker.feature_statistics(database.with_name('absent.db')), {})

    def test_track_links_only_connect_registered_images_with_real_shared_points(self):
        def point(*names):
            return SimpleNamespace(track=SimpleNamespace(elements=[SimpleNamespace(image_id=i) for i in names]))

        model = SimpleNamespace(points3D={0: point(1, 2, 2), 1: point(1, 2, 8), 2: point(1, 3, 8)})
        links, sample = worker.shared_track_links(model, [0, 1, 2], {1: 'a', 2: 'b', 3: 'c'})
        self.assertEqual(sample, 3)
        self.assertEqual(links, [{'a': 'a', 'b': 'b', 'sharedTracks': 2}])

    def test_snapshots_publish_only_complete_finite_payloads_in_step_order(self):
        with TemporaryDirectory() as temp:
            run = Path(temp)
            source = run / 'source'
            source.mkdir()
            output = run / 'snapshots'
            output.mkdir()
            write_mock_ply(source / 'export_13.ply')
            write_mock_ply(source / 'export_101.ply')
            write_mock_ply(source / 'export_104.ply', incomplete=True)
            write_mock_ply(source / 'export_109.ply', nonfinite=True)
            stdout = io.StringIO()
            progress = set()
            with contextlib.redirect_stdout(stdout):
                worker.collect_snapshots(source, output, 110, progress)
            rows = [json.loads(row) for row in stdout.getvalue().splitlines()]
            self.assertEqual([row['step'] for row in rows if row['event'] == 'snapshot'], [13, 101])
            self.assertEqual({path.name for path in output.iterdir()}, {'step-13.ply', 'step-101.ply'})
            self.assertTrue((source / 'export_104.ply').is_file())
            self.assertTrue((source / 'export_109.ply').is_file())
            write_mock_ply(source / 'export_104.ply')
            with contextlib.redirect_stdout(io.StringIO()):
                worker.collect_snapshots(source, output, 110, progress)
            self.assertEqual(progress, {13, 101, 104})

    def test_length_aware_checkpoint_plan_caps_retained_snapshots_and_preserves_final(self):
        for steps in (100, 421, 2500, 7000, 15000, 30000):
            with self.subTest(steps=steps):
                interval, snapshots = worker.checkpoint_schedule(steps)
                self.assertLessEqual(min(snapshots), 250)
                self.assertIn(steps, snapshots)
                self.assertTrue(all(step % interval == 0 for step in snapshots - {steps}))
                self.assertLessEqual(len(snapshots), worker.MAX_SNAPSHOTS)
                self.assertTrue(set(range(interval, min(5 * interval, steps), interval)) <= snapshots)

    def test_only_complete_native_refinement_lines_emit_training_metrics(self):
        real = b'[2026-12-10T08:49:39Z INFO  brush_cli] Refine iter 201, 1483 splats.\n'
        previous = b'noise Refine iter 67, 920 splats.\n'
        out_of_range = real.replace(b'1483', b'400001')
        partial = real.replace(b'201', b'401').replace(b'1483', b'1570')
        stream = io.BytesIO(previous + real + out_of_range + partial[:-3])
        self.assertEqual(list(worker.read_brush_refinements(stream, 421)), [(201, 1483)])
        read_position = stream.tell()
        stream.seek(0, io.SEEK_END)
        stream.write(partial[-3:])
        stream.seek(read_position)
        self.assertEqual(list(worker.read_brush_refinements(stream, 421)), [(401, 1570)])

    def test_unpublished_raw_exports_never_appear_as_timeline_frames(self):
        with TemporaryDirectory() as temp:
            run = Path(temp)
            source = run / 'source'
            source.mkdir()
            output = run / 'snapshots'
            output.mkdir()
            write_mock_ply(source / 'export_25.ply')
            write_mock_ply(source / 'export_50.ply')
            with contextlib.redirect_stdout(io.StringIO()) as result:
                worker.collect_snapshots(source, output, 50, set(), chosen={50})
            events = [json.loads(row) for row in result.getvalue().splitlines()]
            self.assertEqual([event['step'] for event in events if event['event'] == 'snapshot'], [50])
            self.assertEqual({file.name for file in output.iterdir()}, {'step-50.ply'})

    def test_retry_retains_an_already_published_frame_at_the_same_step(self):
        with TemporaryDirectory() as temp:
            run = Path(temp)
            source = run / 'source'
            source.mkdir()
            output = run / 'snapshots'
            output.mkdir()
            old = output / 'step-25.ply'
            write_mock_ply(old)
            retained = old.read_bytes()
            new = source / 'export_25.ply'
            new.write_bytes(retained[:-4] + struct.pack('<f', 0.25))
            with contextlib.redirect_stdout(io.StringIO()) as result:
                worker.collect_snapshots(source, output, 50, set(), chosen={25, 50})
            self.assertEqual(old.read_bytes(), retained)
            self.assertTrue(json.loads(result.getvalue().splitlines()[0])['retained'])

    def test_preflight_rejects_corrupt_image_and_reports_measured_blur(self):
        with TemporaryDirectory() as temp:
            root = Path(temp)
            source = root / 'photos'
            source.mkdir()
            focus = Image.fromarray(np.random.default_rng(17).integers(0, 256, (200, 160), dtype=np.uint8))
            payloads = {}
            for test, photo in [('focused', focus), ('blurred', focus.filter(ImageFilter.GaussianBlur(10)))]:
                buffer = io.BytesIO()
                photo.save(buffer, format='PNG')
                payloads[test] = buffer.getvalue()
            payloads['corrupt'] = b'not a PNG'
            ids = {}
            for test, raw in payloads.items():
                ids[test] = hashlib.sha256(raw).hexdigest()
                (source / f'{ids[test]}.png').write_bytes(raw)
            photos, names = worker.prepare_photos(source, root / 'normalized', np, Image, ImageOps)
            by_id = {photo['id']: photo for photo in photos}
            self.assertEqual(len(names), 2)
            self.assertEqual(by_id[ids['corrupt']]['status'], 'rejected')
            self.assertGreater(by_id[ids['focused']]['blur'], by_id[ids['blurred']]['blur'])

    def test_incomplete_coverage_is_measured_only_when_geometry_supports_it(self):
        cameras = [{'position': [float(x), float(y), 0.0]} for x, y in [(1, 0), (1, 1), (0, 1), (-1, 1)]]
        measurement = worker.camera_coverage(cameras, np.zeros((1, 3)), np)
        self.assertTrue(measurement['available'])
        self.assertGreater(len(measurement['empty']), 0)
        self.assertEqual(sorted(measurement['occupied'] + measurement['empty']), list(range(12)))
        degenerate = worker.camera_coverage(cameras[:2], np.zeros((1, 3)), np)
        self.assertFalse(degenerate['available'])
        self.assertEqual(degenerate['empty'], [])

    def test_alignment_replay_never_mixes_candidate_frames_or_replaces_a_stronger_preview(self):
        class NativeModel:
            def __init__(self, snapshot):
                self.ids = json.loads((snapshot / 'model.json').read_text())

            def reg_image_ids(self):
                return self.ids

            def num_points3D(self):
                return 100

        class PinnedApi:
            Reconstruction = NativeModel

        def snapshot(snapshot_dir, number, ids):
            directory = snapshot_dir / str(number)
            directory.mkdir()
            for file in ('rigs', 'cameras', 'frames', 'images', 'points3D'):
                (directory / f'{file}.bin').touch()
            (directory / 'model.json').write_text(json.dumps(ids))

        def render(photos, model, _component_count, _np, preview):
            self.assertTrue(preview)
            photos[0]['status'] = 'pending'
            return {'cameras': model.reg_image_ids(), 'summary': {'points': model.num_points3D()}}

        with TemporaryDirectory() as temp, patch.object(worker, 'alignment_record', render):
            run = Path(temp)
            photos = [{'status': 'unregistered'}]
            snapshot_dir = run / 'native'
            start, publish = worker.mapping_preview_callbacks(snapshot_dir, run, photos, PinnedApi, np)
            with contextlib.redirect_stdout(io.StringIO()) as result:
                start()
                snapshot(snapshot_dir, 1, ['a', 'b', 'c', 'd'])
                publish()
                start()
                snapshot(snapshot_dir, 2, ['x', 'y', 'z'])
                publish()
                snapshot(snapshot_dir, 3, ['x', 'y', 'z', 'u', 'v'])
                publish()
            frames = [json.loads(row) for row in result.getvalue().splitlines()]
            self.assertEqual([x['component'] for x in frames], [1, 2])
            self.assertEqual([x['frame'] for x in frames], [1, 2])
            record = json.loads((run / frames[-1]['path']).read_text())
            self.assertEqual(record['coordinateFrame'], 'candidate-2')
            self.assertEqual(record['cameras'], ['x', 'y', 'z', 'u', 'v'])
            self.assertEqual(photos[0]['status'], 'unregistered')

    def test_jpeg_primary_with_embedded_preview_keeps_primary_but_stereo_is_rejected(self):
        primary = Image.new('RGB', (320, 240), 'orange')
        fixtures = ((Image.new('RGB', (80, 60), 'blue'), True),
                    (Image.new('RGB', (320, 240), 'blue'), False))
        for secondary, should_accept in fixtures:
            encoded = io.BytesIO()
            primary.save(encoded, format='MPO', save_all=True, append_images=[secondary])
            encoded.seek(0)
            with Image.open(encoded, formats=('JPEG', 'PNG')) as opened:
                self.assertEqual(opened.format, 'MPO')
                reason = worker.select_primary_image(opened, 'JPEG')
                self.assertEqual(reason is None, should_accept)
                self.assertEqual(opened.tell(), 0)
                self.assertEqual(opened.size, (320, 240))


if __name__ == '__main__':
    unittest.main()
