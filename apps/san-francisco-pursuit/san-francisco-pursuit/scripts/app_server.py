"""Loopback-only WorkSwarm App server for San Francisco Pursuit."""

import asyncio
import hmac
import json
import logging
import math
import mimetypes
import os
import re
import threading
import time
from collections import OrderedDict, deque
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

from harness import (
    DISTRICTS, EVENT_NAMES, LETTERS, ROLE_TITLES, HarnessUnavailable, WorkSwarm, atomic_json, response_fields, text_field,
)
from speech import SpeechBusy, SpeechTickets, SpeechUnavailable


ROOT = Path(__file__).resolve().parents[1]
LOG = logging.getLogger("san_francisco_pursuit")
TOKEN = re.compile(r"[a-zA-Z0-9_:.\-]{1,96}\Z")
MAX_BODY = 131072
STATIC_TOP = {"/", "/index.html", "/app-ai-roles.json"}
NPC_FIELDS = {"id", "role", "name", "state"}
DIRECTOR_CALM_CHOICES = frozenset({"director:observe", "director:supply", "director:power", "director:encounter",
                                  "director:mission"})
DIRECTOR_ALERT_CHOICES = frozenset({"director:observe", "director:alert"})
COMMON_FIELDS = {"kind", "requestId", "revision", "district", "wanted", "phase", "vehicle", "recent", "intent", "choices", "enabled"}


def validate_events(events):
    if not isinstance(events, list) or not 1 <= len(events) <= 6:
        raise ValueError("导演事件数量无效")
    result = []
    for event in events:
        if not isinstance(event, dict) or set(event) != {"type", "detail"}:
            raise ValueError("导演事件结构无效")
        kind = event["type"]
        detail = text_field(event["detail"], 100).strip()
        if not isinstance(kind, str) or kind not in EVENT_NAMES or not detail:
            raise ValueError("导演事件无效")
        result.append({"type": kind, "detail": detail})
    return result


def validate_context(value):
    if not isinstance(value, dict) or set(value) - (COMMON_FIELDS | {"npc", "message", "events", "cadence"}):
        raise ValueError("请求结构无效")
    kind = value.get("kind")
    if not isinstance(kind, str) or kind not in ROLE_TITLES or type(value.get("enabled")) is not bool:
        raise ValueError("请求类型无效")
    ident = value.get("requestId")
    if not isinstance(ident, str) or not TOKEN.fullmatch(ident):
        raise ValueError("请求编号无效")
    revision = value.get("revision")
    if not ((type(revision) is int and 0 <= revision <= 2**53-1) or (isinstance(revision, str) and TOKEN.fullmatch(revision))):
        raise ValueError("场景版本无效")
    wanted = value.get("wanted")
    if type(wanted) is not int or not 0 <= wanted <= 6 or (kind == "dispatch" and wanted < 3):
        raise ValueError("警戒级别无效")
    context = {"kind": kind, "requestId": ident, "revision": revision, "wanted": wanted}
    for key in ("district", "phase", "vehicle", "intent"):
        if key in value and value[key] is not None:
            context[key] = text_field(value[key], 72)
    recent = value.get("recent", [])
    if isinstance(recent, str):
        recent = [recent]
    if not isinstance(recent, list) or len(recent) > 8:
        raise ValueError("事件数量无效")
    context["recent"] = [text_field(event, 100) for event in recent]
    if kind == "npc":
        npc = value.get("npc")
        if not isinstance(npc, dict) or not NPC_FIELDS <= set(npc) <= NPC_FIELDS | {"personality"}:
            raise ValueError("人物信息无效")
        context["npc"] = {key: text_field(npc[key], 64) for key in sorted(NPC_FIELDS)}
        if "personality" in npc:
            if npc["personality"] != "shopkeeper" or npc["role"] != "contact":
                raise ValueError("人物性格无效")
            context["npc"]["personality"] = npc["personality"]
    elif value.get("npc") is not None:
        raise ValueError("此类请求不得携带人物")
    if kind == "npc" and context.get("intent") == "free":
        message = text_field(value.get("message"), 180).strip()
        if not message:
            raise ValueError("对话内容为空")
        context["message"] = message
    elif "message" in value or context.get("intent") == "free":
        raise ValueError("此类请求不得携带对话内容")
    if kind == "director":
        context["events"] = validate_events(value.get("events"))
        types = [event["type"] for event in context["events"]]
        cadence = "welcome" if "welcome" in types else "tour" if "tour" in types else "event"
        if value.get("cadence", cadence) != cadence or ("tour" in types and types != ["tour"]):
            raise ValueError("导演播报类型无效")
        context["cadence"] = cadence
    elif "events" in value or "cadence" in value:
        raise ValueError("此类请求不得携带导演事件")
    choices = value.get("choices")
    if not isinstance(choices, list) or not 1 <= len(choices) <= 10:
        raise ValueError("选项数量无效")
    director_choices = DIRECTOR_ALERT_CHOICES if wanted >= 2 else DIRECTOR_CALM_CHOICES
    prepared = {}
    for item in choices:
        if not isinstance(item, dict) or set(item) != {"id", "effect"}:
            raise ValueError("选项结构无效")
        choice_id = item["id"]
        if not isinstance(choice_id, str) or not TOKEN.fullmatch(choice_id) or choice_id in prepared:
            raise ValueError("选项编号无效")
        if kind == "director" and choice_id not in director_choices:
            raise ValueError("导演选项不可用")
        prepared[choice_id] = text_field(item["effect"], 110)
    if kind == "director" and "director:observe" not in prepared:
        raise ValueError("导演请求缺少继续观察选项")
    context["choices"] = [{"id": key, "effect": effect} for key, effect in prepared.items()]
    return context, value["enabled"]


