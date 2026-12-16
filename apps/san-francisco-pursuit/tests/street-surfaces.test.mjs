import assert from 'node:assert/strict';
import test from 'node:test';
import { CITY } from '../san-francisco-pursuit/assets/city.mjs';
import { boundsOf, containsPoint, indexGeometry, prepareStreets } from '../san-francisco-pursuit/assets/street-surfaces.mjs';

const box = (x, y, width, height) => [[x,y], [x + width,y], [x + width,y + height], [x,y + height]];
const section = (source, to, x2, y2, width, extra = {}) => ({
  from: 'central', to, x: 0, y: 0, x2, y2, source, width, kind: 'arterial',
  surveyed: true, ...extra,
});
const junction = () => ({
  // Streets are deliberately unequal, and northbound Broadway is not perpendicular.
  roads: [
    section('VAN NESS', 'north', 0, -72, 19, {oneway:'T'}),
    section('VAN NESS', 'south', 0, 81, 19),
    section('BROADWAY', 'west', -61, -13, 14),
    section('BROADWAY', 'east', 68, 17, 14),
  ],
  streetSurfaces: [[1, 'central', [box(-13, -12, 26, 24)]]],
});

test('official junction width reserves a clean crossing and cuts centerline markings back upstream', () => {
  const plan = prepareStreets(junction());
  const [north, south, west, east] = plan.frames;
  assert.equal(plan.joints.length, 1);
  assert.ok(containsPoint([plan.joints[0].asphalt], 0, 0));
  for (const road of [north,south,west,east]) {
    assert.ok(road.fromCrossing);
    assert.ok(road.fromCrossing.offset >= 12);
    assert.ok(road.markStart > road.fromCrossing.offset + 4);
  }
  assert.equal(north.oneway, 'T');
  assert.equal(north.turnArrows.length, 1);
  assert.equal(south.turnArrows.length, 0);
});

test('elevated and underground edges never join a street crossing through a shared viewport position', () => {
  const model = junction();
  model.roads.push(section('FLYOVER','bridge',52,54,14,{grade:1}));
  model.roads.push(section('TUNNEL','below',-58,51,14,{grade:-1}));
  const plan = prepareStreets(model);
  assert.equal(plan.joints.length,1);
  assert.equal(plan.joints[0].grade,0);
  const flyover = plan.frames.find(r => r.source === 'FLYOVER');
  assert.equal(flyover.fromCrossing,null);
  assert.equal(flyover.fromCut,0);
  assert.ok(!plan.frames.some(r => r.source === 'TUNNEL'));
});

test('tight or skewed approaches suppress unsafe markings beyond the available road length', () => {
  const model = junction();
  model.roads[0].x2 = 32;
  model.roads[0].y2 = 14;
  const short = prepareStreets(model).frames[0];
  assert.ok(short.fromCut < short.length * .5);
  assert.equal(short.fromCrossing,null);
  assert.ok(short.markStart >= short.markEnd || short.markEnd - short.markStart < 6);
});

test('geometry boundaries use courtyard holes and deduplicate objects crossing index cells', () => {
  const frontage = { rings: [box(-2, -2, 7, 7), box(0, 0, 3, 3)] };
  assert.equal(containsPoint(frontage.rings, 4, 4), true);
  assert.equal(containsPoint(frontage.rings, 2, 2), false);
  assert.equal(containsPoint(frontage.rings, 8, 8), false);
  const index = indexGeometry([frontage], f => boundsOf(f.rings[0]), 2);
  assert.deepEqual(index({x:-3,y:-3,w:12,h:12}),[frontage]);
  assert.deepEqual(index({x:6,y:6,w:4,h:4}),[]);
});

test('authored city markings stop before every crossing, and bridge decks are painted separately', () => {
  const plan = prepareStreets(CITY);
  const bridgeIds = new Set(CITY.bridges.map(bridge => bridge.id));
  const marked = plan.frames.filter(road => road.fromCrossing || road.toCrossing);
  assert.ok(marked.length >= 10, 'the map needs crossings throughout the populated districts');
  assert.ok(CITY.roads.some(road => bridgeIds.has(road.source)), 'bridges must be reachable by vehicles');
  assert.ok(plan.frames.every(road => !bridgeIds.has(road.source)), 'bridge span paint owns its own road deck');
  for (const road of marked) {
    const band = Math.min(7, Math.max(2.7, road.width * .15));
    if (road.fromCrossing) {
      assert.ok(road.markStart > road.fromCrossing.offset + band, `${road.source} approach`);
    }
    if (road.toCrossing) {
      assert.ok(road.markEnd < road.length - road.toCrossing.offset - band, `${road.source} departure`);
    }
  }
});
