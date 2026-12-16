import json
import math
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import time
from types import SimpleNamespace
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "gaussian-splatting-studio" / "scripts"))
from canonical_pose import PoseFrames, estimate_pose, same_camera_frame
from studio_project import Project, fingerprint


def dot(a, b):
    return sum(x * y for x, y in zip(a, b))


def cross(a, b):
    return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])


def capture(angles, *, rolled=False):
    world_up = (0, 1, 0)
    cameras, observations = [], {}
    for index, angle in enumerate(angles):
        azimuth = math.radians(angle)
        height = math.radians(12)
        radial = (math.sin(azimuth) * math.cos(height), math.sin(height), math.cos(azimuth) * math.cos(height))
        forward = tuple(-x for x in radial)
        right = cross(forward, world_up)
        right = tuple(x / math.hypot(*right) for x in right)
        camera_up = cross(right, forward)
        roll = math.radians((index % 4) * 90 if rolled else 0)
        image_up = tuple(a * math.cos(roll) + b * math.sin(roll) for a, b in zip(camera_up, right))
        image_right = cross(forward, image_up)
        identity = f"{index:064x}"
        width, height = (1440, 1080)
        camera = {"id": identity, "position": [4 * x for x in radial], "forward": forward, "up": image_up,
                  "size": [width, height], "observations": 200}
        cameras.append(camera)
        near_front = math.degrees(math.atan2(math.sin(azimuth), math.cos(azimuth)))
        if abs(near_front) <= 23:
            observations[identity] = {"faces": 1, "eyesVisible": True, "center": [.51, .58],
                                      "up2d": [dot(world_up, image_right) * 200 / width,
                                               dot(world_up, image_up) * 200 / height],
                                      "yawDeg": near_front, "pitchDeg": 12, "area": .16}
    alignment = {"cameras": cameras, "points": [],
                 "summary": {"angularCoverage": {"center": [0, 0, 0], "available": True,
                                                 "basis": [[1, 0, 0], [0, 0, 1], [0, 1, 0]]}}}
    return alignment, {"state": "observed", "observations": observations}


def serialized(value):
    return json.loads(json.dumps(value))


