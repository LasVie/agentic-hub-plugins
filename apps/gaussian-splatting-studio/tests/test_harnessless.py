import json
from pathlib import Path
from queue import Empty, Queue
import sys
from tempfile import TemporaryDirectory
from threading import Event
import unittest


sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "gaussian-splatting-studio" / "scripts"))
from harnessless import HarnesslessAssistant, InvalidAdvice, _advice, _choices, _evidence
from ai_feed import Check, Focus


ROUTE = {"model_id": "mdl-studio", "model_name": "studio-model", "api_base": "http://127.0.0.1:1234/v1"}
MODEL = {**ROUTE, "alias": "Gaussian Studio Local", "model_provider": "OpenAI"}
SUMMARY = {"stage": "alignment", "observations": [
    {"id": "metric-total", "kind": "photos_total", "value": 17},
    {"id": "metric-registered", "kind": "photos_registered", "value": 16},
    {"id": "photo-0123456789ab", "kind": "photo_registered", "value": 0},
    {"id": "gap-1", "kind": "azimuth_gap_degrees", "value": 150},
    {"id": "gap-1-bearing", "kind": "azimuth_gap_midpoint_degrees", "value": 60},
]}


class Socket:
    """Test double for the WorkSwarm WebChannel; contains no inference."""

    def __init__(self, model=MODEL, cancel=None, content='{"action":"capture_more"}'):
        self.queue = Queue()
        self.queue.put({"event": "connection.ack"})
        self.sent = []
        self.model = model
        self.cancel = cancel
        self.content = content
        self.exists = False
        self.active = False
        self.deleting = False

    def __enter__(self):
        return self

    def __exit__(self, *_):
        return False

    def recv(self, timeout):
        try:
            return json.dumps(self.queue.get(timeout=timeout))
        except Empty as error:
            raise TimeoutError from error

    def send(self, data):
        request = json.loads(data)
        self.sent.append(request)
        method = request["method"]
        ok, code = True, ""
        payload = {}
        if method == "models.list":
            payload = {"models": [self.model], "active_model": "different-main-model"}
        elif method == "session.create":
            self.exists = True
            payload = {"session_id": "session-studio", "mode": "agent.code.normal", "execution_profile": "app_role"}
        elif method == "session.get_metadata":
            if self.exists:
                payload = {"project_id": "proj_studio", "execution_profile": "app_role", "is_processing": self.active}
            else:
                ok, code = False, "OPERATION_IN_PROGRESS" if self.deleting else "NOT_FOUND"
                self.deleting = False
        elif method == "chat.send":
            self.queue.put({"event": "chat.final", "payload": {"session_id": "session-studio", "request_id": "wrong-turn", "content": "stale"}})
            if self.cancel:
                self.active = True
                self.cancel.set()
            else:
                self.queue.put({"event": "chat.final", "payload": {"session_id": "session-studio", "request_id": request["id"],
                                "content": self.content}})
            payload = {"accepted": True}
        elif method == "chat.interrupt":
            self.active = False
        elif method == "session.delete":
            self.exists = False
            self.deleting = True
        else:
            raise AssertionError(method)
        self.queue.put({"type": "res", "id": request["id"], "ok": ok, "code": code, "payload": payload})


