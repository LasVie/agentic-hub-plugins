"""Run the actual registered Studio's local data path with licensed photographs.

Use a dedicated WorkSwarm project. The script deliberately refuses to write to
a project that already contains unrelated photos or revisions.
"""
from __future__ import annotations

import argparse
import hashlib
import http.client
import json
import time
from pathlib import Path
from urllib.parse import quote, urlparse

TERMINAL = {"error", "cancelled"}


class Studio:
    def __init__(self, address):
        url = urlparse(address)
        if url.scheme != "http" or url.hostname not in {"localhost", "127.0.0.1"} or not url.port:
            raise ValueError("Use the current WorkSwarm app's local address")
        self.hostname, self.port = url.hostname, url.port

    def transfer(self, method, route, body=None, headers=None):
        connection = http.client.HTTPConnection(self.hostname, self.port, timeout=12)
        try:
            connection.request(method, route, body, headers or {})
            response = connection.getresponse()
            data = response.read()
            if not 200 <= response.status < 300:
                raise RuntimeError(f"{route}: {response.status} {data.decode(errors='replace')}")
            return data
        finally:
            connection.close()

    def post(self, route, value):
        return json.loads(self.transfer("POST", route, json.dumps(value),
                                        {"X-Studio-Request": "1", "Content-Type": "application/json"}))

    def photos(self, directory):
        for file in sorted(directory.iterdir()):
            if file.suffix.lower() not in {".jpg", ".jpeg", ".png"}:
                continue
            self.transfer("POST", "/api/photos", file.read_bytes(),
                          {"X-Studio-Request": "1", "X-Photo-Name": quote(file.name)})

    def read(self, path="/api/state"):
        return json.loads(self.transfer("GET", path))

    def wait_for(self, predicate, timeout=360):
        deadline = time.monotonic() + timeout
        previous = None
        while time.monotonic() < deadline:
            data = self.read("/api/state?light=1")
            run = data["run"]
            if run:
                state = (run["stage"], run["step"], run["advice"]["state"])
                if state != previous:
                    print(json.dumps({"state": state, "time": time.monotonic()}, ensure_ascii=False), flush=True)
                    previous = state
                if run["stage"] in TERMINAL:
                    raise RuntimeError(run["message"])
            if predicate(data):
                return self.read()
            time.sleep(0.55)
        raise TimeoutError("WorkSwarm Studio did not reach the expected stage")


