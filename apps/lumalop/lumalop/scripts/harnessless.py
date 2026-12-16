"""One measured portrait-edit decision through WorkSwarm's project-bound App role."""

import hashlib
import json
import math
import os
import re
import sys
import tempfile
import threading
import time
import uuid
from collections import OrderedDict
from pathlib import Path
from urllib.parse import urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parent / "vendor"))
import websocket


class AssistError(Exception):
    def __init__(self, message, status=503, code=""):
        super().__init__(message)
        self.status = status
        self.code = code


ID = re.compile(r"^[A-Za-z0-9_:.\-]{1,128}$")
PARAMS = set(
    "exposure brightness contrast highlights shadows temperature tint saturation vibrance clarity sharpness softness grain glow vignette skinSmooth skinTone toneEven spotFade underEye faceFill featureDetail hairDetail lip makeupTexture makeupShade blush eye reshape curve hue styleIntensity backgroundTemp sideLight gradeProtect".split()
)
ROLE = "你是绒光修图的摄影搭档。你只看到了本机测量、创作者目标和可预览编辑方案。根据这些证据、来源与保护要求，选出最贴合目标的一项。禁止猜测长相或评价美丑。只输出所选方案的单个大写英文字母。"


def text_value(value, limit):
    if (
        not isinstance(value, str)
        or len(value) > limit
        or any(ord(c) < 32 and c not in "\t\n" for c in value)
    ):
        raise AssistError("编辑上下文文本无效。", 400)
    return value


def identifier(value):
    if not isinstance(value, str) or not ID.fullmatch(value):
        raise AssistError("编辑上下文标识无效。", 400)
    return value


def valid_number(value):
    return type(value) in (int, float) and math.isfinite(value)


def respects_intent(intent, edits, baseline, locks, explicit=False):
    """Exclude proposals that contradict explicit locks or directional words."""
    signal = intent.casefold()
    changed = {
        k: v - baseline.get(k, 100 if k == "styleIntensity" else 0)
        for k, v in edits.items()
    }
    if any(abs(changed.get(k, 0)) > 1e-6 for k in locks):
        return False
    same = (
        (
            ("reshape",),
            r"不(?:要)?(?:动|改|变).{0,4}(?:脸|五官)|保留.{0,4}(?:脸型|五官)|keep.{0,12}(?:face shape|facial features)",
        ),
        (
            ("lip", "makeupShade", "makeupTexture"),
            r"不(?:要)?(?:动|改|变).{0,4}(?:唇|口红)|保留.{0,4}(?:唇色|口红)|keep.{0,10}lip",
        ),
    )
    for keys, pattern in same:
        if re.search(pattern, signal) and any(
            abs(changed.get(k, 0)) > 1e-6 for k in keys
        ):
            return False
    if (
        re.search(
            r"(?:保留|保持).{0,6}(?:肌理|质感|纹理|毛孔)|keep.{0,18}texture", signal
        )
        and any(changed.get(k, 0) > 0 for k in ("skinSmooth", "toneEven", "spotFade"))
    ):
        return False
    for keys, less, more in (
        (
            ("temperature", "backgroundTemp", "skinTone"),
            r"冷色|更冷|稍冷|偏冷|凉一|清冷|cooler|cool tones",
            r"暖色|偏暖|稍暖|更暖|暖一|warmer|warm tones",
        ),
        (
            ("exposure", "brightness"),
            r"调暗|压暗|暗一|更暗|darker|darken",
            r"提亮|更亮|亮一|brighter|brighten",
        ),
    ):
        # Ignore negated demands per clause, so “保留肤色，背景偏冷” still has
        # a positive color objective. A direct request must move its stated axis.
        want = set()
        forbidden = set()
        for pattern, direction in ((less, -1), (more, 1)):
            for hit in re.finditer(pattern, signal):
                prefix = re.split(r"[，。；！、,;.!]|并且|同时", signal[: hit.start()])[-1]
                if re.search(r"保留|保持|保护|不动|不变|不要改|别动|\bkeep\b|\bpreserve\b|\bprotect\b", prefix):
                    continue
                negative = re.search(
                    r"(?:不想|不要|别|don't|avoid)\s*(?:显得|变得|变|太|too)?\s*$",
                    prefix,
                )
                (forbidden if negative else want).add(direction)
        shift = [changed.get(k, 0) for k in keys]
        if any(any(x * d > 1e-6 for x in shift) for d in forbidden):
            return False
        if len(want) == 1:
            sign = next(iter(want))
            if any(x * sign < -1e-6 for x in shift):
                return False
            if explicit and not any(x * sign > 1e-6 for x in shift):
                return False
    return True