class HarnesslessTest(unittest.TestCase):
    def setUp(self):
        self.work = TemporaryDirectory()
        self.addCleanup(self.work.cleanup)
        self.dir = Path(self.work.name) / ".gaussian-splatting-studio"
        self.dir.mkdir()
        self.route_file = self.dir / "ai-route.json"
        self.route_file.write_text(json.dumps(ROUTE), encoding="utf-8")

    def assistant(self, socket, url="ws://127.0.0.1:19000/ws"):
        return HarnesslessAssistant({"WORKSWARM_GATEWAY_API_URL": url,
                                     "WORKSWARM_APP_PROJECT_ID": "proj_studio",
                                     "WORKSWARM_APP_WORK_MODE": "code",
                                     "WORKSWARM_APP_PROJECT_DIR": self.work.name}, connect=lambda _url: socket)

    def test_measured_routes_bind_exact_evidence_and_chinese_question(self):
        _, by_id = _evidence(SUMMARY)
        choices = _choices(by_id)
        self.assertEqual(list(choices), ["capture_more", "review_photos"])
        result = _advice('```json\n{"action":"review_photos"}\n```', choices)
        self.assertEqual(result["evidence_ids"], ["photo-0123456789ab"])
        self.assertTrue(result["question"].endswith("？"))
        with self.assertRaises(InvalidAdvice):
            _advice('{"action":"recheck_alignment"}', choices)
        with self.assertRaises(InvalidAdvice):
            _advice('{"action":"capture_more","question":"从180度补拍吗？"}', choices)
        coverage = _advice('{"action":"capture_more"}', choices)
        self.assertEqual(coverage["evidence_ids"], ["gap-1", "gap-1-bearing"])
        self.assertIn("标记的扇区", coverage["question"])

    def test_remote_gateway_remote_model_and_missing_route_never_infer(self):
        socket = Socket({**MODEL, "api_base": "https://external.example/v1"})
        self.assertEqual(self.assistant(socket, "wss://external.example/ws").get_advice(SUMMARY, Event())["status"], "unavailable")
        self.assertEqual(socket.sent, [])
        self.assertEqual(self.assistant(socket).get_advice(SUMMARY, Event())["status"], "unavailable")
        self.assertEqual([request["method"] for request in socket.sent], ["models.list"])
        self.route_file.unlink()
        self.assertEqual(self.assistant(Socket()).availability()["status"], "unavailable")

    def test_evidence_payload_rejects_raw_photo_metadata(self):
        socket = Socket()
        wrong = {**SUMMARY, "filename": "source.jpg"}
        self.assertEqual(self.assistant(socket).get_advice(wrong, Event())["status"], "error")
        self.assertEqual(socket.sent, [])

    def test_simulated_stream_routes_exact_model_and_verified_cleanup(self):
        socket = Socket()
        result = self.assistant(socket).get_advice(SUMMARY, Event())
        self.assertEqual(result["status"], "advised")
        self.assertEqual(result["evidence_ids"], ["gap-1", "gap-1-bearing"])
        create = next(item for item in socket.sent if item["method"] == "session.create")
        self.assertEqual(create["params"]["execution_profile"], "app_role")
        chat = next(item for item in socket.sent if item["method"] == "chat.send")
        self.assertEqual(chat["params"]["model_selection"], {"type": "model", "id": ROUTE["model_id"]})
        self.assertTrue(chat["is_stream"])
        self.assertNotIn("photo-0123456789ab", chat["params"]["query"])
        self.assertFalse((self.dir / "role-session.json").exists())

    def test_cancel_interrupts_only_owned_role_and_waits_for_deletion(self):
        cancel = Event()
        socket = Socket(cancel=cancel)
        result = self.assistant(socket).get_advice(SUMMARY, cancel)
        self.assertEqual(result["status"], "cancelled")
        blocked = [item["params"] for item in socket.sent if item["method"] == "chat.interrupt"]
        self.assertEqual(blocked, [{"session_id": "session-studio", "mode": "agent.code.normal",
                                    "work_mode": "code", "intent": "cancel"}])
        self.assertFalse((self.dir / "role-session.json").exists())

    def test_commentary_selection_changes_the_verified_output_and_marks_transport_healthy(self):
        first = Focus('align_progress', '说明真实配准计数', '已配准 16 张照片。',
                      ({'id': 'metric-registered', 'kind': 'registered', 'value': 16},), ())
        second = Focus('attention', '核对照片配准', '还有 1 张照片未进入主组件。',
                       ({'id': 'photo-0123456789ab', 'kind': 'unregistered', 'value': 1},), (), 'attention')
        check = Check('checkpoint', 'checkpoint', (first, second))
        socket = Socket(content='B')
        assistant = self.assistant(socket)
        self.assertEqual(assistant.availability()['status'], 'pending')
        result = assistant.get_commentary(check, Event())
        self.assertEqual((result['status'], result['focus']), ('commented', second))
        self.assertGreaterEqual(result['roleMs'], 0)
        self.assertEqual(assistant.availability()['status'], 'healthy')
        create = next(row['params'] for row in socket.sent if row['method'] == 'session.create')
        self.assertIn('候选字母', create['role_instructions'])
        query = next(row['params']['query'] for row in socket.sent if row['method'] == 'chat.send')
        self.assertIn('已配准照片=16', query)
        self.assertNotIn('photo-0123456789ab', query)
        self.assertFalse((self.dir / 'role-session.json').exists())

    def test_commentary_never_surfaces_unverified_free_form_model_text(self):
        check = Check('checkpoint', 'checkpoint', (Focus('align_progress', '说明配准', '本机测量。', (), ()),))
        socket = Socket(content='A\n虚构的数值')
        assistant = self.assistant(socket)
        result = assistant.get_commentary(check, Event())
        self.assertEqual(result['status'], 'error')
        self.assertNotIn('虚构', json.dumps(result, ensure_ascii=False))
        self.assertEqual(assistant.availability()['status'], 'failed')


if __name__ == "__main__":
    unittest.main()
