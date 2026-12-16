"""Geometry, scope and scheduling regressions using controlled model outputs."""

import pathlib
import sys
from tempfile import TemporaryDirectory
from threading import RLock
import unittest
from unittest.mock import patch

SCRIPTS = pathlib.Path(__file__).resolve().parents[1] / 'gaussian-splatting-studio' / 'scripts'
sys.path.insert(0, str(SCRIPTS))
from exploration import ExploreError, Exploration, _varied_view, answer_check, intro_check, measure_view, recognition, verified_annotation, view_check
from assistant_history import AssistantHistory, photo_scope


IDENTITY = 'e' * 20
FRONT = 'a' * 64
SIDE = 'b' * 64
FOREIGN = 'c' * 64
ALIGNMENT = {'coordinateFrame': 'final', 'summary': {'angularCoverage': {'center': [0, 0, 0], 'radius': 1}}, 'cameras': [
    {'id': FRONT, 'position': [0, 0, 4]}, {'id': SIDE, 'position': [4, 0, 0]},
    {'id': FOREIGN, 'position': [0, 0, -4]},
]}
NATIVE = {'schema': 'gaussian-studio/vision-v1', 'state': 'observed', 'engine': 'apple-vision',
          'photoKey': [FRONT, SIDE], 'observations': {FRONT: {'faces': 1}},
          'recognition': {'status': 'likely', 'category': 'face-sculpture', 'imageIds': [FRONT, FOREIGN],
                          'features': ['facial-landmarks', 'fabricated-feature']}}
FACE_NOSE = {'id': 'face-nose', 'kind': 'face-nose', 'label': '不可信显示别名', 'position': [0, .125, 0], 'radius': .05,
             'evidence': {'method': 'multiview-landmarks', 'support': 2, 'photoIds': [FRONT, SIDE], 'reprojectionPx': .77}}
STRUCTURE = {'id': 'sparse-1', 'kind': 'sparse-region', 'position': [.25, 0, 0], 'radius': .08,
             'evidence': {'method': 'sparse-structure', 'support': 2, 'photoIds': [FRONT, SIDE], 'pointCount': 25}}
ANNOTATIONS = {'schema': 'gaussian-studio/annotations-v1', 'state': 'ready', 'coordinateFrame': 'final',
               'items': [FACE_NOSE, STRUCTURE]}


def view(azimuth=0, direction=None, cameras=None):
    return {'revisionId': IDENTITY, 'azimuth': azimuth, 'elevation': 0, 'direction': direction or [0, 0, 1],
            'cameraIds': [FRONT] if cameras is None else cameras}


