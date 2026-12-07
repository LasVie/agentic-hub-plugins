import csv
from hashlib import sha256
import io
import json
import os
from pathlib import Path
from runpy import run_path
import shutil
import tempfile
import time
import unittest
from contextlib import redirect_stderr

ASSET = Path(__file__).resolve().parents[1]
PAYLOAD = Path(os.environ.get("SEATING_PAYLOAD", ASSET / ASSET.name))
FIXTURES = ASSET / "tests" / "fixtures"
ENGINE = run_path(str(PAYLOAD / "scripts" / "seating.py"))
SeatingError = ENGINE["SeatingError"]
STAGES = ("preflight", "intake", "plan", "verify", "publish")


class SeatingCase(unittest.TestCase):
    def setUp(self):
        scratch = ASSET / ".local" / "test-runs"
        scratch.mkdir(parents=True, exist_ok=True)
        storage = tempfile.TemporaryDirectory(dir=scratch)
        self.addCleanup(storage.cleanup)
        root = Path(storage.name)
        self.source = root / "输入 目录 $样例"
        self.output = root / "输出 目录 &结果"
        shutil.copytree(PAYLOAD / "examples", self.source)
        self.output.mkdir()

    def run_stage(self, stage, output=None):
        return ENGINE["run"](stage, self.source.resolve(), (output or self.output).resolve())

    def run_all(self, output=None):
        for stage in STAGES:
            self.run_stage(stage, output)
        return self.read_json("plan.json", output), self.read_json("verification.json", output)

    def read_json(self, name, output=None):
        return json.loads(((output or self.output) / name).read_text(encoding="utf-8"))

    def guests(self):
        return {r["guest_id"]: r for r in csv.DictReader(io.StringIO((self.source / "guests.csv").read_text(encoding="utf-8-sig")))}

    def rewrite(self, name, transform):
        path = self.source / name
        path.write_text(transform(path.read_text(encoding="utf-8")), encoding="utf-8", newline="")

    def set_rules(self, **changes):
        rules = json.loads((self.source / "seating_rules.json").read_text(encoding="utf-8"))
        rules.update(changes)
        (self.source / "seating_rules.json").write_text(json.dumps(rules, ensure_ascii=False), encoding="utf-8")

    def assert_rejected(self, code, stage="preflight"):
        with self.assertRaises(SeatingError) as caught:
            self.run_stage(stage)
        self.assertEqual(caught.exception.code, code)
        record = self.output / "preflight_rejected.json"
        if stage == "preflight" and caught.exception.status == "rejected":
            self.assertEqual(json.loads(record.read_text(encoding="utf-8"))["code"], code)
            record.unlink()
        return caught.exception


