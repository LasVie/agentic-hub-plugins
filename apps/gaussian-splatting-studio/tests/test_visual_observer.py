import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'gaussian-splatting-studio' / 'scripts'))

from visual_observer import _merge_landmarks, _merge_recognition, _read_observations, _select_paths, recognition_summary


class VisualEvidenceTest(unittest.TestCase):
    def test_named_object_needs_independent_image_support(self):
        statue = {'labels': [{'label': 'statue', 'confidence': .68}], 'faces': 0}
        unknown = {'labels': [{'label': 'structure', 'confidence': .96}], 'faces': 0}
        self.assertEqual(recognition_summary({'a': statue, 'b': unknown})['status'], 'unknown')
        result = recognition_summary({'a': statue, 'b': statue, 'c': unknown})
        self.assertEqual(result['category'], 'sculpture')
        self.assertEqual(result['imageIds'], ['a', 'b'])
        self.assertEqual(result['evidence'], [{'label': 'statue', 'source': 'apple-vision', 'count': 2}])

    def test_sculpture_labels_cannot_create_a_face_or_semantic_front(self):
        statue = {'labels': [{'label': 'statue', 'confidence': .8}], 'faces': 0}
        profile = dict(statue, faces=1, area=.28, symmetry=.35, eyesVisible=True)
        result = recognition_summary({'a': profile, 'b': profile})
        self.assertEqual(result['category'], 'sculpture')
        self.assertEqual(result['features'], [])

    def test_picture_identity_needs_two_crop_captions_and_a_native_subject_category(self):
        statue = {'labels': [{'label': 'statue', 'confidence': .68}], 'faces': 0}
        observations = {'a': statue, 'b': statue}
        native = recognition_summary(observations)
        self.assertEqual(_merge_recognition(native, observations, {'a': 'buddha-head'})['category'], 'sculpture')
        self.assertEqual(_merge_recognition(native, observations, {'a': 'buddha-head', 'foreign': 'buddha-head'}), native)
        self.assertEqual(_merge_recognition(native, observations, {'a': 'buddha', 'b': 'buddha'}), native)
        result = _merge_recognition(native, observations, {'a': 'buddha', 'b': 'buddha-head'})
        self.assertEqual(result['category'], 'buddha-head')
        self.assertEqual(result['evidence'][-1], {'label': 'buddha-head', 'source': 'smolvlm', 'count': 2})

    def test_grounded_frontal_landmarks_keep_pixel_axis_without_inventing_angles(self):
        observations = {'a': {'labels': [{'label': 'statue', 'confidence': .82}], 'faces': 0}}
        detector = {'faces': 1, 'eyesVisible': True, 'center': [.5, .6], 'area': .22,
                    'up2d': [-.19, .012], 'symmetry': .81, 'landmarkScore': .85, 'frontalEvidence': True}
        _merge_landmarks(observations, {'a': detector, 'foreign': detector})
        self.assertEqual(set(observations), {'a'})
        self.assertEqual(observations['a']['faceSource'], 'yunet')
        self.assertEqual(observations['a']['up2d'], [-.19, .012])
        self.assertNotIn('yawDeg', observations['a'])
        self.assertNotIn('pitchDeg', observations['a'])

    def test_checked_source_coordinates_and_trusted_origin(self):
        full = {'id': 'a', 'state': 'observed', 'faces': 1, 'eyesVisible': True,
                'center': [.4, .6], 'area': .14, 'up2d': [-.18, .02], 'yawDeg': -10,
                'labels': [{'label': 'statue', 'confidence': .88}, {'label': '../hidden', 'confidence': .9},
                           {'label': 'bad', 'confidence': float('nan')}]}
        self.assertEqual(_read_observations(json.dumps(full).encode(), {'b'}), {})
        result = _read_observations(json.dumps(full).encode(), {'a'})['a']
        self.assertEqual(result['labels'], [{'label': 'statue', 'confidence': .88}])
        self.assertEqual(result['up2d'], [-.18, .02])
        self.assertEqual(result['yawDeg'], -10)

    def test_sample_spans_the_sequence_and_deduplicates_aliases(self):
        with tempfile.TemporaryDirectory() as directory:
            paths = [Path(directory) / f'{index:064x}.jpg' for index in range(10)]
            for path in paths:
                path.touch()
            alias = paths[1].with_suffix('.png')
            alias.touch()
            link = Path(directory) / ('f' * 64 + '.jpg')
            link.symlink_to(paths[1])
            picked = _select_paths(paths + [alias, link], [paths[4].stem], 5)
            self.assertEqual([path.stem for path in picked], [paths[i].stem for i in (4, 0, 3, 6, 9)])


if __name__ == '__main__':
    unittest.main()
