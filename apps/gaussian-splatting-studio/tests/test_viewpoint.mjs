import test from 'node:test';
import assert from 'node:assert/strict';
import {analyzeView, angleBetween, classifyNavigation} from '../gaussian-splatting-studio/assets/viewpoint.mjs';
import {comparisonReference} from '../gaussian-splatting-studio/assets/checkpoint-compare.mjs';

const camera = (id, position, forward) => ({id, position, forward});
const scene = {
  summary: {angularCoverage: {center: [1, 1, 1]}},
  cameras: [camera('front', [1, 1, 6], [0, 0, -1]), camera('near', [2, 1, 6], [-.2, 0, -1]),
    camera('away', [1, 1, 7], [0, 0, 1]), camera('side', [7, 1, 1], [-1, 0, 0])],
};
const upright = {up: [0, 1, 0], front: [0, 0, 1]};

test('ranks only actual cameras facing the subject, and updates support across views', () => {
  const front = analyzeView(scene, upright, [1, 1, 11]);
  assert.equal(front.status, 'supported');
  assert.equal(front.supporting, 2);
  assert.equal(front.closest, 0);
  assert.deepEqual(front.nearby.map(x => x.id), ['front','near','side']);
  const back = analyzeView(scene, upright, [1, 1, -5]);
  assert.equal(back.status, 'gap');
  assert.equal(back.azimuth, 180);
  assert.equal(back.supporting, 0);
});

test('orientation affects angles but keeps physical camera identities and measured support', () => {
  const before = analyzeView(scene, upright, [7, 1, 1]);
  const after = analyzeView(scene, {up: [0, 1, 0], front: [1, 0, 0]}, [7, 1, 1]);
  assert.equal(before.azimuth, 90);
  assert.equal(after.azimuth, 0);
  assert.equal(after.nearby[0].id, 'side');
  assert.equal(after.status, 'limited');
  assert.equal(analyzeView(scene, upright, [1, 8, 1]).elevation, 90);
  assert.equal(angleBetween(before.direction, after.direction), 0);
});

test('separates meaningful pan, zoom, orbit and evidence selection from ordinary frame jitter', () => {
  const start = {revisionId: 'current', direction: [0, 0, 1], target: [1, 2, 3], zoom: 5};
  const navigate = fields => classifyNavigation(start, {...start, ...fields});
  assert.equal(navigate({zoom: 5.02, target: [1.03, 2, 3]}), undefined);
  assert.equal(navigate({target: [1.3, 2, 3]}), 'pan');
  assert.equal(navigate({zoom: 4.5}), 'zoom');
  assert.equal(navigate({direction: [1, 0, 0]}), 'orbit');
  assert.equal(navigate({direction: [1, 0, 0], zoom: 3.3}), 'mixed');
  assert.equal(navigate({annotationId: 'face-nose'}), 'selection');
});

test('checkpoint reference stays in the displayed history and differs from the current frame', () => {
  const history = [{step: 100}, {step: 370}, {step: 600}];
  assert.equal(comparisonReference(history, 600, 100), 100);
  assert.equal(comparisonReference(history, 600), 370);
  assert.equal(comparisonReference(history, 100, 100), 370);
  assert.equal(comparisonReference(history.slice(0, 1), 100), undefined);
});
