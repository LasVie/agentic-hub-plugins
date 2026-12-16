"""Project input, immutable revisions and reconstruction worker supervision."""
from __future__ import annotations

import copy
import datetime
import fcntl
import hashlib
import json
import math
import os
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
import uuid
from pathlib import Path

from ai_feed import new_feed, restore_feed
import annotations
from assistant_history import AssistantHistory, RECENT_MESSAGES, photo_scope
from canonical_pose import estimate_pose
from telemetry import HostTelemetry, measure_group, training_performance

HOME_NAME = "Gaussian Splatting Studio"
STEPS_MIN = 100
STEPS_MAX = 30_000
TRAINING_PRESETS = (2500, 7000, 15000, 30000)
MAX_SNAPSHOTS = 36
MAX_ALIGNMENT_FRAMES = 24
MAX_METRICS = 220
MIN_TRAIN_FREE_BYTES = 2 * 1024**3
MAX_PHOTOS = 100
MAX_FILE = 32 * 1024 * 1024
MAX_TOTAL = 1_200 * 1024 * 1024
MAX_REVISIONS = 24
ACTIVE_STAGES = {"aligning", "training"}
REVISION_ID = re.compile(r"[0-9a-f]{20}")
PHOTO_ID = re.compile(r"[0-9a-f]{64}")
SNAPSHOT = re.compile(r"snapshots/step-(\d{1,5})\.ply")
ALIGNMENT_FRAME = re.compile(r"alignment-previews/frame-(\d{1,5})\.json")
POSE_CACHE_SCHEMA = "gaussian-studio/pose-cache-v1"
ANNOTATION_CACHE_SCHEMA = "gaussian-studio/annotation-cache-v1"
STAGE_TIMINGS = {"align": "alignmentSeconds", "train": "trainingSeconds"}
SCRIPT = Path(__file__).resolve().parent / "reconstruct.py"

PHASE_MESSAGES = {
    "preflight": "检查照片清晰度与尺寸",
    "features": "提取照片特征",
    "matching": "匹配照片中的共同特征",
    "mapping": "估算相机姿态与稀疏结构",
    "undistort": "准备已校准的训练照片",
    "training": "本机优化高斯基元",
    "complete": "计算阶段已结束，正在整理输出",
}


class StudioError(Exception):
    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.status = status