def standby(context):
    if context["kind"] == "director":
        if context["cadence"] == "welcome":
            district = DISTRICTS.get(context.get("district"), "旧金山")
            line = f"欢迎来到{district}。地图和行动清单可帮助你探索街区。"
        else:
            line = context["events"][-1]["detail"]
        return "director:observe", f"街区电台：{line}"[:100]
    who = context.get("npc", {}).get("name", "指挥台")
    wanted = context["wanted"]
    options = context["choices"]
    selection = options[0]
    effect = selection["effect"].rstrip("。！？.!? ")
    if context["kind"] == "dispatch":
        line = f"调度：当前{wanted}星。按本地方案执行：{effect}。"
    else:
        line = f"{who}：{'街上有警报。' if wanted else '我认识这一带。'}{effect}。"
    return selection["id"], line


class Runtime:
    def __init__(self, data_dir, bridge=None):
        self.save_path = data_dir / "save-v1.json"
        self.bridge = WorkSwarm(data_dir) if bridge is None else bridge
        self.busy = threading.Lock()
        self.saved = threading.Lock()
        self.stop = threading.Event()
        self.recent = OrderedDict()
        self.last_request = 0.0
        self.director_lines = deque(maxlen=6)
        self.speech = SpeechTickets()

    def voiced_reply(self, context, reply, requested):
        ticket = self.speech.issue(context, reply) if requested else None
        return {**reply, "speechTicket": ticket} if ticket else reply

    def turn(self, body):
        speech_requested = False
        if isinstance(body, dict) and "speech" in body:
            body = body.copy()
            speech_requested = body.pop("speech")
            if type(speech_requested) is not bool:
                raise ValueError("语音选项无效")
        context, enabled = validate_context(body)
        reply = {"requestId": context["requestId"], "revision": context["revision"], "source": "local"}
        choice, dialogue = standby(context)
        if enabled and not self.stop.is_set() and self.busy.acquire(blocking=False):
            try:
                key = context["requestId"]
                existing = self.recent.get(key)
                if existing:
                    if existing[0] != context:
                        raise ValueError("请求编号已用于其他场景")
                    return self.voiced_reply(context, existing[1], speech_requested)
                now = time.monotonic()
                if now - self.last_request >= 0.75:
                    self.last_request = now
                    try:
                        raw, gateway_id = asyncio.run(self.bridge.turn(context))
                        validated_choice, validated_dialogue = response_fields(raw, context)
                        if context["kind"] == "director":
                            signature = "".join(ch for ch in validated_dialogue if ch.isalnum())
                            if signature in self.director_lines:
                                raise ValueError("导演播报与近期内容相同")
                            self.director_lines.append(signature)
                        choice, dialogue = validated_choice, validated_dialogue
                        reply.update(source="workswarm", gatewayTurn=gateway_id)
                        LOG.info("native app_role final kind=%s role=%s choice=%s turn=%s", context["kind"], context.get("npc", {}).get("role", context["kind"]), choice, gateway_id)
                    except (HarnessUnavailable, ValueError, TimeoutError, OSError) as exc:
                        LOG.info("local response after %s", type(exc).__name__)
                    except Exception as exc:
                        LOG.warning("Gateway transport failed: %s", type(exc).__name__)
                reply.update(choiceId=choice, dialogue=dialogue)
                self.recent[key] = (context, reply)
                if len(self.recent) > 128:
                    self.recent.popitem(last=False)
            finally:
                self.busy.release()
        return self.voiced_reply(context, {**reply, "choiceId": choice, "dialogue": dialogue}, speech_requested)

    def _existing_save(self):
        # Only an absent checkpoint permits a fresh start. Keep a failed read
        # distinguishable from the first launch, including during an upgrade.
        try:
            value = json.loads(self.save_path.read_bytes())
        except FileNotFoundError:
            return None
        if not valid_save_version(value):
            raise ValueError("存档版本不支持")
        return value

    def read_save(self):
        with self.saved:
            return self._existing_save()

    def save(self, value):
        if not valid_save_version(value):
            raise ValueError("存档结构无效")
        if "settings" in value:
            value = {**value, "settings": save_preferences(value["settings"])}
        with self.saved:
            self._existing_save()
            atomic_json(self.save_path, value)

    def close(self):
        self.stop.set()
        self.speech.close()
        if isinstance(self.bridge, WorkSwarm):
            self.bridge.stopping.set()
        if self.busy.acquire(timeout=2.25):
            try:
                asyncio.run(self.bridge.close())
            finally:
                self.busy.release()