def checked(body):
    if not isinstance(body, dict):
        raise AssistError("缺少编辑上下文。", 400)
    doc = identifier(body.get("documentId"))
    rev = body.get("revision")
    if type(rev) is not int or rev < 0 or rev > 2**53 - 1:
        raise AssistError("编辑版本无效。", 400)
    event = text_value(body.get("event"), 60)
    intent = text_value(body.get("intent", ""), 900)
    turn_id = identifier(body["turnId"]) if "turnId" in body else ""
    question = body.get("question", False)
    turns, trail = body.get("history", []), body.get("editTrail", [])
    if type(question) is not bool or not isinstance(turns, list) or len(turns) > 8 or not isinstance(trail, list) or len(trail) > 4:
        raise AssistError("对话或编辑记录无效。", 400)
    history = []
    for turn in turns:
        if not isinstance(turn, dict) or turn.get("role") not in ("user", "assistant"):
            raise AssistError("对话记录的来源无效。", 400)
        status = turn.get("status", "")
        past = turn.get("edits", {})
        if status not in ("", "preview", "available", "accepted", "adjusted", "rejected", "failed", "cancelled", "interrupted") or not isinstance(past, dict) or len(past) > len(PARAMS):
            raise AssistError("对话记录的状态无效。", 400)
        if any(k not in PARAMS or not valid_number(v) or abs(v) > 100 for k, v in past.items()):
            raise AssistError("对话记录中的调节数值无效。", 400)
        framing = turn.get("framing", "")
        if framing not in ("", "original", "square", "portrait", "vertical", "wide"):
            raise AssistError("对话记录中的画幅无效。", 400)
        history.append({"role": turn["role"], "text": text_value(turn.get("text"), 240), "status": status, "edits": past, "framing": framing})
    edit_trail = [text_value(label, 100) for label in trail]
    current = body.get("currentParams", {})
    locks = body.get("lockedParams", [])
    if (
        not isinstance(current, dict)
        or len(current) > 100
        or not isinstance(locks, list)
        or len(locks) > len(PARAMS)
        or any(not isinstance(k, str) or k not in PARAMS for k in locks)
    ):
        raise AssistError("当前编辑参数无效。", 400)
    current = {k: v for k, v in current.items() if k in PARAMS}
    if any(not valid_number(v) or abs(v) > 100 for v in current.values()):
        raise AssistError("当前编辑参数超出范围。", 400)
    facts, options = body.get("evidence"), body.get("candidates")
    if (
        not isinstance(facts, list)
        or not 1 <= len(facts) <= 80
        or not isinstance(options, list)
        or not 1 <= len(options) <= 12
    ):
        raise AssistError("缺少实测数据或可预览的方案。", 400)
    facts_by_id = {}
    for fact in facts:
        if not isinstance(fact, dict):
            raise AssistError("测量项无效。", 400)
        key = identifier(fact.get("id"))
        val = fact.get("value")
        if key in facts_by_id or not (
            valid_number(val)
            or type(val) is bool
            or isinstance(val, str)
            and len(val) <= 160
        ):
            raise AssistError("测量值无效。", 400)
        facts_by_id[key] = {
            "id": key,
            "label": text_value(fact.get("label", key), 100),
            "value": val,
            "unit": text_value(fact.get("unit", ""), 24),
        }
    seen = set()
    alternatives = []
    for option in options:
        if not isinstance(option, dict):
            raise AssistError("候选方案无效。", 400)
        key = identifier(option.get("id"))
        edits = option.get("edits")
        refs = option.get("evidence")
        if (
            key in seen
            or not isinstance(edits, dict)
            or any(
                k not in PARAMS or not valid_number(v) or abs(v) > 100
                for k, v in edits.items()
            )
        ):
            raise AssistError("候选参数无效。", 400)
        if (
            not isinstance(refs, list)
            or not 1 <= len(refs) <= 30
            or any(not isinstance(k, str) or k not in facts_by_id for k in refs)
        ):
            raise AssistError("候选依据与测量记录不匹配。", 400)
        focus = option.get("reviewRegions", [])
        if not isinstance(focus, list) or len(focus) > 6 or any(
            not isinstance(k, str) or not k.startswith("proof_") or k not in refs for k in focus
        ):
            raise AssistError("复核取样区域与本轮实测不一致。", 400)
        seen.add(key)
        framing = option.get("framing", "")
        if framing not in ("", "original", "square", "portrait", "vertical", "wide"):
            raise AssistError("候选画幅无效。", 400)
        # A question about an overly cool photograph is not a request to cool it.
        if not respects_intent("" if question else intent, edits, current, locks, explicit=event == "ask" and not question):
            continue
        alternatives.append(
            {
                "id": key,
                "label": text_value(option.get("label"), 130),
                "reason": text_value(option.get("reason", ""), 360),
                "region": text_value(option.get("region", "全图"), 80),
                "edits": edits,
                "framing": framing,
                "evidence": list(dict.fromkeys(refs)),
                "reviewRegions": list(dict.fromkeys(focus)),
            }
        )
    if not alternatives:
        raise AssistError("可选效果与当前保护要求冲突，请调整目标后重试。", 422)
    return {
        "documentId": doc,
        "turnId": turn_id,
        "history": history,
        "editTrail": edit_trail,
        "question": question,
        "revision": rev,
        "event": event,
        "intent": intent,
        "savedIntent": text_value(body.get("savedIntent", ""), 900),
        "currentParams": current,
        "lockedParams": sorted(set(locks)),
        "evidence": list(facts_by_id.values()),
        "candidates": alternatives,
    }


