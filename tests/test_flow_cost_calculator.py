"""Delivery byte identity and isolated real-SDK business-suite entrypoint for flow-cost-calculator."""
import hashlib
import importlib.util
import json
from pathlib import Path
import os
import subprocess
import sys
import tempfile
import unittest
import zipfile

ROOT = Path(__file__).resolve().parents[1]
ASSET = ROOT / 'plugins/flow-cost-calculator'
PAYLOAD = ASSET / 'flow-cost-calculator'
EXPECTED_TESTS = 38


class FlowCostCalculatorPackageTests(unittest.TestCase):
    def test_market_archive_matches_source_and_release_record(self):
        expected = {p.relative_to(PAYLOAD).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest()
                    for p in PAYLOAD.rglob('*') if p.is_file()}
        release = ROOT / 'releases/agent-plugin/flow-cost-calculator/1.0.0/flow-cost-calculator-1.0.0.zip'
        prefix = 'flow-cost-calculator/flow-cost-calculator/'
        with zipfile.ZipFile(release) as archive:
            self.assertIsNone(archive.testzip())
            actual = {name[len(prefix):]: hashlib.sha256(archive.read(name)).hexdigest()
                      for name in archive.namelist() if name.startswith(prefix) and not name.endswith('/')}
        self.assertEqual(actual, expected)
        record = json.loads((release.parent / 'artifact.json').read_text(encoding='utf-8'))
        self.assertEqual(record['sha256'], hashlib.sha256(release.read_bytes()).hexdigest())
        self.assertEqual(record['payload_sha256'], expected)

    def test_bundled_license_is_the_pinned_upstream_text(self):
        provenance = json.loads((ASSET / 'provenance.json').read_text(encoding='utf-8'))
        for source in provenance['sources']:
            for item in source['license_evidence']:
                self.assertEqual(hashlib.sha256((PAYLOAD / item['path']).read_bytes()).hexdigest(), item['sha256'])
        self.assertIn('Copyright (c) 2026 Agile Forge (Philip Müller)', (PAYLOAD / 'licenses/agile-forge-praxis-plugin/LICENSE').read_text(encoding='utf-8'))

    def test_real_sdk_business_suite_in_fresh_process(self):
        if importlib.util.find_spec('openjiuwen') is None:
            self.skipTest('Host SDK is not installed in the packaging-only environment')
        with tempfile.TemporaryDirectory(prefix='flowcost-unit-') as working:
            env = dict(os.environ, PYTHONUTF8='1', PYTHONDONTWRITEBYTECODE='1')
            result = subprocess.run([sys.executable, '-B', str(ASSET / 'tests/test_calculators.py')], cwd=working, env=env, text=True,
                                    encoding='utf-8', capture_output=True, timeout=120)
        self.assertEqual(result.returncode, 0, (result.stdout + result.stderr)[-5000:])
        self.assertIn(f'Ran {EXPECTED_TESTS} tests', result.stderr)
        self.assertNotIn('skipped=', result.stderr)


if __name__ == '__main__':
    unittest.main(verbosity=2)
