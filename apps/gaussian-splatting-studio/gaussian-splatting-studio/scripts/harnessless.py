"""Local-only WorkSwarm App Role Sessions for reconstruction diagnostics."""

import json
import math
import os
from pathlib import Path
import re
from threading import Event, Lock
from time import monotonic, sleep
from urllib.parse import urlsplit
from uuid import uuid4


ROLE_TITLE = "高斯重建 · 重建诊断助手"
MODEL_ALIAS = "Gaussian Studio Local"
SETTINGS_DIR = ".gaussian-splatting-studio"
ID = re.compile(r"[a-zA-Z0-9_.:-]{1,128}\Z")
PHOTO = re.compile(r"photo-[0-9a-f]{12}\Z")
GAP = re.compile(r"gap-[1-9][0-9]?(?:-bearing)?\Z")
OBSERVATIONS = {
    "metric-total": "photos_total",
    "metric-registered": "photos_registered",
    "metric-points": "sparse_points",
    "metric-components": "components",
    "metric-mean-reprojection": "mean_reprojection_px",
    "pose-count": "poses",
}
ROLE_INSTRUCTIONS = (
    "你是高斯重建工作室的本机诊断助手。根据测量从候选操作里选一个最值得优先处理的问题。"
    "大范围的方位间隔通常比少量未配准照片更影响重建。"
    "只返回一个 JSON 对象，唯一字段是 action。字段值必须是候选操作中的代码。不要输出其他文字。"
)
COMMENTARY_INSTRUCTIONS = (
    "你是工作室的阶段解说助手。根据已测量事实挑选当前最有用的一个观察重点。"
    "只回复候选字母 A、B 或 C。不要输出解释，不要调用工具。"
)


class GatewayError(Exception):
    def __init__(self, code=""):
        self.code = code


class Cancelled(Exception):
    pass


class InvalidAdvice(Exception):
    pass


def _address(value, schemes, path):
    if not isinstance(value, str):
        return None
    try:
        url = urlsplit(value)
        if (url.scheme in schemes and url.hostname in {"127.0.0.1", "::1"}
                and url.port and url.path == path and not url.username and not url.password
                and not url.query and not url.fragment and value == url.geturl()):
            return value
    except ValueError:
        return None
    return None


def _valid_id(value):
    return isinstance(value, str) and ID.fullmatch(value) is not None


def _model_base(value):
    if isinstance(value, str):
        return _address(value.removesuffix("/"), {"http", "https"}, "/v1")
    return None


def _approved_model(model, name, base):
    return (isinstance(model, dict) and _valid_id(model.get("model_id"))
            and model.get("alias") == MODEL_ALIAS and model.get("model_name") == name
            and _model_base(model.get("api_base")) == _model_base(base)
            and model.get("model_provider") == "OpenAI" and not model.get("is_agentos")
            and not model.get("is_free") and not model.get("vendor_key")
            and not model.get("endpoint_profile") and not model.get("extensions"))


def _kind_for(identity):
    if PHOTO.fullmatch(identity):
        return "photo_registered"
    if GAP.fullmatch(identity):
        if identity.endswith("-bearing"):
            return "azimuth_gap_midpoint_degrees"
        return "azimuth_gap_degrees"
    return OBSERVATIONS.get(identity)


def _evidence(value):
    if not isinstance(value, dict) or set(value) != {"stage", "observations"}:
        raise ValueError
    stage, observations = value["stage"], value["observations"]
    if stage not in ("alignment", "reconstruction") or not isinstance(observations, list):
        raise ValueError
    if not 1 <= len(observations) <= 128:
        raise ValueError
    checked = {}
    for row in observations:
        if not isinstance(row, dict) or set(row) != {"id", "kind", "value"}:
            raise ValueError
        identity, kind, number = row["id"], row["kind"], row["value"]
        if (not isinstance(identity, str) or identity in checked or not kind
                or kind != _kind_for(identity) or type(number) not in {int, float}
                or not 0 <= number <= 1_000_000_000 or not math.isfinite(number)):
            raise ValueError
        if kind in {"azimuth_gap_degrees", "azimuth_gap_midpoint_degrees"} and number > 360:
            raise ValueError
        if kind == "photo_registered" and number not in (0, 1):
            raise ValueError
        checked[identity] = {"id": identity, "kind": kind, "value": number}
    return {"stage": stage, "observations": list(checked.values())}, checked


