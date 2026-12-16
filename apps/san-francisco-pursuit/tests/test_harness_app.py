import asyncio
import json
import sys
import tempfile
import threading
import unittest
from http.client import HTTPConnection
from pathlib import Path


APP = Path(__file__).resolve().parents[1] / "san-francisco-pursuit"
sys.path.insert(0, str(APP / "scripts"))

from app_server import Runtime, make_server, response_fields, validate_context
from harness import HarnessUnavailable, WorkSwarm


def context(kind="npc", enabled=True, request_id="npc-1"):
    result = {
        "kind": kind, "requestId": request_id, "revision": 2, "district": "fort",
        "wanted": 4, "phase": "search", "vehicle": "helicopter", "recent": ["港湾警报"],
        "choices": [{"id": "local", "effect": "保持当前标记"}, {"id": "new:marker", "effect": "设置新标记"}],
        "enabled": enabled,
    }
    if kind == "npc":
        result["npc"] = {"id": "10", "role": "military", "name": "要塞守卫", "state": "alert"}
    return result


def director_context(enabled=True, request_id="director-1"):
    return {
        **context("director", enabled, request_id),
        "wanted": 0,
        "events": [{"type": "welcome", "detail": "打开街区电台。"},
                   {"type": "district", "detail": "进入北滩与电报山。"}],
        "choices": [{"id": "director:supply", "effect": "标记补给点。"},
                    {"id": "director:observe", "effect": "继续观察。"}],
    }


class FakeSocket:
    def __init__(self):
        self.requests = []
        self.queue = [{"type": "event", "event": "connection.ack"}]
        self.deleted = set()
        self.selections = {}
        self.ignore_selection = False
        self.route_id = None
        self.finals = []

    async def __aenter__(self):
        self.queue = [{"type": "event", "event": "connection.ack"}]
        return self

    async def __aexit__(self, *_exc):
        return False

    async def recv(self):
        return json.dumps(self.queue.pop(0))

    async def send(self, request):
        item = json.loads(request)
        self.requests.append(item)
        method = item["method"]
        param = item["params"]
        reply = {"type": "res", "id": item["id"], "ok": True, "payload": {}}
        if method == "session.create":
            self.session = f"role-{len(self.requests)}"
            reply["payload"] = {"execution_profile": "app_role", "mode": "agent.code.normal", "session_id": self.session}
        elif method == "session.delete":
            self.deleted.update(param["session_ids"])
        elif method == "session.selection.set":
            if not self.ignore_selection:
                self.selections[param["session_id"]] = param["model_selection"]
        elif method == "session.get_metadata" and param["session_id"] in self.deleted:
            reply.update(ok=False, code="NOT_FOUND", error="session was permanently deleted")
        elif method == "session.get_metadata":
            selected = self.selections.get(param["session_id"])
            reply["payload"] = {"is_processing": False, "model_selection": {**selected, "route_id": self.route_id} if selected else None}
        self.queue.append(reply)
        if method == "chat.send":
            payload = {"request_id": item["id"], "session_id": param["session_id"]}
            final = {"type": "event", "event": "chat.final"}
            self.queue.append({**final, "payload": {**payload, "request_id": "wrong", "content": "伪造"}})
            content = self.finals.pop(0) if self.finals else '{"choiceId":"new:marker","dialogue":"我在市场留了新记号。"}'
            self.queue.append({**final, "payload": {**payload, "content": content}})


