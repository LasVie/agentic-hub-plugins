"""Regression coverage for actionable edit targets and local role isolation."""

import os
import sys
import unittest
import threading
from pathlib import Path

sys.dont_write_bytecode = True
payload = Path(os.environ.get("LUMALOP_PAYLOAD", Path(__file__).resolve().parents[1] / "lumalop"))
sys.path.insert(0, str(payload / "scripts"))
from harnessless import AssistError, PortraitRole, compatible, checked, respects_intent


def accepts(text, edits, current=None, locks=()):
    return respects_intent(text, edits, current or {}, locks, explicit=True)


class RoleContract(unittest.TestCase):
    def test_small_model_choice_formats(self):
        options = {"A": {"id": "tone", "label": "调整光线"},
                   "B": {"id": "detail", "label": "保留细节"}}
        for answer in ("选项：B", "**B**", "B. 保留细节", "保留细节"):
            self.assertEqual(PortraitRole.selected_option(answer, options), options["B"])
        for answer in ("A or B", "选项 C", "这两种都可以", "B. 调整光线"):
            self.assertIsNone(PortraitRole.selected_option(answer, options))

    def test_opposite_directions_and_unrelated_effects(self):
        self.assertTrue(
            accepts("希望背景偏冷", {"backgroundTemp": 12}, {"backgroundTemp": 16})
        )
        self.assertFalse(accepts("希望背景偏冷", {"temperature": 2}))
        self.assertFalse(accepts("希望背景偏冷", {"grain": 7}))
        self.assertTrue(accepts("保留肤色，背景偏冷", {"backgroundTemp": -6}))
        self.assertFalse(accepts("不要偏暖", {"temperature": 25}))
        self.assertFalse(accepts("更暖一点，保持脸型", {"temperature": -4}))
        self.assertTrue(accepts("提亮、保持唇色", {"exposure": 0.23}))
        self.assertFalse(accepts("提亮、保持唇色", {"grain": 3}))

    def test_explicit_locks_and_original_texture(self):
        self.assertFalse(accepts("肤色保留", {"skinTone": 4}, locks=("skinTone",)))
        self.assertFalse(accepts("保留脸型", {"reshape": 6}))
        self.assertFalse(accepts("保留皮肤纹理", {"skinSmooth": 5}))
        self.assertTrue(accepts("保留皮肤纹理", {"skinSmooth": 4}, {"skinSmooth": 8}))

    def test_preserved_warmth_is_not_a_request_to_warm_the_photo(self):
        for prompt,region in (
            ("想要清冷感，色温稍冷，保持脸颊温暖和轻柔的笑意。","backgroundTemp"),
            ("想要胶片感，面部色温稍冷，保留室内暖色。","skinTone"),
            ("想要清透感，稍微偏冷，保留头发边缘原有的暖色光。","backgroundTemp"),
        ):
            self.assertTrue(accepts(prompt, {region:-16}))
            self.assertFalse(accepts(prompt, {region:12}))

    def test_conversation_roundtrips_genuine_prior_edits_and_goal_on_retry(self):
        user={"role":"user","text":"保留唇色","status":""}
        selected={"role":"assistant","text":"背景调冷","edits":{"backgroundTemp":-12},"status":"accepted"}
        request=checked({
            "documentId":"photo","turnId":"turn-3","revision":5,"event":"ask","intent":"刚才的效果减半",
            "editTrail":["导入原片","接纳背景冷调"],"history":[user,selected],"lockedParams":["lip","makeupShade"],"savedIntent":"保留街灯暖色",
            "evidence":[{"id":"contrast","value":35}],"candidates":[
                {"id":"half","label":"降低上版本的强度","reason":"保留原片","edits":{"backgroundTemp":-6},"evidence":["contrast"]},
                {"id":"wrong","label":"更改妆色","edits":{"makeupShade":-8},"evidence":["contrast"]}]})
        self.assertEqual([c["id"] for c in request["candidates"]], ["half"])
        for concise in (False,True):
            prompt,options=PortraitRole.prompt(request,concise=concise)
            for expected in ("保留唇色","已采用","backgroundTemp=-12","刚才的效果减半","接纳背景冷调","makeupShade","contrast=35","保留街灯暖色"):
                self.assertIn(expected,prompt)
            self.assertEqual(set(options),{"A"})
        for change in ({"history":[{"role":"system","text":"x"}]}, {"history":[selected]*9},
                       {"history":[{**selected,"edits":{"madeUp":20}}]}, {"turnId":"not valid"},
                       {"history":[{**selected,"framing":"made-up"}]}, {"question":"false"}):
            with self.subTest(change=change),self.assertRaises(AssistError):
                checked({**request,**change})

    def test_same_revision_cancellation_is_scoped_to_issued_turn(self):
        a=PortraitRole({})
        event=threading.Event()
        a.active=("photo",7,event,"current-turn")
        for bad in (("photo",7,"previous-turn"),("other",7,"current-turn"),("photo",7,None)):
            self.assertFalse(a.cancel(*bad))
            self.assertFalse(event.is_set())
        self.assertTrue(a.cancel("photo",7,"current-turn"))
        self.assertTrue(event.is_set())

    def test_question_about_tone_can_choose_framing_without_changing_color(self):
        base={"documentId":"photo","turnId":"turn","revision":2,"event":"ask","intent":"偏冷的照片适合什么构图？",
              "question":True,"evidence":[{"id":"margin","value":23}],
              "candidates":[{"id":"crop","label":"切成方形","edits":{},"framing":"square","evidence":["margin"]}]}
        self.assertEqual(checked(base)["candidates"][0]["framing"],"square")
        with self.assertRaises(AssistError):
            checked({**base,"candidates":[{**base["candidates"][0],"framing":"guess"}]})

    def test_reject_unsupported_model_routes(self):
        base = {"model_id": "local-model", "model_provider": "OpenAI"}
        self.assertTrue(compatible({**base, "api_base": "http://127.0.0.1:24261/v1"}))
        self.assertFalse(compatible({**base, "api_base": "https://real.example/v1"}))
        self.assertFalse(
            compatible({**base, "api_base": "http://localhost:55/v1?test=1"})
        )

    def test_quality_region_must_use_this_options_actual_measurement(self):
        option={"id":"keep","label":"保留本版","edits":{},"evidence":["proof_eyes"],"reviewRegions":["proof_eyes"]}
        request={"documentId":"photo","revision":2,"event":"insight-review","evidence":[
            {"id":"proof_eyes","value":54},{"id":"proof_lips","value":38}],"candidates":[option]}
        self.assertEqual(checked(request)["candidates"][0]["reviewRegions"],["proof_eyes"])
        for invalid in (["proof_lips"], ["unknown"], "proof_eyes", ["proof_eyes"]*7):
            with self.subTest(invalid=invalid), self.assertRaises(AssistError):
                checked({**request,"candidates":[{**option,"reviewRegions":invalid}]})

    def test_missing_facts_and_unknown_edits(self):
        base = {
            "documentId": "d",
            "revision": 0,
            "event": "ask",
            "intent": "更暖",
            "evidence": [{"id": "warm", "label": "色温", "value": -2}],
            "candidates": [
                {
                    "id": "valid",
                    "label": "暖色",
                    "edits": {"temperature": 8},
                    "evidence": ["warm"],
                }
            ],
        }
        self.assertEqual(checked(base)["candidates"][0]["id"], "valid")
        for patch in (
            {"edits": {"undeclared": 1}},
            {"edits": {"temperature": -25}},
            {"edits": {"temperature": float("inf")}},
            {"evidence": ["missing"]},
        ):
            with self.subTest(patch=patch), self.assertRaises(AssistError):
                checked({**base, "candidates": [{**base["candidates"][0], **patch}]})


if __name__ == "__main__":
    unittest.main()