def _choices(evidence):
    choices = {}
    gap = [k for k, row in evidence.items() if row["kind"] == "azimuth_gap_degrees" and row["value"] >= 45]
    if gap:
        identity = max(gap, key=lambda key: evidence[key]["value"])
        bearing = f"{identity}-bearing"
        ids = [identity, bearing] if bearing in evidence else [identity]
        choices["capture_more"] = (ids, "已配准相机之间存在较大的方位间隔。",
                                   "能从图中标记的扇区补拍几张清晰且相互重叠的照片吗？")
    rejected = [k for k, row in evidence.items() if row["kind"] == "photo_registered" and row["value"] == 0]
    total = evidence.get("metric-total", {}).get("value", 0)
    registered = evidence.get("metric-registered", {}).get("value", 0)
    if rejected or (total > registered and "metric-registered" in evidence):
        ids = rejected[:4] or ["metric-total", "metric-registered"]
        choices["review_photos"] = (ids, "部分源照片未通过配准。",
                                    "能检查标记照片的清晰度与相邻照片的重叠区域吗？")
    checks = [k for k, row in evidence.items() if
              (row["kind"] == "components" and row["value"] > 1)
              or (row["kind"] == "mean_reprojection_px" and row["value"] > 2)]
    if checks:
        choices["recheck_alignment"] = (checks, "配准分组或重投影误差需要复核。",
                                        "能先检查相机配准分组与重投影测量再继续训练吗？")
    if not choices:
        choices["continue"] = (list(evidence)[:4], "当前检查未发现需要优先处理的配准异常。", "")
    return choices


def _advice(content, choices):
    if not isinstance(content, str) or len(content) > 4096:
        raise InvalidAdvice
    text = content.strip()
    fence = re.fullmatch(r"```(?:json)?\s*\n(.*)\n```", text, re.DOTALL)
    if fence:
        text = fence.group(1)
    try:
        value = json.loads(text)
    except (ValueError, RecursionError) as exc:
        raise InvalidAdvice from exc
    if not isinstance(value, dict) or set(value) != {"action"}:
        raise InvalidAdvice
    action = value["action"]
    if not isinstance(action, str) or action not in choices:
        raise InvalidAdvice
    cited, explanation, question = choices[action]
    return {"status": "advised", "action": action, "evidence_ids": cited,
            "explanation": explanation, "question": question}


def _question(evidence, choices):
    lines = []
    by_id = {row["id"]: row for row in evidence["observations"]}
    for action, (identities, finding, _question_text) in choices.items():
        values = "；".join(f"{by_id[identity]['kind']}={by_id[identity]['value']}" for identity in identities)
        lines.append(f"{action}：{finding} 测量：{values}")
    return (
        "从下列候选操作选一个作为当前的优先建议。\n"
        + "\n".join(lines)
        + "\n只返回一个 JSON 对象，使用 action 字段填写选中的代码。不得包含其他字段或说明。"
    )


def _open_gateway(url):
    from websockets.sync.client import connect

    return connect(url, proxy=None, open_timeout=4, close_timeout=0.3, max_size=2_000_000)


class Gateway:
    def __init__(self, socket):
        self.socket = socket

    def wait(self, predicate, deadline, cancelled=lambda: False):
        while not cancelled():
            left = deadline - monotonic()
            if left <= 0:
                raise TimeoutError
            try:
                raw = self.socket.recv(timeout=min(0.25, left))
            except TimeoutError:
                continue
            frame = json.loads(raw)
            if isinstance(frame, dict) and predicate(frame):
                return frame
        raise Cancelled

    def send(self, method, params, stream=False):
        identity = uuid4().hex
        req = {"type": "req", "id": identity, "method": method, "params": params}
        if stream:
            req["is_stream"] = True
        self.socket.send(json.dumps(req, ensure_ascii=False))
        return identity

    def request(self, method, params, deadline, cancelled=lambda: False):
        if cancelled():
            raise Cancelled
        identity = self.send(method, params)
        frame = self.wait(lambda row: row.get("type") == "res" and row.get("id") == identity, deadline, cancelled)
        if frame.get("ok") is not True or not isinstance(frame.get("payload"), dict):
            payload = frame.get("payload")
            code = frame.get("code") or (payload.get("code") if isinstance(payload, dict) else "")
            raise GatewayError(code)
        return frame["payload"]


