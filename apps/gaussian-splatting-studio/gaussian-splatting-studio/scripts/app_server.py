"""The WorkSwarm App HTTP boundary. Photos, previews and exports stay local."""
from __future__ import annotations

from datetime import datetime, timezone
import hashlib
import hmac
import json
import mimetypes
import os
import re
import shutil
import signal
import sys
import threading
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import studio_project as project_lib
from studio_project import MAX_FILE, PHOTO_ID, REVISION_ID, Project, StudioError, read_json
import harnessless
from ai_feed import FeedCoordinator
from assistant_history import HISTORY_PAGE, advice_entry, photo_scope
from exploration import Exploration, ExploreError
from region_inspection import inspect_region

PAYLOAD = Path(__file__).resolve().parent.parent
ASSET_DIRS = {"assets", "vendor"}
SERVED_TYPES = {
    ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8", ".html": "text/html; charset=utf-8",
    ".json": "application/json; charset=utf-8", ".wasm": "application/wasm",
}
MAX_JSON = 32 * 1024


class StudioServer(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, bind, project, context, status_token):
        self.project = project
        self.context = context
        self.status_token = status_token
        self.advice_thread = None
        self.advice_cancel = None
        self.stopping = False
        self.stop_lock = threading.Lock()
        super().__init__(bind, StudioHandler)
        project.on_checkpoint = self.auto_advice
        self.exploration = Exploration(project)
        self.ai_feed = FeedCoordinator(project, harnessless.get_commentary, harnessless.configured, self.exploration)
        self.ai_feed.start()

    def public_state(self, include_alignment=True):
        with self.project.lock:
            payload = self.project.view(include_alignment)
            payload['exploration'] = self.exploration.public(None)
            if payload['run'] is not None:
                self.add_public_exploration(payload['run'])
            return payload

    def add_public_exploration(self, run):
        run.pop('visualObservation', None)
        run['exploration'] = self.exploration.public(run['id'])

    def auto_advice(self):
        if self.stopping:
            return
        try:
            self.checkpoint_advice()
        except StudioError as exc:
            with self.project.lock:
                run = self.project.active()
                if run["advice"]["state"] == "idle":
                    run["advice"] = {"state": "failed", "message": str(exc)}
                    self.project.save()

    def checkpoint_advice(self):
        project = self.project
        with project.lock:
            run = project.active()
            if run["stage"] != "checkpoint" or not run["findings"]:
                raise StudioError("此处没有待解读的采集诊断。", 409)
            if project.public_run(run, False)["inputsChanged"]:
                raise StudioError("照片清单已变更，请重新对齐。", 409)
            if self.advice_thread and self.advice_thread.is_alive():
                raise StudioError("正在等待 WorkSwarm 的本机诊断。", 409)
            if run["advice"]["state"] == "success":
                return
            alignment = read_json(project.run_dir(run) / "alignment.json")
            evidence = make_evidence(run, alignment)
            cancel = threading.Event()
            self.advice_cancel = cancel
            run["advice"] = {"state": "running", "message": "正在请 WorkSwarm 解读本次实际配准测量。"}
            project.save()
            self.ai_feed.cancel()
            self.advice_thread = threading.Thread(
                target=self.finish_advice, args=(run, evidence, cancel), daemon=True)
            self.advice_thread.start()

    def finish_advice(self, run, evidence, cancel):
        try:
            if not self.ai_feed.idle.wait(12):
                result = {"status": "busy", "message": "阶段助手仍在清理本地会话，请稍后重新检查。"}
            else:
                result = harnessless.get_advice(evidence, cancel)
            reply = {**result, "state": "success" if result.get("status") == "advised" else "failed"}
        except Exception as exc:
            print(f"WorkSwarm advice failed: {type(exc).__name__}", file=sys.stderr, flush=True)
            reply = {"state": "failed", "message": str(exc)[:240] if type(exc).__module__ == "harnessless"
                     else "WorkSwarm 本机诊断当前不可用，仍可查看配准测量。"}
        with self.project.lock:
            if self.stopping:
                return
            if cancel.is_set():
                reply = {"state": "failed", "message": "本次诊断已取消。"}
            elif reply.get('state') == 'success':
                reply['createdAt'] = datetime.now(timezone.utc).isoformat(timespec='seconds')
                entry = advice_entry(reply, run.get('findings', []))
                if entry:
                    try:
                        self.project.history.publish(run['id'], 'stage', entry, key=f'advice:{run["id"]}')
                    except OSError:
                        # The existing run still durably carries the verified diagnosis.
                        reply['archiveWarning'] = '此诊断已保存在重建版本中，暂未写入对话记录。'
            run["advice"] = reply
            self.project.save()

    def async_stop(self):
        with self.stop_lock:
            if self.stopping:
                return
            self.stopping = True
        threading.Thread(target=self.shutdown, daemon=True).start()

    def finish(self):
        self.project.request_cancel()
        if self.advice_cancel:
            self.advice_cancel.set()
        if self.advice_thread:
            self.advice_thread.join(timeout=1)
        try:
            harnessless.close()
        except Exception:
            print("WorkSwarm role cleanup deferred.", file=sys.stderr, flush=True)
        self.project.stop()

    def server_close(self):
        self.stopping = True
        if self.advice_cancel:
            self.advice_cancel.set()
        self.exploration.close()
        self.ai_feed.stop()
        super().server_close()


