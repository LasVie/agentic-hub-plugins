import asyncio
import ctypes
from hashlib import sha256
import json
import os
from pathlib import Path
from runpy import run_path
import shutil
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

ASSET = Path(__file__).resolve().parents[1]
PACKAGE = Path(os.environ.get('TRAINING_PAYLOAD', ASSET / ASSET.name))
LOADER = os.environ.get('WORKSWARM_GROUP_LOADER')


@unittest.skipUnless(LOADER, 'Set WORKSWARM_GROUP_LOADER in a compatible SDK environment')
class NativeToolTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from openjiuwen.harness.resources.extension_resolver import resolve_agent_template_parts  # pyright: ignore[reportMissingImports]
        from openjiuwen.harness.schema.build_context import BuildContext  # pyright: ignore[reportMissingImports]

        assert LOADER
        loader = run_path(LOADER)['load_agent_group_package']
        roles = loader(PACKAGE)
        cls.tools = {}
        for role, spec in roles.items():
            parts = resolve_agent_template_parts(spec, BuildContext(language='cn'))
            cls.tools[role] = {tool.card.name: tool for tool in parts.tools}

    def setUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.source = Path(temporary.name) / '输入 文件 $样例'
        self.output = Path(temporary.name) / '输出 文件 & 结果'
        shutil.copytree(PACKAGE / 'examples', self.source)
        self.output.mkdir()
        self.args = {'input_dir': str(self.source), 'output_dir': str(self.output)}

    def invoke(self, role, name, args=None):
        tool = self.tools[role][name]
        with patch('subprocess.Popen', side_effect=AssertionError('no subprocess in stage execution')), \
             patch('os.system', side_effect=AssertionError('no shell in stage execution')):
            return asyncio.run(tool.invoke(self.args if args is None else args))

    def test_manifest_tool_scopes_and_pipeline_without_a_shell(self):
        self.assertEqual({role: set(tools) for role, tools in self.tools.items()}, {
            'leader': {'training_preflight', 'training_publish'},
            'qualifications': {'training_qualify'}, 'coverage': {'training_coverage'}, 'verifier': {'training_verify'},
        })
        outcome = self.invoke('leader', 'training_preflight')
        self.assertEqual((outcome['success'], outcome['status'], outcome['code']), (True, 'ok', 'validated'))
        self.assertEqual(list(self.output.iterdir()), [])
        for role, name, filename in (
            ('qualifications', 'training_qualify', 'qualifications.json'),
            ('coverage', 'training_coverage', 'coverage.json'),
            ('verifier', 'training_verify', 'verification.json'),
            ('leader', 'training_publish', '核验报告.md'),
        ):
            outcome = self.invoke(role, name)
            self.assertTrue(outcome['success'], outcome)
            report = self.output / filename
            self.assertEqual(outcome['absolute_path'], str(report))
            self.assertEqual(outcome['sha256'], sha256(report.read_bytes()).hexdigest())
        coverage = json.loads((self.output/'coverage.json').read_bytes())
        self.assertEqual([r['shortfall'] for r in coverage['results']], [1, 0, 1])

    def test_readable_duplicate_result_and_no_outputs(self):
        shutil.copyfile(ASSET/'tests/fixtures/duplicate-roster.csv', self.source/'roster.csv')
        result = self.invoke('leader', 'training_preflight')
        self.assertEqual((result['success'], result['status'], result['code'], result['file'], result['line']),
                         (False, 'rejected', 'duplicate_assignment', 'roster.csv', 8))
        self.assertIn('同一班次的人员编号重复', result['message'])
        self.assertEqual(list(self.output.iterdir()), [])

    def test_rejects_relative_paths_and_extra_stage_argument(self):
        for kwargs in ({**self.args, 'output_dir': 'relative'}, {**self.args, 'stage': 'publish'}):
            verdict = self.invoke('leader', 'training_preflight', kwargs)
            self.assertFalse(verdict['success'])
            self.assertEqual(verdict['code'], 'invalid_arguments')
        self.assertEqual(list(self.output.iterdir()), [])

    def test_does_not_bypass_previous_handoff(self):
        verdict = self.invoke('coverage', 'training_coverage')
        self.assertFalse(verdict['success'])
        self.assertEqual(verdict['code'], 'invalid_output')
        self.assertEqual(list(self.output.iterdir()), [])

    @unittest.skipUnless(os.name == 'nt', 'Windows drive classification')
    def test_windows_checks_both_drives_before_resolving_paths(self):
        for key in self.args:
            with self.subTest(argument=key), patch.object(
                ctypes.windll.kernel32, 'GetDriveTypeW',  # pyright: ignore[reportAttributeAccessIssue]
                side_effect=lambda root: 4 if root.value == 'Z:\\' else 3,
            ), patch.object(Path, 'resolve', autospec=True, side_effect=(self.source, self.output, self.source, self.output)) as resolve:
                verdict = self.invoke('leader', 'training_preflight', {**self.args, key: 'Z:\\共享目录'})
                self.assertEqual((verdict['success'], verdict['code']), (False, 'nonlocal_directory'))
                resolve.assert_not_called()
        self.assertEqual(list(self.output.iterdir()), [])

    @unittest.skipUnless(os.name == 'nt', 'Windows drive classification')
    def test_windows_checks_resolved_paths_before_reading_or_writing(self):
        for key in self.args:
            for target in (Path('Z:/共享目录'), Path('\\\\example.invalid\\share\\目录')):
                def resolve(path, *, strict=False):
                    return target if path == Path(self.args[key]) else path

                with self.subTest(argument=key, target=target), patch.object(
                    ctypes.windll.kernel32, 'GetDriveTypeW',  # pyright: ignore[reportAttributeAccessIssue]
                    side_effect=lambda root: 4 if root.value == 'Z:\\' else 3,
                ), patch.object(Path, 'resolve', autospec=True, side_effect=resolve), patch.object(
                    Path, 'is_dir', return_value=False,
                ) as is_dir:
                    verdict = self.invoke('leader', 'training_preflight')
                    self.assertEqual((verdict['success'], verdict['code']), (False, 'nonlocal_directory'))
                    is_dir.assert_not_called()
        self.assertEqual(list(self.output.iterdir()), [])


if __name__ == '__main__':
    unittest.main()