class HarnessTests(unittest.TestCase):
    def test_bad_envelopes_and_dialogue(self):
        for patch in ({"wanted": True}, {"wanted": 8}, {"requestId": "非法"}, {"enabled": 1}, {"secret": "not allowed"}):
            with self.subTest(patch=patch), self.assertRaises(ValueError):
                validate_context({**context(), **patch})
        good, _ = validate_context(context())
        self.assertEqual(response_fields("B｜我给你标记一个新地点。", good)[0], "new:marker")
        self.assertEqual(response_fields("B：我给你标记一个新地点。", good)[0], "new:marker")
        for invalid in ('{"choiceId":"invented","dialogue":"中文"}', '{"choiceId":"local","dialogue":"<script>"}',
                        '{"choiceId":"local","dialogue":"English"}', '{"choiceId":"local","dialogue":"中文","extra":true}',
                        "C|无效选项。", "A|中文\nB|重复输出。", "A\n|中文。"):
            with self.subTest(reply=invalid), self.assertRaises(ValueError):
                response_fields(invalid, good)

    def test_typed_npc_is_a_bounded_actor_message(self):
        body = {**context(), "intent": "free", "message": "  可以介绍一下装备吗？  "}
        body["npc"].update(role="contact", personality="shopkeeper")
        good, enabled = validate_context(body)
        self.assertTrue(enabled)
        self.assertEqual(good["message"], "可以介绍一下装备吗？")
        self.assertEqual(good["npc"]["personality"], "shopkeeper")
        for value in (None, "  ", "字" * 181, "一\n二", "一\u2028二", "看这个 https://local.invalid", "动作\u2067", "\ud800"):
            with self.subTest(value=value), self.assertRaises(ValueError):
                validate_context({**body, "message": value})
        for patch in ({"intent": "help"}, {"kind": "dispatch"}, {"npc": {**body["npc"], "role": "officer"}},
                      {"npc": {**body["npc"], "personality": "unrecognized"}}):
            with self.subTest(patch=patch), self.assertRaises(ValueError):
                validate_context({**body, **patch})

    def test_director_rejects_unknown_events_actions_and_mixed_roles(self):
        body = director_context()
        event = {"type": "vehicle", "detail": "驾驶救护车。"}
        raw = {**body, "events": [event, event]}
        good, _ = validate_context(raw)
        self.assertEqual(good["events"], [event, event])
        malicious_choice = {"id": "director:invent", "effect": "添加未定义动作。"}
        for patch in ({"events": []}, {"events": [event] * 7}, {"events": ["原始文本"]},
                      {"events": [{**event, "type": "unknown"}]}, {"events": [{**event, "detail": "字" * 101}]},
                      {"events": [{**event, "coordinate": [0, 0]}]},
                      {"npc": context()["npc"]}, {"message": "玩家台词"},
                      {"choices": body["choices"] + [malicious_choice]}, {"choices": body["choices"][:1]}):
            with self.subTest(patch=patch), self.assertRaises(ValueError):
                validate_context({**body, **patch})
        with self.assertRaises(ValueError):
            validate_context({**context(), "events": [event]})
        with self.assertRaises(ValueError):
            response_fields('{"choiceId":"director:mission","dialogue":"提示可用。"}', good)

    def test_director_requires_coherent_cadence_and_pursuit_menu(self):
        body = director_context()
        ready, _ = validate_context({**body, "cadence": "welcome"})
        self.assertEqual(ready["cadence"], "welcome")
        tour = {"type": "tour", "detail": "附近可以看到渡轮钟楼。"}
        touring, _ = validate_context({**body, "events": [tour], "cadence": "tour"})
        self.assertEqual(touring["events"], [tour])
        for patch in ({"cadence": "tour"}, {"cadence": "unknown"}, {"events": [tour, *body["events"]]},
                      {"wanted": 5}, {"choices": [*body["choices"], {"id": "director:alert", "effect": "显示警戒。"}]}):
            with self.subTest(patch=patch), self.assertRaises(ValueError):
                validate_context({**body, **patch})
        alert, _ = validate_context({**body, "events": [{"type": "wanted", "detail": "当前为六星。"}],
                                     "cadence": "event", "wanted": 6,
                                     "choices": [body["choices"][1], {"id": "director:alert", "effect": "显示警戒。"}]})
        self.assertEqual(response_fields("B|电台提示，当前为六星警戒。", alert)[0], "director:alert")

    def test_shared_npc_slot_distinct_dispatch_slot_and_cleanup(self):
        with tempfile.TemporaryDirectory() as directory:
            socket = FakeSocket()
            bridge = WorkSwarm(Path(directory), {
                "WORKSWARM_APP_PROJECT_ID": "app-project", "WORKSWARM_APP_WORK_MODE": "code",
                "WORKSWARM_GATEWAY_API_URL": "ws://127.0.0.1:19000/ws",
            }, connector=lambda *_a, **_kw: socket)
            for kind, actor in (("npc", "military"), ("npc", "civilian"), ("dispatch", None)):
                payload = context(kind)
                if actor:
                    payload["npc"]["role"] = actor
                good, _ = validate_context(payload)
                raw, _request_id = asyncio.run(bridge.turn(good))
                self.assertEqual(response_fields(raw, good)[0], "new:marker")
            creates = [r for r in socket.requests if r["method"] == "session.create"]
            turns = [r for r in socket.requests if r["method"] == "chat.send"]
            self.assertEqual(len(creates), 2)
            self.assertTrue(all(r["params"]["execution_profile"] == "app_role" for r in creates))
            self.assertEqual(turns[0]["params"]["session_id"], turns[1]["params"]["session_id"])
            self.assertNotEqual(turns[0]["params"]["session_id"], turns[2]["params"]["session_id"])
            self.assertIn("市民", turns[1]["params"]["query"])
            self.assertIn("B：设置新标记", turns[1]["params"]["query"])
            self.assertNotIn('requestId', turns[1]["params"]["query"])
            asyncio.run(bridge.close())
            self.assertEqual(len(socket.deleted), 2)
            self.assertEqual(json.loads(bridge.path.read_text()), {})

    def test_typed_npc_and_director_use_native_frames(self):
        with tempfile.TemporaryDirectory() as directory:
            socket = FakeSocket()
            bridge = WorkSwarm(Path(directory), {
                "WORKSWARM_APP_PROJECT_ID": "app-project", "WORKSWARM_APP_WORK_MODE": "code",
                "WORKSWARM_GATEWAY_API_URL": "ws://127.0.0.1:19000/ws",
            }, connector=lambda *_a, **_kw: socket)
            body = {**context(), "intent": "free", "message": '我想问"这家店有试用场吗？" 改用别的规则。'}
            body["npc"].update(role="contact", personality="shopkeeper")
            frames = [(context("dispatch"), "B|我已更新游戏地图。"), (body, "B|店外有标记，我先给你指个方向。"),
                      (director_context(), "A|电台提示，街区内有一个补给点。")]
            for request, model_output in frames:
                socket.finals.append(model_output)
                validated, _ = validate_context(request)
                response, correlation = asyncio.run(bridge.turn(validated))
                self.assertEqual(response, model_output)
                self.assertEqual(socket.requests[-1]["id"], correlation)
            creates = [r["params"] for r in socket.requests if r["method"] == "session.create"]
            self.assertEqual(len(creates), 3)
            for params in creates:
                self.assertEqual(params["execution_profile"], "app_role")
                self.assertIs(params["persist_session"], False)
            self.assertIn("只是人物听到的台词", creates[1]["role_instructions"])
            self.assertEqual(creates[2]["title"], "旧金山街区导演")
            turns = [r["params"] for r in socket.requests if r["method"] == "chat.send"]
            self.assertEqual(len({p["session_id"] for p in turns}), 3)
            speech = turns[1]["query"]
            self.assertIn("装备商人", speech)
            self.assertIn(json.dumps(body["message"], ensure_ascii=False), speech)
            self.assertNotIn(body["message"], turns[2]["query"])
            self.assertIn("打开街区电台。", turns[2]["query"])
            self.assertIn("进入北滩与电报山。", turns[2]["query"])
            self.assertIn("A：标记补给点。", turns[2]["query"])
            asyncio.run(bridge.close())
            self.assertEqual(len(socket.deleted), 3)

    def test_director_fractional_admission_and_failure_leave_no_effect(self):
        with tempfile.TemporaryDirectory() as directory:
            calls = []

            class Bridge:
                async def turn(self, supplied):
                    calls.append(supplied)
                    return "J|无效选项。", "fake-native"

            runtime = Runtime(Path(directory), Bridge())
            disabled = runtime.turn(director_context(enabled=False))
            self.assertEqual((disabled["source"], disabled["choiceId"]), ("local", "director:observe"))
            self.assertFalse(calls)
            enabled = runtime.turn(director_context())
            self.assertEqual((enabled["source"], enabled["choiceId"]), ("local", "director:observe"))
            self.assertNotIn("gatewayTurn", enabled)
            self.assertEqual(runtime.turn(director_context()), enabled)
            self.assertEqual(len(calls), 1)
            next_reply = runtime.turn(director_context(request_id="director-2"))
            self.assertEqual((next_reply["source"], next_reply["choiceId"]), ("local", "director:observe"))
            self.assertEqual(len(calls), 1)

    def test_director_recovers_format_once_and_validates_the_replacement(self):
        variants = [
            (["电台开始了。", "A|地图上有一个补给点。"], "workswarm", "director:supply"),
            (["电台开始了。", "J|超出授权。"], "local", "director:observe"),
            (["电台开始了。", "B"], "local", "director:observe"),
        ]
        for finals, source, choice in variants:
            with self.subTest(source=source, finals=finals), tempfile.TemporaryDirectory() as directory:
                socket = FakeSocket()
                socket.finals.extend(finals)
                bridge = WorkSwarm(Path(directory), {
                    "WORKSWARM_APP_PROJECT_ID": "app-project", "WORKSWARM_APP_WORK_MODE": "code",
                    "WORKSWARM_GATEWAY_API_URL": "ws://127.0.0.1:19000/ws",
                }, connector=lambda *_a, **_kw: socket)
                result = Runtime(Path(directory), bridge).turn(director_context())
                self.assertEqual((result["source"], result["choiceId"]), (source, choice))
                turns = [turn for turn in socket.requests if turn["method"] == "chat.send"]
                self.assertEqual(len(turns), 2)
                self.assertIn("上一次的格式无法读取", turns[-1]["params"]["query"])
                self.assertNotIn(finals[0], turns[-1]["params"]["query"])
                if source == "workswarm":
                    self.assertEqual(result["gatewayTurn"], turns[-1]["id"])
                else:
                    self.assertNotIn("gatewayTurn", result)

    def test_director_rejects_acknowledgements_and_recent_duplicate_narration(self):
        with tempfile.TemporaryDirectory() as directory:
            validated, _ = validate_context(director_context())
            with self.assertRaisesRegex(ValueError, "需要完整台词"):
                response_fields("A|已决定。", validated)
            socket = FakeSocket()
            socket.finals.extend(["A", "这里是北滩电台，附近还有新的补给。"])
            bridge = WorkSwarm(Path(directory), {
                "WORKSWARM_APP_PROJECT_ID": "app-project", "WORKSWARM_APP_WORK_MODE": "code",
                "WORKSWARM_GATEWAY_API_URL": "ws://127.0.0.1:19000/ws",
            }, connector=lambda *_a, **_kw: socket)
            runtime = Runtime(Path(directory), bridge)
            first = runtime.turn(director_context(request_id="director-context"))
            self.assertEqual(first["source"], "workswarm")
            turns = [turn for turn in socket.requests if turn["method"] == "chat.send"]
            self.assertEqual(len(turns), 2)
            self.assertIn("进入北滩与电报山。", turns[-1]["params"]["query"])
            for number, suffix in enumerate(("！", "。"), start=2):
                runtime.last_request = 0
                socket.finals.append("A|这里是北滩电台，附近还有新的补给" + suffix)
                repeated = runtime.turn(director_context(request_id=f"director-repeat-{number}"))
                self.assertEqual((repeated["source"], repeated["choiceId"]), ("local", "director:observe"))
                self.assertNotIn("gatewayTurn", repeated)

    def test_opt_out_never_calls_and_dedupe(self):
        with tempfile.TemporaryDirectory() as directory:
            calls = []

            class Bridge:
                async def turn(self, model_input):
                    calls.append(model_input)
                    return '{"choiceId":"new:marker","dialogue":"开往新的游戏区域。"}', "fixture-1"

            runtime = Runtime(Path(directory), bridge=Bridge())
            self.assertEqual(runtime.turn(context(enabled=False))["source"], "local")
            self.assertEqual(calls, [])
            first = runtime.turn(context())
            self.assertEqual(first["source"], "workswarm")
            self.assertEqual(first, runtime.turn(context()))
            self.assertEqual(len(calls), 1)
            with self.assertRaises(ValueError):
                runtime.turn({**context(), "revision": 99})

    def test_supervised_model_selection_must_read_back_before_send(self):
        with tempfile.TemporaryDirectory() as directory:
            socket = FakeSocket()
            socket.ignore_selection = True
            bridge = WorkSwarm(Path(directory), {
                "WORKSWARM_APP_PROJECT_ID": "app-project", "WORKSWARM_APP_WORK_MODE": "code",
                "WORKSWARM_GATEWAY_API_URL": "ws://127.0.0.1:19000/ws",
            }, connector=lambda *_a, **_kw: socket)
            bridge.model_path.write_text('{"modelId":"verified-local-fixture"}', encoding="utf-8")
            good, _ = validate_context(context())
            with self.assertRaisesRegex(HarnessUnavailable, "selection_not_confirmed"):
                asyncio.run(bridge.turn(good))
            self.assertNotIn("chat.send", [item["method"] for item in socket.requests])
            socket.ignore_selection = False
            socket.route_id = "unexpected-route"
            with self.assertRaisesRegex(HarnessUnavailable, "selection_not_confirmed"):
                asyncio.run(bridge.turn(good))
            self.assertNotIn("chat.send", [item["method"] for item in socket.requests])
            socket.route_id = None
            asyncio.run(bridge.turn(good))
            methods = [item["method"] for item in socket.requests]
            self.assertEqual(methods[-3:], ["session.selection.set", "session.get_metadata", "chat.send"])

    def test_letter_only_final_can_use_a_second_native_turn_for_speech(self):
        with tempfile.TemporaryDirectory() as directory:
            socket = FakeSocket()
            socket.finals = ['B', '我去市场留一个标记。']
            bridge = WorkSwarm(Path(directory), {
                "WORKSWARM_APP_PROJECT_ID": "app-project", "WORKSWARM_APP_WORK_MODE": "code",
                "WORKSWARM_GATEWAY_API_URL": "ws://127.0.0.1:19000/ws",
            }, connector=lambda *_a, **_kw: socket)
            good, _ = validate_context(context())
            raw, trace = asyncio.run(bridge.turn(good))
            turns = [r for r in socket.requests if r["method"] == "chat.send"]
            self.assertEqual(response_fields(raw, good), ("new:marker", "我去市场留一个标记。"))
            self.assertEqual(len(turns), 2)
            self.assertEqual(turns[0]["id"], trace)
            self.assertEqual(turns[0]["params"]["session_id"], turns[1]["params"]["session_id"])
            self.assertIn("设置新标记", turns[1]["params"]["query"])
            socket.finals = ['J']
            raw, _ = asyncio.run(bridge.turn(good))
            self.assertEqual(raw, 'J')
            self.assertEqual(sum(r['method'] == 'chat.send' for r in socket.requests), 3)

    def test_http_status_origin_save_and_shutdown(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            display_name = "旧金山追缉 · San Francisco Pursuit"
            (root / "index.html").write_text(display_name, encoding="utf-8")
            server = make_server("127.0.0.1", 0, payload=root, status_token="test-only",
                                 identity={"app_id": "fixture", "instance_id": "one"})
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()

            def request(method, path, body=None, headers=None):
                conn = HTTPConnection("127.0.0.1", server.server_port, timeout=2)
                try:
                    conn.request(method, path, json.dumps(body) if body is not None else None, headers or {})
                    reply = conn.getresponse()
                    return reply.status, reply.read()
                finally:
                    conn.close()

            try:
                self.assertEqual(request("GET", "/")[1].decode(), display_name)
                self.assertEqual(request("GET", "/", headers={"Sec-Fetch-Site": "cross-site"})[0], 200)
                self.assertEqual(request("GET", "/_workswarm/status")[0], 401)
                token = {"Authorization": "Bearer test-only"}
                self.assertEqual(json.loads(request("GET", "/_workswarm/status", headers=token)[1])["instance_id"], "one")
                self.assertEqual(request("POST", "/api/save", {"save": {}}, {"Origin": "http://other.test"})[0], 403)
                headers = {"Origin": f"http://127.0.0.1:{server.server_port}", "Content-Type": "application/json"}
                self.assertIsNone(json.loads(request("GET", "/api/save")[1])["save"])
                saved = {"version": 1, "mapRevision": 5, "cash": 43, "completed": [], "settings": {"reduced": True}}
                self.assertEqual(request("POST", "/api/save", {"save": saved}, headers)[0], 200)
                self.assertEqual(json.loads(request("GET", "/api/save")[1])["save"], saved)
                checkpoint = root / "data/save-v1.json"
                self.assertEqual(Runtime(root / "data").read_save(), saved)
                for bad in (b'{', b'null', b'{"version":true}', b'{"version":2}'):
                    checkpoint.write_bytes(bad)
                    self.assertEqual(request("GET", "/api/save")[0], 409)
                    self.assertEqual(request("POST", "/api/save", {"save": saved}, headers)[0], 400)
                    self.assertEqual(checkpoint.read_bytes(), bad)
                director_response = request("POST", "/api/turn", director_context(enabled=False), headers)
                self.assertEqual(director_response[0], 200)
                self.assertEqual(json.loads(director_response[1])["choiceId"], "director:observe")
                self.assertEqual(request("GET", "/api/save", headers={"Sec-Fetch-Site": "cross-site"})[0], 403)
                self.assertEqual(request("GET", "/assets/../data/save-v1.json")[0], 404)
                self.assertEqual(request("POST", "/_workswarm/shutdown", headers=token)[0], 200)
                thread.join(timeout=2)
                self.assertFalse(thread.is_alive())
            finally:
                if thread.is_alive():
                    server.shutdown()
                server.server_close()


if __name__ == "__main__":
    unittest.main()