def make_evidence(run, alignment):
    summary = alignment["summary"]
    metrics = (
        ("metric-total", "photos_total", "total"),
        ("metric-registered", "photos_registered", "registered"),
        ("metric-points", "sparse_points", "points"),
        ("metric-components", "components", "components"),
        ("metric-mean-reprojection", "mean_reprojection_px", "meanReprojectionError"),
    )
    observations = [{"id": ident, "kind": kind, "value": summary[key]}
                    for ident, kind, key in metrics if type(summary.get(key)) in {int, float}]
    for item in run["findings"]:
        kinds = {"coverage": ("azimuth_gap_degrees", item.get("degrees")),
                 "photo": ("photo_registered", 0), "registration": ("poses", summary["registered"])}
        kind, value = kinds[item["kind"]]
        observations.append({"id": item["id"], "kind": kind, "value": value})
        if item["kind"] == "coverage" and "bearing" in item:
            observations.append({"id": f"{item['id']}-bearing", "kind": "azimuth_gap_midpoint_degrees",
                                 "value": item["bearing"]})
    return {"stage": "alignment", "observations": observations}


class StudioHandler(BaseHTTPRequestHandler):
    server: StudioServer

    def setup(self):
        super().setup()
        self.connection.settimeout(12)

    def log_message(self, _format, *_args):
        return

    def send_headers(self, status, length, media_type, attachment=None):
        self.send_response(status)
        self.send_header("Content-Type", media_type)
        self.send_header("Content-Length", str(length))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Content-Security-Policy",
                         "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
                         "img-src 'self' data: blob:; font-src 'self'; worker-src 'self' blob:; "
                         "connect-src 'self' blob:; frame-ancestors 'self'; base-uri 'none'; form-action 'self'")
        if attachment:
            self.send_header("Content-Disposition", f'attachment; filename="{attachment}"')
        self.end_headers()

    def send_json(self, value, status=200, attachment=None):
        data = json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode()
        self.send_headers(status, len(data), "application/json; charset=utf-8", attachment)
        self.wfile.write(data)

    def send_file(self, path, attachment=None):
        mime = SERVED_TYPES.get(path.suffix) or mimetypes.guess_type(path.name)[0] or "application/octet-stream"
        if not path.is_file():
            raise StudioError("找不到所请求的文件。", 404)
        with path.open("rb") as handle:
            self.send_headers(200, os.fstat(handle.fileno()).st_size, mime, attachment)
            shutil.copyfileobj(handle, self.wfile, length=256 * 1024)

    def request_target(self):
        host = self.headers_get("Host")
        port = self.server.server_port
        localhost_port = re.fullmatch(r"(127\.0\.0\.1|localhost|[a-z0-9-]+\.localhost):(\d+)", host)
        if not localhost_port or localhost_port[2] != str(port):
            raise StudioError("不受支持的工作室访问地址。", 403)
        path, _, query = self.path.partition("?")
        path = urllib.parse.unquote(path, errors="strict")
        if not path.startswith("/") or "//" in path or "\\" in path or chr(0) in path or ".." in path.split("/"):
            raise StudioError("不受支持的请求路径。", 400)
        return path, urllib.parse.parse_qs(query)

    def headers_get(self, key):
        return self.headers.get(key, "")

    def body(self, maximum):
        try:
            length = int(self.headers_get("Content-Length"))
        except ValueError as exc:
            raise StudioError("请求缺少有效的内容大小。", 411) from exc
        if self.headers_get("Transfer-Encoding") or not 0 <= length <= maximum:
            raise StudioError("请求大小超出当前限制。", 413)
        data = self.rfile.read(length)
        if len(data) != length:
            raise StudioError("请求内容不完整。")
        return data

    def object_body(self):
        raw = self.body(MAX_JSON)
        try:
            result = json.loads(raw)
        except (ValueError, UnicodeError) as exc:
            raise StudioError("请求内容不是有效的 JSON。") from exc
        if not isinstance(result, dict):
            raise StudioError("请求必须是 JSON 对象。")
        return result

    def lifecycle_auth(self):
        token = self.server.status_token
        if not token or not hmac.compare_digest(self.headers_get("Authorization").encode(),
                                                f"Bearer {token}".encode()):
            raise StudioError("工作室状态令牌无效。", 403)

    def mutation_auth(self):
        origin = self.headers_get("Origin")
        if self.headers_get("X-Studio-Request") != "1" or (origin and origin != "http://" + self.headers_get("Host")):
            raise StudioError("工作室仅接受同源操作。", 403)
        if self.server.stopping:
            raise StudioError("工作室正在关闭。", 409)

    def do_GET(self):
        self.serve(self.handle_get)

    def do_POST(self):
        self.serve(self.handle_post)

    def serve(self, method):
        try:
            path, query = self.request_target()
            method(path, query)
        except (StudioError, ExploreError) as exc:
            self.send_json({"ok": False, "error": str(exc)}, exc.status)
        except (ConnectionError, TimeoutError):
            return
        except Exception as exc:
            print(f"Studio request failed: {exc!r}", file=sys.stderr, flush=True)
            self.send_json({"ok": False, "error": "工作室未能完成此操作。"}, 500)

    def handle_get(self, path, query):
        project = self.server.project
        if path == "/_workswarm/status":
            self.lifecycle_auth()
            self.send_json({**self.server.context, "seq": 1, "state": "running"})
            return
        if path == "/api/state":
            payload = self.server.public_state(include_alignment=query.get("light") != ["1"])
            payload["ai"] = harnessless.availability()
            payload["aiFeedEnabled"] = self.server.ai_feed.enabled()
            payload["aiSchedule"] = self.server.ai_feed.public()
            self.send_json(payload)
            return
        if path == "/api/export":
            with project.lock:
                payload = self.server.public_state()
                payload['assistantConversation'] = project.history.export()
            self.send_json(payload, attachment="gaussian-studio-project.json")
            return
        if path == "/api/assistant/history":
            self.assistant_history(query)
            return
        if path in {"/", "/index.html"}:
            self.send_file(PAYLOAD / "index.html")
            return

        parts = path.strip("/").split("/")
        if len(parts) >= 2 and parts[0] in ASSET_DIRS:
            asset = PAYLOAD.joinpath(*parts).resolve()
            if asset.is_relative_to(PAYLOAD / parts[0]):
                self.send_file(asset)
                return
        if len(parts) == 3 and parts[:2] == ["api", "revisions"] and REVISION_ID.fullmatch(parts[2]):
            with project.lock:
                run = project.public_run(project.lookup(parts[2]))
                self.server.add_public_exploration(run)
            self.send_json(run)
            return
        if len(parts) == 4 and parts[:2] == ["api", "alignment-frame"] and REVISION_ID.fullmatch(parts[2]):
            if not re.fullmatch(r"[1-9][0-9]{0,2}", parts[3]):
                raise StudioError("无效的配准过程校样编号。", 404)
            self.send_json(project.alignment_frame(parts[2], int(parts[3])))
            return
        if len(parts) == 3 and parts[:2] == ["api", "photo"] and PHOTO_ID.fullmatch(parts[2]):
            photo_id = parts[2]
            for ext in ("jpg", "png"):
                candidate = project.root / "uploads" / f"{photo_id}.{ext}"
                if candidate.is_file():
                    self.send_file(candidate)
                    return
        if len(parts) == 4 and parts[:2] == ["api", "snapshot"] and REVISION_ID.fullmatch(parts[2]):
            if not re.fullmatch(r"[0-9]{1,5}", parts[3]):
                raise StudioError("无效的高斯快照编号。", 404)
            step = int(parts[3])
            with project.lock:
                run = project.lookup(parts[2])
                allowed = any(item["step"] == step for item in run["snapshots"])
                destination = project.run_dir(run) / "snapshots" / f"step-{step}.ply"
            if allowed and not destination.is_symlink():
                attachment = f"gaussian-{parts[2]}-{step}.ply" if query.get("download") == ["1"] else None
                self.send_file(destination, attachment)
                return
        raise StudioError("找不到该工作室资源。", 404)

    def assistant_history(self, query):
        if (set(query) - {'revisionId', 'before', 'after', 'limit'} or any(len(rows) != 1 for rows in query.values())
                or {'before', 'after'} <= query.keys()):
            raise StudioError('对话记录的分页参数无效。')
        revision = query.get('revisionId', [None])[0]
        numbers = {key: query[key][0] for key in ('before', 'after', 'limit') if key in query}
        if any(not re.fullmatch(r'[0-9]{1,15}', value) for value in numbers.values()):
            raise StudioError('对话记录的分页参数无效。')
        options = {key: int(value) for key, value in numbers.items()}
        if not 1 <= options.get('limit', HISTORY_PAGE) <= 100:
            raise StudioError('每次可打开 1 至 100 条对话记录。')
        project = self.server.project
        with project.lock:
            scope = ''
            if revision is not None:
                if not REVISION_ID.fullmatch(revision):
                    raise StudioError('找不到该重建版本。', 404)
                scope = photo_scope(project.lookup(revision).get('photoIds', []))
            page = project.history.page(revision, scope, **options)
        self.send_json(page)

    def handle_post(self, path, _query):
        project = self.server.project
        if path == "/_workswarm/shutdown":
            self.lifecycle_auth()
            self.send_json({"ok": True, "state": "stopping"})
            self.server.async_stop()
            return
        self.mutation_auth()
        if path == "/api/photos":
            name = urllib.parse.unquote(self.headers_get("X-Photo-Name"), errors="strict")
            result = project.add_photo(name, self.body(MAX_FILE))
            if not result['duplicate']:
                self.server.exploration.photos_changed()
            self.send_json({"ok": True, **result}, 201)
            return
        value = self.object_body()
        if path == "/api/align":
            revision_id = project.begin_align(value.get("steps", 2500), value.get("recaptureNote"),
                                              value.get("reviewWithAI"))
            self.server.ai_feed.cancel()
            self.server.exploration.bind(revision_id)
            self.send_json({"ok": True, "revisionId": revision_id}, 202)
            return
        if path == "/api/train":
            project.begin_train(value.get("acceptRisk"))
        elif path == "/api/retrain":
            revision = value.get("revisionId")
            if not isinstance(revision, str) or not REVISION_ID.fullmatch(revision):
                raise StudioError("请指定有效的已保存版本。")
            created = project.restart_training(revision, value.get("steps"), value.get("acceptRisk"))
            self.server.ai_feed.cancel()
            self.server.exploration.bind(created)
            self.send_json({"ok": True, "revisionId": created}, 202)
            return
        elif path == "/api/exploration/view":
            view = self.server.exploration.update_view(value)
            self.server.ai_feed.wake.set()
            self.send_json({"ok": True, "view": view})
            return
        elif path == "/api/exploration/selection":
            selection = self.server.exploration.update_selection(value)
            self.server.ai_feed.wake.set()
            self.send_json({"ok": True, "selection": selection})
            return
        elif path == "/api/exploration/ask":
            if not self.server.ai_feed.enabled() or not harnessless.configured():
                raise ExploreError("请先启用助手并配置工作室专用的本机 WorkSwarm 路由。", 409)
            identity = self.server.exploration.ask(value)
            self.server.ai_feed.interrupt_for_question()
            self.send_json({"ok": True, "id": identity}, 202)
            return
        elif path == "/api/orientation":
            revision = value.get("revisionId")
            if not isinstance(revision, str) or not REVISION_ID.fullmatch(revision) or "orientation" not in value:
                raise StudioError("请指定有效的版本和朝向设置。")
            orientation = project.save_orientation(revision, value["orientation"])
            self.send_json({"ok": True, "orientation": orientation})
            return
        elif path == "/api/inspect-region":
            self.send_json({"ok": True, "inspection": inspect_region(project, value)})
            return
        elif path == "/api/cancel":
            if self.server.advice_cancel:
                self.server.advice_cancel.set()
            self.server.ai_feed.cancel(suppress=True)
            project.request_cancel()
        elif path == "/api/photo/remove":
            project.remove_photo(value.get("id"))
            self.server.exploration.photos_changed()
        elif path == "/api/advice":
            self.server.checkpoint_advice()
        elif path == "/api/ai-feed":
            if not value or set(value) - {"enabled", "intervalSeconds"} or "enabled" in value and type(value["enabled"]) is not bool:
                raise StudioError("请指定本机助手开关或解说间隔。")
            with project.lock:
                if "intervalSeconds" in value:
                    try:
                        self.server.ai_feed.set_interval(value["intervalSeconds"])
                    except ValueError as exc:
                        raise StudioError(str(exc)) from None
                if "enabled" in value:
                    self.server.ai_feed.set_enabled(value["enabled"])
                schedule = self.server.ai_feed.public()
            self.send_json({"ok": True, "aiSchedule": schedule}, 202)
            return
        else:
            raise StudioError("找不到该工作室操作。", 404)
        self.send_json({"ok": True}, 202)


