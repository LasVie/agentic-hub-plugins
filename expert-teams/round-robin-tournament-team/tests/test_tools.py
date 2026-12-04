"""业务测试：RR_PAYLOAD 可指向解压后的原生目录。"""
import asyncio
import importlib.util
import itertools
import json
import os
from pathlib import Path
import sys
import types
import unittest
from unittest.mock import patch

ROOT = Path(os.environ.get("RR_PAYLOAD", Path(__file__).resolve().parents[1] / "round-robin-tournament-team"))
NAMES = {"leader": "rr_preflight", "planner": "rr_plan", "reviewer": "rr_verify"}


def load(role):
    # 唯一的测试替身是宿主注入的元数据接口；业务逻辑均来自指定载荷。
    location = ROOT / "agents" / role / "tools" / "stage.py"
    if not location.is_file():
        raise AssertionError(f"缺少角色工具：{location}")
    spec = importlib.util.spec_from_file_location("fixture_" + role, location)
    module = importlib.util.module_from_spec(spec)
    class Tool:
        def __init__(self, card):
            self.card = card
    host = types.ModuleType("openjiuwen.core.foundation.tool")
    host.Tool, host.ToolCard = Tool, types.SimpleNamespace
    with patch.dict(sys.modules, {host.__name__: host}):
        spec.loader.exec_module(module)
    return module.StageTool()


def args(teams, courts):
    return {"teams_json": json.dumps(teams, ensure_ascii=False), "courts_json": json.dumps(courts, ensure_ascii=False)}


def call(role, inputs):
    return asyncio.run(load(role).invoke(inputs))


