import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

ASSET = Path(__file__).resolve().parents[1]
PKG = Path(os.environ.get("TRAINING_PAYLOAD", ASSET / ASSET.name))
SCRIPT = PKG / "scripts/review.py"


class ReviewTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.input = self.root / "输入 files"
        self.output = self.root / "输出 files"
        shutil.copytree(PKG / "examples", self.input)
        self.output.mkdir()

    def run_stage(self, stage, expected=0):
        result = subprocess.run(
            [sys.executable, "-B", str(SCRIPT), stage, str(self.input), str(self.output)],
            text=True, encoding="utf-8", capture_output=True, check=False,
            env={**os.environ, "PYTHONIOENCODING": "utf-8"},
        )
        self.assertEqual(result.returncode, expected, result.stdout + result.stderr)
        return result.stdout + result.stderr

    def artifact(self, name):
        return json.loads((self.output / name).read_text(encoding="utf-8"))

    def append(self, name, text):
        with (self.input / name).open('a', encoding='utf-8') as stream:
            stream.write(text)

    def preflight(self):
        result = subprocess.run(
            [sys.executable, '-B', str(SCRIPT), 'validate-json', str(self.input), str(self.output)],
            text=True, encoding='utf-8', capture_output=True, check=False,
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stderr, '')
        self.assertEqual(len(result.stdout.splitlines()), 1)
        payload = json.loads(result.stdout)
        self.assertEqual(payload['protocol'], 'training-qualification-preflight-v1')
        return payload

    def test_host_preflight_explicitly_accepts_unchanged_fixture(self):
        result = self.preflight()
        self.assertEqual((result['status'], result['code']), ('ok', 'validated'))
        self.assertEqual(list(self.output.iterdir()), [])

    def test_host_preflight_identifies_duplicate_without_shell_failure(self):
        shutil.copyfile(ASSET / 'tests/fixtures/duplicate-roster.csv', self.input / 'roster.csv')
        self.assertEqual(self.preflight(), {
            'protocol': 'training-qualification-preflight-v1', 'status': 'rejected',
            'code': 'duplicate_assignment', 'file': 'roster.csv', 'line': 8,
            'message': 'roster.csv 第 8 行：同一班次的人员编号重复。',
        })
        self.assertEqual(list(self.output.iterdir()), [])

    def test_host_preflight_distinguishes_unknown_shift(self):
        self.append('roster.csv', '无此班次,人员甲\n')
        result = self.preflight()
        self.assertEqual((result['status'], result['code'], result['line']), ('rejected', 'unknown_shift', 8))

    def test_host_verdict_retains_chinese_over_an_ansi_bridge(self):
        shutil.copyfile(ASSET / 'tests/fixtures/duplicate-roster.csv', self.input / 'roster.csv')
        raw = subprocess.check_output(
            [sys.executable, '-B', str(SCRIPT), 'validate-json', str(self.input), str(self.output)]
        )
        decoded = json.loads(raw.decode('cp1252', errors='replace'))
        self.assertEqual(decoded['message'], 'roster.csv 第 8 行：同一班次的人员编号重复。')
        self.assertTrue(raw.isascii())
        self.assertEqual(list(self.output.iterdir()), [])

    def test_host_preflight_distinguishes_unavailable_directory(self):
        self.output.rmdir()
        result = self.preflight()
        self.assertEqual((result['status'], result['code']), ('unavailable', 'invalid_workspace'))
        self.assertFalse(self.output.exists())

    def test_valid_pipeline_preserves_evidence_and_empty_shift(self):
        self.run_stage("validate")
        self.assertEqual(list(self.output.iterdir()), [])
        for stage in ("qualify", "coverage", "verify", "publish"):
            self.run_stage(stage)
        results = self.artifact("qualifications.json")["results"]
        self.assertEqual([(r["worker_id"], r["status"]) for r in results], [
            ("人员甲", "qualified"), ("人员乙", "expired"), ("人员丙", "future"),
            ("人员丁", "missing"), ("人员戊", "gap"), ("人员己", "qualified"),
        ])
        self.assertEqual(results[0]["credential_lines"], [2, 3])
        self.assertEqual(results[0]["valid_lines"], [2, 3])
        self.assertEqual(results[0]["roster_line"], 2)
        summary = self.artifact("coverage.json")["results"]
        self.assertEqual([(r["shift_id"], r["assigned"], r["qualified"], r["shortfall"]) for r in summary], [
            ("班次甲", 5, 1, 1), ("班次乙", 1, 1, 0), ("班次丙", 0, 0, 1),
        ])
        text = (self.output / "核验报告.md").read_text(encoding="utf-8")
        self.assertIn("有缺口班次：2 / 3", text)
        self.assertIn("有效期存在空档", text)
        self.assertIn("独立复核", text)

    def test_duplicate_assignment_rejected_before_output(self):
        self.append('roster.csv', '班次甲,人员甲\n')
        self.assertIn('roster.csv 第 8 行：同一班次的人员编号重复', self.run_stage('validate', 2))
        self.assertEqual(list(self.output.iterdir()), [])

    def test_markdown_keeps_similar_identifiers_literal(self):
        self.append('shifts.csv', '班次 _丁_,2026-12-04,岗位 _甲_,培训 _甲_,1\n')
        self.append('roster.csv', '班次 _丁_,人员 _甲_\n班次 _丁_,人员 甲\n')
        self.append('credentials.csv', '人员 _甲_,培训 _甲_,2026-12-01,2026-12-10\n')
        for stage in ('qualify', 'coverage', 'verify', 'publish'):
            self.run_stage(stage)
        report = (self.output / '核验报告.md').read_text(encoding='utf-8')
        self.assertIn('| `班次 _丁_` | 5 | 2026-12-04 | `岗位 _甲_` | `培训 _甲_` |', report)
        self.assertIn('| `班次 _丁_` | `人员 _甲_` | 8 | 有效 |', report)
        self.assertIn('| `班次 _丁_` | `人员 甲` | 9 | 缺少所需培训记录 |', report)

    def test_unknown_shift_rejected(self):
        self.append('roster.csv', '无此班次,人员甲\n')
        self.assertIn('未知班次', self.run_stage('validate', 2))

    def test_reversed_validity_rejected(self):
        self.append('credentials.csv', '人员乙,基础培训,2026-12-01,2026-11-30\n')
        self.assertIn('生效日期晚于到期日期', self.run_stage('validate', 2))

    def test_grade_uses_actual_calendar_day(self):
        self.append('credentials.csv', '人员乙,基础培训,2026-02-29,2026-11-30\n')
        self.assertIn('有效的 YYYY-MM-DD', self.run_stage('validate', 2))

    def test_bom_and_header_only_roster(self):
        (self.input / 'roster.csv').write_bytes(b'\xef\xbb\xbfshift_id,worker_id\r\n')
        self.run_stage('qualify')
        self.run_stage('coverage')
        self.run_stage('verify')
        self.assertEqual([r['shortfall'] for r in self.artifact('coverage.json')['results']], [2, 1, 1])

    def test_coverage_cannot_skip_the_qualification_handoff(self):
        self.assertIn('前序文件', self.run_stage('coverage', 2))
        self.assertEqual(list(self.output.iterdir()), [])

    def test_changed_input_cannot_continue_after_handoff(self):
        self.run_stage('qualify')
        self.append('credentials.csv', '人员己,基础培训,2026-11-01,2027-11-01\n')
        self.assertIn('qualifications.json 与当前输入', self.run_stage('coverage', 2))
        self.assertFalse((self.output / 'coverage.json').exists())

    def test_verifier_rejects_false_headcount(self):
        self.run_stage('qualify')
        self.run_stage('coverage')
        path = self.output / 'coverage.json'
        path.write_text(path.read_text(encoding='utf-8').replace('"qualified": 1', '"qualified": 2', 1), encoding='utf-8')
        self.assertIn('coverage.json 与当前输入', self.run_stage('verify', 2))
        self.assertFalse((self.output / 'verification.json').exists())

    def test_publish_refuses_a_modified_verification_seal(self):
        for stage in ('qualify', 'coverage', 'verify'):
            self.run_stage(stage)
        (self.output / 'verification.json').write_text('{}', encoding='utf-8')
        self.assertIn('verification.json 与当前输入', self.run_stage('publish', 2))
        self.assertFalse((self.output / '核验报告.md').exists())

    def test_preflight_preserves_existing_unrelated_output(self):
        sentinel = self.output / '保留.txt'
        sentinel.write_text('原始内容', encoding='utf-8')
        self.assertIn('不会覆盖现有结果', self.run_stage('validate', 2))
        self.assertEqual(sentinel.read_text(encoding='utf-8'), '原始内容')


if __name__ == "__main__":
    unittest.main()