def write_json(path: Path, value: dict) -> None:
    fd, temp = tempfile.mkstemp(prefix=".studio-", suffix=".tmp", dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as file:
            json.dump(value, file, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
            file.flush()
            os.fsync(file.fileno())
        os.replace(temp, path)
    finally:
        Path(temp).unlink(missing_ok=True)


def read_json(path: Path) -> dict:
    with path.open(encoding="utf-8") as file:
        return json.load(file)


def storage_home() -> Path:
    return Path(os.environ.get("GAUSSIAN_STUDIO_HOME") or
                Path.home() / "Library" / "Application Support" / HOME_NAME).expanduser()


def dependency_paths(home: Path) -> tuple[Path, Path]:
    return home / "runtime" / "venv" / "bin" / "python", home / "runtime" / "brush"


def fingerprint(photos: list[dict]) -> str:
    return hashlib.sha256("\n".join(sorted(photo["id"] for photo in photos)).encode()).hexdigest()


def training_steps(value):
    if type(value) is not int or not STEPS_MIN <= value <= STEPS_MAX:
        raise StudioError(f"训练步数须为 {STEPS_MIN}–{STEPS_MAX} 范围内的整数。")
    return value


def valid_nonnegative(value):
    return type(value) in (int, float) and 0 <= value <= 10**12 and math.isfinite(value)


def orientation_record(value):
    """A user-adjusted frame in the revision's original coordinate system."""
    if value is None:
        return None
    error = StudioError("方向设置必须包含两条互相垂直的单位轴。")
    if (not isinstance(value, dict) or set(value) != {"schema", "up", "front"}
            or value["schema"] != "gaussian-studio/orientation-v1"):
        raise error
    up, front = value["up"], value["front"]
    for axis in (up, front):
        if (not isinstance(axis, list) or len(axis) != 3
                or any(type(item) not in (float, int) or not -1.01 <= item <= 1.01 for item in axis)
                or not math.isclose(math.hypot(*axis), 1.0, abs_tol=0.002)):
            raise error
    dot = sum(a * b for a, b in zip(up, front))
    if abs(dot) > 0.002:
        raise error
    up_length = math.hypot(*up)
    unit_up = [v / up_length for v in up]
    projected = [a - (dot / up_length) * b for a, b in zip(front, unit_up)]
    front_length = math.hypot(*projected)
    return {"schema": value["schema"], "up": unit_up,
            "front": [v / front_length for v in projected]}


def findings_for(alignment: dict) -> list[dict]:
    summary = alignment["summary"]
    findings = []
    coverage = summary.get("angularCoverage", {})
    empty = coverage.get("empty", [])
    bin_count = coverage.get("binCount", 12)
    valid = type(bin_count) is int and 3 <= bin_count <= 72
    if valid and empty and type(empty) is list and all(type(i) is int and 0 <= i < bin_count for i in empty):
        missing = set(empty)
        if 2 <= len(missing) < bin_count:
            starts = [i for i in missing if (i - 1) % bin_count not in missing]
            def span(start):
                end = start
                while end % bin_count in missing:
                    end += 1
                return [(i % bin_count) for i in range(start, end)]
            largest = max((span(i) for i in starts), key=len)
            if len(largest) >= 2:
                degrees = round(360 * len(largest) / bin_count)
                findings.append({
                    "id": "gap-1", "kind": "coverage", "bins": largest, "degrees": degrees,
                    "bearing": round((largest[0] + len(largest) / 2) * 360 / bin_count) % 360,
                    "message": f"已配准相机的最大方向空档约 {degrees}°。沿橙色扇区由相邻已拍角度逐步补拍，保持照片重叠。",
                })
    for photo in alignment.get("photos", []):
        if photo.get("status") in {"unregistered", "rejected"} and PHOTO_ID.fullmatch(photo.get("id", "")):
            findings.append({"id": f"photo-{photo['id'][:12]}", "kind": "photo",
                             "photoId": photo["id"],
                             "message": "此照片未进入相机解算。可重拍清晰照片，并保留相邻视角中的共同细节。"})
            if len(findings) >= 5:
                break
    if not findings and summary["registered"] < 8:
        findings.append({"id": "pose-count", "kind": "registration",
                         "message": "可用相机姿态少于 8 个。围绕目标移动拍摄，增加可重复匹配的角度。"})
    return findings


class Project:
    def __init__(self, root: Path, home: Path):
        self.telemetry = HostTelemetry()
        self.root = root
        self.home = home
        self.lock = threading.RLock()
        self.process = None
        self.cancel = None
        self.work_thread = None
        self.running_clock = None
        self.on_checkpoint = None
        self.closing = False
        self.state_file = root / "project.json"
        self.pose_cache_file = root / "canonical-pose-cache.json"
        self.pose_cache = {}
        self.pose_cache_live = {}
        self.pose_shared_used = {}
        self.pose_observers = set()
        self.shared_visual_enabled = False
        self.annotation_cache_file = root / "annotation-cache.json"
        self.annotation_cache = {}
        self.annotation_live = {}
        self.annotation_work = None
        self.annotation_process = None
        self.root.mkdir(parents=True, exist_ok=True, mode=0o700)
        (root / "uploads").mkdir(exist_ok=True)
        (root / "revisions").mkdir(exist_ok=True)
        self.lock_file = (root / ".instance.lock").open("a")
        try:
            fcntl.flock(self.lock_file, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as exc:
            self.lock_file.close()
            raise StudioError("此项目已在另一个工作室实例中打开。", 409) from exc
        self.data = read_json(self.state_file) if self.state_file.is_file() else {
            "schema": "gaussian-studio/project-v1", "photos": [], "runs": [], "active": None
        }
        if self.data.get("schema") != "gaussian-studio/project-v1":
            raise StudioError("此项目使用了当前版本无法读取的数据格式。", 409)
        history_file = self.root / "assistant-history.sqlite3"
        history_exists = history_file.is_file()
        self.history = AssistantHistory(history_file)
        if not history_exists or self.data.get("assistantHistorySchema") != 1:
            self.history.migrate(self.data)
            self.data["assistantHistorySchema"] = 1
        for container in [self.data, *self.data["runs"]]:
            for field in ("aiFeed", "exploration"):
                assistant = container.get(field, {})
                if isinstance(assistant, dict) and isinstance(assistant.get("entries"), list):
                    assistant["entries"] = assistant["entries"][-RECENT_MESSAGES:]
        if self.pose_cache_file.is_file() and not self.pose_cache_file.is_symlink():
            try:
                cached = read_json(self.pose_cache_file)
                if cached.get("schema") == POSE_CACHE_SCHEMA and isinstance(cached.get("revisions"), dict):
                    self.pose_cache = cached["revisions"]
            except (OSError, ValueError, AttributeError):
                pass
        if self.annotation_cache_file.is_file() and not self.annotation_cache_file.is_symlink():
            try:
                cached = read_json(self.annotation_cache_file)
                if cached.get("schema") == ANNOTATION_CACHE_SCHEMA and isinstance(cached.get("revisions"), dict):
                    self.annotation_cache = cached["revisions"]
            except (OSError, ValueError, AttributeError):
                pass
        for run in self.data["runs"]:
            restore_feed(run)
            run.setdefault("orientation", None)
            run.setdefault("alignmentFrames", [])
            run.setdefault("metrics", [])
            run.setdefault("previewRevision", 1 if run.get("aligned") else 0)
            resource = run.get("resource", {})
            resource.pop("rssBytes", None)
            resource.pop("cpuCorePercent", None)
            if run["stage"] in ACTIVE_STAGES:
                run.update(stage="cancelled", message="上次运行已中断。已发布的快照仍保留。")
            if run.get("advice", {}).get("state") == "running":
                run["advice"] = {"state": "failed", "message": "上次诊断已中断，可以安全重试。"}
        self.save()

    def save(self):
        write_json(self.state_file, self.data)

    def dependency_state(self):
        executable, brush = dependency_paths(self.home)
        ready = (sys.platform == "darwin" and os.uname().machine == "arm64" and
                 executable.is_file() and os.access(executable, os.X_OK) and
                 brush.is_file() and os.access(brush, os.X_OK))
        return {"ready": ready, "message": "本机重建组件就绪" if ready else "请先按安装指南准备 PyCOLMAP 与 Brush。"}

    def photo_path(self, photo: dict) -> Path:
        return self.root / "uploads" / (photo["id"] + "." + photo["ext"])

    def run_dir(self, run: dict) -> Path:
        return self.root / "revisions" / run["id"]

    def lookup(self, revision_id: str) -> dict:
        for run in self.data["runs"]:
            if run["id"] == revision_id:
                return run
        raise StudioError("找不到该重建版本。", 404)

    def active(self) -> dict:
        return self.lookup(self.data["active"])

    def idle(self):
        current_running = self.work_thread and self.work_thread.is_alive()
        if self.closing or current_running:
            raise StudioError("工作室正在处理或停止任务，请稍候。", 409)

    def add_photo(self, name, content: bytes):
        png = content.startswith(b"\x89PNG\r\n\x1a\n") and content[12:16] == b"IHDR"
        jpeg = content.startswith(b"\xff\xd8\xff")
        if not (png or jpeg):
            raise StudioError("仅可导入有效的 JPEG 或 PNG 照片。")
        photo_id = hashlib.sha256(content).hexdigest()
        name = "".join(c for c in name.strip() if c.isprintable() and c not in "/\\")[:160]
        ext = "png" if png else "jpg"
        with self.lock:
            self.idle()
            photos = self.data["photos"]
            for photo in photos:
                if photo["id"] == photo_id:
                    return {"id": photo_id, "duplicate": True}
            if len(photos) >= MAX_PHOTOS or sum(photo["bytes"] for photo in photos) + len(content) > MAX_TOTAL:
                raise StudioError("照片数量或总大小已达当前项目上限。", 413)
            photo = {"id": photo_id, "name": name or f"照片.{ext}", "ext": ext, "bytes": len(content)}
            destination = self.photo_path(photo)
            if not destination.is_file():
                fd, temporary = tempfile.mkstemp(prefix=".upload-", dir=destination.parent)
                try:
                    with os.fdopen(fd, "wb") as handle:
                        handle.write(content)
                        handle.flush()
                        os.fsync(handle.fileno())
                    os.replace(temporary, destination)
                finally:
                    Path(temporary).unlink(missing_ok=True)
            photos.append(photo)
            self.save()
            return {"id": photo_id, "duplicate": False}

    def remove_photo(self, photo_id):
        with self.lock:
            self.idle()
            photos = self.data["photos"]
            remaining = [photo for photo in photos if photo["id"] != photo_id]
            if len(remaining) == len(photos):
                raise StudioError("找不到待移出的照片。", 404)
            self.data["photos"] = remaining
            self.save()

    def public_run(self, run, include_alignment=True):
        public = copy.deepcopy(run)
        alignment = self.run_alignment(run) if include_alignment else None
        pose = run.get("canonicalPose")
        if run.get("aligned") and pose is None:
            pose = self.legacy_canonical_pose(run, alignment)
        if pose is not None:
            public["canonicalPose"] = pose
        if run.get("aligned"):
            public["annotations"] = self.run_annotations(run, alignment)
        if include_alignment:
            public["alignment"] = alignment
        public["elapsedSeconds"] = self.elapsed(run)
        public["performance"] = training_performance(run, public["elapsedSeconds"])
        feed = public.get("aiFeed", {})
        for key in ("attempted", "suppressedPhase", "lastTrainingStep", "lastTrainingSampleSeconds"):
            feed.pop(key, None)
        public["canRetrain"] = (run.get("aligned", False)
                                and run["stage"] in {"complete", "cancelled", "error", "checkpoint"})
        public["inputsChanged"] = run["inputDigest"] != fingerprint(self.data["photos"])
        public["assistantHistory"] = self.history.info(run['id'], photo_scope(run.get('photoIds', [])))
        return public

    def run_annotations(self, run, alignment=None):
        """Collect one derived annotation set per immutable solve and expose only matching sources."""
        identity = run["id"]
        directory = self.run_dir(run)
        source = directory / "alignment.json"
        book = directory / "posed" / "sparse" / "images.bin"
        if not run.get("aligned") or not source.is_file() or not book.is_file():
            return annotations.result(annotations.frame_of(alignment or {}))
        with self.lock:
            scope = {photo for photo in run.get("photoIds", ()) if annotations.photo_key(photo)}
            originals = [self.root / "uploads" / f"{photo}.{ext}" for photo in sorted(scope)
                         for ext in ("jpg", "png")]
            allowed = {path.stem for path in originals if path.is_file() and not path.is_symlink()}
            try:
                info = source.stat()
                stamp = (info.st_size, info.st_mtime_ns, book.stat().st_mtime_ns, tuple(sorted(allowed)),
                         run.get("inputDigest"))
                entry = self.annotation_live.get(identity)
                if entry and entry[0] == stamp:
                    return entry[1]
                saved = source.read_bytes()
                alignment = json.loads(saved)
            except (OSError, ValueError):
                return annotations.result(annotations.frame_of(alignment or {}))
            key = hashlib.sha256(saved).hexdigest()
            if len(allowed) < 2:
                return annotations.result(annotations.frame_of(alignment))
            cached = self.annotation_cache.get(identity, {})
            if (isinstance(cached, dict) and cached.get("alignmentSHA256") == key
                    and cached.get("inputDigest") == run.get("inputDigest")):
                derived = annotations.verified(cached.get("result"), alignment, allowed)
                if derived["state"] == "ready":
                    self.annotation_live[identity] = (stamp, derived)
                    return derived
            python, _ = dependency_paths(self.home)
            if self.closing or not python.is_file():
                return annotations.result(annotations.frame_of(alignment))
            if self.annotation_work is None:
                observed, _ = self.shared_pose_observation(run)
                hints = (observed or {}).get("observations", {})
                prefer = [photo for photo, cue in hints.items()
                          if photo in allowed and isinstance(cue, dict) and cue.get("frontalEvidence") is True][:12]
                category = (observed or {}).get("recognition", {}).get("category")
                command = [str(python), "-B", str(SCRIPT), "annotations", "--run", str(directory)]
                for photo in prefer:
                    command.extend(["--prefer", photo])
                if category in {"bridge", "building", "bottle", "bowl", "vessel", "dice"}:
                    command.append("--geometry-only")
                self.annotation_work = threading.Thread(
                    target=self.measure_annotations, args=(identity, key, stamp, alignment, allowed, command),
                    name="studio-3d-annotations", daemon=True)
                self.annotation_work.start()
            return annotations.result(annotations.frame_of(alignment), pending=True)

    def measure_annotations(self, identity, key, stamp, alignment, allowed, command):
        derived = annotations.result(annotations.frame_of(alignment))
        process = None
        try:
            environment = {name: os.environ[name] for name in ("PATH", "TMPDIR", "LANG", "LC_ALL", "LC_CTYPE")
                           if name in os.environ}
            environment.update(GAUSSIAN_STUDIO_HOME=str(self.home), PYTHONNOUSERSITE="1")
            process = subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                       env=environment, start_new_session=True)
            with self.lock:
                self.annotation_process = process
            deadline = time.monotonic() + 34
            while not self.closing and time.monotonic() < deadline:
                try:
                    output, _ = process.communicate(timeout=.25)
                except subprocess.TimeoutExpired:
                    continue
                if process.returncode == 0 and len(output) <= 100_000:
                    derived = annotations.verified(json.loads(output), alignment, allowed)
                break
        except (OSError, ValueError, TypeError):
            pass
        finally:
            self.terminate(process)
            with self.lock:
                self.annotation_work = None
                self.annotation_process = None
                if not self.closing:
                    self.annotation_live[identity] = (stamp, derived)
                    if derived["state"] == "ready" and not self.annotation_cache_file.is_symlink():
                        self.annotation_cache[identity] = {"alignmentSHA256": key, "inputDigest": stamp[-1],
                                                           "result": derived}
                        try:
                            write_json(self.annotation_cache_file, {"schema": ANNOTATION_CACHE_SCHEMA,
                                                                   "revisions": self.annotation_cache})
                        except OSError:
                            pass

    def legacy_canonical_pose(self, run, alignment):
        identity = run["id"]
        shared, shared_status = self.shared_pose_observation(run)
        if identity in self.pose_cache_live and (shared is None or self.pose_shared_used.get(identity) is shared):
            return self.pose_cache_live[identity]
        directory = self.run_dir(run)
        proof = directory / "alignment.json"
        key = None
        try:
            if not proof.is_file() or proof.is_symlink():
                return None
            body = proof.read_bytes()
            key = hashlib.sha256(body).hexdigest()
            if alignment is None:
                alignment = json.loads(body)
            if "canonicalPose" in alignment:
                self.pose_cache_live[identity] = alignment["canonicalPose"]
                if shared is not None:
                    self.pose_shared_used[identity] = shared
                return self.pose_cache_live[identity]
            cached = self.pose_cache.get(identity, {})
            if shared is None and isinstance(cached, dict) and cached.get("alignmentSHA256") == key:
                result = cached.get("pose")
                if isinstance(result, dict) and result.get("state") in {"ready", "needs-confirmation", "unavailable"}:
                    orientation_record(result.get("orientation"))
                    self.pose_cache_live[identity] = result
                    return result
        except (OSError, ValueError, TypeError, AttributeError, StudioError):
            if not isinstance(alignment, dict):
                return None

        visual = shared if shared is not None else {"state": shared_status}
        estimate = estimate_pose(alignment, visual)
        self.pose_cache_live[identity] = estimate
        if shared is not None:
            self.pose_shared_used[identity] = shared
            if key and shared.get("state") == "observed":
                self.save_cached_pose(identity, key, estimate)
        elif shared_status is None and key and estimate["evidence"]["registered"] >= 3:
            self.pose_observers.add(identity)
            threading.Thread(target=self.observe_saved_pose, args=(directory, identity, key, alignment),
                             name="studio-canonical-pose", daemon=True).start()
        return estimate

    def shared_pose_observation(self, run):
        listed = run.get("photoIds") or []
        if not listed or not all(isinstance(v, str) and PHOTO_ID.fullmatch(v) for v in listed):
            return None, None
        expected = sorted(set(listed))
        if hashlib.sha256("\n".join(expected).encode()).hexdigest() != run["inputDigest"]:
            return None, None
        for container in (run, self.data):
            observed = container.get("visualObservation")
            if (isinstance(observed, dict) and observed.get("schema") == "gaussian-studio/vision-v1"
                    and observed.get("engine") == "apple-vision" and observed.get("photoKey") == expected):
                if observed.get("state") == "observed":
                    return observed, None
                if observed.get("state") == "unavailable":
                    return None, "unavailable"
        current = sorted(photo["id"] for photo in self.data["photos"])
        return None, "pending" if self.shared_visual_enabled and current == expected else None

    def save_cached_pose(self, identity, key, pose):
        if not self.pose_cache_file.is_symlink():
            self.pose_cache[identity] = {"alignmentSHA256": key, "pose": pose}
            try:
                write_json(self.pose_cache_file, {"schema": POSE_CACHE_SCHEMA, "revisions": self.pose_cache})
            except OSError:
                pass

    def observe_saved_pose(self, directory, identity, key, alignment):
        try:
            from visual_observer import observe_photos
            directory = directory.resolve()
            project = self.root.resolve()
            images = (directory / "posed" / "images").resolve()
            if not images.is_relative_to(directory):
                return
            paths = []
            uploads = project / "uploads"
            retained = directory / "photos"
            for camera in alignment.get("cameras", []):
                photo_id = camera.get("id")
                if not isinstance(photo_id, str) or not PHOTO_ID.fullmatch(photo_id):
                    continue
                candidates = [images / (photo_id + ".jpg")]
                candidates.extend(parent / f"{photo_id}.{suffix}"
                                  for parent in (retained, uploads) for suffix in ("jpg", "png"))
                for path in candidates:
                    if path.is_file() and not path.is_symlink() and path.resolve().is_relative_to(project):
                        paths.append(path)
                        break
            if not paths:
                return
            observation = observe_photos(paths, cancel=lambda: self.closing, include_captions=False)
            if not isinstance(observation, dict) or observation.get("state") != "observed":
                return
            pose = estimate_pose(alignment, observation)
            with self.lock:
                if self.closing:
                    return
                self.lookup(identity)
                self.pose_cache_live[identity] = pose
                self.save_cached_pose(identity, key, pose)
        except (ImportError, OSError, RuntimeError, ValueError, StudioError):
            return
        finally:
            with self.lock:
                self.pose_observers.discard(identity)

    def elapsed(self, run):
        if self.running_clock and self.running_clock[0] == run["id"]:
            return round(time.monotonic() - self.running_clock[2], 2)
        return run.get("elapsedSeconds")

    def run_alignment(self, run):
        directory = self.run_dir(run)
        if run.get("aligned"):
            path = directory / "alignment.json"
        elif run.get("alignmentFrames"):
            last = run["alignmentFrames"][-1]["frame"]
            path = directory / "alignment-previews" / f"frame-{last}.json"
        else:
            return None
        return read_json(path) if path.is_file() else None

    def compare_inputs(self, run, alignment):
        if not run.get("parent"):
            return None
        previous = self.lookup(run["parent"])
        before = set(previous.get("photoIds", ()))
        after = set(run["photoIds"])
        added = after - before
        if not previous.get("aligned") or not added or not before.intersection(after):
            return None
        old = self.run_alignment(previous)
        if not old:
            return None
        prior_cameras = {camera["id"] for camera in old.get("cameras", [])}
        new_cameras = {camera["id"] for camera in alignment.get("cameras", [])}
        return {"baselineRevision": previous["id"], "added": len(added), "removed": len(before - after),
                "registeredAdded": len(added.intersection(new_cameras)),
                "registeredBefore": len(prior_cameras), "registeredAfter": len(new_cameras),
                "retainedCameraIds": len(prior_cameras.intersection(new_cameras))}

    def alignment_frame(self, revision_id, frame):
        with self.lock:
            run = self.lookup(revision_id)
            if not any(item["frame"] == frame for item in run.get("alignmentFrames", [])):
                raise StudioError("找不到该配准过程校样。", 404)
            path = self.run_dir(run) / "alignment-previews" / f"frame-{frame}.json"
            if not path.is_file() or path.is_symlink():
                raise StudioError("找不到该配准过程校样。", 404)
            return read_json(path)

    def save_orientation(self, revision_id, value):
        normalized = orientation_record(value)
        with self.lock:
            run = self.lookup(revision_id)
            if not run.get("aligned"):
                raise StudioError("请等待配准坐标系确定后再保存朝向。", 409)
            run["orientation"] = normalized
            self.save()
            return normalized

    def view(self, include_alignment=True):
        system = self.telemetry.read()
        with self.lock:
            active_id = self.data["active"]
            active = next((run for run in self.data["runs"] if run["id"] == active_id), None)
            dependencies = self.dependency_state()
            return {
                "configured": dependencies["ready"], "dependencies": dependencies, "system": system,
                "trainingLimits": {"min": STEPS_MIN, "max": STEPS_MAX, "presets": TRAINING_PRESETS,
                                   "maxSnapshots": MAX_SNAPSHOTS,
                                   "minFreeBytes": MIN_TRAIN_FREE_BYTES,
                                   "freeBytes": shutil.disk_usage(self.root).free},
                "photos": [{"id": p["id"], "name": p["name"], "url": f"/api/photo/{p['id']}"}
                           for p in self.data["photos"]],
                "assistantHistory": self.history.info(None),
                "run": self.public_run(active, include_alignment) if active else None,
                "previous": [{"id": run["id"], "stage": run["stage"], "created": run["created"],
                              "step": run.get("step", 0), "count": len(run["snapshots"]),
                              "frames": len(run.get("alignmentFrames", []))}
                             for run in reversed(self.data["runs"]) if run["id"] != active_id],
            }

    def begin_align(self, steps, target=None, review_with_ai=False):
        training_steps(steps)
        if target is not None and (not isinstance(target, str) or len(target) > 240):
            raise StudioError("补拍说明最多 240 字。")
        with self.lock:
            self.idle()
            deps = self.dependency_state()
            if not deps["ready"]:
                raise StudioError(deps["message"], 409)
            photos = self.data["photos"]
            if len(photos) < 3:
                raise StudioError("请至少导入 3 张具有共同细节的照片。")
            if len(self.data["runs"]) >= MAX_REVISIONS:
                raise StudioError("此项目已达版本容量，请为彼此独立的拍摄建立新的 WorkSwarm 项目。", 409)
            if shutil.disk_usage(self.root).free < max(MIN_TRAIN_FREE_BYTES,
                                                       sum(p["bytes"] for p in photos) * 3):
                raise StudioError("可用存储空间不足，请至少预留 2 GB。", 507)

            run = {
                "id": uuid.uuid4().hex[:20], "stage": "aligning", "step": 0, "steps": steps,
                "created": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"),
                "message": "准备对齐真实照片", "inputDigest": fingerprint(photos),
                "photoIds": [p["id"] for p in photos], "parent": self.data["active"],
                "snapshots": [], "findings": [], "advice": {"state": "idle"}, "aligned": False,
                "aiFeed": new_feed(),
                "orientation": None, "alignmentFrames": [], "previewRevision": 0, "metrics": [],
                "reviewWithAI": review_with_ai is True,
            }
            if target:
                run["recaptureNote"] = target
            directory = self.run_dir(run)
            inputs = directory / "photos"
            inputs.mkdir(parents=True)
            for photo in photos:
                path = self.photo_path(photo)
                os.link(path, inputs / path.name)
            self.data["runs"].append(run)
            self.data["active"] = run["id"]
            self.save()
            self.launch(run, "align")
            return run["id"]

    def begin_train(self, accept_risk):
        with self.lock:
            self.idle()
            run = self.active()
            if run["stage"] != "checkpoint" or not run["aligned"]:
                raise StudioError("只有已检查的配准结果可以开始训练。", 409)
            if run["inputDigest"] != fingerprint(self.data["photos"]):
                raise StudioError("照片清单已变更，请创建新版重新对齐。", 409)
            self.check_training(run, accept_risk)
            run.update(stage="training", phase="training", message="准备本机高斯优化")
            self.save()
            self.launch(run, "train")

    def check_training(self, run, accept_risk):
        if run["findings"] and accept_risk is not True:
            raise StudioError("请查看采集诊断，并明确确认继续使用这次配准。", 409)
        if run["advice"]["state"] == "running":
            raise StudioError("正在等待配准诊断。可以取消诊断后继续。", 409)
        if not self.dependency_state()["ready"]:
            raise StudioError("本机训练组件目前不可用。", 409)
        if shutil.disk_usage(self.root).free < MIN_TRAIN_FREE_BYTES:
            raise StudioError("可用存储空间不足，请至少预留 2 GiB。", 507)
        alignment = self.run_alignment(run)
        if not alignment or alignment["summary"]["registered"] < 3:
            raise StudioError("有效相机不足，需补拍后重新对齐。", 409)

    def restart_training(self, revision_id, steps, accept_risk):
        training_steps(steps)
        with self.lock:
            self.idle()
            if len(self.data["runs"]) >= MAX_REVISIONS:
                raise StudioError("此项目的重建版本数已达上限。", 409)
            source = self.lookup(revision_id)
            if not source.get("aligned") or source["stage"] in ACTIVE_STAGES:
                raise StudioError("此版本没有可用的已保存配准。", 409)
            self.check_training(source, accept_risk)
            previous = self.run_dir(source)
            posed = previous / "posed"
            if not posed.is_dir() or posed.is_symlink() or any(p.is_symlink() for p in posed.rglob("*")):
                raise StudioError("已保存的训练照片或配准文件不可用。", 409)
            run = copy.deepcopy(source)
            run.update(id=uuid.uuid4().hex[:20], parent=source["id"],
                       created=datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"),
                       stage="training", step=0, steps=steps, elapsedSeconds=0, trainingSeconds=None,
                       phase="training", aiFeed=new_feed(),
                       snapshots=[], metrics=[], alignmentFrames=[], resource={}, previewRevision=1,
                       message="沿用已保存配准，重新初始化高斯优化。")
            run.pop("hasError", None)
            run.pop("exploration", None)
            directory = self.run_dir(run)
            with tempfile.TemporaryDirectory(prefix=".retrain-", dir=directory.parent) as staging:
                pending = Path(staging) / directory.name
                pending.mkdir()
                shutil.copytree(posed, pending / "posed", copy_function=os.link)
                shutil.copyfile(previous / "alignment.json", pending / "alignment.json")
                pending.rename(directory)
            self.data["runs"].append(run)
            self.data["active"] = run["id"]
            self.save()
            self.launch(run, "train")
            return run["id"]

    def launch(self, run, action):
        cancel = threading.Event()
        self.cancel = cancel
        self.running_clock = (run["id"], action, time.monotonic())
        run["elapsedSeconds"] = 0
        run["resource"] = {}
        thread = threading.Thread(target=self.worker, args=(run, action, cancel), daemon=True)
        self.work_thread = thread
        thread.start()

    def remember_event(self, run, action, event):
        kind = event.get("event")
        if kind == "progress":
            phase = event.get("phase")
            if phase in PHASE_MESSAGES:
                run["phase"] = phase
                run["message"] = PHASE_MESSAGES[phase]
            if action == "align" and isinstance(event.get("features"), dict):
                features = event["features"]
                limits = {"images": MAX_PHOTOS, "keypoints": MAX_PHOTOS * 10_000,
                          "verifiedPairs": MAX_PHOTOS * (MAX_PHOTOS - 1) // 2, "inlierMatches": 100_000_000}
                valid = {key: value for key, value in features.items()
                         if key in limits and type(value) is int and 0 <= value <= limits[key]}
                if {"images", "keypoints"} <= valid.keys():
                    run["featureStats"] = valid
            step = event.get("step")
            if action == "train" and type(step) is int and 0 <= step <= run["steps"]:
                run["step"] = max(run["step"], step)
                self.remember_metric(run, step, event.get("metrics"))
        elif kind == "alignment_preview" and action == "align":
            self.remember_alignment_frame(run, event)
        elif kind == "snapshot" and action == "train":
            relative = event.get("path", "")
            match = SNAPSHOT.fullmatch(relative) if isinstance(relative, str) else None
            step, count = event.get("step"), event.get("count")
            if (match and type(step) is int and 0 < step <= run["steps"]
                    and type(count) is int and 0 < count <= 400_000 and int(match[1]) == step):
                path = self.run_dir(run) / relative
                if path.is_file() and not path.is_symlink() and 0 < path.stat().st_size <= 48 * 1024**2:
                    elapsed = event.get("elapsedSeconds")
                    if not valid_nonnegative(elapsed):
                        elapsed = self.elapsed(run)
                    snapshot = {"step": step, "count": count, "bytes": path.stat().st_size,
                                "elapsedSeconds": elapsed, "url": f"/api/snapshot/{run['id']}/{step}"}
                    snapshots = run["snapshots"]
                    if len(snapshots) < MAX_SNAPSHOTS and all(item["step"] != step for item in snapshots):
                        snapshots.append(snapshot)
                        snapshots.sort(key=lambda item: item["step"])
                        run["step"] = max(run["step"], step)
        elif kind == "error":
            run["message"] = str(event.get("message", "本机计算失败"))[:240]
            run["hasError"] = True

    def remember_alignment_frame(self, run, event):
        path = event.get("path")
        frame, component, registered, total, points = (event.get(key) for key in
                                                       ("frame", "component", "registered", "total", "points"))
        if (not isinstance(path, str) or not ALIGNMENT_FRAME.fullmatch(path)
                or not all(type(item) is int for item in (frame, component, registered, total, points))
                or path != f"alignment-previews/frame-{frame}.json"
                or not 1 <= frame <= MAX_ALIGNMENT_FRAMES or not 1 <= component <= MAX_PHOTOS
                or not 2 <= registered <= total <= MAX_PHOTOS or not 0 <= points <= 100_000_000):
            return
        frames = run["alignmentFrames"]
        if frames and frame <= frames[-1]["frame"]:
            return
        member = self.run_dir(run) / path
        if not member.is_file() or member.is_symlink() or not 0 < member.stat().st_size <= 2 * 1024**2:
            return
        alignment = read_json(member)
        if isinstance(alignment.get("canonicalPose"), dict):
            run["canonicalPose"] = alignment["canonicalPose"]
        frames.append({"frame": frame, "component": component, "registered": registered, "total": total,
                       "points": points, "elapsedSeconds": self.elapsed(run),
                       "url": f"/api/alignment-frame/{run['id']}/{frame}"})
        run["previewRevision"] = frame

    @staticmethod
    def remember_metric(run, step, metrics):
        if not isinstance(metrics, dict):
            return
        count, elapsed, source = (metrics.get(key) for key in ("splatCount", "elapsedSeconds", "source"))
        if (type(count) is not int or not 0 < count <= 400_000 or not valid_nonnegative(elapsed)
                or source not in {"brush-refinement", "validated-snapshot"}):
            return
        history = run["metrics"]
        item = {"step": step, "count": count, "elapsedSeconds": elapsed, "source": source}
        if len(history) < MAX_METRICS and not any(p["step"] == step and p["source"] == source for p in history):
            history.append(item)
            history.sort(key=lambda p: (p["step"], p["elapsedSeconds"]))

    def monitor_resources(self, run, process, done):
        while not done.is_set():
            rss, cpu = measure_group(process.pid)
            if rss:
                with self.lock:
                    if self.process is not process or done.is_set():
                        return
                    resource = run["resource"]
                    resource.update(rssBytes=rss, cpuCorePercent=cpu,
                                    peakRssBytes=max(rss, resource.get("peakRssBytes", 0)),
                                    freeBytes=shutil.disk_usage(self.root).free,
                                    memorySource="process-group-rss", sampleElapsedSeconds=self.elapsed(run))
            if done.wait(2.5):
                return

    def worker(self, run, action, cancel):
        python, brush = dependency_paths(self.home)
        directory = self.run_dir(run)
        args = [str(python), "-u", str(SCRIPT), action, "--run", str(directory)]
        if action == "align":
            args += ["--photos", str(directory / "photos")]
        else:
            args += ["--brush", str(brush), "--steps", str(run["steps"])]
        process = None
        resources_done = threading.Event()
        try:
            environment = {key: os.environ[key] for key in
                           ("HOME", "PATH", "TMPDIR", "LANG", "LC_ALL", "LC_CTYPE")
                           if key in os.environ}
            environment["GAUSSIAN_STUDIO_HOME"] = str(self.home)
            environment["PYTHONNOUSERSITE"] = "1"
            with (directory / f"{action}-worker.log").open("ab") as stderr:
                process = subprocess.Popen(args, cwd=directory, stdout=subprocess.PIPE,
                                           stderr=stderr, start_new_session=True,
                                           env=environment)
                with self.lock:
                    self.process = process
                threading.Thread(target=self.monitor_resources, args=(run, process, resources_done),
                                 daemon=True).start()
                if cancel.is_set():
                    self.terminate(process)
                with process.stdout:
                    while line := process.stdout.readline(256 * 1024):
                        try:
                            event = json.loads(line)
                            if not isinstance(event, dict):
                                continue
                        except (ValueError, UnicodeError):
                            continue
                        with self.lock:
                            if not cancel.is_set():
                                self.remember_event(run, action, event)
                                self.save()
                result = process.wait()
            with self.lock:
                if cancel.is_set():
                    run.update(stage="cancelled", message="已停止，已发布的快照仍保留。")
                elif result != 0 or run.pop("hasError", False):
                    run["stage"] = "error"
                    if not run["message"] or run["message"] in PHASE_MESSAGES.values():
                        run["message"] = "本机计算未完成。请检查照片或重建组件。"
                elif action == "align":
                    alignment = read_json(directory / "alignment.json")
                    run.update(stage="checkpoint", aligned=True, findings=findings_for(alignment),
                               previewRevision=MAX_ALIGNMENT_FRAMES + 1,
                               comparison=self.compare_inputs(run, alignment),
                               message="相机对齐完成，等待确认后开始训练。")
                    if "canonicalPose" in alignment:
                        run["canonicalPose"] = alignment["canonicalPose"]
                elif run["snapshots"] and run["snapshots"][-1]["step"] == run["steps"]:
                    run.update(stage="complete", message="重建完成，可以查看和导出高斯快照。")
                else:
                    run.update(stage="error", message="训练未生成可验证的最终高斯快照。")
        except Exception as exc:
            with self.lock:
                run.update(stage="cancelled" if cancel.is_set() else "error",
                           message="已停止，已发布的快照仍保留。" if cancel.is_set()
                           else "本机计算无法继续。请检查运行环境和剩余空间。")
            print(f"Worker {action}: {exc}", file=sys.stderr, flush=True)
            self.terminate(process)
        finally:
            resources_done.set()
            with self.lock:
                elapsed = self.elapsed(run)
                run["elapsedSeconds"] = elapsed
                run[STAGE_TIMINGS[action]] = elapsed
                resource = run.get("resource", {})
                resource.pop("rssBytes", None)
                resource.pop("cpuCorePercent", None)
                metric_key = f"{action}Resource"
                if resource:
                    run[metric_key] = copy.deepcopy(resource)
                self.running_clock = None
                self.process = None
                self.cancel = None
                self.save()
                checked = run["stage"] == "checkpoint" and run["findings"] and run["reviewWithAI"]
            if checked and self.on_checkpoint:
                self.on_checkpoint()

    @staticmethod
    def terminate(process):
        if not process or process.poll() is not None:
            return
        try:
            os.killpg(process.pid, signal.SIGTERM)
            process.wait(timeout=2.0)
        except ProcessLookupError:
            return
        except subprocess.TimeoutExpired:
            try:
                os.killpg(process.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass

    def request_cancel(self):
        with self.lock:
            cancel, proc = self.cancel, self.process
            if cancel:
                cancel.set()
        if proc:
            threading.Thread(target=self.terminate, args=(proc,), daemon=True).start()

    def stop(self):
        with self.lock:
            self.closing = True
            annotation_process = self.annotation_process
        self.request_cancel()
        self.terminate(annotation_process)
        if self.work_thread:
            self.work_thread.join(timeout=3)
        if not self.work_thread or not self.work_thread.is_alive():
            self.lock_file.close()