class PlanModeTests(SeatingCase):
    def test_example_wedding_seats_every_attending_guest_without_violations(self):
        plan, verification = self.run_all()
        self.assertEqual(plan["mode"], "plan")
        self.assertEqual(len(plan["assignments"]), 40)
        self.assertEqual(plan["violations"], [])
        self.assertEqual(plan["unplaced"], [])
        self.assertEqual(verification["violation_count"], 0)
        seat = {a["guest_id"]: a["table_id"] for a in plan["assignments"]}
        self.assertEqual({seat[g] for g in ("G001", "G002", "G003", "G004", "G005", "G006", "G007", "G008")}, {"T01"})
        self.assertIn(seat["G012"], {"T02", "T05"})
        self.assertIn(seat["G019"], {"T02", "T05"})
        self.assertEqual(seat["G011"], seat["G010"])
        self.assertEqual(len({seat["G033"], seat["G035"], seat["G036"]}), 1)
        self.assertNotEqual(seat["G024"], seat["G028"])
        self.assertNotEqual(seat["G039"], seat["G042"])
        self.assertNotIn("G023", seat)
        self.assertNotIn("G029", seat)
        counts = {t["table_id"]: t["seated"] for t in verification["tables"]}
        self.assertEqual(sum(counts.values()), 40)
        self.assertLessEqual(max(counts[t] for t in ("T02", "T03", "T04", "T05")) - min(counts[t] for t in ("T02", "T03", "T04", "T05")), 2)

    def test_no_used_table_exceeds_the_empty_seat_limit_when_balance_is_possible(self):
        plan, _ = self.run_all()
        limit = int(json.loads((self.source / "seating_rules.json").read_text(encoding="utf-8"))["max_empty_seats"])
        seated = {}
        for a in plan["assignments"]:
            seated[a["table_id"]] = seated.get(a["table_id"], 0) + 1
        capacity = {r["table_id"]: int(r["capacity"]) for r in csv.DictReader(
            io.StringIO((self.source / "tables.csv").read_text(encoding="utf-8-sig")))}
        self.assertTrue(all(capacity[t] - n <= limit for t, n in seated.items()), seated)
        self.assertNotIn("超过设定上限", (self.output / "核验报告.md").read_text(encoding="utf-8"))

    def test_bundled_examples_and_host_workspace_are_refused(self):
        with self.assertRaises(SeatingError) as caught:
            ENGINE["run"]("preflight", (PAYLOAD / "examples").resolve(), self.output.resolve())
        self.assertEqual(caught.exception.code, "reserved_directory")
        hosted = self.source.parent / ".agent_teams" / "work"
        shutil.copytree(self.source, hosted)
        with self.assertRaises(SeatingError) as caught:
            ENGINE["run"]("preflight", hosted.resolve(), self.output.resolve())
        self.assertEqual(caught.exception.code, "reserved_directory")
        self.assertEqual(list(self.output.iterdir()), [])

    def test_deliverables_are_chinese_complete_and_hash_bound(self):
        self.run_all()
        names = sorted(p.name for p in self.output.iterdir())
        self.assertEqual(names, sorted(["preflight.json", "intake.json", "plan.json", "verification.json",
                                        "座位表.csv", "每桌餐食统计.csv", "座位卡清单.csv", "核验报告.md", "审计记录.json"]))
        report = (self.output / "核验报告.md").read_text(encoding="utf-8")
        for text in ("张伟与李娜婚宴", "独立复核一致", "待定回复 2 人", "G032、G038（林静）", "不替代主办方的最终确认"):
            self.assertIn(text, report)
        meals = list(csv.reader(io.StringIO((self.output / "每桌餐食统计.csv").read_text(encoding="utf-8-sig"))))
        self.assertEqual(meals[0], ["桌号", "类型", "容量", "已安排", "空余", "标准", "素食", "清真", "儿童餐"])
        self.assertEqual(meals[-1], ["合计", "", "50", "40", "10", "33", "4", "1", "2"])
        cards = list(csv.reader(io.StringIO((self.output / "座位卡清单.csv").read_text(encoding="utf-8-sig"))))
        self.assertEqual(len(cards), 41)
        audit = self.read_json("审计记录.json")
        for name, value in audit["output_sha256"].items():
            self.assertEqual(sha256((self.output / name).read_bytes()).hexdigest(), value)
        for name, value in audit["handoff_sha256"].items():
            self.assertEqual(sha256((self.output / name).read_bytes()).hexdigest(), value)
        self.assertEqual(audit["counts"], {"seated": 40, "violations": 0, "unplaced_units": 0})

    def test_same_input_gives_identical_plan(self):
        first, _ = self.run_all()
        second_output = self.output.parent / "second"
        second_output.mkdir()
        second, _ = self.run_all(second_output)
        self.assertEqual(first["assignments"], second["assignments"])
        self.assertEqual((self.output / "座位表.csv").read_bytes(), (second_output / "座位表.csv").read_bytes())

    def test_contradictory_rules_leave_the_unit_unseated_with_reason(self):
        shutil.copy(FIXTURES / "conflict_seating_rules.json", self.source / "seating_rules.json")
        plan, verification = self.run_all()
        self.assertEqual([u["members"] for u in plan["unplaced"]], [["G009", "G010", "G011"]])
        self.assertIn("G010 与 G011 被要求分桌", plan["unplaced"][0]["reasons"][0])
        self.assertEqual({v["kind"] for v in plan["violations"]}, {"出席宾客未安排"})
        self.assertEqual(verification["violation_count"], 3)
        self.assertIn("G009、G010、G011：G010 与 G011 被要求分桌", (self.output / "核验报告.md").read_text(encoding="utf-8"))

    def test_capacity_shortage_reports_nearest_table_and_blockers(self):
        self.rewrite("tables.csv", lambda t: t.replace("T05,12,普通,是", "T05,1,普通,是"))
        plan, _ = self.run_all()
        self.assertTrue(plan["unplaced"])
        for unit in plan["unplaced"]:
            self.assertEqual(unit["reasons"], ["没有同时满足全部硬性规则的空位"])
            self.assertTrue(unit["nearest_table"])
            self.assertTrue(unit["nearest_blockers"])
        self.assertEqual(sum(len(u["members"]) for u in plan["unplaced"]) + len(plan["assignments"]), 40)

    def test_guardian_not_attending_and_missing_head_table_are_conflicts(self):
        self.rewrite("guests.csv", lambda t: t.replace("G021,何静,P12,新娘家人,出席", "G021,何静,P12,新娘家人,不出席"))
        self.rewrite("tables.csv", lambda t: t.replace("T01,8,主桌,是", "T01,8,普通,是"))
        plan, _ = self.run_all()
        reasons = {u["unit_id"]: u["reasons"] for u in plan["unplaced"]}
        self.assertIn("G022 的监护人 G021 未确认出席", reasons["G020"])
        self.assertIn("没有同时满足主桌与无障碍条件的桌位", reasons["G001"])

    def test_large_banquet_is_fully_seated_quickly(self):
        rows = [["guest_id", "name", "party", "group", "rsvp", "meal", "accessible_seat", "head_table", "guardian_id"]]
        for i in range(1, 121):
            party = f"P{(i + 1) // 2:03d}" if i <= 60 else f"P{i:03d}"
            rows.append([f"G{i:03d}", f"宾客{i}", party, f"分组{i % 9}", "出席", "素食" if i % 7 == 0 else "标准",
                         "是" if i % 25 == 0 else "否", "是" if i <= 10 else "否", ""])
        with (self.source / "guests.csv").open("w", encoding="utf-8", newline="") as stream:
            csv.writer(stream).writerows(rows)
        tables = [["table_id", "capacity", "kind", "accessible"], ["T00", "10", "主桌", "是"]]
        tables += [[f"T{i:02d}", "10", "普通", "是" if i <= 3 else "否"] for i in range(1, 12)]
        with (self.source / "tables.csv").open("w", encoding="utf-8", newline="") as stream:
            csv.writer(stream).writerows(tables)
        self.set_rules(keep_together=[["G101", "G102", "G103"]], keep_apart=[["G011", "G013"], ["G050", "G052"]])
        started = time.perf_counter()
        plan, verification = self.run_all()
        self.assertLess(time.perf_counter() - started, 30)
        self.assertEqual((len(plan["assignments"]), plan["violations"], plan["unplaced"]), (120, [], []))
        self.assertEqual(verification["violation_count"], 0)