def loopback(url, schemes, path):
    try:
        p = urlsplit(url)
        return (
            p.scheme in schemes
            and p.hostname in ("127.0.0.1", "::1", "localhost")
            and bool(p.port)
            and p.path.rstrip("/") == path
            and not any((p.username, p.password, p.query, p.fragment))
        )
    except (ValueError, TypeError, AttributeError):
        return False


class Gateway:
    def __init__(self, url):
        if not loopback(url, ("ws", "wss"), "/ws"):
            raise AssistError("本项目未提供本机 WorkSwarm WebChannel。")
        self.sock = websocket.create_connection(
            url,
            timeout=4,
            suppress_origin=True,
            http_no_proxy=["localhost", "127.0.0.1", "::1"],
            redirect_limit=0,
        )
        try:
            self.wait(
                lambda f: f.get("event") == "connection.ack", time.monotonic() + 4
            )
        except Exception:
            self.close()
            raise

    def close(self):
        self.sock.close(timeout=0.3)

    def send(self, method, args, stream=False):
        key = uuid.uuid4().hex
        message = {"type": "req", "id": key, "method": method, "params": args}
        if stream:
            message["is_stream"] = True
        self.sock.send(json.dumps(message, ensure_ascii=False))
        return key

    def wait(self, match, deadline, cancel=None):
        while time.monotonic() < deadline:
            if cancel and cancel.is_set():
                raise AssistError("已取消过期建议。", 409)
            self.sock.settimeout(max(0.01, min(0.4, deadline - time.monotonic())))
            try:
                raw = self.sock.recv()
            except websocket.WebSocketTimeoutException:
                continue
            if not raw:
                raise AssistError("WorkSwarm 本地连接已关闭。")
            frame = json.loads(raw)
            if isinstance(frame, dict) and match(frame):
                return frame
        raise AssistError("本地助手等待超时。", 504)

    def rpc(self, method, args, timeout=6):
        key = self.send(method, args)
        f = self.wait(
            lambda x: x.get("type") == "res" and x.get("id") == key,
            time.monotonic() + timeout,
        )
        if not f.get("ok"):
            code = f.get("code") or (f.get("payload") or {}).get("code") or ""
            raise AssistError("WorkSwarm 未能完成本地请求。", 503, code)
        return f.get("payload") or {}


def compatible(row):
    return (
        isinstance(row, dict)
        and ID.fullmatch(str(row.get("model_id", "")))
        and row.get("model_provider") == "OpenAI"
        and loopback(row.get("api_base"), ("http", "https"), "/v1")
        and not any(
            row.get(k)
            for k in (
                "is_agentos",
                "is_free",
                "vendor_key",
                "endpoint_profile",
                "extensions",
            )
        )
    )


