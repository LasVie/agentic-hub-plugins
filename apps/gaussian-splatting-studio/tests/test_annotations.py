"""Check measured callouts, source membership and private sidecar restoration."""

import hashlib
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "gaussian-splatting-studio" / "scripts"))
from annotations import measure, verified
from studio_project import ANNOTATION_CACHE_SCHEMA, Project, write_json


def calibrated_fixture():
    markers = {"right-eye": [-.075, .08, .015], "left-eye": [.075, .08, .015], "nose": [0, .015, .045],
               "right-mouth": [-.06, -.055, .02], "left-mouth": [.06, -.055, .02]}
    cameras, observed, points_world = [], {}, []
    for index, origin in enumerate(([-1., 0., 4.], [.8, .3, 4.], [1.6, .2, 3.8])):
        origin = np.asarray(origin)
        forward = -origin / np.linalg.norm(origin)
        right = np.cross(forward, [0, 1, 0])
        right /= np.linalg.norm(right)
        up = np.cross(right, forward)
        photo = f"{index:064x}"
        camera = {"id": photo, "position": origin.tolist(), "forward": forward.tolist(), "up": up.tolist(),
                  "size": [1280, 960], "focal": [900, 900], "principal": [640, 480]}
        cameras.append(camera)
        keypoints = {}
        for key, world in markers.items():
            delta = world - origin
            depth = forward @ delta
            keypoints[key] = [float((640 + (right @ delta) * 900 / depth) / 1280),
                              float((480 + (up @ delta) * 900 / depth) / 960)]
        observed[photo] = {"landmarks": keypoints, "faceBounds": [.35, .3, .65, .7]}
    for x in np.linspace(-.2, .2, 12):
        for y in np.linspace(-.16, .18, 8):
            world = np.asarray((x, y, 0.025))
            sources = {}
            for camera in cameras:
                delta = world - camera["position"]
                forward, up = camera["forward"], camera["up"]
                right = np.cross(forward, up)
                depth = forward @ delta
                sources[camera["id"]] = [640 + (right @ delta) * 900 / depth, 480 - (up @ delta) * 900 / depth]
            points_world.append((world, sources))
    return {"coordinateFrame": "candidate-1", "cameras": cameras}, observed, points_world