def main():
    host, port = os.environ.get("WORKSWARM_APP_HOST"), os.environ.get("WORKSWARM_APP_PORT")
    if host not in {"127.0.0.1", "localhost"} or not port or not port.isdecimal() or not 0 <= int(port) <= 65535:
        raise StudioError("WorkSwarm 尚未分配有效的本机应用地址。")
    context_path = os.environ.get("WORKSWARM_INSTANCE_CONTEXT")
    context = read_json(Path(context_path)) if context_path else {}
    identity = {item: context[item] for item in ("app_id", "instance_id") if isinstance(context.get(item), str)}
    status_token = os.environ.get("WORKSWARM_STATUS_TOKEN")
    if len(identity) != 2 or not status_token:
        raise StudioError("WorkSwarm 尚未配置完整的实例身份。")
    project_id = os.environ.get("WORKSWARM_APP_PROJECT_ID", "")
    if not project_id:
        raise StudioError("请先将工作室绑定到 WorkSwarm 项目。")
    home = project_lib.storage_home()
    key = hashlib.sha256(project_id.encode()).hexdigest()[:32]
    project = Project(home / "projects" / key, home)
    server = StudioServer((host, int(port)), project, identity, status_token)
    try:
        signal.signal(signal.SIGTERM, lambda *_args: server.async_stop())
        signal.signal(signal.SIGINT, lambda *_args: server.async_stop())
        print(f"WorkSwarm local App ready on {server.server_port}", flush=True)
        server.serve_forever(poll_interval=0.1)
    finally:
        server.server_close()
        server.finish()


if __name__ == "__main__":
    try:
        main()
    except StudioError as exc:
        sys.exit(str(exc))
