"""Stage policy and persistence tests. Model responses here are controlled test doubles."""

import hashlib
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from threading import Event
from time import monotonic, sleep
import unittest
from unittest.mock import patch

SCRIPTS = Path(__file__).resolve().parents[1] / 'gaussian-splatting-studio' / 'scripts'
sys.path.insert(0, str(SCRIPTS))
from ai_feed import FeedCoordinator, new_feed, next_check, restore_feed
from exploration import Exploration
from studio_project import Project


REVISION = 'a' * 20


def revision(stage='complete', identity=REVISION):
    return {'id': identity, 'stage': stage, 'aligned': True, 'steps': 2500, 'step': 2500,
            'inputDigest': hashlib.sha256(b'').hexdigest(), 'findings': [],
            'aiFeed': new_feed(), 'advice': {'state': 'idle'},
            'snapshots': [{'step': 100, 'count': 1500}, {'step': 2500, 'count': 9200}],
            'metrics': [], 'resource': {'peakRssBytes': 512 * 1024**2}}


def wait_until(test, seconds=3):
    deadline = monotonic() + seconds
    while monotonic() < deadline:
        if test():
            return True
        sleep(0.02)
    return False


class StagePolicyTest(unittest.TestCase):
    def test_declared_focus_can_change_wording_and_exact_observed_evidence(self):
        run = revision('aligning')
        run['featureStats'] = {'images': 22, 'keypoints': 10123, 'verifiedPairs': 35, 'inlierMatches': 3000}
        run['photoIds'] = ['private-active-id']
        check = next_check(run, None, {})
        self.assertEqual(check.key, 'align-matching')
        one, two = check.pick('A'), check.pick('ACTION=B')
        self.assertNotEqual(one.text, two.text)
        self.assertIn('35', two.text)
        self.assertIn('3000', check.prompt())
        self.assertNotIn('private-active-id', check.prompt())
        self.assertIsNone(check.pick('B：还有一片未知几何'))
        self.assertIsNone(check.pick('C'))
        self.assertIsNone(check.pick('ACTION=A\nACTION=B'))

    def test_alignment_phase_links_measured_frame_and_marks_actual_gap(self):
        run = revision('aligning')
        run['alignmentFrames'] = [{'frame': 9, 'registered': 18, 'total': 25, 'points': 2200}]
        preview = next_check(run, None, {}).pick('A')
        self.assertEqual(preview.targets, ({'kind': 'alignment-frame', 'frame': 9},))
        self.assertEqual(preview.assessment, 'informational')
        run['aiFeed'].update(attempted=['align-features', 'align-matching', 'align-poses'], lastAlignmentFrame=9)
        self.assertIsNone(next_check(run, None, {}))
        run['alignmentFrames'].append({'frame': 10, 'registered': 20, 'total': 25, 'points': 3400})
        self.assertEqual(next_check(run, None, {}).key, 'align-frame-10')
        run.update(stage='checkpoint', findings=[{'id': 'gap-1', 'degrees': 90, 'bearing': 30, 'bins': [1, 2, 3]}])
        measurement = {'summary': {'registered': 18, 'total': 25, 'points': 2200, 'components': 1,
                                   'meanReprojectionError': 0.34}}
        next_step = next_check(run, measurement, {}).pick('B')
        self.assertEqual(next_step.assessment, 'attention')
        self.assertEqual(next_step.targets, ({'kind': 'finding', 'id': 'gap-1'},))
        self.assertEqual({r['id'] for r in next_step.evidence}, {'gap-1', 'gap-1-bearing'})
        self.assertIn('90°', next_step.text)

    def test_training_reports_validated_snapshot_and_distinct_native_rate(self):
        run = revision('training')
        run['snapshots'][-1]['step'] = 1400
        measured = {'stepsPerSecond': 27.6, 'etaSeconds': 41.2, 'sampleSeconds': 8.4}
        check = next_check(run, None, measured)
        self.assertEqual(check.key, 'train-middle')
        self.assertEqual(check.pick('A').targets, ({'kind': 'snapshot', 'step': 1400},))
        pace = check.pick('B')
        self.assertIn('27.6', pace.text)
        self.assertIn('41', pace.text)
        self.assertEqual({r['kind'] for r in pace.evidence}, {'rate', 'eta'})
        run['stage'] = 'complete'
        self.assertIsNone(next_check(run, None, measured), 'a partial snapshot cannot become a completion summary')
        run['snapshots'][-1]['step'] = 2500
        self.assertEqual(next_check(run, None, {}).pick('A').assessment, 'normal')

    def test_missing_measurement_and_recovered_inflight_handling(self):
        run = revision('aligning')
        self.assertIsNone(next_check(run, None, {}))
        run['aiFeed'].update(state='running', attempted=['align-features'])
        restore_feed(run)
        self.assertEqual(run['aiFeed']['state'], 'failed')
        self.assertEqual(run['aiFeed']['attempted'], ['align-features'])

    def test_sustained_training_needs_new_native_evidence_and_does_not_require_export(self):
        run = revision('training')
        run['steps'] = 30000
        feed = run['aiFeed']
        feed.update(attempted=['train-first'], lastTrainingStep=2000, lastTrainingSampleSeconds=40)
        run['snapshots'][-1].update(step=2500, elapsedSeconds=129)
        self.assertEqual(next_check(run, None, {}).key, 'train-step-2500')
        feed.update(lastTrainingStep=2500)
        run['snapshots'][-1]['elapsedSeconds'] = 250
        self.assertIsNone(next_check(run, None, {}), 'a changed timer cannot count as a new checkpoint')
        run['metrics'].append({'step': 2900, 'count': 9600, 'elapsedSeconds': 250, 'source': 'unverified'})
        self.assertIsNone(next_check(run, None, {}))
        run['metrics'][-1]['source'] = 'brush-refinement'
        check = next_check(run, None, {})
        self.assertEqual(check.key, 'train-step-2900')
        self.assertEqual(check.pick('A').targets, ({'kind': 'metrics'},))
        self.assertIn('新校样须完成验证', check.pick('A').text)
        run['snapshots'][-1]['step'] = 16000
        self.assertEqual(next_check(run, None, {}).key, 'train-middle')

    def test_repeated_periodic_phase_keeps_options_and_prioritises_another_grounded_focus(self):
        run = revision('training')
        run['snapshots'][-1]['step'] = 1400
        run['aiFeed']['entries'] = [{'phase': 'training', 'intent': 'training_progress'}]
        check = next_check(run, None, {'stepsPerSecond': 27.6, 'etaSeconds': 41.2})
        self.assertEqual(check.pick('A').intent, 'training_rate')
        self.assertNotIn('training_progress', [choice.intent for choice in check.focuses])