class AnnotationTests(unittest.TestCase):
    def test_triangulation_recovers_expected_semantic_3d_positions(self):
        model, observed, tracks = calibrated_fixture()
        output = measure(model, tracks, observed, np)
        items = {item["kind"]: item for item in output["items"]}
        self.assertEqual(output["state"], "ready")
        np.testing.assert_allclose(items["face-eyes"]["position"], [0, .08, .015], atol=1e-7)
        np.testing.assert_allclose(items["face-nose"]["position"], [0, .015, .045], atol=1e-7)
        np.testing.assert_allclose(items["face-mouth"]["position"], [0, -.055, .02], atol=1e-7)
        self.assertEqual(items["face-eyes"]["evidence"]["support"], 3)
        self.assertEqual(items["face-mouth"]["evidence"]["reprojectionPx"], 0)

    def test_one_detected_face_yields_only_a_measured_region(self):
        model, observed, tracks = calibrated_fixture()
        source = next(iter(observed))
        output = measure(model, tracks, {source: observed[source]}, np)
        evidence = output["items"][0]["evidence"]
        self.assertEqual(output["items"][0]["kind"], "face-region")
        self.assertEqual(evidence["observedPhotoIds"], [source])
        self.assertEqual(evidence["support"], 3)
        self.assertGreaterEqual(evidence["pointCount"], 4)
        self.assertFalse(any(i["kind"] == "face-nose" for i in output["items"]))
        self.assertTrue(any(np.array_equal(output["items"][0]["position"], point) for point, _ in tracks))

    def test_landmark_reprojection_rejects_the_inconsistent_source_view(self):
        model, observed, tracks = calibrated_fixture()
        incorrect = list(observed)[-1]
        observed[incorrect]["landmarks"]["nose"] = [.85, .83]
        output = measure(model, tracks, observed, np)
        anchor = next(item for item in output["items"] if item["kind"] == "face-nose")
        np.testing.assert_allclose(anchor["position"], [0, .015, .045], atol=1e-7)
        self.assertNotIn(incorrect, anchor["evidence"]["photoIds"])
        self.assertEqual(anchor["evidence"]["support"], 2)

    def test_different_photo_ids_from_one_pose_do_not_triangulate(self):
        model, observed, tracks = calibrated_fixture()
        first, second = list(observed)[:2]
        model["cameras"].pop()
        model["cameras"][1] = dict(model["cameras"][0], id=second)
        identical_angle = {first: observed[first], second: observed[first]}
        output = measure(model, tracks, identical_angle, np)
        self.assertFalse(any(item["evidence"]["method"] == "multiview-landmarks" for item in output["items"]))

    def test_unrelated_camera_identity_and_replay_frames_fail_closed(self):
        model, observed, tracks = calibrated_fixture()
        output = measure(model, tracks, observed, np)
        different_frame = dict(model, coordinateFrame="candidate-2")
        self.assertEqual(verified(output, different_frame, observed)["state"], "needs-evidence")
        unrelated = ["9" * 64, "a" * 64]
        self.assertEqual(verified(output, model, unrelated)["items"], [])
        # A permissioned installation needs both source records, not duplicate copies of a single view.
        native = next(iter(observed))
        invalid = dict(output["items"][0]["evidence"], support=2, photoIds=[native, native])
        payload = dict(output, items=[dict(output["items"][0], evidence=invalid)])
        self.assertEqual(verified(payload, model, observed)["items"], [])

    def test_nonsemantic_tracks_are_distinct_actual_points_with_registered_sources(self):
        model, _, tracks = calibrated_fixture()
        output = measure(model, tracks, {}, np)
        self.assertEqual(output["state"], "ready")
        self.assertTrue(all(item["kind"] == "sparse-region" for item in output["items"]))
        for item in output["items"]:
            point, sources = next((row for row in tracks if np.array_equal(row[0], item["position"])))
            self.assertEqual(item["evidence"]["photoIds"], sorted(sources))
            self.assertEqual(item["label"], f"多视角结构区 {item['id'][-1]}")

    def test_relative_region_height_requires_signed_frame_and_clear_band(self):
        model, observed, _ = calibrated_fixture()
        model["points"] = [[0, float(height), 0] for height in np.linspace(-1, 1, 61)]
        model["canonicalPose"] = {"upSource": "capture-consensus", "state": "needs-confirmation",
                                  "orientation": {"up": [0, 1, 0]},
                                  "evidence": {"registered": 12, "uprightViews": 11}}
        proof = {"method": "sparse-structure", "photoIds": list(observed), "support": 3, "pointCount": 6}
        heights = (.65, -.64, .42)
        measured = {"schema": "gaussian-studio/annotations-v1", "coordinateFrame": model["coordinateFrame"], "items": [
            {"id": f"sparse-region-{index}", "kind": "sparse-region", "position": [0, height, 0],
             "radius": .06, "evidence": proof}
            for index, height in enumerate(heights, 1)
        ]}
        items = verified(measured, model, observed)["items"]
        self.assertEqual([item["label"] for item in items], ["较高结构区 1", "较低结构区 2", "多视角结构区 3"])
        model["canonicalPose"]["evidence"]["uprightViews"] = 5
        items = verified(measured, model, observed)["items"]
        self.assertTrue(all("spatialBand" not in item["evidence"] for item in items))

    def test_derived_sidecar_requires_exact_solve_and_retained_photos(self):
        model, observed, tracks = calibrated_fixture()
        output = measure(model, tracks, observed, np)
        with TemporaryDirectory() as temp:
            home = Path(temp)
            project = Project(home / "project", home)
            run = {"id": "a" * 20, "aligned": True, "photoIds": list(observed), "inputDigest": "fixture"}
            directory = project.run_dir(run)
            (directory / "posed" / "sparse").mkdir(parents=True)
            (directory / "posed" / "sparse" / "images.bin").write_bytes(b"test stamp")
            source = directory / "alignment.json"
            write_json(source, model)
            original = source.read_bytes()
            for identity in observed:
                (project.root / "uploads" / (identity + ".jpg")).write_bytes(b"fixture")
            write_json(project.annotation_cache_file, {"schema": ANNOTATION_CACHE_SCHEMA, "revisions": {
                run["id"]: {"alignmentSHA256": hashlib.sha256(original).hexdigest(),
                            "inputDigest": run["inputDigest"], "result": output},
            }})
            project.stop()
            restored = Project(home / "project", home)
            self.addCleanup(restored.stop)
            self.assertEqual(restored.run_annotations(run), output)
            self.assertEqual(source.read_bytes(), original)
            for identity in list(observed)[:2]:
                (restored.root / "uploads" / (identity + ".jpg")).unlink()
            self.assertEqual(restored.run_annotations(run)["state"], "needs-evidence")


if __name__ == "__main__":
    unittest.main()