class ExplorationEvidenceTest(unittest.TestCase):
    def test_actual_nearest_in_scope_and_surface_claims_stay_grounded(self):
        actual = measure_view(view(), ALIGNMENT, {FRONT, SIDE}, NATIVE)
        self.assertEqual((actual['closestPhotoId'], actual['closestAngle'], actual['nearbyViews']), (FRONT, 0, 1))
        self.assertEqual(actual['registeredCameras'], 2)
        self.assertEqual(actual['sourceCue'], 'face-detected')
        commentary = view_check(actual)
        self.assertEqual(commentary.pick('C').targets, ({'kind': 'photo', 'id': FRONT},))
        self.assertIn('来源照片里', commentary.pick('C').text)
        self.assertNotIn(FRONT, commentary.prompt())
        self.assertIsNone(commentary.pick('A：虚构一个侧面细节'))
        with self.assertRaises(ExploreError):
            measure_view(view(cameras=[FOREIGN]), ALIGNMENT, {FRONT, SIDE}, NATIVE)
        with self.assertRaises(ExploreError):
            measure_view(view(direction=[1, 1, 1]), ALIGNMENT, {FRONT, SIDE}, NATIVE)
        back = measure_view(view(azimuth=180, direction=[0, 0, -1]), ALIGNMENT, {FRONT, SIDE}, NATIVE)
        self.assertEqual((back['closestAngle'], back['nearbyViews'], back['sourceCue']), (90, 0, None))
        self.assertEqual(view_check(back).pick('A').assessment, 'attention')
        for choice in view_check(back).focuses:
            self.assertIn({'kind': 'azimuth', 'value': 180}, choice.evidence)
            self.assertNotIn('当前方位', choice.text)

    def test_verified_source_can_answer_background_and_must_abstain_on_identity(self):
        subject = recognition(NATIVE, {FRONT, SIDE})
        self.assertEqual(subject['evidenceIds'], [FRONT])
        self.assertEqual(subject['features'], ['facial-landmarks'])
        unknown = recognition(NATIVE, {SIDE})
        self.assertEqual((unknown['category'], unknown['features'], unknown['evidenceIds']), ('unknown', [], []))
        self.assertIn('类别背景', intro_check(subject).pick('B').text)
        known = answer_check('佛像长耳垂有什么寓意？ /Users/private/photo.jpeg', subject, None)
        result = known.pick('ACTION=B')
        self.assertEqual(result.intent, 'iconography')
        self.assertEqual(result.citations[0]['id'], 'smithsonian-buddhas')
        self.assertNotIn('/Users/private', known.prompt())
        self.assertNotIn(FRONT, known.prompt())
        for question in ['这件作品是谁做的？', '这个物体有多重？']:
            choices = answer_check(question, subject, None)
            for option in choices.focuses:
                self.assertEqual(option.assessment, 'uncertain')
                self.assertEqual(option.citations, ())

    def test_away_facing_camera_is_registered_but_cannot_support_a_view(self):
        available = {'summary': ALIGNMENT['summary'], 'cameras': [
            {'id': FRONT, 'position': [0, 0, 4], 'forward': [0, 0, 1]},
            {'id': SIDE, 'position': [4, 0, 0], 'forward': [-1, 0, 0]},
        ]}
        result = measure_view(view(cameras=[]), available, {FRONT, SIDE})
        self.assertEqual((result['registeredCameras'], result['orientedCameras']), (2, 1))
        self.assertEqual((result['closestPhotoId'], result['closestAngle']), (SIDE, 90))

    def test_optional_semantic_evidence_enables_referenced_specific_background(self):
        enriched = dict(NATIVE, recognition={'status': 'likely', 'category': 'buddha-head', 'imageIds': [FRONT, SIDE],
            'evidence': [{'source': 'smolvlm', 'label': 'buddha-head', 'count': 2}]})
        subject = recognition(enriched, {FRONT, SIDE})
        self.assertEqual(subject['source'], 'apple-vision+smolvlm')
        self.assertEqual(subject['state'], 'likely')
        self.assertEqual(intro_check(subject).pick('B').citations[0]['id'], 'met-buddhism')
        overview = answer_check('佛像头部有哪些特征值得观察？', subject, None).pick('A')
        self.assertEqual(overview.intent, 'iconography')
        self.assertEqual(overview.citations[0]['id'], 'smithsonian-buddhas')
        identity = answer_check('有哪些特征能确定这件作品的作者？', subject, None).pick('A')
        self.assertEqual(identity.assessment, 'uncertain')
        self.assertEqual(identity.citations, ())

    def test_annotations_require_exact_frame_and_verified_camera_sources(self):
        feature = verified_annotation('face-nose', ANNOTATIONS, ALIGNMENT, {FRONT, SIDE})
        self.assertEqual((feature['label'], feature['support']), ('鼻部观测位置', 2))
        self.assertEqual(feature['reprojectionPx'], .77)
        self.assertIsNone(verified_annotation('face-nose', ANNOTATIONS, ALIGNMENT, {FRONT, FOREIGN}))
        stale = dict(ANNOTATIONS, coordinateFrame='foreign-frame')
        self.assertIsNone(verified_annotation('face-nose', stale, ALIGNMENT, {FRONT, SIDE}))
        false_claim = dict(FACE_NOSE, evidence=dict(FACE_NOSE['evidence'], method='sparse-structure'))
        self.assertIsNone(verified_annotation('face-nose', dict(ANNOTATIONS, items=[false_claim]), ALIGNMENT, {FRONT, SIDE}))
        measured = measure_view(view(), ALIGNMENT, {FRONT, SIDE}, annotation=feature)
        role = view_check(measured, feature)
        self.assertEqual(measured['annotationNearby'], 1)
        self.assertIn('鼻部观测位置', role.prompt())
        self.assertNotIn(str(FACE_NOSE['position']), role.prompt())
        self.assertNotIn(FRONT, role.prompt())
        self.assertNotIn(FACE_NOSE['label'], role.prompt())
        self.assertIn({'kind': 'annotation', 'id': 'face-nose'}, role.pick('A').targets)
        unknown = answer_check('为什么这个鼻部区域是蓝色？', recognition(NATIVE, {FRONT, SIDE}), measured, feature)
        self.assertTrue(all(reading.assessment == 'uncertain' for reading in unknown.focuses))
        method = answer_check('这个鼻部标注如何定位？', recognition(NATIVE, {FRONT, SIDE}), measured, feature)
        self.assertTrue(all('多张原照中对应的面部关键点' in reading.text for reading in method.focuses))
        subject = recognition(NATIVE, {FRONT, SIDE})
        for question in ('可以说明当前标注与原片对应关系吗？', '所选区域对应哪些来源照片？'):
            linked = answer_check(question, subject, measured, feature)
            for reading in linked.focuses:
                self.assertIn('2 张已配准原照支持', reading.text)
                self.assertIn({'kind': 'annotation', 'id': 'face-nose'}, reading.targets)
                self.assertIn({'kind': 'photo', 'id': FRONT}, reading.targets)
            self.assertTrue(all(target['kind'] != 'annotation' for reading in answer_check(question, subject, measured).focuses
                                for target in reading.targets))
        answered = {'type': 'answer', 'text': role.focuses[0].text}
        followup = _varied_view(role, [answered])
        self.assertIsNotNone(followup)
        self.assertNotIn(answered['text'], [reading.text for reading in followup.focuses])