class CanonicalPoseTests(unittest.TestCase):
    def test_rolled_camera_landmark_basis_recovers_known_frontal_frame(self):
        alignment, visual = capture([-22, -10, 9, 22, 55, 80, 140, 180], rolled=True)
        pose = estimate_pose(serialized(alignment), serialized(visual))
        self.assertEqual(pose["state"], "ready")
        self.assertEqual(pose["frontSource"], "face-consensus")
        self.assertEqual(pose["upSource"], "face-landmarks")
        self.assertGreater(dot(pose["orientation"]["up"], [0, 1, 0]), .995)
        self.assertGreater(dot(pose["orientation"]["front"], [0, 0, 1]), .97)
        self.assertAlmostEqual(dot(pose["orientation"]["up"], pose["orientation"]["front"]), 0, places=6)

    def test_no_face_claim_even_with_circular_clean_capture(self):
        alignment, _ = capture(range(0, 360, 30))
        pose = estimate_pose(alignment, {"state": "observed", "observations": {}})
        self.assertEqual(pose["state"], "needs-confirmation")
        self.assertEqual(pose["upSource"], "capture-consensus")
        self.assertEqual(pose["frontSource"], "representative-camera")
        self.assertEqual(pose["evidence"]["frontalViews"], 0)
        self.assertEqual(len(pose["candidates"]), 3)

    def test_opposing_and_same_view_faces_are_ambiguous(self):
        alignment, visual = capture([-13, 10, 165, 190, 90, 270])
        for camera in alignment["cameras"][2:4]:
            visual["observations"][camera["id"]] = dict(visual["observations"][alignment["cameras"][0]["id"]],
                                                       yawDeg=10)
        pose = estimate_pose(alignment, visual)
        self.assertEqual(pose["state"], "needs-confirmation")
        tight, evidence = capture([-2, 0, 1, 3, 90, 270])
        self.assertEqual(estimate_pose(tight, evidence)["state"], "needs-confirmation")

    def test_same_solve_survives_scale_and_shift_but_distinct_axes_do_not(self):
        previous, _ = capture(range(0, 360, 60))
        updated = serialized(previous)
        translation = [2, -3, 7]
        for camera in updated["cameras"]:
            camera["position"] = [n * 2 + t for n, t in zip(camera["position"], translation)]
        updated["summary"]["angularCoverage"]["center"] = translation
        self.assertTrue(same_camera_frame(previous, updated))
        for camera in updated["cameras"]:
            camera["up"] = [-n for n in camera["up"]]
        self.assertFalse(same_camera_frame(previous, updated))

    def test_certified_preview_and_final_publish_one_canonical_frame(self):
        early, visual = capture([-22, -10, 9, 22, 55, 80, 140, 180], rolled=True)
        frames = PoseFrames(visual)
        first = serialized(frames.publish(early, 1))
        later, _ = capture([-22, -10, 9, 22, 55, 80, 140, 180, 230, 270], rolled=True)
        result = serialized(frames.publish(later))
        self.assertEqual(result["coordinateFrame"], first["coordinateFrame"])
        self.assertEqual(result["canonicalPose"], first["canonicalPose"])
        self.assertEqual(result["canonicalPose"]["state"], "ready")

    def test_provisional_axes_hold_across_camera_additions_until_certified(self):
        earlier, _ = capture([-18, 10, 45, 84], rolled=True)
        frames = PoseFrames()
        first = serialized(frames.publish(earlier, 1))
        later, visual = capture([-18, 10, 45, 84, 112, 142], rolled=True)
        self.assertIsNotNone(first["canonicalPose"]["orientation"])
        self.assertEqual(frames.publish(later, 1)["canonicalPose"]["orientation"], first["canonicalPose"]["orientation"])
        frames.visual = visual
        certified = frames.publish(later)
        self.assertEqual(certified["coordinateFrame"], first["coordinateFrame"])
        self.assertEqual(certified["canonicalPose"]["state"], "ready")

    def test_legacy_assessment_is_additive_and_manual_axis_still_wins(self):
        with TemporaryDirectory() as temporary:
            home = Path(temporary)
            directory = home / "project"
            project = Project(directory, home)
            self.addCleanup(project.stop)
            alignment, evidence = capture([-22, -10, 9, 22, 55, 80, 140, 180], rolled=True)
            revision = "1" * 20
            saved = directory / "revisions" / revision
            photo_dir = saved / "posed" / "images"
            photo_dir.mkdir(parents=True)
            alignment_path = saved / "alignment.json"
            original_alignment = json.dumps(alignment).encode()
            alignment_path.write_bytes(original_alignment)
            for camera in alignment["cameras"]:
                (photo_dir / f'{camera["id"]}.jpg').write_bytes(b"existing image used by test double")
            original_splats = b"existing PLY used to test preservation only"
            splats = saved / "step-2500.ply"
            splats.write_bytes(original_splats)
            record = {"id": revision, "aligned": True, "stage": "complete", "orientation": None,
                      "steps": 2500, "step": 2500, "inputDigest": fingerprint([])}
            project.data["runs"] = [record]
            project.data["active"] = revision
            project.save()
            before = (directory / "project.json").read_bytes()
            observer = SimpleNamespace(observe_photos=lambda paths, **kwargs: evidence if len(paths) == 8 else None)
            with patch.dict(sys.modules, {"visual_observer": observer}):
                with project.lock:
                    self.assertEqual(project.public_run(record, False)["canonicalPose"]["state"], "needs-confirmation")
                end = time.monotonic() + 3
                while project.pose_observers and time.monotonic() < end:
                    time.sleep(.01)
            self.assertFalse(project.pose_observers)
            self.assertEqual(project.public_run(record)["canonicalPose"]["state"], "ready")
            self.assertEqual((directory / "project.json").read_bytes(), before)
            self.assertEqual(alignment_path.read_bytes(), original_alignment)
            self.assertEqual(splats.read_bytes(), original_splats)
            manual = {"schema": "gaussian-studio/orientation-v1", "up": [0, 1, 0], "front": [1, 0, 0]}
            project.save_orientation(revision, manual)
            project.stop()
            restored = Project(directory, home)
            self.addCleanup(restored.stop)
            result = restored.public_run(restored.active())
            self.assertEqual(result["orientation"], manual)
            self.assertEqual(result["canonicalPose"]["state"], "ready")
            self.assertEqual(alignment_path.read_bytes(), original_alignment)
            self.assertEqual(splats.read_bytes(), original_splats)

    def test_matching_legacy_uses_shared_typed_observations_without_another_detector(self):
        with TemporaryDirectory() as temporary:
            home = Path(temporary)
            project = Project(home / "project", home)
            self.addCleanup(project.stop)
            project.shared_visual_enabled = True
            alignment, visual = capture([-22, -10, 9, 22, 55, 80, 140, 180], rolled=True)
            names = sorted(camera["id"] for camera in alignment["cameras"])
            run = {"id": "2" * 20, "stage": "complete", "aligned": True, "steps": 2500, "step": 2500,
                   "orientation": None, "photoIds": names, "inputDigest": fingerprint([{"id": photo} for photo in names])}
            directory = project.run_dir(run)
            directory.mkdir()
            (directory / "alignment.json").write_text(json.dumps(alignment))
            project.data["runs"] = [run]
            project.data["photos"] = [{"id": identity} for identity in names]
            pending = project.public_run(run, False)
            self.assertEqual(pending["canonicalPose"]["state"], "needs-confirmation")
            self.assertFalse(project.pose_observers)
            typed = dict(visual, schema="gaussian-studio/vision-v1", engine="apple-vision")
            project.data["visualObservation"] = dict(typed, photoKey=names[:-1])
            self.assertEqual(project.public_run(run, False)["canonicalPose"]["state"], "needs-confirmation")
            project.data["visualObservation"] = dict(typed, photoKey=names)
            completed = project.public_run(run, False)
            self.assertEqual(completed["canonicalPose"]["state"], "ready")
            self.assertIsNone(completed["orientation"])
            self.assertFalse(project.pose_observers)
            self.assertTrue(project.pose_cache_file.is_file())


if __name__ == "__main__":
    unittest.main()