class BusinessTests(unittest.TestCase):
    def test_accepted_roster_is_a_handoff_not_a_publishable_result(self):
        inputs = args(["甲队", "乙队"], ["主场"])
        reply = call("leader", inputs)
        self.assertFalse(reply.get("publishable", True))
        self.assertEqual(reply.get("handoff"), {"owner": "planner", "tool": "rr_plan", "inputs": inputs})
        self.assertNotIn("report", reply)
        self.assertNotIn("handoff", call("leader", args(["甲队", "甲队"], ["主场"])))

    def test_only_verified_draft_returns_publishable_rows(self):
        teams, courts, draft = self.manual()
        given = self.verify(teams, courts, draft)
        self.assertIn("report", given)
        for m in draft['matches']:
            self.assertIn(f"| {m['round']} | {m['wave']} | `{m['court']}` | `{m['team_a']}` | `{m['team_b']}` |", given['report'])
        self.assertIn('无轮空', given['report'])
        self.assertNotIn('report', self.verify(teams, courts, {**draft, 'matches': []}))

    def test_preflight_accepts_original_labels(self):
        teams, courts = ["海 风", "蓝鲸-A"], ["东区 1"]
        reply = call("leader", args(teams, courts))
        self.assertEqual(reply["status"], "accepted")
        self.assertEqual((reply["teams"], reply["courts"]), (teams, courts))


    def test_preflight_rejects_invalid_rosters_with_chinese_reason(self):
        self.check_bad_rosters("leader")

    def check_bad_rosters(self, role):
        valid = args(["甲", "乙"], ["馆"])
        if role == "reviewer":
            valid["schedule_json"] = '{"matches":[],"byes":[]}'
        for field, values in {
            "teams_json": [None, ["甲", "乙"], "not JSON", "123", "[]", '["甲"]',
                           json.dumps(list("一二三四五六七八九")), '["甲","甲"]', '["甲",true]',
                           '["甲",""]', '["甲"," 乙"]', '["甲","../名单"]', '["甲","C:\\名单"]',
                           json.dumps(["甲", "乙\n队"]), json.dumps(["甲", "a" * 1000]),
                           json.dumps(["甲", "$(run)"]), json.dumps(["甲", "乙\u202e队"])],
            "courts_json": ["[]", '["馆","馆"]', json.dumps(list("一二三四五")), '{}'],
        }.items():
            for value in values:
                with self.subTest(role=role, field=field, value=str(value)[:60]):
                    self.assert_rejected(call(role, {**valid, field: value}), "队" if field == "teams_json" else "场")
        for invalid in (None, {}, {**valid, "filename": "名单"}):
            self.assert_rejected(call(role, invalid))

    def assert_rejected(self, reply, contains=None):
        self.assertEqual(reply["status"], "rejected")
        self.assertRegex(reply["message"], r"[一-鿿]")
        if contains:
            self.assertIn(contains, reply["message"])
        self.assertNotIn("schedule", reply)

    def test_planner_rounds_and_capacity_for_all_supported_sizes(self):
        for n, c in itertools.product(range(2, 9), range(1, 5)):
            with self.subTest(teams=n, courts=c):
                teams, courts = list("甲乙丙丁戊己庚辛")[:n], list("东西南北")[:c]
                reply = call("planner", args(teams, courts))
                self.assertEqual(reply["status"], "accepted")
                schedule = reply["schedule"]
                matches, byes = schedule["matches"], schedule["byes"]
                expected = {frozenset(pair) for pair in itertools.combinations(teams, 2)}
                self.assertCountEqual([frozenset([m["team_a"], m["team_b"]]) for m in matches], expected)
                rounds = set(range(1, n + n % 2))
                self.assertEqual({m["round"] for m in matches}, rounds)
                self.assertCountEqual([b["team"] for b in byes], teams if n % 2 else [])
                for r in rounds:
                    games = [m for m in matches if m["round"] == r]
                    absent = [b["team"] for b in byes if b["round"] == r]
                    self.assertEqual(len(absent), n % 2)
                    self.assertCountEqual([m[k] for m in games for k in ("team_a", "team_b")] + absent, teams)
                    self.assertEqual(len({(m["wave"], m["court"]) for m in games}), n // 2)
                    self.assertTrue(all(m["court"] in courts for m in games))
                    self.assertEqual({m["wave"] for m in games}, set(range(1, (len(games)+c-1)//c + 1)))

    def test_planner_validates_its_own_inputs(self):
        self.check_bad_rosters("planner")

    def test_duplicate_diagnostic_identifies_the_name_without_guessing(self):
        for role in ("leader", "planner"):
            with self.subTest(role=role):
                self.assert_rejected(call(role, args(["松风", "桂花队", "桂花队"], ["馆"])), "桂花队")

    def test_reviewer_accepts_a_handbuilt_schedule_without_planner(self):
        teams, courts, fixture = self.manual()
        result = self.verify(teams, courts, fixture)
        self.assertEqual(result["status"], "accepted")
        self.assertEqual(result["summary"], {"round_count": 3, "match_count": 6, "bye_count": 0,
                                            "team_count": 4, "court_count": 2})

    @staticmethod
    def manual():
        teams, courts = list("甲乙丙丁"), list("东西")
        matches = [{"round": r, "wave": 1, "court": court, "team_a": pair[0], "team_b": pair[1]}
                   for r, pairs in enumerate([("甲乙", "丙丁"), ("丙甲", "丁乙"), ("乙丙", "甲丁")], 1)
                   for court, pair in zip(courts[::-1], pairs)]
        return teams, courts, {"matches": matches[::-1], "byes": []}

    def verify(self, teams, courts, fixture):
        return call("reviewer", {**args(teams, courts), "schedule_json": json.dumps(fixture, ensure_ascii=False)})

    def test_reviewer_rechecks_original_rosters(self):
        self.check_bad_rosters("reviewer")

    def test_reviewer_rejects_malformed_or_ambiguous_handoffs(self):
        teams, courts, draft = self.manual()
        for raw in [draft, "bad json", "[]", "null", "{}", '{"matches":{}, "byes":[]}',
                    '{"matches":[],"byes":null}', json.dumps({"schedule": draft}),
                    json.dumps({**draft, "status": "accepted"}),
                    json.dumps(draft).replace('"round": 3', '"round": 0, "round": 3', 1),
                    json.dumps({**draft, "matches": [None]}),
                    json.dumps({**draft, "matches": [{"round": 1}]}),
                    json.dumps({**draft, "byes": [1]}), json.dumps({**draft, "byes": [{"round": 1}]}),
                    json.dumps({**draft, "matches": [{**draft["matches"][0], "score": 2}]}),
                    "[" * 1200 + "]" * 1200]:
            with self.subTest(raw=str(raw)[:80]):
                self.assert_rejected(call("reviewer", {**args(teams, courts), "schedule_json": raw}))

    def test_pair_coverage_comes_from_original_teams(self):
        teams, courts, valid = self.manual()
        self.assert_rejected(self.verify(teams + ["外"], courts, valid))
        self.assert_rejected(self.verify(teams, courts, {**valid, "matches": valid["matches"][:-1]}), "缺")
        for replacement, reason in [({"team_a": "外"}, "名单"), ({"team_a": []}, "名单"),
                                    ({"team_b": valid["matches"][0]["team_a"]}, "自己"),
                                    ({"team_a": valid["matches"][1]["team_b"],
                                      "team_b": valid["matches"][1]["team_a"]}, "重复")]:
            with self.subTest(replacement=replacement):
                matches = [{**valid["matches"][0], **replacement}, *valid["matches"][1:]]
                self.assert_rejected(self.verify(teams, courts, {**valid, "matches": matches}), reason)

    def test_reviewer_rejects_invalid_timing_courts_and_byes(self):
        teams, courts, valid = self.manual()
        for mods in ({"round": True}, {"round": 0}, {"round": 2}, {"wave": 0},
                     {"wave": False}, {"court": "外馆"}, {"court": []},
                     {"court": valid["matches"][1]["court"]}):
            with self.subTest(mods=mods):
                games = [{**valid["matches"][0], **mods}, *valid["matches"][1:]]
                self.assert_rejected(self.verify(teams, courts, {"matches": games, "byes": []}))
        self.assert_rejected(self.verify(teams, courts, {**valid, "byes": [{"round": 1, "team": teams[0]}]}))
        teams.append("戊")
        odd = call("planner", args(teams, courts))["schedule"]
        self.assertEqual(self.verify(teams, courts, odd)["status"], "accepted")
        for byes in ([], odd["byes"][1:], [odd["byes"][0]] * len(teams),
                     [{**odd["byes"][0], "team": "外队"}, *odd["byes"][1:]],
                     [{**odd["byes"][0], "team": odd["matches"][0]["team_a"]}, *odd["byes"][1:]]):
            with self.subTest(byes=byes):
                self.assert_rejected(self.verify(teams, courts, {**odd, "byes": byes}))

if __name__ == "__main__":
    unittest.main()