def valid_save_version(value):
    return isinstance(value, dict) and type(value.get("version")) is int and value["version"] == 1


def save_preferences(settings):
    if not isinstance(settings, dict):
        return {}
    flags = ("muted", "reduced", "voiceEnabled", "musicMuted", "effectsMuted", "dialogueMuted")
    volumes = ("musicVolume", "effectsVolume", "dialogueVolume")
    clean = {name: settings[name] for name in flags if type(settings.get(name)) is bool}
    for name in volumes:
        value = settings.get(name)
        if type(value) in {int, float} and 0 <= value <= 1 and math.isfinite(value):
            clean[name] = value
    pace = settings.get("directorPace")
    if isinstance(pace, str) and pace in {"quiet", "standard", "lively"}:
        clean["directorPace"] = pace
    return clean


class Handler(BaseHTTPRequestHandler):
    server_version = "SanFranciscoPursuit/1.0.0"

    def log_message(self, _format, *_args):
        return

    def _host_ok(self):
        try:
            parsed = urlsplit("//" + self.headers.get("Host", ""))
            name = parsed.hostname or ""
            return (parsed.username is None and not parsed.path and parsed.port == self.server.server_port
                    and (name in {"127.0.0.1", "localhost", "::1"} or name.endswith(".localhost")))
        except ValueError:
            return False

    def _same_origin(self):
        host = self.headers.get("Host", "")
        return self.headers.get("Origin") == "http://" + host and self.headers.get("Sec-Fetch-Site") != "cross-site"

    def _status_authorized(self):
        candidate = self.headers.get("Authorization", "")
        token = self.server.status_token
        return bool(token) and hmac.compare_digest(candidate.encode(), ("Bearer " + token).encode())

    def _send(self, status, body, content_type, *, speech_engine=None):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        if speech_engine is not None:
            self.send_header("X-Speech-Engine", speech_engine)
        self.send_header("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; media-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _json(self, status, value):
        self._send(status, json.dumps(value, ensure_ascii=False, allow_nan=False).encode(), "application/json; charset=utf-8")

    def _reject(self, status, message):
        self._json(status, {"error": message})

    def _read(self):
        length = int(self.headers.get("Content-Length", "0"))
        if not 1 <= length <= MAX_BODY or self.headers.get_content_type() != "application/json":
            raise ValueError("请求内容不符合限制")
        return json.loads(self.rfile.read(length), parse_constant=lambda _: None)

    def do_GET(self):
        if not self._host_ok():
            return self._reject(403, "此页面仅接受本机应用访问")
        path = unquote(urlsplit(self.path).path)
        if path == "/_workswarm/status":
            if not self._status_authorized():
                return self._reject(401, "未授权的状态访问")
            return self._json(200, {**self.server.identity, "seq": 1, "state": "running"})
        if path == "/api/save":
            if self.headers.get("Sec-Fetch-Site") == "cross-site":
                return self._reject(403, "存档仅供本应用读取")
            try:
                save = self.server.runtime.read_save()
            except (OSError, ValueError):
                return self._reject(409, "无法读取原存档，已暂停保存。请检查存档并重启应用。")
            return self._json(200, {"save": save})
        if path not in STATIC_TOP and not path.startswith("/assets/"):
            return self._reject(404, "找不到资源")
        try:
            candidate = self.server.payload / ("index.html" if path == "/" else path.removeprefix("/"))
            allowed = self.server.payload / "assets" if path.startswith("/assets/") else self.server.payload
            if not candidate.resolve().is_relative_to(allowed.resolve()) or not candidate.is_file():
                return self._reject(404, "找不到资源")
            content_type = mimetypes.guess_type(candidate)[0] or "application/octet-stream"
            if candidate.suffix == ".mjs":
                content_type = "text/javascript"
            return self._send(200, candidate.read_bytes(), content_type)
        except (OSError, ValueError):
            return self._reject(404, "找不到资源")

    do_HEAD = do_GET

    def do_POST(self):
        if not self._host_ok():
            return self._reject(403, "此页面仅接受本机应用访问")
        path = urlsplit(self.path).path
        runtime = self.server.runtime
        if path == "/_workswarm/shutdown":
            if not self._status_authorized():
                return self._reject(401, "未授权的关闭请求")
            runtime.stop.set()
            try:
                self._json(200, {"ok": True})
            finally:
                threading.Thread(target=self.server.shutdown, daemon=True).start()
            return None
        if not self._same_origin() or runtime.stop.is_set():
            return self._reject(403, "请求来源无效或应用正在退出")
        try:
            if path == "/api/turn":
                return self._json(200, runtime.turn(self._read()))
            if path == "/api/speech":
                body = self._read()
                if not isinstance(body, dict) or set(body) != {"ticket"}:
                    raise ValueError("需要已完成对话的语音凭据")
                samples, engine = runtime.speech.consume(body["ticket"])
                try:
                    return self._send(200, samples, "audio/wav", speech_engine=engine)
                except (BrokenPipeError, ConnectionResetError):
                    return None
            if path == "/api/save":
                body = self._read()
                if not isinstance(body, dict) or set(body) != {"save"}:
                    raise ValueError("存档结构无效")
                runtime.save(body["save"])
                return self._json(200, {"saved": True})
        except (ValueError, TypeError, UnicodeError):
            return self._reject(400, "请求无效，请重试")
        except SpeechBusy:
            return self._reject(409, "另一条语音正在生成")
        except SpeechUnavailable:
            return self._reject(503, "本机普通话语音暂不可用，可继续阅读台词")
        except OSError:
            return self._reject(500, "未能写入本机存档")
        return self._reject(404, "找不到操作")


def make_server(host, port, payload=ROOT, data_dir=None, runtime=None, identity=None, status_token=""):
    if host not in {"127.0.0.1", "localhost"}:
        raise ValueError("仅支持本机游戏地址")
    server = ThreadingHTTPServer((host, port), Handler)
    server.runtime = runtime if runtime is not None else Runtime(data_dir or (payload / "data"))
    server.payload = payload
    server.identity = identity or {}
    server.status_token = status_token
    return server


def main():
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")
    context_path = os.environ.get("WORKSWARM_INSTANCE_CONTEXT")
    identity = {}
    if context_path:
        context = json.loads(Path(context_path).read_text(encoding="utf-8"))
        identity = {key: context[key] for key in ("app_id", "instance_id")}
    server = make_server(os.environ.get("WORKSWARM_APP_HOST", "127.0.0.1"),
                         int(os.environ.get("WORKSWARM_APP_PORT", "0")), identity=identity,
                         status_token=os.environ.get("WORKSWARM_STATUS_TOKEN", ""))
    LOG.info("Local app server listening on port %s", server.server_port)
    try:
        server.serve_forever()
    finally:
        server.runtime.close()
        server.server_close()


if __name__ == "__main__":
    main()
