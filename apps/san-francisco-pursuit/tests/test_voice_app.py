import json
import sys
import tempfile
import threading
import unittest
from http.client import HTTPConnection
from pathlib import Path
from unittest.mock import patch


APP = Path(__file__).resolve().parents[1] / "san-francisco-pursuit"
sys.path.insert(0, str(APP / "scripts"))

from app_server import Runtime, make_server, save_preferences
from speech import SpeechTickets, clean_dialogue, voice_direction, voice_for
from voice_runtime import VoiceRuntimeError, checked_wave


def dialogue_request(enabled=True, **extra):
    return {
        "kind": "npc", "requestId": "voice-fixture", "revision": 0, "wanted": 0, "enabled": enabled,
        "npc": {"id": "officer-fixture", "role": "officer", "name": "巡警", "state": "normal"},
        "choices": [{"id": "observe", "effect": "继续观察"}], **extra,
    }


class FixtureBridge:
    async def turn(self, _context):
        return 'A|港湾巡逻正在进行。', 'fixture-bridge'

    async def close(self):
        return None


class VoiceTests(unittest.TestCase):
    def test_model_only_opt_in_and_single_use_voice(self):
        with tempfile.TemporaryDirectory() as folder:
            runtime = Runtime(Path(folder), bridge=FixtureBridge())
            plain = runtime.turn(dialogue_request())
            self.assertEqual(plain["source"], "workswarm")
            self.assertNotIn("speechTicket", plain)
            enabled = runtime.turn(dialogue_request(speech=True))
            token = enabled["speechTicket"]
            self.assertEqual(len(token), 32)
            self.assertNotIn(enabled["dialogue"], token)
            denied = runtime.turn(dialogue_request(enabled=False, speech=True))
            self.assertNotIn("speechTicket", denied)
            with self.assertRaises(ValueError):
                runtime.turn(dialogue_request(speech="true"))
            with patch('speech.LocalVoice.render', return_value=None), patch('speech.system_wave', return_value=b'fixture wave') as synth:
                self.assertEqual(runtime.speech.consume(token), (b'fixture wave', 'macos-system'))
                synth.assert_called_once_with("港湾巡逻正在进行。", *voice_for({"kind": "npc", "npc": {"role": "officer"}}))
                with self.assertRaises(ValueError):
                    runtime.speech.consume(token)

    def test_plain_speech_role_identity_and_expiration(self):
        self.assertEqual(clean_dialogue("旧金山[[volm 8]]，电台已连接。"), "旧金山,电台已连接。")
        tickets = SpeechTickets()
        with patch('speech.time.monotonic', return_value=90):
            token = tickets.issue({"kind": "director"}, {"source": "workswarm", "dialogue": "街区电台已启动。"})
        with patch('speech.time.monotonic', return_value=160), self.assertRaises(ValueError):
            tickets.consume(token)
        cast = [voice_for({"kind": name})[0] for name in ("director", "dispatch")]
        for role in ("civilian", "officer", "military", "contact"):
            context = {"kind": "npc", "npc": {"id": "fixed", "role": role}}
            self.assertEqual(voice_for(context), voice_for(context.copy()))
            cast.append(voice_for(context)[0])
        self.assertEqual(len(set(cast)), len(cast))

    def test_neural_cast_and_emotion_and_fallback_keep_ticket_limit(self):
        context = dialogue_request()["npc"]
        first = {"kind": "npc", "npc": context, "wanted": 0}
        urgent = {**first, "wanted": 4}
        warning = {**first, "wanted": 3}
        frightened = {**first, "npc": {**context, "state": "panic"}}
        surprised = {**first, "npc": {**context, "state": "staggered"}}
        self.assertEqual(voice_direction(first), ("officer", "ordinary"))
        self.assertEqual(voice_direction(warning), ("officer", "warning"))
        self.assertEqual(voice_direction(urgent), ("officer", "urgency"))
        self.assertEqual(voice_direction(frightened), ("officer", "fear"))
        self.assertEqual(voice_direction(surprised), ("officer", "surprise"))
        self.assertEqual(voice_direction({"kind": "director", "cadence": "welcome"}), ("director", "welcome"))
        reply = {"source": "workswarm", "dialogue": "港口有警情。"}
        tickets = SpeechTickets()
        with patch.object(tickets.local_voice, 'render', return_value=b'neural wave') as synth:
            token = tickets.issue(urgent, reply)
            self.assertEqual(tickets.consume(token), (b'neural wave', 'local-neural'))
            synth.assert_called_once_with('港口有警情。', 'officer', 'urgency')
        with patch.object(tickets.local_voice, 'render', side_effect=VoiceRuntimeError), patch('speech.system_wave', return_value=b'old voice'):
            token = tickets.issue(urgent, reply)
            self.assertEqual(tickets.consume(token), (b'old voice', 'macos-system'))
            with self.assertRaises(ValueError):
                tickets.consume(token)
        with self.assertRaises(VoiceRuntimeError):
            checked_wave(b'invalid wave')

    def test_save_preserves_valid_preferences_and_rejects_out_of_range_values(self):
        old = {"muted": True, "reduced": False}
        self.assertEqual(save_preferences(old), old)
        valid = {**old, "musicVolume": .27, "effectsVolume": 1, "dialogueVolume": 0,
                 "musicMuted": True, "effectsMuted": False, "dialogueMuted": True,
                 "directorPace": "quiet", "voiceEnabled": True}
        self.assertEqual(save_preferences(valid), valid)
        self.assertEqual(save_preferences({**old, "musicVolume": 1e30, "effectsVolume": False,
                                           "dialogueVolume": float("nan"), "directorPace": {}}), old)
        with tempfile.TemporaryDirectory() as folder:
            runtime = Runtime(Path(folder), bridge=FixtureBridge())
            runtime.save({"version": 1, "health": 60, "settings": valid})
            self.assertEqual(runtime.read_save(), {"version": 1, "health": 60, "settings": valid})

    def test_http_only_allows_same_origin_and_a_ticket(self):
        with tempfile.TemporaryDirectory() as folder:
            runtime = Runtime(Path(folder), bridge=FixtureBridge())
            server = make_server("127.0.0.1", 0, runtime=runtime)
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            origin = f"http://127.0.0.1:{server.server_port}"

            def request(path, value, request_origin=origin):
                client = HTTPConnection("127.0.0.1", server.server_port, timeout=2)
                try:
                    client.request("POST", path, json.dumps(value),
                                   {"Origin": request_origin, "Content-Type": "application/json"})
                    result = client.getresponse()
                    return result.status, result.getheader("Content-Type"), result.read(), result.getheader("X-Speech-Engine")
                finally:
                    client.close()

            try:
                _, _, body, _ = request("/api/turn", dialogue_request(speech=True))
                ticket = json.loads(body)["speechTicket"]
                denied = request("/api/speech", {"ticket": ticket}, "http://other.invalid")
                self.assertEqual(denied[0], 403)
                self.assertEqual(request("/api/speech", {"ticket": ticket, "text": "拒绝任意文本"})[0], 400)
                with patch('speech.LocalVoice.render', return_value=None), patch('speech.system_wave', return_value=b'fixture wave'):
                    self.assertEqual(request("/api/speech", {"ticket": ticket}), (200, "audio/wav", b'fixture wave', "macos-system"))
                    self.assertEqual(request("/api/speech", {"ticket": ticket})[0], 400)
                _, _, body, _ = request("/api/turn", dialogue_request(speech=True))
                with patch('speech.LocalVoice.render', return_value=b'neural wave'):
                    self.assertEqual(request("/api/speech", {"ticket": json.loads(body)["speechTicket"]}),
                                     (200, "audio/wav", b'neural wave', "local-neural"))
            finally:
                server.shutdown()
                thread.join(timeout=2)
                server.server_close()


if __name__ == "__main__":
    unittest.main()