class ExposureTest(unittest.TestCase):
    def setUp(self):
        storage = TemporaryDirectory()
        self.addCleanup(storage.cleanup)
        self.runs = [{'id': IDENTITY, 'stage': 'checkpoint', 'aligned': True, 'photoIds': [FRONT, SIDE],
                      'visualObservation': NATIVE}]

        class Project:
            lock = RLock()
            closing = False

            def __init__(self, runs, path):
                self.data = {'photos': [{'id': FRONT}, {'id': SIDE}], 'runs': runs, 'active': None,
                             'visualObservation': NATIVE}
                self.history = AssistantHistory(path)
                self.root = path.parent

            def lookup(self, identity):
                return next(run for run in self.data['runs'] if run['id'] == identity)

            def run_alignment(self, run):
                return ALIGNMENT

            def run_annotations(self, run):
                return ANNOTATIONS

            def run_dir(self, run):
                return self.root / run['id']

            def save(self):
                pass

        self.project = Project(self.runs, pathlib.Path(storage.name) / 'history.sqlite3')
        self.guide = Exploration(self.project)
        self.addCleanup(self.guide.close)

    def complete(self, job, result='A'):
        self.guide.finish(job, {'status': 'commented', 'focus': job[2].pick(result)}, cancelled=False)

    def test_project_scoped_intro_and_question_serialize_with_view(self):
        intro = self.guide.take(False, True, True)
        self.assertIsNone(intro[0])
        self.complete(intro)
        question = self.guide.ask({'revisionId': None, 'question': '雕塑是怎么制作的？'})
        self.guide.update_view(view())
        with self.assertRaises(ExploreError):
            self.guide.ask({'revisionId': None, 'question': '第二个问题'})
        job = self.guide.take(True, True, True)
        self.assertEqual((job[0], job[1]), (None, question))
        self.complete(job)
        self.assertEqual([e['type'] for e in self.guide.public(None)['entries']], ['intro', 'answer'])
        self.assertEqual(self.guide.public(IDENTITY)['view']['registeredCameras'], 2)

    def test_aligned_run_reuses_its_existing_genuine_draft_introduction(self):
        intro = self.guide.take(False, True, True)
        self.assertIsNone(intro[0])
        self.complete(intro)
        self.project.data['active'] = IDENTITY
        self.guide.bind(IDENTITY)
        self.assertIsNone(self.guide.take(False, True, True))
        self.assertIn(intro[1], self.runs[0]['exploration']['attempted'])
        linked = self.project.history.page(IDENTITY, photo_scope([FRONT, SIDE]))['entries']
        self.assertEqual([(e['id'], e['revisionId']) for e in linked], [(intro[1], None)])

    def test_dwell_and_sector_dedup_do_not_report_stale_view(self):
        self.guide.update_view(view())
        self.complete(self.guide.take(False, True, True))  # intro
        self.assertIsNone(self.guide.take(False, True, True))
        key, measured, _ = self.guide.views[IDENTITY]
        self.guide.views[IDENTITY] = (key, measured, -100)
        job = self.guide.take(False, True, True)
        self.guide.update_view(view(90, [1, 0, 0], [SIDE]))
        self.complete(job)
        self.assertEqual(self.guide.public(IDENTITY)['state'], 'cancelled')
        self.assertTrue(all(e['type'] != 'view' for e in self.guide.public(IDENTITY)['entries']))
        self.guide.update_view(view())
        self.guide.views[IDENTITY] = (key, measured, -100)
        self.assertIsNone(self.guide.take(False, True, True))

    def test_settled_navigation_supports_recent_periodic_followup_and_verified_pan_zoom(self):
        self.runs[0].pop('visualObservation')
        with patch('exploration.monotonic', return_value=1000) as clock:
            def update(kind, pose, zoom):
                return self.guide.update_view(dict(view(), navigation={'kind': kind, 'target': pose, 'zoom': zoom}))

            update('orbit', [0, 0, 0], 2)
            self.assertIsNone(self.guide.take(False, True, True))
            clock.return_value = 1001
            first = self.guide.take(False, True, True)
            self.complete(first)
            clock.return_value = 1013
            followup = self.guide.take(False, True, True)
            self.assertNotIn('view_support', [focus.intent for focus in followup[2].focuses])
            self.complete(followup)
            self.assertIsNone(self.guide.take(False, True, True))
            clock.return_value = 1025
            pan = update('mixed', [.12, 0, 0], 2)
            self.assertEqual(pan['navigation'], [{'kind': 'view-target-shift-percent', 'value': 12}])
            clock.return_value = 1026
            pan_job = self.guide.take(False, True, True)
            self.assertIn('场景半径的 12.0%', pan_job[2].prompt())
            self.complete(pan_job)
            clock.return_value = 1037
            zoom = update('mixed', [.12, 0, 0], 2.2)
            self.assertEqual(zoom['navigation'], [{'kind': 'view-distance-change-percent', 'value': 10}])
            clock.return_value = 1100
            update('heartbeat', [.12, 0, 0], 2.2)
            self.assertIsNone(self.guide.take(False, True, True), 'A heartbeat cannot restart the interaction window')

    def test_changed_pan_context_drops_a_pending_old_result(self):
        self.runs[0].pop('visualObservation')
        with patch('exploration.monotonic', return_value=1000) as clock:
            self.guide.update_view(dict(view(), navigation={'kind': 'orbit', 'target': [0, 0, 0], 'zoom': 2}))
            clock.return_value = 1001
            first = self.guide.take(False, True, True)
            self.guide.update_view(dict(view(), navigation={'kind': 'pan', 'target': [.20, 0, 0], 'zoom': 2}))
            self.complete(first)
            self.assertFalse(self.guide.public(IDENTITY)['entries'])
            self.assertEqual(self.guide.public(IDENTITY)['state'], 'cancelled')
            with self.assertRaises(ExploreError):
                self.guide.update_view(dict(view(), navigation={'kind': 'zoom', 'target': [0, 0, 0], 'zoom': -1}))

    def test_comparison_reads_only_retained_steps_and_links_both_snapshots(self):
        run = self.runs[0]
        self.project.data['active'] = IDENTITY
        run.pop('visualObservation')
        folder = self.project.run_dir(run) / 'snapshots'
        folder.mkdir(parents=True)
        run['snapshots'] = [{'step': 250, 'count': 1217}, {'step': 1000, 'count': 1534}]
        for checkpoint in run['snapshots']:
            (folder / f'step-{checkpoint["step"]}.ply').write_bytes(b'Published checkpoint test fixture')
        comparison = {'referenceStep': 250, 'currentStep': 1000}
        with patch('exploration.monotonic', return_value=1000) as clock:
            measured = self.guide.update_view(dict(view(), comparison=comparison))
            self.assertEqual(measured['comparison']['countDelta'], 317)
            with self.assertRaises(ExploreError) as missing:
                self.guide.update_view(dict(view(), comparison={'referenceStep': 250, 'currentStep': 4000}))
            self.assertEqual(missing.exception.status, 409)
            clock.return_value = 1002
            job = self.guide.take(False, True, True)
            choice = job[2].pick('A')
            self.assertEqual(choice.targets, ({'kind': 'snapshot', 'step': 250}, {'kind': 'snapshot', 'step': 1000}))
            self.assertIn('当前增加', choice.text)
            self.guide.update_view(view())  # Closing the comparison makes the pending explanation stale.
            self.complete(job)
            self.assertFalse(self.guide.public(IDENTITY)['entries'])

    def test_saved_lifetime_counts_migrate_and_question_budget_replenishes(self):
        self.runs[0]['exploration'] = {'state': 'healthy', 'message': '', 'questions': 12,
                                       'attempted': ['intro-old', 'view-0-3'],
                                       'entries': [{'id': 'answer-old', 'type': 'answer'}]}
        self.project.history.migrate(self.project.data)
        payload = {'revisionId': IDENTITY, 'question': '这件作品是什么？'}
        with patch('exploration.monotonic', return_value=1000) as clock:
            for index in range(12):
                clock.return_value = 1000 + 4 * index
                self.guide.ask(payload)
                self.complete(self.guide.take(True, True, True))
            with self.assertRaises(ExploreError) as blocked:
                self.guide.ask(payload)
            self.assertEqual(blocked.exception.status, 429)
            clock.return_value = 1180
            self.guide.ask(payload)
            self.complete(self.guide.take(True, True, True))
        state = self.runs[0]['exploration']
        self.assertEqual(state['recentViews'], ['view-0-3'])
        self.assertEqual(state['attempted'], ['intro-old'])
        self.assertEqual(len(self.guide.public(IDENTITY)['entries']), 12)
        self.assertEqual(self.project.history.info(IDENTITY)['total'], 14)
        self.assertEqual(self.project.history.page(IDENTITY)['entries'][0]['id'], 'answer-old')

    def test_photo_replacement_hides_prior_subject_evidence(self):
        self.complete(self.guide.take(False, True, True))
        self.assertEqual(len(self.guide.public(None)['entries']), 1)
        self.project.data['photos'] = [{'id': SIDE}]
        self.guide.photos_changed()
        state = self.guide.public(None)
        self.assertEqual(state['recognition']['state'], 'pending')
        self.assertEqual(state['entries'], [])

    def test_pose_can_use_native_evidence_before_captioning_and_on_optional_failure(self):
        key = (FRONT, SIDE)
        cancel = self.guide.vision_cancel
        self.guide._publish_observation(NATIVE, key, cancel, pending=True)
        self.assertEqual(self.runs[0]['visualObservation']['state'], 'observed')
        self.assertEqual(self.guide.public(None)['recognition']['state'], 'observing')
        self.guide._publish_observation(None, key, cancel)
        self.assertEqual(self.guide.public(None)['recognition']['category'], 'face-sculpture')
        self.project.data['photos'] = [{'id': FRONT}]
        self.guide.photos_changed()
        self.guide._publish_observation(NATIVE, key, cancel)
        self.assertEqual(self.guide.public(None)['recognition']['state'], 'pending')

    def test_current_feature_view_and_question_expire_when_user_selects_another(self):
        self.project.data['active'] = IDENTITY
        self.runs[0].pop('visualObservation')
        with patch('exploration.monotonic', return_value=1000) as clock:
            select = lambda name: self.guide.update_selection({'revisionId': IDENTITY, 'annotationId': name})
            self.assertEqual(select('face-nose')['id'], 'face-nose')
            selected = self.guide.update_view(dict(view(), annotationId='face-nose'))
            self.assertEqual(selected['annotationNearby'], 1)
            self.assertEqual(self.guide.public(IDENTITY)['selection']['visiblePhotoIds'], [FRONT])
            clock.return_value = 1002
            job = self.guide.take(False, True, True)
            self.complete(job)
            self.assertEqual(self.guide.public(IDENTITY)['entries'][-1]['annotationId'], 'face-nose')
            question = {'revisionId': IDENTITY, 'question': '这个鼻部标注如何定位？', 'annotationId': 'face-nose'}
            answer_id = self.guide.ask(question)
            job = self.guide.take(True, True, True)
            self.assertIn('鼻部观测位置', job[2].prompt())
            select('sparse-1')
            select('face-nose')
            self.complete(job)
            self.assertEqual(self.guide.public(IDENTITY)['state'], 'cancelled')
            self.assertNotIn(answer_id, [entry['id'] for entry in self.guide.public(IDENTITY)['entries']])

    def test_omission_drops_feature_context_and_old_client_selection_cannot_override(self):
        self.project.data['active'] = IDENTITY
        self.runs[0].pop('visualObservation')
        self.guide.update_selection({'revisionId': IDENTITY, 'annotationId': 'face-nose'})
        with patch('exploration.monotonic', return_value=1000) as clock:
            opposite = view(180, [0, 0, -1], [])
            no_relation = self.guide.update_view(dict(opposite, annotationId='face-nose'))
            self.assertEqual(no_relation['annotationNearby'], 0)
            self.assertNotIn('annotationId', no_relation)
            ordinary = self.guide.update_view(view())
            self.assertNotIn('annotationId', ordinary)
            with self.assertRaises(ExploreError) as stale:
                self.guide.update_view(dict(view(), annotationId='sparse-1'))
            self.assertEqual(stale.exception.status, 409)
            self.assertEqual(self.guide.public(IDENTITY)['selection']['id'], 'face-nose')
            self.assertEqual(self.guide.public(IDENTITY)['selection']['visiblePhotoIds'], [])
            clock.return_value = 1002
            job = self.guide.take(False, True, True)
            self.assertNotIn('鼻部观测位置', job[2].prompt())
            self.complete(job)
            self.assertNotIn('annotationId', self.guide.public(IDENTITY)['entries'][0])
        self.project.data['active'] = None
        with self.assertRaises(ExploreError):
            self.guide.ask({'revisionId': IDENTITY, 'question': '这里是什么？', 'annotationId': 'face-nose'})


if __name__ == '__main__':
    unittest.main()