class ReviewModeTests(SeatingCase):
    def test_user_chart_violations_are_listed_and_independently_confirmed(self):
        shutil.copy(FIXTURES / "review_seating_chart.csv", self.source / "seating_chart.csv")
        plan, verification = self.run_all()
        self.assertEqual(plan["mode"], "review")
        found = {(v["kind"], v["table_id"], tuple(v["guests"])) for v in plan["violations"]}
        self.assertEqual(found, {
            ("出席宾客未安排", "", ("G041",)),
            ("分桌要求未满足", "T04", ("G024", "G028")),
            ("同行宾客被拆桌", "", ("G009", "G010", "G011")),
            ("无障碍需求未满足", "T03", ("G019",)),
            ("未与监护人同桌", "T04", ("G010", "G011")),
            ("非出席宾客占座", "T05", ("G029",)),
        })
        self.assertEqual(verification["violation_count"], 6)
        self.assertEqual([u["members"] for u in plan["unplaced"]], [["G041"]])
        self.assertIn("复核用户提供的座位表", (self.output / "核验报告.md").read_text(encoding="utf-8"))

    def test_overfull_table_and_head_table_misuse_are_reported(self):
        lines = ["guest_id,table_id"] + [f"G{i:03d},T01" for i in range(1, 10)]
        (self.source / "seating_chart.csv").write_text("\n".join(lines) + "\n", encoding="utf-8")
        plan, _ = self.run_all()
        kinds = {v["kind"] for v in plan["violations"]}
        self.assertTrue({"超出桌位容量", "非主桌宾客坐主桌", "出席宾客未安排"} <= kinds)

    def test_empty_chart_is_a_review_with_every_guest_unplaced(self):
        (self.source / "seating_chart.csv").write_text("guest_id,table_id\n", encoding="utf-8")
        plan, _ = self.run_all()
        self.assertEqual(plan["assignments"], [])
        self.assertEqual(len([v for v in plan["violations"] if v["kind"] == "出席宾客未安排"]), 40)


