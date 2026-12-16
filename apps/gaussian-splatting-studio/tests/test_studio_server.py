"""Fast contract tests. Synthetic fixtures here do not claim reconstruction."""
import hashlib
import http.client
import json
import sys
import tempfile
import threading
import unittest
import urllib.parse
from pathlib import Path
from unittest.mock import patch

SCRIPTS = Path(__file__).resolve().parents[1] / "gaussian-splatting-studio" / "scripts"
sys.path.insert(0, str(SCRIPTS))
from app_server import StudioServer, make_evidence
from studio_project import Project, StudioError, findings_for, training_steps, write_json


def summary():
    return {
        "summary": {
            "total": 18, "registered": 15, "points": 110, "components": 1,
            "meanReprojectionError": 1.1,
            "angularCoverage": {"binCount": 12, "empty": [0, 1, 6, 11]},
        },
        "photos": [{"id": "a" * 64, "name": "private.jpg", "status": "unregistered"}]
    }


class ProjectTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.project = Project(self.root / "project", self.root)
        self.addCleanup(self.close_project)

    def close_project(self):
        self.project.stop()

    def test_manifest_reopens_and_deduplicates(self):
        photo = b"\xff\xd8\xff\xdblinked-jpeg-test-fixture"
        expected = hashlib.sha256(photo).hexdigest()
        first = self.project.add_photo("图样一.jpg", photo)
        self.assertEqual(first, {"id": expected, "duplicate": False})
        self.assertTrue(self.project.add_photo("副本.jpg", photo)["duplicate"])
        self.project.stop()
        self.project = Project(self.root / "project", self.root)
        self.assertEqual(self.project.view()["photos"][0]["name"], "图样一.jpg")
        self.project.remove_photo(expected)
        self.assertFalse(self.project.view()["photos"])
        self.assertEqual((self.project.root / "uploads" / f"{expected}.jpg").read_bytes(), photo)

    def test_project_exclusive_lock(self):
        with self.assertRaisesRegex(StudioError, "另一个工作室"):
            Project(self.root / "project", self.root)

    def test_content_validation(self):
        with self.assertRaisesRegex(StudioError, "JPEG"):
            self.project.add_photo("fake.jpg", b"an executable")
        self.assertFalse(self.project.view()["photos"])

    def test_coverage_sector_crosses_zero_and_ai_stays_numeric(self):
        alignment = summary()
        findings = findings_for(alignment)
        self.assertEqual(findings[0]["bins"], [11, 0, 1])
        self.assertEqual(findings[0]["degrees"], 90)
        evidence = make_evidence({"findings": findings}, alignment)
        self.assertEqual(evidence["stage"], "alignment")
        self.assertTrue(all(type(row["value"]) in {int, float} for row in evidence["observations"]))
        self.assertNotIn("private.jpg", json.dumps(evidence))
        self.assertNotIn("a" * 64, json.dumps(evidence))
        self.assertIn({"id": "gap-1", "kind": "azimuth_gap_degrees", "value": 90}, evidence["observations"])

    def test_restart_rejects_running_phase_and_pending_advice(self):
        self.project.data["runs"] = [{"stage": "training", "advice": {"state": "running"}, "id": "previous"}]
        self.project.data["active"] = "previous"
        self.project.save()
        self.project.stop()
        self.project = Project(self.root / "project", self.root)
        run = self.project.data["runs"][0]
        self.assertEqual(run["stage"], "cancelled")
        self.assertEqual(run["advice"]["state"], "failed")

    def test_orientation_persists_only_in_its_solved_revision(self):
        first = self.solved("a" * 20)
        second = self.solved("b" * 20)
        value = {"schema": "gaussian-studio/orientation-v1", "up": [1, 0, 0], "front": [0, 0, -1]}
        with self.assertRaisesRegex(StudioError, "单位轴"):
            self.project.save_orientation(first["id"], {**value, "front": [1, 0, 0]})
        self.assertEqual(self.project.save_orientation(first["id"], value), value)
        self.project.stop()
        self.project = Project(self.root / "project", self.root)
        self.assertEqual(self.project.public_run(self.project.lookup(first["id"]))["orientation"], value)
        self.assertIsNone(self.project.public_run(self.project.lookup(second["id"]))["orientation"])
        self.assertIsNone(self.project.save_orientation(first["id"], None))

    def test_genuine_alignment_frames_are_addressable_and_preserved(self):
        run = self.solved("c" * 20)
        run.update(aligned=False, stage="aligning", previewRevision=0)
        directory = self.project.run_dir(run) / "alignment-previews"
        directory.mkdir()
        good = {"event": "alignment_preview", "path": "alignment-previews/frame-1.json",
                "frame": 1, "component": 1, "registered": 3, "total": 18, "points": 92}
        partial = {**summary(), "preview": True, "component": 1, "coordinateFrame": "candidate-1"}
        write_json(directory / "frame-1.json", partial)
        self.project.remember_event(run, "align", {**good, "path": "../frame-1.json"})
        self.assertEqual(run["alignmentFrames"], [])
        self.project.remember_event(run, "align", good)
        self.project.remember_event(run, "align", good)
        self.assertEqual(run["previewRevision"], 1)
        self.assertEqual(len(run["alignmentFrames"]), 1)
        self.assertEqual(self.project.alignment_frame(run["id"], 1), partial)
        self.assertEqual(self.project.public_run(run)["alignment"], partial)
        run["aligned"] = True
        self.assertEqual(self.project.public_run(run)["alignment"], summary())
        self.assertEqual(self.project.alignment_frame(run["id"], 1), partial)

    def test_retraining_uses_saved_alignment_without_overwriting_original(self):
        source = self.solved("d" * 20)
        source["stage"] = "cancelled"
        source["orientation"] = {"schema": "gaussian-studio/orientation-v1",
                                 "up": [0, 0, 1], "front": [1, 0, 0]}
        posed = self.project.run_dir(source) / "posed"
        posed.mkdir()
        (posed / "pose-data").write_bytes(b"existing camera state")
        with patch.object(self.project, "dependency_state", return_value={"ready": True}), \
                patch.object(self.project, "launch") as launch:
            created = self.project.restart_training(source["id"], 30_000, True)
        new = self.project.lookup(created)
        self.assertEqual(new["parent"], source["id"])
        self.assertEqual(new["steps"], 30_000)
        self.assertEqual(new["orientation"], source["orientation"])
        self.assertEqual(new["snapshots"], [])
        self.assertEqual(self.project.run_alignment(new), summary())
        self.assertEqual((self.project.run_dir(new) / "posed" / "pose-data").read_bytes(),
                         (posed / "pose-data").read_bytes())
        self.assertEqual(launch.call_args.args[1], "train")
        self.assertEqual(source["stage"], "cancelled")
        self.assertEqual(source["snapshots"], [{"step": 250}])
        with self.assertRaises(StudioError):
            training_steps(30_001)
        with self.assertRaises(StudioError):
            training_steps(True)

    def test_supplemental_photo_comparison_uses_shared_inputs(self):
        source = self.solved("e" * 20)
        source["photoIds"] = ["original-1", "original-2"]
        previous = {**summary(), "cameras": [{"id": "original-1"}]}
        write_json(self.project.run_dir(source) / "alignment.json", previous)
        newer = {"parent": source["id"], "photoIds": [*source["photoIds"], "extra-1", "extra-2"]}
        solved = {"cameras": [{"id": "original-1"}, {"id": "original-2"}, {"id": "extra-1"}]}
        self.assertEqual(self.project.compare_inputs(newer, solved), {
            "baselineRevision": source["id"], "added": 2, "removed": 0, "registeredAdded": 1,
            "registeredBefore": 1, "registeredAfter": 3, "retainedCameraIds": 1,
        })
        self.assertIsNone(self.project.compare_inputs({**newer, "photoIds": ["unrelated"]}, solved))

    def solved(self, revision_id):
        run = {"id": revision_id, "stage": "checkpoint", "aligned": True, "inputDigest": "",
               "findings": [], "snapshots": [{"step": 250}], "orientation": None, "alignmentFrames": [],
               "previewRevision": 25, "advice": {"state": "idle"}}
        path = self.project.run_dir(run)
        path.mkdir()
        write_json(path / "alignment.json", summary())
        self.project.data["runs"].append(run)
        return run


class ServerTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        root = Path(self.temp.name)
        self.project = Project(root / "project", root)
        self.server = StudioServer(("127.0.0.1", 0), self.project,
                                   {"app_id": "unit-app", "instance_id": "unit-instance"}, "test-token")
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.addCleanup(self.finish)

    def finish(self):
        if self.thread.is_alive():
            self.server.shutdown()
            self.thread.join(2)
        self.server.server_close()
        self.project.stop()

    def call(self, method, target, data=None, headers=None):
        connection = http.client.HTTPConnection("127.0.0.1", self.server.server_port, timeout=4)
        self.addCleanup(connection.close)
        connection.request(method, target, body=data, headers=headers or {})
        response = connection.getresponse()
        return response.status, dict(response.getheaders()), response.read()

    def test_health_status_and_shutdown_authentication(self):
        auth = {"Authorization": "Bearer test-token"}
        self.assertEqual(self.call("GET", "/_workswarm/status")[0], 403)
        status, headers, content = self.call("GET", "/_workswarm/status", headers=auth)
        self.assertEqual(status, 200)
        self.assertEqual(headers["Cache-Control"], "no-store")
        self.assertEqual(json.loads(content)["instance_id"], "unit-instance")
        self.assertEqual(self.call("POST", "/_workswarm/shutdown")[0], 403)
        self.assertEqual(self.call("POST", "/_workswarm/shutdown", headers=auth)[0], 200)
        self.thread.join(2)
        self.assertFalse(self.thread.is_alive())

    def test_photo_ingress_and_egress(self):
        marker = {"X-Studio-Request": "1", "X-Photo-Name": urllib.parse.quote("角度一.jpg")}
        data = b"\xff\xd8\xff\xe1small"
        self.assertEqual(self.call("POST", "/api/photos", data)[0], 403)
        self.assertEqual(self.call("POST", "/api/photos", data, {**marker, "Origin": "https://other.invalid"})[0], 403)
        status, _, response = self.call("POST", "/api/photos", data, marker)
        self.assertEqual(status, 201)
        photo_id = json.loads(response)["id"]
        self.assertEqual(self.call("GET", f"/api/photo/{photo_id}")[2], data)
        view = json.loads(self.call("GET", "/api/state")[2])
        self.assertEqual(view["photos"][0]["name"], "角度一.jpg")
        self.assertIsNone(view["run"])

    def test_rejects_nonlocal_host_and_private_files(self):
        self.assertEqual(self.call("GET", "/", headers={"Host": "example.invalid:1234"})[0], 403)
        self.assertEqual(self.call("GET", "/scripts/app_server.py")[0], 404)
        self.assertEqual(self.call("GET", "/assets/%2e%2e/scripts/app_server.py")[0], 400)
        self.assertEqual(self.call("GET", "/api/snapshot/" + "a" * 20 + "/100")[0], 404)

    def test_json_export_attachment(self):
        status, headers, data = self.call("GET", "/api/export")
        self.assertEqual(status, 200)
        self.assertIn("attachment", headers["Content-Disposition"])
        self.assertEqual(json.loads(data)["photos"], [])

    def test_training_limits_and_orientation_request_validation(self):
        status, _, data = self.call("GET", "/api/state")
        self.assertEqual(status, 200)
        limits = json.loads(data)["trainingLimits"]
        self.assertEqual(limits["presets"], [2500, 7000, 15000, 30000])
        self.assertEqual(limits["max"], 30000)
        marker = {"X-Studio-Request": "1", "Content-Type": "application/json"}
        data = json.dumps({"revisionId": "b" * 20})
        self.assertEqual(self.call("POST", "/api/orientation", data, marker)[0], 400)
        self.assertEqual(self.call("GET", "/api/alignment-frame/" + "a" * 20 + "/1")[0], 404)

    def test_exploration_mutation_boundary_and_configured_role_gate(self):
        marker = {"X-Studio-Request": "1", "Content-Type": "application/json"}
        project = json.loads(self.call("GET", "/api/state?light=1")[2])
        self.assertEqual(project["exploration"]["recognition"]["state"], "pending")
        view = json.dumps({"revisionId": "unknown"})
        self.assertEqual(self.call("POST", "/api/exploration/view", view)[0], 403)
        self.assertEqual(self.call("POST", "/api/exploration/view", view, marker)[0], 400)
        question = json.dumps({"revisionId": None, "question": "主体是什么？"})
        with patch("app_server.harnessless.configured", return_value=False):
            self.assertEqual(self.call("POST", "/api/exploration/ask", question, marker)[0], 409)
        with patch("app_server.harnessless.configured", return_value=True):
            status, _, receipt = self.call("POST", "/api/exploration/ask", question, marker)
            self.assertEqual(status, 202)
            self.assertTrue(json.loads(receipt)["id"].startswith("answer-"))

    def test_assistant_cadence_settings_persist_and_invalid_values_leave_state_unchanged(self):
        marker = {"X-Studio-Request": "1", "Content-Type": "application/json"}
        state = json.loads(self.call("GET", "/api/state?light=1")[2])
        self.assertEqual(state["aiSchedule"]["intervalSeconds"], 12)
        self.assertIsNone(state["aiSchedule"]["latency"])
        self.assertEqual(self.call("POST", "/api/ai-feed", '{"intervalSeconds":20}', marker)[0], 202)
        self.assertEqual(self.call("POST", "/api/ai-feed", '{"intervalSeconds":9,"enabled":false}', marker)[0], 400)
        state = json.loads(self.call("GET", "/api/state?light=1")[2])
        self.assertEqual(state["aiSchedule"]["intervalSeconds"], 20)
        self.assertTrue(state["aiFeedEnabled"])

    def test_conversation_pages_and_export_retain_all_shared_messages_without_model(self):
        for index in range(60):
            self.project.history.publish(None, 'exploration', {
                'id': f'entry-{index}', 'type': 'view', 'text': '本机记录', 'source': 'workswarm-app-role'})
        state = json.loads(self.call('GET', '/api/state?light=1')[2])
        self.assertEqual(state['assistantHistory'], {'total': 60, 'latestSequence': 60})
        newest = json.loads(self.call('GET', '/api/assistant/history?limit=40')[2])
        self.assertEqual(len(newest['entries']), 40)
        earlier = json.loads(self.call('GET', f'/api/assistant/history?before={newest["nextBefore"]}')[2])
        self.assertEqual(earlier['entries'][0]['id'], 'entry-0')
        combined = earlier['entries'] + newest['entries']
        exported = json.loads(self.call('GET', '/api/export')[2])['assistantConversation']
        self.assertEqual(combined, exported)
        self.assertEqual(self.call('GET', '/api/assistant/history?before=8&after=2')[0], 400)
        self.assertEqual(self.call('GET', '/api/assistant/history?limit=101')[0], 400)
        self.assertEqual(self.call('GET', '/api/assistant/history?revisionId=' + 'a' * 20)[0], 404)


if __name__ == "__main__":
    unittest.main()
