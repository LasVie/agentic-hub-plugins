import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {checkedInspection, inspectionRequest, photoBearing, photoDisplayRoll, sourcePhotos} from '../gaussian-splatting-studio/assets/viewport-inspector.mjs';

const nose = {id: 'face-nose', position: [0, 1, 0], evidence: {photoIds: ['a'.repeat(64), 'b'.repeat(64)]}};
const [near, side] = nose.evidence.photoIds;
const cameras = [{id: side, position: [4, 1, 0]}, {id: near, position: [0, 1, 4]}];
const lookup = id => ({id, name: '来源素材', url: `/api/photo/${id}`});

test('the live comparison angle is measured at the linked 3D anchor', () => {
  assert.equal(photoBearing([0, 1, 5], nose.position, [0, 1, 4]), 0);
  assert.equal(photoBearing([0, 1, -4], nose.position, [0, 1, 4]), 180);
  assert.equal(photoBearing([0, 1, 4], nose.position, [3, 1, 0]), 90);
  assert.equal(photoBearing(nose.position, nose.position, cameras[0].position), undefined);
  assert.ok(Number.isFinite(photoBearing([0, 4, 8], [0, 0, 0], [0, 8, 16])));
});

test('the photo strip contains only matching registered and referenced local photos', () => {
  assert.deepEqual(sourcePhotos(nose, cameras, [0, 1, 6], lookup).map(photo => photo.id), [near, side]);
  assert.deepEqual(sourcePhotos(nose, cameras.slice(0, 1), [0, 1, 6], lookup).map(photo => photo.id), [side]);
  const changed = id => ({...lookup(id), url: id === near ? 'https://my.invalid/photo' : `/api/photo/${near}`});
  assert.deepEqual(sourcePhotos(nose, cameras, [0, 1, 6], changed), []);
  assert.deepEqual(sourcePhotos({...nose, evidence:{photoIds: []}}, cameras, [0, 1, 6], lookup), []);
});

test('the comparison preview corrects source camera roll using the measured basis', () => {
  assert.equal(photoDisplayRoll({forward:[0,0,-1],up:[1,0,0]}, [0,1,0]), Math.PI / 2);
  assert.equal(Math.abs(photoDisplayRoll({forward:[0,0,-1],up:[0,1,0]}, [0,1,0])), 0);
  assert.equal(photoDisplayRoll({forward:[0,1,0],up:[0,0,-1]}, [0,1,0]), 0);
});

test('local region requests use only the current published checkpoint and an optional distinct published reference', () => {
  assert.deepEqual(inspectionRequest('local-revision', nose, 15000, 7000, [2500, 7000, 15000]),
                   {revisionId: 'local-revision', annotationId: 'face-nose', step: 15000, comparisonStep: 7000});
  assert.deepEqual(inspectionRequest('local-revision', nose, 15000, 15000, [2500, 15000]),
                   {revisionId: 'local-revision', annotationId: 'face-nose', step: 15000});
  assert.equal(inspectionRequest('local-revision', nose, 17000, 7000, [7000, 15000]), null);
  assert.equal(inspectionRequest('local-revision', {}, 15000, 7000, [7000, 15000]), null);
});

test('local region responses cannot relabel a stale result or contradict the measured deltas', () => {
  const request = inspectionRequest('local-revision', nose, 15000, 7000, [7000, 15000]);
  const region = {radius: 1.32, centres: 37, totalCentres: 300, occupiedCells: 16, totalCells: 64};
  const response = {schema:'gaussian-studio/region-inspection-v1', coordinateFrame:'final', revisionId:'local-revision',
    annotationId:'face-nose', step:15000, region, comparison:{step:7000,
      region: {...region, centres:29, occupiedCells:17}, centresDelta:8, occupiedCellsDelta:-1, sharedOccupiedCells:12}};
  assert.equal(checkedInspection(response, request, 'final'), response);
  assert.equal(checkedInspection({...response, annotationId: 'face-mouth'}, request, 'final'), null);
  assert.equal(checkedInspection(response, request, 'candidate-2'), null);
  assert.equal(checkedInspection({...response, region:{...region, centres:301}}, request, 'final'), null);
  assert.equal(checkedInspection({...response, comparison:{...response.comparison, centresDelta:19}}, request, 'final'), null);
  assert.equal(checkedInspection({...response, comparison:{...response.comparison, sharedOccupiedCells:19}}, request, 'final'), null);
});

test('inspector controls and spotlight are owned by the stage shell', () => {
  const html = readFileSync(new URL('../gaussian-splatting-studio/index.html', import.meta.url), 'utf8');
  const start = html.indexOf('id="stage"'), end = html.indexOf('id="resize-evidence"');
  assert.ok(start >= 0 && end > start);
  const stage = html.slice(start, end);
  for (const id of ['open-viewport-inspector', 'toggle-clean-scene', 'viewport-detail-inspector',
                    'viewport-inspector-spotlight', 'viewport-inspector-comparison', 'viewport-inspector-film']) {
    assert.ok(stage.includes(`id="${id}"`), id);
    assert.equal(html.split(`id="${id}"`).length, 2, id);
  }
});