class HarnesslessAssistant:
    """Own one ephemeral appraisal and retry app-owned cleanup after restart."""

    def __init__(self, env=None, connect=_open_gateway):
        env = os.environ if env is None else env
        self.url = _address(env.get("WORKSWARM_GATEWAY_API_URL"), {"ws", "wss"}, "/ws")
        self.project_id = env.get("WORKSWARM_APP_PROJECT_ID", "")
        self.mode = env.get("WORKSWARM_APP_WORK_MODE", "")
        project = env.get("WORKSWARM_APP_PROJECT_DIR")
        self.directory = Path(project).resolve() / SETTINGS_DIR if project else None
        self.connect = connect
        self.closed = Event()
        self.lock = Lock()
        self.health = None

    def _configured(self):
        return (self.url and _valid_id(self.project_id) and self.mode in {"work", "code"}
                and self.directory and not self.directory.is_symlink() and self.directory.parent.is_dir())

    def _file(self, name):
        path = self.directory / name
        if path.is_symlink():
            raise ValueError
        return path

    def _local_route(self):
        try:
            if not self._configured():
                return None
            with self._file("ai-route.json").open(encoding="utf-8") as file:
                spec = json.loads(file.read(2049))
            if (set(spec) == {"model_id", "model_name", "api_base"} and _valid_id(spec["model_id"])
                    and _valid_id(spec["model_name"]) and _model_base(spec["api_base"])):
                return spec
        except (OSError, ValueError, TypeError, RecursionError):
            return None
        return None

    @staticmethod
    def _unavailable(message="此项目还没有配置工作室专用的本地 WorkSwarm 模型。"):
        return {"status": "unavailable", "message": message}

    def availability(self):
        route = self._local_route()
        if not route:
            return self._unavailable()
        if self.lock.locked():
            return {"status": "running", "message": "正在核对或使用 WorkSwarm 本机助手。"}
        health = self.health
        if health and health[0] == route:
            return health[1].copy()
        return {"status": "pending", "message": "已配置专用本地模型，等待首次实际检查。"}

    def configured(self):
        return self._local_route() is not None

    @staticmethod
    def _route_matches(gateway, route, deadline, cancelled=lambda: False):
        entries = gateway.request("models.list", {}, deadline, cancelled).get("models")
        if not isinstance(entries, list):
            return False
        matches = [item for item in entries if isinstance(item, dict) and item.get("model_id") == route["model_id"]]
        if len(matches) != 1:
            return False
        return _approved_model(matches[0], route["model_name"], route["api_base"])

    def _journal(self, state):
        record = self._file("role-session.json")
        temp = self._file(f"role-session-{uuid4().hex}.tmp")
        self.directory.mkdir(mode=0o700, exist_ok=True)
        try:
            with temp.open("x", encoding="utf-8") as file:
                json.dump(state, file)
            temp.replace(record)
        finally:
            temp.unlink(missing_ok=True)

    def _pending(self):
        try:
            with self._file("role-session.json").open(encoding="utf-8") as file:
                record = json.loads(file.read(4097))
        except FileNotFoundError:
            return None
        if (not isinstance(record, dict) or record.get("project_id") != self.project_id
                or record.get("work_mode") != self.mode or not _valid_id(record.get("create_token"))):
            raise ValueError
        return record

    def _bind(self, gateway, record, deadline, cancelled=lambda: False):
        commentary = record.get("purpose") == "commentary"
        result = gateway.request("session.create", {
            "create_token": record["create_token"], "execution_profile": "app_role", "mode": "agent",
            "project_id": self.project_id, "work_mode": self.mode, "persist_session": False,
            "title": ROLE_TITLE, "role_instructions": COMMENTARY_INSTRUCTIONS if commentary else ROLE_INSTRUCTIONS,
        }, deadline, cancelled)
        if (result.get("execution_profile") != "app_role" or not _valid_id(result.get("session_id"))
                or not _valid_id(result.get("mode"))):
            raise GatewayError
        record.update(session_id=result["session_id"], mode=result["mode"])
        self._journal(record)
        return record

    def _session_meta(self, gateway, session, deadline):
        while True:
            try:
                metadata = gateway.request("session.get_metadata", {"session_id": session}, deadline)
                break
            except GatewayError as exc:
                if exc.code in {"NOT_FOUND", "SESSION_NOT_FOUND"}:
                    return None
                if exc.code != "OPERATION_IN_PROGRESS" or monotonic() >= deadline:
                    raise
                sleep(0.15)
        if metadata.get("project_id") != self.project_id or metadata.get("execution_profile") != "app_role":
            raise GatewayError
        return metadata

    def _cleanup(self, gateway, deadline):
        record = self._pending()
        if record is None:
            return
        if not _valid_id(record.get("session_id")) or not _valid_id(record.get("mode")):
            record = self._bind(gateway, record, deadline)
        session = record["session_id"]
        metadata = self._session_meta(gateway, session, deadline)
        if metadata is not None and metadata.get("is_processing") is True:
            gateway.request("chat.interrupt", {
                "session_id": session, "mode": record["mode"], "work_mode": self.mode, "intent": "cancel",
            }, deadline)
            while metadata is not None and metadata.get("is_processing") is True:
                if monotonic() >= deadline:
                    raise TimeoutError
                sleep(0.15)
                metadata = self._session_meta(gateway, session, deadline)
        if metadata is not None:
            gateway.request("session.delete", {"session_ids": [session]}, deadline)
            while self._session_meta(gateway, session, deadline) is not None:
                if monotonic() >= deadline:
                    raise TimeoutError
                sleep(0.15)
        self._file("role-session.json").unlink(missing_ok=True)

    def get_advice(self, value, cancel):
        try:
            evidence, by_id = _evidence(value)
        except (ValueError, TypeError, OverflowError):
            return {"status": "error", "message": "当前重建测量数据格式无效。"}
        choices = _choices(by_id)
        return self._check(_question(evidence, choices), lambda text: _advice(text, choices), cancel)

    def get_commentary(self, check, cancel):
        def validate(content):
            focus = check.pick(content)
            if focus is None:
                raise InvalidAdvice
            return {"status": "commented", "focus": focus}

        return self._check(check.prompt(), validate, cancel, purpose="commentary", timeout=20)

    def _check(self, prompt, validate, cancel, purpose="advice", timeout=75):
        route = self._local_route()
        if route is None:
            return self._unavailable()
        if not self.lock.acquire(blocking=False):
            return {"status": "busy", "message": "已有一次重建检查在进行中。"}
        try:
            result = self._run(route, prompt, validate, purpose, timeout, cancel)
            status = result.get("status")
            if status in {"advised", "commented"}:
                self.health = (route, {"status": "healthy", "message": "最近一次 WorkSwarm 本机助手结果已验证。"})
            elif status in {"error", "unavailable"}:
                self.health = (route, {"status": "failed" if status == "error" else status,
                                       "message": result["message"]})
            return result
        finally:
            self.lock.release()

    def _run(self, route, prompt, validate, purpose, timeout, cancel):
        def cancelled():
            return cancel.is_set() or self.closed.is_set()

        try:
            if cancelled():
                raise Cancelled
            with self.connect(self.url) as socket:
                gateway = Gateway(socket)
                gateway.wait(lambda frame: frame.get("event") == "connection.ack", monotonic() + 4, cancelled)
                try:
                    self._cleanup(gateway, monotonic() + 5)
                    if not self._route_matches(gateway, route, monotonic() + 4, cancelled):
                        return self._unavailable("WorkSwarm 的模型配置与本项目指定的本地路由不一致。")
                    record = {"project_id": self.project_id, "work_mode": self.mode,
                              "create_token": uuid4().hex, "purpose": purpose}
                    if cancelled():
                        raise Cancelled
                    self._journal(record)
                    self._bind(gateway, record, monotonic() + 5, cancelled)
                    if cancelled():
                        raise Cancelled
                    return self._complete(gateway, record, route, prompt, validate, timeout, cancelled)
                finally:
                    try:
                        self._cleanup(gateway, monotonic() + 4)
                    except (GatewayError, OSError, ValueError, TimeoutError, Cancelled):
                        pass  # Retain the app-owned binding for retry on close or the next request.
        except Cancelled:
            return {"status": "cancelled", "message": "已取消本次重建检查。"}
        except InvalidAdvice:
            return {"status": "error", "message": "助手返回的建议无法由当前测量结果验证。"}
        except TimeoutError:
            return {"status": "error", "message": "本地重建助手等待超时。请确认模型正在运行。"}
        except (GatewayError, OSError, ValueError, ImportError):
            return self._unavailable("本地 WorkSwarm 重建助手暂不可用。请检查模型和项目连接。")

    def _complete(self, gateway, record, route, prompt, validate, timeout, cancelled):
        sent_at = monotonic()
        request_id = gateway.send("chat.send", {
            "session_id": record["session_id"], "mode": record["mode"], "work_mode": self.mode,
            "model_selection": {"type": "model", "id": route["model_id"]},
            "query": prompt,
        }, stream=True)

        def matches(frame):
            if frame.get("type") == "res" and frame.get("id") == request_id:
                return frame.get("ok") is not True
            payload = frame.get("payload")
            return (frame.get("event") in {"chat.final", "chat.error"} and isinstance(payload, dict)
                    and payload.get("session_id") == record["session_id"] and payload.get("request_id") == request_id)

        final = gateway.wait(matches, monotonic() + timeout, cancelled)
        if final.get("event") != "chat.final":
            raise GatewayError
        if cancelled():
            raise Cancelled
        validated = validate(final["payload"].get("content"))
        validated["roleMs"] = round(max(0, monotonic() - sent_at) * 1000)
        return validated

    def close(self):
        self.closed.set()
        if not self._configured() or not self.lock.acquire(timeout=1):
            return
        try:
            if self._pending() is not None:
                with self.connect(self.url) as socket:
                    gateway = Gateway(socket)
                    gateway.wait(lambda frame: frame.get("event") == "connection.ack", monotonic() + 2)
                    self._cleanup(gateway, monotonic() + 3)
        except (GatewayError, OSError, ValueError, ImportError, TimeoutError):
            pass  # The next app launch can retry this isolated session record.
        finally:
            self.lock.release()


_assistant = HarnesslessAssistant()
get_advice = _assistant.get_advice
get_commentary = _assistant.get_commentary
availability = _assistant.availability
configured = _assistant.configured
close = _assistant.close