class CoordinatorTest(unittest.TestCase):
    def setUp(self):
        self.directory = TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name)
        self.project = Project(self.root / 'project', self.root)
        self.addCleanup(self.project.stop)
        self.run = revision()
        self.project.data.update(active=REVISION, runs=[self.run])
        self.project.save()

    def coordinator(self, reply, configured=lambda: True):
        feed = FeedCoordinator(self.project, reply, configured)
        self.addCleanup(feed.stop)
        return feed

    def test_completes_a_saved_revision_in_background_without_http_and_reloads(self):
        calls = []

        def reply(check, cancel):
            self.assertFalse(cancel.is_set())
            calls.append(check.key)
            return {'status': 'commented', 'focus': check.pick('B')}

        feed = self.coordinator(reply)
        feed.start()
        self.assertTrue(wait_until(lambda: self.run['aiFeed']['state'] == 'healthy'))
        feed.stop()
        self.project.stop()
        self.project = Project(self.root / 'project', self.root)
        self.addCleanup(self.project.stop)
        fresh = self.project.active()
        entry, = fresh['aiFeed']['entries']
        self.assertEqual(entry['source'], 'workswarm-app-role')
        self.assertEqual(entry['textMode'], 'verified-choice')
        self.assertEqual(entry['intent'], 'training_compare')
        self.assertEqual(entry['targets'][-1], {'kind': 'snapshot', 'step': 2500})
        self.coordinator(reply).tick()
        self.assertEqual(calls, ['complete'])

    def test_no_config_and_no_measured_optimisation_do_not_spend_attempts(self):
        def should_not_run(*_):
            self.fail('an unconfigured route cannot invoke the model')
        feed = self.coordinator(should_not_run, lambda: False)
        feed.tick()
        self.assertEqual(self.run['aiFeed']['state'], 'unavailable')
        self.assertEqual(self.run['aiFeed']['attempted'], [])
        self.assertEqual(self.run['aiFeed']['entries'], [])

    def test_toggle_cancels_current_feed_never_erases_advice(self):
        entered = Event()
        self.run['advice'] = {'state': 'success', 'action': 'capture_more'}

        def reply(check, cancel):
            entered.set()
            self.assertTrue(cancel.wait(2))
            return {'status': 'commented', 'focus': check.pick('A')}

        feed = self.coordinator(reply)
        feed.start()
        self.assertTrue(entered.wait(2))
        feed.set_enabled(False)
        self.assertTrue(feed.idle.wait(2))
        self.assertEqual(self.run['aiFeed']['state'], 'off')
        self.assertFalse(self.run['aiFeed']['entries'])
        self.assertEqual(self.run['advice']['action'], 'capture_more')
        stored = json.loads(self.project.state_file.read_text())
        self.assertFalse(stored['aiFeedEnabled'])

    def test_pending_advice_keeps_the_single_app_role_slot(self):
        self.run['advice']['state'] = 'running'
        feed = self.coordinator(lambda *_: self.fail('competing App Role call'))
        feed.tick()
        self.assertEqual(self.run['aiFeed']['attempted'], [])

    def test_persisted_interval_gates_fresh_training_and_measures_latency(self):
        with patch('ai_feed.monotonic', return_value=1000) as clock:
            def emit(check, cancel):
                clock.return_value += 1.25
                return {'status': 'commented', 'focus': check.pick('A'), 'roleMs': 700}

            self.run.update(stage='training', steps=30000)
            feed = self.coordinator(emit)
            self.assertEqual(feed.public()['intervalSeconds'], 12)
            feed.tick()
            self.assertEqual(feed.public()['latency'], {'count': 1, 'lastMs': 1250, 'medianMs': 1250,
                                                        'p95Ms': 1250, 'historyMs': [1250]})
            self.assertEqual(self.run['aiFeed']['entries'][0]['roleMs'], 700)
            self.run['metrics'] = [{'step': 3000, 'count': 9390, 'elapsedSeconds': 82, 'source': 'brush-refinement'}]
            clock.return_value = 1011.99
            feed.tick()
            self.assertEqual(len(self.run['aiFeed']['entries']), 1)
            clock.return_value = 1012
            feed.tick()
            self.assertEqual(self.run['aiFeed']['entries'][-1]['id'], 'train-step-3000')
            feed.set_interval(20)
            self.assertEqual(json.loads(self.project.state_file.read_text())['aiIntervalSeconds'], 20)
            self.assertEqual(feed.public()['nextAutomaticInSeconds'], 19)
            with self.assertRaises(ValueError):
                feed.set_interval(9)

    def test_queued_question_preempts_automatic_but_waits_for_its_cleanup(self):
        entered, cleaned = Event(), Event()
        calls = []
        exploration = Exploration(self.project)
        self.addCleanup(exploration.close)

        def reply(check, cancel):
            calls.append(check.phase)
            if check.phase == 'complete':
                entered.set()
                self.assertTrue(cancel.wait(2))
                self.assertEqual(calls, ['complete'])
                cleaned.set()
                return {'status': 'cancelled'}
            self.assertTrue(cleaned.is_set())
            return {'status': 'commented', 'focus': check.pick('A')}

        feed = FeedCoordinator(self.project, reply, lambda: True, exploration)
        self.addCleanup(feed.stop)
        feed.start()
        self.assertTrue(entered.wait(2))
        answer = exploration.ask({'revisionId': REVISION, 'question': '从哪张照片开始核对？'})
        feed.interrupt_for_question()
        self.assertTrue(wait_until(lambda: any(item['id'] == answer for item in exploration.public(REVISION)['entries'])))
        self.assertEqual(calls, ['complete', 'answer'])
        self.assertEqual(feed.public()['lastResult']['kind'], 'answer')


if __name__ == '__main__':
    unittest.main()