class VerificationTests(SeatingCase):
    def tamper_plan(self, change):
        for stage in ("preflight", "intake", "plan"):
            self.run_stage(stage)
        path = self.output / "plan.json"
        plan = json.loads(path.read_text(encoding="utf-8"))
        change(plan)
        path.write_bytes(ENGINE["json_bytes"](plan))

    def test_moved_guest_with_unchanged_violation_list_fails(self):
        def move(plan):
            for a in plan["assignments"]:
                if a["guest_id"] == "G019":
                    a["table_id"] = "T03"
        self.tamper_plan(move)
        error = self.assert_rejected("verification_mismatch", "verify")
        self.assertIn("违规清单", str(error))
        self.assertFalse((self.output / "verification.json").exists())

    def test_hidden_violation_in_plan_mode_fails(self):
        def move(plan):
            for a in plan["assignments"]:
                if a["guest_id"] == "G019":
                    a["table_id"] = "T03"
            plan["violations"] = ENGINE["independent_violations"](
                json.loads((self.output / "intake.json").read_text(encoding="utf-8")), plan["assignments"])
        self.tamper_plan(move)
        self.assert_rejected("verification_mismatch", "verify")

    def test_seatable_guest_left_unplaced_fails(self):
        def drop(plan):
            plan["assignments"] = [a for a in plan["assignments"] if a["guest_id"] != "G041"]
            plan["unplaced"] = [{"unit_id": "G041", "members": ["G041"], "reasons": ["没有同时满足全部硬性规则的空位"],
                                 "nearest_table": "", "nearest_blockers": []}]
            plan["violations"] = ENGINE["independent_violations"](
                json.loads((self.output / "intake.json").read_text(encoding="utf-8")), plan["assignments"])
        self.tamper_plan(drop)
        error = self.assert_rejected("verification_mismatch", "verify")
        self.assertIn("G041 实际可坐", str(error))

    def test_false_conflict_claim_is_caught(self):
        def fake_conflict(plan):
            plan["assignments"] = [a for a in plan["assignments"] if a["guest_id"] != "G041"]
            for unit in plan["units"]:
                if unit["unit_id"] == "G041":
                    unit["conflicts"] = ["虚构的冲突"]
            plan["unplaced"] = [{"unit_id": "G041", "members": ["G041"], "reasons": ["虚构的冲突"],
                                 "nearest_table": "", "nearest_blockers": []}]
            plan["violations"] = ENGINE["independent_violations"](
                json.loads((self.output / "intake.json").read_text(encoding="utf-8")), plan["assignments"])
        self.tamper_plan(fake_conflict)
        error = self.assert_rejected("verification_mismatch", "verify")
        self.assertIn("独立复核未发现冲突", str(error))

    def test_merged_units_are_caught(self):
        def merge(plan):
            first, second = plan["units"][-2], plan["units"][-1]
            first["members"] = sorted(first["members"] + second["members"])
            plan["units"].remove(second)
        self.tamper_plan(merge)
        error = self.assert_rejected("verification_mismatch", "verify")
        self.assertIn("同桌单元划分", str(error))

    def test_reformatted_handoff_is_rejected(self):
        for stage in ("preflight", "intake", "plan"):
            self.run_stage(stage)
        path = self.output / "plan.json"
        path.write_text(json.dumps(json.loads(path.read_text(encoding="utf-8"))), encoding="utf-8")
        self.assert_rejected("noncanonical_handoff", "verify")

    def test_publish_rejects_plan_that_differs_from_engine(self):
        for stage in ("preflight", "intake", "plan", "verify"):
            self.run_stage(stage)
        path = self.output / "plan.json"
        plan = json.loads(path.read_text(encoding="utf-8"))
        plan["assignments"][0]["seat_no"] = 99
        path.unlink()
        path.write_bytes(ENGINE["json_bytes"](plan))
        self.assert_rejected("stale_plan", "publish")
        self.assertFalse((self.output / "核验报告.md").exists())