def atomic(path, value):
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    with tempfile.NamedTemporaryFile(
        mode="w", dir=path.parent, delete=False, encoding="utf-8"
    ) as f:
        json.dump(value, f, ensure_ascii=False)
        f.flush()
        os.fsync(f.fileno())
        tmp = Path(f.name)
    tmp.replace(path)


class PortraitRole:
    def __init__(self, env=os.environ):
        self.url = env.get("WORKSWARM_GATEWAY_API_URL", "")
        self.project = env.get("WORKSWARM_APP_PROJECT_ID", "")
        self.mode = env.get("WORKSWARM_APP_WORK_MODE", "")
        key = hashlib.sha256(self.project.encode()).hexdigest()[:24]
        self.directory = Path(
            env.get(
                "LUMALOP_STATE_DIR", str(Path.home() / ".lumalop" / "workswarm" / key)
            )
        )
        self.guard = threading.RLock()
        self.serial = threading.Lock()
        self.active = None
        self.closed = False
        self.cache = OrderedDict()

    def _gateway(self):
        if not ID.fullmatch(self.project) or self.mode not in ("work", "code"):
            raise AssistError("请在 WorkSwarm 的专用项目中启动绒光修图。")
        return Gateway(self.url)

    def _models(self, gateway):
        return [
            r for r in gateway.rpc("models.list", {}).get("models", []) if compatible(r)
        ]

    def routes(self):
        g = self._gateway()
        try:
            return [
                {"id": r["model_id"], "label": r.get("alias") or r.get("model_name")}
                for r in self._models(g)
            ]
        finally:
            g.close()

    def _route(self, model_rows):
        path = self.directory / "local-model.json"
        if path.is_file():
            saved = json.loads(path.read_text())
            rows = [
                r
                for r in model_rows
                if all(
                    r.get(k) == saved.get(k)
                    for k in ("model_id", "model_name", "api_base")
                )
            ]
        else:
            rows = [
                r
                for r in model_rows
                if r.get("alias") == "LumaLop Local"
                and r.get("model_name") == "lumalop-local"
            ]
        if len(rows) != 1:
            raise AssistError("请在助手设置中选择已配置且授权的本机模型。")
        return rows[0]

    def select(self, model_id):
        g = self._gateway()
        try:
            rows = [r for r in self._models(g) if r["model_id"] == identifier(model_id)]
            if len(rows) != 1:
                raise AssistError("此模型不符合仅限本机的要求。", 400)
            atomic(
                self.directory / "local-model.json",
                {k: rows[0].get(k) for k in ("model_id", "model_name", "api_base")},
            )
            return {"selected": rows[0]["model_id"]}
        finally:
            g.close()

    def _bind(self, g, r):
        result = g.rpc(
            "session.create",
            {
                "create_token": r["token"],
                "project_id": self.project,
                "work_mode": self.mode,
                "persist_session": False,
                "execution_profile": "app_role",
                "mode": "agent",
                "title": "绒光修图 · 修图搭档",
                "role_instructions": ROLE,
            },
        )
        if (
            result.get("execution_profile") != "app_role"
            or not ID.fullmatch(str(result.get("session_id", "")))
            or not result.get("mode")
        ):
            raise AssistError("当前宿主未确认轻量角色会话。")
        r.update(session=result["session_id"], mode=result["mode"])
        atomic(self.directory / "role.json", r)
        return r

    def _recover(self, g):
        path = self.directory / "role.json"
        if not path.exists():
            return
        r = json.loads(path.read_text())
        if r.get("project") != self.project or not ID.fullmatch(
            str(r.get("token", ""))
        ):
            raise AssistError("会话恢复记录无效。")
        if not r.get("session"):
            self._bind(g, r)
        sid = r["session"]
        end = time.monotonic() + 5

        def metadata():
            while True:
                try:
                    m = g.rpc("session.get_metadata", {"session_id": sid}, 2)
                    break
                except AssistError as exc:
                    if exc.code in ("NOT_FOUND", "SESSION_NOT_FOUND"):
                        return None
                    if exc.code != "OPERATION_IN_PROGRESS" or time.monotonic() >= end:
                        raise
                    time.sleep(0.12)
            if (
                m.get("execution_profile") != "app_role"
                or m.get("project_id") != self.project
            ):
                raise AssistError("会话与本项目不匹配。")
            return m

        m = metadata()
        if m and m.get("is_processing"):
            g.rpc(
                "chat.interrupt",
                {
                    "session_id": sid,
                    "mode": r["mode"],
                    "work_mode": self.mode,
                    "intent": "cancel",
                },
                2,
            )
            while time.monotonic() < end:
                m = metadata()
                if not m or not m.get("is_processing"):
                    break
                time.sleep(0.1)
        if m:
            g.rpc("session.delete", {"session_ids": [sid]}, 3)
            while time.monotonic() < end:
                if metadata() is None:
                    break
                time.sleep(0.12)
            else:
                raise AssistError("本次会话尚未完成清理。")
        path.unlink(missing_ok=True)

    @staticmethod
    def prompt(req, *, concise=False):
        labels = {chr(65 + i): v for i, v in enumerate(req["candidates"])}
        facts = {f["id"]: f for f in req["evidence"]}
        options = []
        used = dict.fromkeys(k for v in labels.values() for k in v["evidence"])
        facts_used = "；".join(f"{facts[k]['label']}={facts[k]['value']}{facts[k]['unit']}" for k in used)
        for letter, v in labels.items():
            framing = f"（画幅 {v['framing']}）" if v.get("framing") else ""
            options.append(f"{letter}. {v['label']}{framing} — {v['reason']}")
        past = []
        states = {"accepted":"已采用", "adjusted":"已调强度", "preview":"预览", "rejected":"已略过",
                  "interrupted":"已切版本", "available":"候选", "failed":"未执行", "cancelled":"已取消"}
        for turn in req.get("history", []):
            who = "创作者" if turn["role"] == "user" else "搭档"
            state = states.get(turn["status"], "")
            params = " ".join(f"{k}={v}" for k,v in turn["edits"].items())
            past.append(f"{who} {state} {turn['text']} {params} {turn['framing']}".strip())
        prompt = []
        if past:
            prompt.append("同一张原片之前的对话（仅作为背景）：" + "\n".join(past))
        if req.get("editTrail"):
            prompt.append("最近编辑：" + " → ".join(req["editTrail"]))
        if req.get("lockedParams"):
            prompt.append("受保护参数：" + "、".join(req["lockedParams"]))
        if req.get("savedIntent") and req["savedIntent"] != req["intent"]:
            prompt.append("项目中保存的创作意图：" + req["savedIntent"])
        prompt.extend([
            "现在的问题或目标：" + (req["intent"] or req["event"]),
            "本轮可用实测：" + facts_used,
            "请选择最能回答当前问题的可预览调整。" if req.get("question") else "请选择最贴合当前目标的可预览调整。",
            *options,
            "有效答案只有 " + "、".join(labels) + "。只回答一个字母。",
        ])
        if concise:
            prompt.append("上次回答未能对应到此处选项。请仅返回一个有效字母。")
        return "\n".join(prompt), labels

    @staticmethod
    def selected_option(content, options):
        # Small local models sometimes echo the supplied label instead of its letter.
        # Accept only a single unambiguous choice from this exact request.
        answer = content.strip().strip("*`").strip()
        match = re.fullmatch(
            r'(?:(?:答案|选项|选择|Answer)\s*[:：]?\s*)?["“（(]?([A-L])[)）”"。.!]?\s*',
            answer,
            flags=re.I,
        )
        if match and match.group(1).upper() in options:
            return options[match.group(1).upper()]
        exact = [v for letter, v in options.items() if answer in (
            v["label"], v["id"], f"{letter} {v['label']}", f"{letter}. {v['label']}"
        )]
        return exact[0] if len(exact) == 1 else None

    def _decision(self, g, journal, model, cancel, deadline, query, options, repair_query):
        sid = journal["session"]
        for attempt in (1, 2):
            if cancel.is_set():
                raise AssistError("已取消过期建议。", 409)
            q = g.send(
                "chat.send",
                {
                    "session_id": sid,
                    "mode": journal["mode"],
                    "work_mode": self.mode,
                    "model_selection": {"type": "model", "id": model["model_id"]},
                    "query": query,
                },
                stream=True,
            )

            def finished(f):
                if f.get("type") == "res" and f.get("id") == q:
                    return not f.get("ok")
                p = f.get("payload")
                return (
                    isinstance(p, dict)
                    and f.get("event") in ("chat.final", "chat.error")
                    and p.get("session_id") == sid
                    and p.get("request_id") == q
                )

            frame = g.wait(finished, deadline, cancel)
            if frame.get("event") != "chat.final":
                raise AssistError("本机角色未返回最终建议。")
            content = frame["payload"].get("content")
            content = content.strip() if isinstance(content, str) else ""
            v = self.selected_option(content, options)
            if v is not None:
                break
            query = repair_query
        else:
            raise AssistError("本机角色返回的选项无法验证，请重试。", 422)
        return v, q, content, attempt

    def _run(self, req, cancel):
        g = self._gateway()
        try:
            self._recover(g)
            model = self._route(self._models(g))
            if cancel.is_set():
                raise AssistError("已取消过期建议。", 409)
            journal = {"token": uuid.uuid4().hex, "project": self.project}
            atomic(self.directory / "role.json", journal)
            self._bind(g, journal)
            query, options = self.prompt(req)
            sid = journal["session"]
            deadline = time.monotonic() + 60
            repair, _ = self.prompt(req, concise=True)
            v, q, content, attempt = self._decision(g, journal, model, cancel, deadline, query, options, repair)
            focus = None
            facts = [f for f in req["evidence"] if f["id"] in v["reviewRegions"]]
            if facts:
                regions = {chr(65+i): {"id": f["id"], "label": f["label"]} for i, f in enumerate(facts[:6])}
                lines = ["刚才选择的编辑方向是「"+v["label"]+"」。现在单独复核实测结果。",
                         "保存的创作意图："+(req.get("savedIntent") or req["intent"]),
                         "当前请求："+req["intent"], "在下列同画幅对照中，选择最值得创作者放大检查的一处。"]
                for letter, fact in zip(regions, facts):
                    lines.append(f"{letter}. {fact['label']}：{fact['value']}")
                lines.append("只回答一个有效字母。")
                review = "\n".join(lines)
                target, q2, answer, _ = self._decision(g, journal, model, cancel, time.monotonic()+35,
                                                       review, regions, review+"\n请只回复选区的字母。")
                focus = {"evidenceId":target["id"], "requestId":q2, "answer":answer}
            return {
                "revision": req["revision"],
                "turnId": req["turnId"],
                "historyCount": len(req["history"]),
                "framing": v["framing"],
                "choice": v["id"],
                "explanation": v["reason"] or v["label"],
                "evidence": v["evidence"],
                "region": v["region"],
                "edits": v["edits"],
                "sessionId": sid,
                "requestId": q,
                "modelId": model["model_id"],
                "roleAnswer": content,
                **({"reviewFocus": focus} if focus else {}),
                "attempts": attempt,
            }
        finally:
            try:
                self._recover(g)
            except (OSError, ValueError, AssistError, websocket.WebSocketException):
                pass  # Journal remains for restart recovery.
            g.close()

    def advise(self, body):
        req = checked(body)
        key = hashlib.sha256(
            json.dumps(req, sort_keys=True, ensure_ascii=False).encode()
        ).hexdigest()
        with self.guard:
            if self.closed:
                raise AssistError("应用正在关闭。")
            if key in self.cache:
                return self.cache[key]
            if self.active:
                raise AssistError("上一条建议仍在处理中。", 429)
            event = threading.Event()
            self.active = (req["documentId"], req["revision"], event, req["turnId"])
        try:
            with self.serial:
                answer = self._run(req, event)
            with self.guard:
                if event.is_set():
                    raise AssistError("已取消过期建议。", 409)
                self.cache[key] = answer
                if len(self.cache) > 24:
                    self.cache.popitem(last=False)
            return answer
        finally:
            with self.guard:
                self.active = None

    def cancel(self, doc, revision, turn_id=None):
        with self.guard:
            if self.active and self.active[:2] == (doc, revision) and self.active[3] == (turn_id or ""):
                self.active[2].set()
                return True
            return False

    def close(self):
        with self.guard:
            self.closed = True
            if self.active:
                self.active[2].set()
        if self.serial.acquire(timeout=4):
            try:
                if (self.directory / "role.json").exists():
                    g = self._gateway()
                    try:
                        self._recover(g)
                    finally:
                        g.close()
            finally:
                self.serial.release()
