"""Exercise real progressive work and recovery through isolated App endpoints."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
from time import monotonic, sleep
from uuid import uuid4

from desktop_photos_smoke import Studio

PAYLOAD = Path(__file__).resolve().parents[1] / "gaussian-splatting-studio"


class IsolatedHost:
    def __init__(self, data_home, scratch):
        self.binding = "gaussian-studio-refinement-" + uuid4().hex
        self.token = uuid4().hex
        self.scratch = scratch
        self.context = scratch / "instance.json"
        self.context.write_text(json.dumps({"app_id": "refinement-test", "instance_id": self.binding}),
                                encoding="utf-8")
        self.env = {**os.environ, "GAUSSIAN_STUDIO_HOME": str(data_home), "WORKSWARM_APP_HOST": "127.0.0.1",
                    "WORKSWARM_APP_PORT": "0", "WORKSWARM_APP_PROJECT_ID": self.binding,
                    "WORKSWARM_STATUS_TOKEN": self.token, "WORKSWARM_INSTANCE_CONTEXT": str(self.context),
                    "PYTHONDONTWRITEBYTECODE": "1"}
        self.process = None

    def start(self):
        stderr = (self.scratch / "app.log").open("ab")
        try:
            self.process = subprocess.Popen([sys.executable, "-u", str(PAYLOAD / "scripts" / "app_server.py")],
                                            env=self.env, stdout=subprocess.PIPE, stderr=stderr, text=True)
            line = self.process.stdout.readline()
            port = re.search(r"ready on (\d+)", line)
            if not port:
                raise RuntimeError("Isolated WorkSwarm lifecycle fixture did not start. See app.log.")
            self.studio = Studio(f"http://127.0.0.1:{port[1]}")
            status = self.studio.transfer("GET", "/_workswarm/status",
                                          headers={"Authorization": f"Bearer {self.token}"})
            assert json.loads(status)["instance_id"] == self.binding
            return self.studio
        finally:
            stderr.close()

    def stop(self):
        if not self.process or self.process.poll() is not None:
            return
        try:
            self.studio.transfer("POST", "/_workswarm/shutdown",
                                 headers={"Authorization": f"Bearer {self.token}"})
            if self.process.wait(8) != 0:
                raise RuntimeError("Isolated WorkSwarm lifecycle fixture exited abnormally")
        finally:
            if self.process.poll() is None:
                self.process.terminate()
                self.process.wait(8)


def when(studio, predicate, timeout):
    start = monotonic()
    while monotonic() - start < timeout:
        state = studio.read("/api/state?light=1")
        run = state["run"]
        if run and run["stage"] == "error":
            raise RuntimeError(run["message"])
        if predicate(run):
            return studio.read()["run"]
        sleep(.2)
    raise TimeoutError(f"Studio did not reach the expected stage after {timeout}s")


def digest(studio, snapshot):
    return hashlib.sha256(studio.transfer("GET", snapshot["url"] + "?download=1")).hexdigest()


def run(args):
    stamp = args.evidence.resolve().parent / ("isolated-" + uuid4().hex[:8])
    stamp.mkdir(parents=True)
    host = IsolatedHost(args.data_home.resolve(), stamp)
    try:
        studio = host.start()
        studio.photos(args.photos.resolve())
        studio.post("/api/align", {"steps": 30_000})
        checkpoint = when(studio, lambda run: run and run["stage"] == "checkpoint", 180)
        frames = checkpoint["alignmentFrames"]
        assert 3 <= len(frames) <= 24 and checkpoint["previewRevision"] > frames[-1]["frame"]
        readbacks = [studio.read(frame["url"]) for frame in frames]
        for declared, content in zip(frames, readbacks):
            assert content["preview"] is True
            assert declared["registered"] == len(content["cameras"])
            assert declared["points"] == content["summary"]["points"]
        assert readbacks[0]["summary"]["registered"] < checkpoint["alignment"]["summary"]["registered"]
        orientation = {"schema": "gaussian-studio/orientation-v1", "up": [1, 0, 0], "front": [0, 0, -1]}
        studio.post("/api/orientation", {"revisionId": checkpoint["id"], "orientation": orientation})
        studio.post("/api/train", {"acceptRisk": True})
        in_progress = when(studio, lambda run: run["stage"] == "training" and len(run["snapshots"]) >= 2, 240)
        assert in_progress["steps"] == 30_000
        assert in_progress["orientation"] == orientation
        assert in_progress["metrics"] and in_progress["elapsedSeconds"] > 0
        before = [(item["step"], digest(studio, item)) for item in in_progress["snapshots"]]
        studio.post("/api/cancel", {})
        cancelled = when(studio, lambda run: run["stage"] == "cancelled", 12)
        assert cancelled["snapshots"][:len(before)] == in_progress["snapshots"]
        assert before == [(item["step"], digest(studio, item)) for item in cancelled["snapshots"][:len(before)]]
        host.stop()
        studio = host.start()
        old = studio.read()["run"]
        assert old["orientation"] == orientation and old["alignmentFrames"] == frames
        assert old["snapshots"] == cancelled["snapshots"]
        studio.post("/api/retrain", {"revisionId": old["id"], "steps": 650, "acceptRisk": True})
        completed = when(studio, lambda run: run["stage"] == "complete", 180)
        assert completed["parent"] == old["id"] and completed["alignment"] == old["alignment"]
        assert completed["orientation"] == orientation and completed["snapshots"][-1]["step"] == 650
        assert studio.read(f"/api/revisions/{old['id']}")["snapshots"] == old["snapshots"]
        proof = {
            "photoCount": len(studio.read()["photos"]), "registered": len(checkpoint["alignment"]["cameras"]),
            "alignmentSeconds": checkpoint["alignmentSeconds"], "alignmentFrames": frames,
            "largeBudgetStarted": in_progress["steps"], "liveProcessResource": in_progress.get("resource"),
            "metrics": in_progress["metrics"], "cancelledWithSnapshots": before,
            "orientationAcrossRestartAndSameAlignment": completed["orientation"],
            "retrain": {"steps": completed["steps"], "trainingSeconds": completed["trainingSeconds"],
                        "snapshots": completed["snapshots"], "finalSha256": digest(studio, completed["snapshots"][-1])},
        }
        args.evidence.write_text(json.dumps(proof, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(f"Real progressive/cancel/recover test passed. Evidence: {args.evidence}", flush=True)
    finally:
        host.stop()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("photos", type=Path)
    parser.add_argument("data_home", type=Path)
    parser.add_argument("evidence", type=Path)
    run(parser.parse_args())
