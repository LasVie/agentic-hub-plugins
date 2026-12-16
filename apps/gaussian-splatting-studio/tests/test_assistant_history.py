"""Old project migration, paged history and question recovery."""

from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest

SCRIPTS = Path(__file__).resolve().parents[1] / 'gaussian-splatting-studio' / 'scripts'
sys.path.insert(0, str(SCRIPTS))

from assistant_history import AssistantHistory, photo_scope
from studio_project import Project, write_json


REVISION = 'a' * 20
OTHER = 'b' * 20
PHOTO = 'f' * 64


def entry(identity, kind='view', **extra):
    return {'id': identity, 'type': kind, 'createdAt': '2026-12-11T09:00:00+00:00', 'text': '保存中文解说',
            'source': 'workswarm-app-role', 'textMode': 'verified-choice',
            'citations': [{'id': 'source', 'title': '馆方资料', 'url': 'https://example.invalid/object'}], **extra}


class AssistantHistoryTests(unittest.TestCase):
    def setUp(self):
        scratch = TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.root = Path(scratch.name)
        self.history = AssistantHistory(self.root / 'history.sqlite3')

    def test_cursor_pages_and_photo_fingerprint_keep_old_sources(self):
        self.history.publish(None, 'exploration', entry('draft', 'intro', photoKey=[PHOTO]), photo_scope([PHOTO]))
        self.history.publish(None, 'exploration', entry('different-draft', 'intro'), photo_scope(['c' * 64]))
        for index in range(55):
            self.history.publish(REVISION, 'exploration', entry(f'view-{index}'))
        self.history.publish(OTHER, 'stage', entry('checkpoint', 'stage'))
        scope = photo_scope([PHOTO])
        newest = self.history.page(REVISION, scope)
        older = self.history.page(REVISION, scope, before=newest['nextBefore'])
        combined = older['entries'] + newest['entries']
        self.assertEqual((newest['total'], len(combined)), (56, 56))
        self.assertEqual(combined[0]['id'], 'draft')
        self.assertEqual(combined[0]['citations'][0]['title'], '馆方资料')
        self.assertNotIn('photoKey', combined[0])
        self.assertEqual(len({row['sequence'] for row in combined}), 56)
        cursor = newest['latestSequence']
        self.history.publish(REVISION, 'stage', entry('recent', 'stage'))
        self.assertEqual(self.history.page(REVISION, scope, after=cursor)['entries'][0]['id'], 'recent')

    def test_unanswered_status_advances_cursor_and_success_supersedes_question(self):
        self.history.submit_question(REVISION, 'answer-one', '来源是什么？')
        initial = self.history.info(REVISION)['latestSequence']
        self.history.close_question('answer-one', 'failed')
        failed, = self.history.page(REVISION, after=initial)['entries']
        self.assertEqual((failed['status'], failed['question']), ('failed', '来源是什么？'))
        self.history.submit_question(REVISION, 'answer-two', '用哪些照片？')
        self.history.publish(REVISION, 'exploration', entry('answer-two', 'answer', question='用哪些照片？'), answered='answer-two')
        rows = self.history.page(REVISION)['entries']
        self.assertEqual([row['id'] for row in rows], ['answer-one:question', 'answer-two'])
        self.history.submit_question(REVISION, 'answer-three', '这个标注在哪里？')
        self.history = AssistantHistory(self.history.path)
        interrupted = self.history.page(REVISION)['entries'][-1]
        self.assertEqual((interrupted['question'], interrupted['status']), ('这个标注在哪里？', 'interrupted'))

    def test_migration_retains_duplicate_event_values_and_reopen_is_idempotent(self):
        root = self.root / 'project'
        root.mkdir()
        record = entry('retained')
        state = {'schema': 'gaussian-studio/project-v1', 'photos': [], 'runs': [], 'active': None,
                 'exploration': {'state': 'healthy', 'entries': [record] * 21}}
        write_json(root / 'project.json', state)
        project = Project(root, self.root)
        try:
            self.assertEqual(project.history.info(None)['total'], 21)
            self.assertEqual(len(project.data['exploration']['entries']), 12)
        finally:
            project.stop()
        reopened = Project(root, self.root)
        try:
            self.assertEqual(reopened.history.info(None)['total'], 21)
            rows = reopened.history.export()
            self.assertEqual(len({row['sequence'] for row in rows}), 21)
            self.assertTrue(all(row['citations'] == record['citations'] for row in rows))
        finally:
            reopened.stop()


if __name__ == '__main__':
    unittest.main()
