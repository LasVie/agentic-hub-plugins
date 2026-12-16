import assert from 'node:assert/strict';
import {test} from 'node:test';
import {annotationItems, layoutAnnotations, mountAnnotations, projectAnnotations} from '../gaussian-splatting-studio/assets/annotations.mjs';
import {Orbit} from '../gaussian-splatting-studio/assets/orbit.mjs';
import {perspective} from '../gaussian-splatting-studio/assets/view-geometry.mjs';

const photoA = 'a'.repeat(64);
const photoB = 'b'.repeat(64);
const region = (id = 'face-nose', position = [0, 0, 0], other = {}) => ({
  id, kind: 'face-nose', label: '鼻部', position, radius: .085,
  evidence: {method: 'multiview-landmarks', photoIds: [photoA, photoB], support: 2, reprojectionPx: 1.1}, ...other,
});
const annotations = (...items) => ({schema: 'gaussian-studio/annotations-v1', state: 'ready', coordinateFrame: 'final', items});

const defaultView = () => {
  const orbit = new Orbit([], () => {});
  orbit.fit([0, 0, 0], 1, null, null, {schema: 'gaussian-studio/orientation-v1', up: [0, 1, 0], front: [0, 0, 1]});
  return orbit;
};

test('only validated, multiply supported annotations from the exact shown frame are accepted', () => {
  const malformed = region(undefined, [1, 2, Infinity]);
  const singlePhoto = region('solo', [0, 0, 0], {evidence: {...region().evidence, photoIds: [photoA, photoA]}});
  const invalidSource = region('no-source', [0,0,0], {evidence: {...region().evidence, method: 'generated'}});
  const invalidId = region('none', [0,0,0], {id: undefined});
  const source = annotations(region(), malformed, singlePhoto, invalidSource, invalidId, region());
  assert.equal(annotationItems(source, 'alignment-component-2').length, 0);
  assert.equal(annotationItems({...source, state: 'pending'}, 'final').length, 0);
  assert.deepEqual(annotationItems(source, 'final'), [region()]);
});

test('anchors use the same world coordinates as the viewport during orbit, roll, and resizing', () => {
  const orbit = defaultView();
  const items = [region('face-nose', [.25, .3, -.22])];
  for (const [width, height, yaw, roll] of [[700, 520, 0, 0], [380, 520, .55, .22], [620, 430, 1.5, -.48]]) {
    orbit.turn(yaw, .09);
    orbit.rotateHorizon(roll);
    const expected = perspective(orbit.frame, width, height).point(items[0].position);
    assert.deepEqual(projectAnnotations(items, orbit, width, height, [])[0].anchor, expected);
  }
  const frame = orbit.frame;
  const beyondCamera = frame.eye.map((value, index) => value - frame.forward[index]);
  assert.equal(projectAnnotations([region('face-nose', beyondCamera)], orbit, 600, 400, [])[0].state, 'offscreen');
});

test('the depth proxy hides anchors only with independent nearer samples around the same screen position', () => {
  const orbit = defaultView();
  const point = region();
  const supporting = [[-.032, -.034, .47], [.033, -.032, .46], [.03, .032, .45], [-.031, .034, .43]];
  const samples = points => projectAnnotations([point], orbit, 600, 500, points)[0].state;
  assert.equal(samples(supporting), 'occluded');
  assert.equal(samples([supporting[0], supporting[0], supporting[0], supporting[0], supporting[0]]), 'onscreen');
  assert.equal(samples(supporting.map(([x, y]) => [x, y, -.5])), 'onscreen');
  assert.equal(samples(supporting.map(([x, y, z]) => [x, y, z * .01])), 'onscreen');
});

test('a real source-facing landmark stays usable while the opposite view is outside photographic evidence', () => {
  const orbit = defaultView();
  const point = region();
  const cameras = [{id: photoA, position: [-.08, .08, 3]}, {id: photoB, position: [.12, .04, 2.8]}];
  const foreground = [[-.032, -.034, .47], [.033, -.032, .46], [.03, .032, .45], [-.031, .034, .43]];
  assert.equal(projectAnnotations([point], orbit, 600, 500, foreground, cameras)[0].state, 'onscreen');
  orbit.setViewPreset('back', {animate: false});
  assert.equal(projectAnnotations([point], orbit, 600, 500, [], cameras)[0].state, 'outside-evidence');
});

test('selected and photo-linked callouts get lanes before cosmetic ordering or depth', () => {
  const kinds = ['face-eyes', 'face-nose', 'face-mouth', 'face-region', 'sparse-region'];
  const items = kinds.map((kind, index) => region(kind, [.005 * index, 0, 0], {
    kind, evidence: {...region().evidence, method: index < 3 ? 'multiview-landmarks' : 'sparse-structure'},
  }));
  const markers = projectAnnotations(items, defaultView(), 410, 360, []);
  const layout = layoutAnnotations(markers, 410, 360, {selectedId: kinds.at(-1), selectedPhoto: photoB, onPhoto() {}});
  assert.equal(layout[0].item.id, 'sparse-region');
  assert.equal(layout[0].showPhoto, true);
  for (const [index, {rect}] of layout.entries()) {
    assert.ok(rect.x > 0 && rect.x + rect.w <= 410 && rect.y > 0 && rect.y + rect.h <= 360);
    for (const other of layout.slice(0, index)) {
      const b = other.rect;
      assert.ok(rect.x + rect.w <= b.x || rect.x >= b.x + b.w || rect.y + rect.h <= b.y || rect.y >= b.y + b.h);
    }
  }
});

function mockElement(tagName, bounds) {
  return {tagName, bounds, children: [], style: {setProperty(key, value) { this[key] = value; }}, attrs: {},
          dataset: {}, listeners: {}, classList: {toggle() {}},
          append(...children) { for (const child of children) { child.parent = this; this.children.push(child); } },
          remove() { this.parent.children = this.parent.children.filter(child => child !== this); },
          getBoundingClientRect() { return this.bounds; }, setAttribute(name, value) { this.attrs[name] = value; },
          addEventListener(event, handler) { this.listeners[event] = handler; },
          click() { this.listeners.click(); }};
}

test('mount keeps a stable focusable button during orbit and opens a supporting photo on demand', () => {
  const position = {left: 24, top: 88, width: 800, height: 500};
  const stage = mockElement('section', position);
  stage.ownerDocument = {createElement: tag => mockElement(tag, position)};
  const viewport = mockElement('canvas', position);
  const orbit = defaultView();
  let selected;
  let source;
  const overlay = mountAnnotations(stage, {onSelect: id => { selected = id; }, onPhoto: id => { source = id; }});
  const view = {orbit, viewport, alignment: {coordinateFrame: 'final', points: []}, visible: true,
                annotations: annotations(region()), selectedId: 'face-nose', selectedPhoto: photoB};
  assert.equal(overlay.render(view).get('face-nose'), 'onscreen');
  const group = stage.children[0];
  const item = group.children[0];
  const callout = item.children[2];
  const [select, photo] = callout.children;
  assert.equal(select.tagName, 'button');
  assert.equal(select.attrs['aria-pressed'], 'true');
  assert.match(photo.attrs['aria-label'], /来源照片/);
  select.click();
  photo.click();
  assert.equal(selected, 'face-nose');
  assert.equal(source, photoB);
  orbit.turn(.4, 0);
  overlay.render(view);
  assert.equal(group.children[0].children[2].children[0], select);
  overlay.render({...view, alignment: {preview: true}});
  assert.equal(group.children.length, 0);
  assert.equal(group.hidden, true);
  overlay.destroy();
  assert.equal(stage.children.length, 0);
});
