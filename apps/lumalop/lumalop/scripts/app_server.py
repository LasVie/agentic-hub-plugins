"""Native LumaLop App lifecycle and same-origin editing services."""

import sys

sys.dont_write_bytecode = True
import hmac
import json
import mimetypes
import os
import re
import subprocess
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit, unquote

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from harnessless import PortraitRole, AssistError, websocket


class Service(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, host, port, context, token):
        self.context = context
        self.token = token
        self.role = PortraitRole()
        self.vision_slots = threading.BoundedSemaphore(2)
        self.gen_slot = threading.BoundedSemaphore(1)
        super().__init__((host, port), Handler)


class Handler(BaseHTTPRequestHandler):
    server_version = "LumaLop/1.0.0"

    def log_message(self, *args):
        pass  # Avoid writing people’s photographs or edit instructions to logs.

    def body(self, cap):
        try:
            n = int(self.headers.get("Content-Length", -1))
        except ValueError:
            raise AssistError("请求长度无效。", 400)
        if not 0 <= n <= cap:
            raise AssistError("文件过大或缺少请求长度。", 413)
        raw = self.rfile.read(n)
        if len(raw) != n:
            raise AssistError("请求不完整。", 400)
        return raw

    def send_bytes(self, status, media, raw, head=False):
        self.send_response(status)
        self.send_header("Content-Type", media)
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        if not head:
            self.wfile.write(raw)

    def json(self, status, data):
        self.send_bytes(
            status,
            "application/json; charset=utf-8",
            json.dumps(data, ensure_ascii=False, allow_nan=False).encode(),
        )

    def check_origin(self):
        host = self.headers.get("Host", "")
        parts = urlsplit("http://" + host)
        name = parts.hostname or ""
        if (
            parts.port != self.server.server_port
            or not (
                name in ("127.0.0.1", "localhost", "::1")
                or re.fullmatch(r"[a-z0-9-]+\.localhost", name)
            )
            or any(
                (
                    parts.path,
                    parts.query,
                    parts.fragment,
                    parts.username,
                    parts.password,
                )
            )
        ):
            raise AssistError("本机服务地址无效。", 403)
        origin = self.headers.get("Origin")
        if origin and origin != "http://" + host:
            raise AssistError("跨站请求已拒绝。", 403)
        if self.headers.get("Sec-Fetch-Site") == "cross-site":
            raise AssistError("跨站请求已拒绝。", 403)

    def authorize(self):
        if not self.server.token or not hmac.compare_digest(
            self.headers.get("Authorization", ""), "Bearer " + self.server.token
        ):
            raise AssistError("缺少宿主凭据。", 401)

    def api(self, method, path):
        if (method, path) == ("GET", "/_workswarm/status"):
            self.authorize()
            self.json(200, {**self.server.context, "seq": 1, "state": "running"})
            return
        if (method, path) == ("POST", "/_workswarm/shutdown"):
            self.authorize()
            self.json(200, {"accepted": True})
            threading.Thread(target=self.server.shutdown, daemon=True).start()
            return
        if method == "GET" and path == "/api/ai/routes":
            self.json(200, {"routes": self.server.role.routes()})
            return
        if method == "GET" and path == "/api/generator/status":
            try:
                from generative.engine import generator_status
            except ImportError:
                self.json(
                    200, {"available": False, "instruction": "未安装本机生成组件。"}
                )
                return
            self.json(200, generator_status())
            return
        if method != "POST":
            raise AssistError("接口不存在。", 404)
        if path == "/api/vision":
            if self.headers.get_content_type() not in ("image/png", "image/jpeg"):
                raise AssistError("请输入 PNG 或 JPEG 预览。", 415)
            data = self.body(6 * 1024**2)
            if not self.server.vision_slots.acquire(False):
                raise AssistError("本机图像分析正忙。", 429)
            try:
                worker = ROOT / "vision" / "native.py"
                if not worker.is_file():
                    raise AssistError("当前环境缺少本机视觉组件。")
                proc = subprocess.run(
                    [sys.executable, str(worker)],
                    input=data,
                    stdout=subprocess.PIPE,
                    stderr=subprocess.DEVNULL,
                    timeout=20,
                    env={**os.environ, "PYTHONDONTWRITEBYTECODE": "1"},
                )
                if proc.returncode:
                    raise AssistError("本机视觉组件无法分析此图像。", 422)
                reply = json.loads(proc.stdout)
                if not isinstance(reply, dict):
                    raise AssistError("本机视觉结果无效。", 422)
                self.json(200, reply)
            finally:
                self.server.vision_slots.release()
            return
        if self.headers.get_content_type() != "application/json":
            raise AssistError("需要 JSON 请求。", 415)
        body = json.loads(
            self.body(16 * 1024**2 if path == "/api/generator/edit" else 64 * 1024)
        )
        if not isinstance(body, dict):
            raise AssistError("请求格式无效。", 400)
        if path == "/api/assist":
            self.json(200, self.server.role.advise(body))
            return
        if path == "/api/assist/cancel":
            self.json(
                200,
                {
                    "cancelled": self.server.role.cancel(
                        body.get("documentId"), body.get("revision"), body.get("turnId")
                    )
                },
            )
            return
        if path == "/api/ai/route":
            self.json(200, self.server.role.select(body.get("id")))
            return
        if path == "/api/generator/edit":
            if not self.server.gen_slot.acquire(False):
                raise AssistError("已有一次图像生成在运行。", 429)
            try:
                try:
                    from generative.engine import generate_edit, GenerationError
                except ImportError:
                    raise AssistError("未安装本机生成组件。")
                try:
                    self.json(200, generate_edit(body))
                except GenerationError as exc:
                    raise AssistError(str(exc), exc.status)
            finally:
                self.server.gen_slot.release()
            return
        raise AssistError("接口不存在。", 404)

    def request_for(self, method):
        try:
            self.check_origin()
            path = unquote(urlsplit(self.path).path)
            if path.startswith(("/api/", "/_workswarm/")):
                self.api(method, path)
                return
            if method not in ("GET", "HEAD"):
                raise AssistError("不支持此操作。", 405)
            p = ROOT / (path.strip("/") or "index.html")
            resolved = p.resolve()
            if (
                not resolved.is_relative_to(ROOT)
                or p.is_symlink()
                or any(part.startswith(".") for part in p.relative_to(ROOT).parts)
                or not resolved.is_file()
            ):
                raise AssistError("找不到资源。", 404)
            if resolved.suffix.lower() not in (
                ".html",
                ".js",
                ".mjs",
                ".css",
                ".png",
                ".jpg",
                ".jpeg",
                ".webp",
                ".gif",
                ".woff2",
                ".svg",
                ".json",
                ".wasm",
            ) or resolved.relative_to(ROOT).parts[0] in ("scripts", "generative"):
                raise AssistError("找不到资源。", 404)
            self.send_bytes(
                200,
                mimetypes.guess_type(resolved.name)[0] or "application/octet-stream",
                resolved.read_bytes(),
                method == "HEAD",
            )
        except AssistError as exc:
            self.json(exc.status, {"error": str(exc)})
        except (UnicodeError, ValueError):
            self.json(400, {"error": "输入格式无法识别。"})
        except (BrokenPipeError, ConnectionResetError):
            pass
        except (
            OSError,
            TimeoutError,
            subprocess.SubprocessError,
            websocket.WebSocketException,
        ):
            self.json(503, {"error": "本机服务暂不可用，请检查本地模型和项目连接。"})
        except Exception:
            self.json(500, {"error": "本机处理未完成，原图已保留。"})

    def do_GET(self):
        self.request_for("GET")

    def do_POST(self):
        self.request_for("POST")

    def do_HEAD(self):
        self.request_for("HEAD")


if __name__ == "__main__":
    context = json.loads(Path(os.environ["WORKSWARM_INSTANCE_CONTEXT"]).read_text())
    server = Service(
        os.environ["WORKSWARM_APP_HOST"],
        int(os.environ["WORKSWARM_APP_PORT"]),
        {k: context[k] for k in ("app_id", "instance_id")},
        os.environ["WORKSWARM_STATUS_TOKEN"],
    )
    try:
        server.serve_forever(poll_interval=0.15)
    finally:
        try:
            server.role.close()
        finally:
            server.server_close()