class InputValidationTests(SeatingCase):
    def test_stage_order_and_changed_inputs_fail_closed(self):
        self.assert_rejected("invalid_handoff", "intake")
        self.run_stage("preflight")
        self.rewrite("tables.csv", lambda t: t.replace("T04,10", "T04,9"))
        self.assert_rejected("stale_preflight", "intake")

    def test_preflight_needs_an_empty_output_directory(self):
        (self.output / "旧文件.txt").write_text("x", encoding="utf-8")
        self.assert_rejected("output_not_empty")

    def test_existing_handoff_is_not_overwritten(self):
        self.run_stage("preflight")
        self.run_stage("intake")
        self.assert_rejected("handoff_exists", "intake")

    def test_rejections_name_file_and_line(self):
        cases = [
            ("guests.csv", lambda t: t.replace("G002,李娜", "G001,李娜"), "duplicate_guest_id", 3),
            ("guests.csv", lambda t: t.replace("guest_id,name", "id,name"), "invalid_header", 1),
            ("guests.csv", lambda t: t.replace("G004,王秀英,P02,新郎家人,出席,素食", "G004,王秀英,P02,新郎家人,出席,海鲜"), "invalid_value", 5),
            ("guests.csv", lambda t: t.replace("儿童餐,否,否,G010", "儿童餐,否,否,G999"), "invalid_guardian", 12),
            ("guests.csv", lambda t: t.replace("G005,李志强,P03,新娘家人,出席", "G005,李志强,P03,新娘家人,来"), "invalid_value", 6),
            ("guests.csv", lambda t: t.replace("G006,陈丽", "G 006,陈丽"), "invalid_id", 7),
            ("tables.csv", lambda t: t.replace("T03,10", "T03,0"), "invalid_capacity", 4),
            ("tables.csv", lambda t: t.replace("T04,10", "T02,10"), "duplicate_table_id", 5),
            ("tables.csv", lambda t: t.replace("T05,12,普通,是", "T05,12,包间,是"), "invalid_value", 6),
        ]
        for name, change, code, line in cases:
            with self.subTest(code=code, file=name):
                original = (self.source / name).read_text(encoding="utf-8")
                self.rewrite(name, change)
                error = self.assert_rejected(code)
                self.assertEqual((error.file, error.line), (name, line))
                self.assertEqual(list(self.output.iterdir()), [])
                (self.source / name).write_text(original, encoding="utf-8", newline="")

    def test_manual_duplicate_id_fixture_is_rejected_before_any_handoff(self):
        shutil.copy(FIXTURES / "duplicate_id_guests.csv", self.source / "guests.csv")
        error = self.assert_rejected("duplicate_guest_id")
        self.assertEqual((error.file, error.line), ("guests.csv", 39))
        self.assertIn("G032 与第 33 行重复", str(error))
        self.assertEqual(list(self.output.iterdir()), [])

    def test_rejection_is_recorded_and_locks_the_output_directory(self):
        shutil.copy(FIXTURES / "duplicate_id_guests.csv", self.source / "guests.csv")
        with self.assertRaises(SeatingError):
            self.run_stage("preflight")
        self.assertEqual([p.name for p in self.output.iterdir()], ["preflight_rejected.json"])
        record = self.read_json("preflight_rejected.json")
        self.assertEqual((record["code"], record["file"], record["line"]), ("duplicate_guest_id", "guests.csv", 39))
        fixed = self.source.parent / "input_fixed"
        shutil.copytree(PAYLOAD / "examples", fixed)
        for stage in STAGES:
            with self.subTest(stage=stage), self.assertRaises(SeatingError) as caught:
                ENGINE["run"](stage, fixed.resolve(), self.output.resolve())
            self.assertEqual(caught.exception.code, "preflight_rejected")
        self.assertEqual([p.name for p in self.output.iterdir()], ["preflight_rejected.json"])

    def test_directory_problems_do_not_write_a_rejection_record(self):
        (self.output / "已有文件.txt").write_text("x", encoding="utf-8")
        self.assert_rejected("output_not_empty")
        self.assertEqual([p.name for p in self.output.iterdir()], ["已有文件.txt"])

    def test_rule_file_problems(self):
        original = (self.source / "seating_rules.json").read_text(encoding="utf-8")
        cases = [
            ('{"event_name": "a", "event_name": "b"}', "duplicate_json_key"),
            ('{"event_name": "a"}', "invalid_rules"),
            (original.replace('["G024", "G028"]', '["G024", "G999"]'), "unknown_rule_guest"),
            (original.replace('["G024", "G028"]', '["G024", "G028", "G001"]'), "invalid_rules"),
            (original.replace('"max_empty_seats": "3"', '"max_empty_seats": 3'), "invalid_rules"),
            (original.replace('"标准", "素食"', '"标准", "标准"'), "invalid_rules"),
            ("不是 JSON", "invalid_rules"),
        ]
        for text, code in cases:
            with self.subTest(code=code, text=text[:30]):
                (self.source / "seating_rules.json").write_text(text, encoding="utf-8")
                self.assert_rejected(code)

    def test_chart_problems(self):
        cases = [
            ("guest_id,table_id\nG001,T09\n", "unknown_chart_table", 2),
            ("guest_id,table_id\nG777,T01\n", "unknown_chart_guest", 2),
            ("guest_id,table_id\nG001,T01\nG001,T02\n", "duplicate_chart_guest", 3),
            ("guest,table\nG001,T01\n", "invalid_header", 1),
        ]
        for text, code, line in cases:
            with self.subTest(code=code):
                (self.source / "seating_chart.csv").write_text(text, encoding="utf-8")
                error = self.assert_rejected(code)
                self.assertEqual(error.line, line)

    def test_malformed_csv_content(self):
        cases = [
            (lambda t: t.replace("G007,赵磊,P04", "G007,,P04"), "blank_field"),
            (lambda t: t.replace("G007,赵磊,P04", "G007,\"赵\n磊\",P04"), "control_character"),
            (lambda t: t.replace("G007,赵磊,P04", "G007,赵磊,P04,多余"), "invalid_row"),
            (lambda t: t.replace("G007,赵磊", "G007," + "长" * 65), "field_too_long"),
        ]
        for change, code in cases:
            with self.subTest(code=code):
                original = (self.source / "guests.csv").read_text(encoding="utf-8")
                self.rewrite("guests.csv", change)
                self.assert_rejected(code)
                (self.source / "guests.csv").write_text(original, encoding="utf-8", newline="")
        (self.source / "guests.csv").write_bytes(b"\xff\xfe bad")
        self.assert_rejected("invalid_encoding")

    def test_missing_input_and_row_limit(self):
        (self.source / "tables.csv").unlink()
        self.assert_rejected("missing_input")
        rows = ["table_id,capacity,kind,accessible"] + [f"T{i:03d},5,普通,否" for i in range(61)]
        (self.source / "tables.csv").write_text("\n".join(rows) + "\n", encoding="utf-8")
        self.assert_rejected("row_limit")

    def test_byte_order_mark_is_accepted_and_formula_text_is_neutralised(self):
        self.rewrite("guests.csv", lambda t: "﻿" + t.replace("G040,韩梅", "G040,=HYPERLINK(1)"))
        self.run_all()
        table = (self.output / "座位表.csv").read_text(encoding="utf-8-sig")
        self.assertIn("'=HYPERLINK(1)", table)
        self.assertNotIn(",=HYPERLINK", table)

    def test_existing_delivery_blocks_publish(self):
        for stage in ("preflight", "intake", "plan", "verify"):
            self.run_stage(stage)
        (self.output / "座位表.csv").write_text("旧", encoding="utf-8")
        self.assert_rejected("delivery_exists", "publish")
        self.assertFalse((self.output / "核验报告.md").exists())


class CommandLineTests(SeatingCase):
    def test_cli_runs_and_reports_chinese_errors(self):
        stderr = io.StringIO()
        with redirect_stderr(stderr):
            code = ENGINE["main"](["intake", "--input-dir", str(self.source.resolve()), "--output-dir", str(self.output.resolve())])
        self.assertEqual(code, 2)
        self.assertIn("座位核验停止：交接文件缺失或无效：preflight.json", stderr.getvalue())
        with redirect_stderr(io.StringIO()):
            self.assertEqual(ENGINE["main"](["preflight", "--input-dir", "relative", "--output-dir", str(self.output)]), 2)
        for stage in STAGES:
            self.assertEqual(ENGINE["main"]([stage, "--input-dir", str(self.source.resolve()), "--output-dir", str(self.output.resolve())]), 0)


if __name__ == "__main__":
    unittest.main()