def align(studio, steps, ai=False, note=None):
    started = time.monotonic()
    studio.post("/api/align", {"steps": steps, "reviewWithAI": ai, "recaptureNote": note})
    result = studio.wait_for(lambda data: data["run"] and data["run"]["stage"] == "checkpoint")
    return result["run"], round(time.monotonic() - started, 2)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("url")
    parser.add_argument("fixture", type=Path)
    parser.add_argument("evidence", type=Path)
    parser.add_argument("--steps", type=int, default=2500)
    parser.add_argument("--allow-no-ai", action="store_true",
                        help="Record reconstruction separately when the local model is not available.")
    phase = parser.add_mutually_exclusive_group()
    phase.add_argument("--prepare-only", action="store_true", help="Pause at the real missing-coverage checkpoint.")
    phase.add_argument("--resume-checkpoint", action="store_true", help="Continue the prepared checkpoint after relaunch.")
    parser.add_argument("--realign", action="store_true",
                        help="Recompute the prepared inputs against the currently installed ZIP before sending advice.")
    args = parser.parse_args()
    studio = Studio(args.url)
    fixture = args.fixture.resolve()
    first = studio.read()
    if not first["dependencies"]["ready"]:
        raise RuntimeError(first["dependencies"]["message"])
    ai_route_available = first["ai"]["status"] in {"available", "pending", "running", "healthy", "failed"}
    if not ai_route_available and not (args.allow_no_ai or args.prepare_only):
        raise RuntimeError(first["ai"]["message"])
    if args.resume_checkpoint:
        prep = json.loads(args.evidence.read_text(encoding="utf-8"))
        first_run, base_seconds = first["run"], prep["seconds"]
        if not first_run or first_run["stage"] != "checkpoint" or first_run["id"] != prep["revision"]:
            raise RuntimeError("This is not the saved test checkpoint")
        if args.realign:
            members = list((fixture / "initial").glob("*.png")) + list((fixture / "degraded").glob("*.jpg"))
            if set(first_run["photoIds"]) != {hashlib.sha256(p.read_bytes()).hexdigest() for p in members}:
                raise RuntimeError("The installed project has different photos than the prepared fixture")
            first_run, base_seconds = align(studio, args.steps)
            args.evidence.write_text(json.dumps({"revision": first_run["id"], "seconds": base_seconds},
                                                ensure_ascii=False, indent=2), encoding="utf-8")
    else:
        if first["run"] or first["photos"]:
            raise RuntimeError("Switch to a dedicated empty reconstruction test project")
        studio.photos(fixture / "initial")
        studio.photos(fixture / "degraded")
        first_run, base_seconds = align(studio, args.steps)
    assert first_run["findings"], "Partial capture did not produce a measured finding"
    if args.prepare_only:
        args.evidence.parent.mkdir(parents=True, exist_ok=True)
        args.evidence.write_text(json.dumps({"revision": first_run["id"], "seconds": base_seconds,
                                           "findings": first_run["findings"]}, ensure_ascii=False, indent=2),
                                 encoding="utf-8")
        return
    if ai_route_available:
        studio.post("/api/advice", {})
        turn = studio.wait_for(lambda data: data["run"]["advice"]["state"] in {"success", "failed"}, 100)
        advice = turn["run"]["advice"]
        if not args.allow_no_ai:
            assert advice["state"] == "success", advice
            assert advice["action"] in {"capture_more", "review_photos", "recheck_alignment"}, advice
            assert advice["question"] and advice["evidence_ids"], advice
    else:
        advice = {"state": "unavailable"}

    studio.photos(fixture / "additional")
    assert studio.read("/api/state?light=1")["run"]["inputsChanged"]
    second_run, follow_seconds = align(studio, args.steps, note="按覆盖诊断补拍，相邻照片有重叠。")
    assert second_run["id"] != first_run["id"] and second_run["parent"] == first_run["id"]
    assert first_run["inputDigest"] != second_run["inputDigest"]
    assert second_run["alignment"]["summary"]["registered"] >= first_run["alignment"]["summary"]["registered"]
    assert studio.read(f"/api/revisions/{first_run['id']}")["alignment"] == first_run["alignment"]
    after_alignment = time.monotonic()
    studio.post("/api/train", {"acceptRisk": True})
    completed = studio.wait_for(lambda data: data["run"]["stage"] == "complete")
    train_seconds = round(time.monotonic() - after_alignment, 2)
    final = completed["run"]
    snapshots = final["snapshots"]
    assert len(snapshots) >= 3 and snapshots[-1]["step"] == args.steps
    for snap in snapshots:
        content = studio.transfer("GET", f"{snap['url']}?download=1")
        assert content.startswith(b"ply\n") and len(content) == snap["bytes"]
        snap["sha256"] = hashlib.sha256(content).hexdigest()
    assert len({snap["sha256"] for snap in snapshots}) >= 3
    load = studio.read()
    assert load["run"]["inputDigest"] == final["inputDigest"]
    args.evidence.parent.mkdir(parents=True, exist_ok=True)
    args.evidence.write_text(json.dumps({
        "baseline": {"revision": first_run["id"], "seconds": base_seconds,
                     "summary": first_run["alignment"]["summary"], "findings": first_run["findings"]},
        "ai": advice,
        "recaptured": {"revision": final["id"], "seconds": follow_seconds,
                       "summary": final["alignment"]["summary"], "parent": final["parent"]},
        "trainingSeconds": train_seconds, "snapshots": snapshots,
    }, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Actual local reconstruction evidence saved in {args.evidence}", flush=True)


if __name__ == "__main__":
    main()
