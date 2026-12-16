import struct
import sys
import threading
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "gaussian-splatting-studio" / "scripts"))
from reconstruct import REQUIRED_PLY_FIELDS, read_ply
from region_inspection import Snapshot, inspect_region, measure_region
from studio_project import StudioError

REVISION = "7" * 20


def write_snapshot(path, points):
    # Deliberately separated/reordered coordinate properties exercise native field lookup.
    fields = ["y", *sorted(REQUIRED_PLY_FIELDS - {"x", "y", "z"}), "z", "x"]
    properties = "\n".join(f"property float {field}" for field in fields)
    header = f"ply\nformat binary_little_endian 1.0\nelement vertex {len(points)}\n{properties}\nend_header\n"
    with path.open("wb") as output:
        output.write(header.encode())
        for point in points:
            values = dict(zip(("x", "y", "z"), point))
            output.write(struct.pack("<" + len(fields) * "f", *(values.get(field, 0) for field in fields)))
    return Snapshot(path, len(points), path.stat().st_size)


class RegionInspectionTests(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.work = self.root / "revisions" / REVISION
        folder = self.work / "snapshots"
        folder.mkdir(parents=True)
        self.main = write_snapshot(folder / "step-500.ply", [(0, 0, 0), (.25, 0, 0), (.5, 0, 0), (-1, 0, 0), (1, 1, 0)])
        other = write_snapshot(folder / "step-250.ply", [(0, 0, 0), (.25, 0, 0), (0, -1, 0), (2, 0, 0)])
        self.run = {"id": REVISION, "aligned": True, "snapshots": [
            {"step": 500, "count": self.main.count, "bytes": self.main.size},
            {"step": 250, "count": other.count, "bytes": other.size},
        ]}
        self.record = {"state": "ready", "coordinateFrame": "final",
                       "items": [{"id": "face-region", "position": [0, 0, 0], "radius": 1.0}]}
        self.project = SimpleNamespace(
            root=self.root, lock=threading.RLock(), lookup=lambda _: self.run,
            run_dir=lambda _: self.work, run_annotations=lambda _: self.record, closing=False)
        self.request = {"revisionId": REVISION, "annotationId": "face-region", "step": 500}

    def test_bounded_measurement_uses_centres_exactly_in_the_sphere(self):
        self.assertEqual(read_ply(self.main.path), 5)
        region, occupied = measure_region(self.main, [0, 0, 0], 1)
        self.assertEqual(region["centres"], 4)
        self.assertEqual(region["totalCentres"], 5)
        self.assertEqual([band["centres"] for band in region["radialBands"]], [2, 1, 0, 1])
        self.assertEqual(len(occupied), 3)
        empty, _ = measure_region(self.main, [10, 10, 10], 1)
        self.assertEqual(empty["centres"], 0)
        self.assertEqual(empty["occupiedCells"], 0)

    def test_comparison_uses_same_grid_and_outputs_explicit_step_direction(self):
        value = inspect_region(self.project, dict(self.request, comparisonStep=250))
        other = value["comparison"]
        self.assertEqual((value["step"], other["step"]), (500, 250))
        self.assertEqual((value["region"]["centres"], other["region"]["centres"]), (4, 3))
        self.assertEqual(other["centresDelta"], 1)
        self.assertEqual(other["occupiedCellsDelta"], 1)
        self.assertEqual(other["sharedOccupiedCells"], 1)
        self.assertEqual(value["coordinateFrame"], "final")

    def test_missing_snapshots_unknown_annotations_and_out_of_scope_fields(self):
        for request, code in ((dict(self.request, comparisonStep=999), 404),
                              (dict(self.request, comparisonStep=500), 400),
                              (dict(self.request, annotationId="unknown"), 404),
                              (dict(self.request, centre=[0, 0, 0]), 400),
                              (dict(self.request, step=True), 400)):
            with self.assertRaises(StudioError) as observed:
                inspect_region(self.project, request)
            self.assertEqual(observed.exception.status, code)

    def test_corrupt_file_cannot_publish_a_partial_measurement(self):
        original = self.main.path.read_bytes()
        self.main.path.write_bytes(original[:-1])
        with self.assertRaises(StudioError) as observed:
            inspect_region(self.project, self.request)
        self.assertEqual(observed.exception.status, 409)
        self.main.path.write_bytes(original)
        self.assertEqual(inspect_region(self.project, self.request)["region"]["centres"], 4)

    def test_nonfinite_coordinates_are_not_silently_removed(self):
        target = write_snapshot(self.main.path, [(float("inf"), 0, 0)])
        with self.assertRaises(ValueError):
            measure_region(target, [0, 0, 0], 1)

    def test_pending_annotation_and_symlinked_snapshot_require_validated_sources(self):
        self.record["state"] = "pending"
        with self.assertRaises(StudioError) as observed:
            inspect_region(self.project, self.request)
        self.assertEqual(observed.exception.status, 409)
        self.record["state"] = "ready"
        external = self.root / "elsewhere.ply"
        self.main.path.rename(external)
        self.main.path.symlink_to(external)
        with self.assertRaises(StudioError) as observed:
            inspect_region(self.project, self.request)
        self.assertEqual(observed.exception.status, 404)


if __name__ == "__main__":
    unittest.main()
