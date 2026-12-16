import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Orbit, ORIENTATION_SCHEMA, TURN_LIMIT, drawAlignment, pickCamera} from '../gaussian-splatting-studio/assets/orbit.mjs';
import {add, cameraFrustum, dot, magnitude, perspective, scale, sub} from '../gaussian-splatting-studio/assets/view-geometry.mjs';
import {CameraComponentSystem, Entity, Vec3} from '../gaussian-splatting-studio/vendor/playcanvas/renderer-core.mjs';
import {mountViewCube, projectViewCube} from '../gaussian-splatting-studio/assets/view-cube.mjs';

const UP = [0, .8, .6];
const FRONT = [1, 0, 0];
const SAVED = {schema: ORIENTATION_SCHEMA, up: UP, front: FRONT};
const allViews = ['front', 'right', 'back', 'left', 'top', 'bottom'];

const near = (one, other, tolerance = 1e-10) => assert.ok(Math.abs(one - other) <= tolerance, `${one} != ${other}`);
const nearVector = (one, other, tolerance) => one.forEach((value, index) => near(value, other[index], tolerance));

function navigation() {
  const orbit = new Orbit([], () => {});
  orbit.fit([2, 3, 4], 1, null, null, SAVED);
  return orbit;
}

function pointerSurface(width, height) {
  const callbacks = new Map();
  const canvas = {setPointerCapture() {}, focus() {}, getBoundingClientRect: () => ({width, height}),
                  addEventListener(event, fn) { callbacks.set(event, fn); }};
  return {
    canvas,
    send(event, x, y, details = {}) {
      callbacks.get(event)({clientX: x, clientY: y, pointerId: 1, button: 0, buttons: 1, ...details});
    },
  };
}

test('the full turntable keeps its custom world up and has no horizon drift', () => {
  const orbit = navigation();
  orbit.turn(0, .72);
  const first = orbit.frame;
  const firstHeight = dot(sub(first.eye, first.target), UP);
  for (let step = 0; step < 360; step += 1) {
    orbit.turn(Math.PI / 180, 0);
    const {eye, target, up, right, forward} = orbit.frame;
    near(dot(right, UP), 0);
    assert.ok(dot(up, UP) > 0);
    near(dot(sub(eye, target), UP), firstHeight);
    near(dot(up, forward), 0);
    near(dot(right, forward), 0);
    near(magnitude(right), 1);
    near(magnitude(up), 1);
  }
  nearVector(orbit.frame.eye, first.eye);
  nearVector(orbit.frame.up, first.up);
  nearVector(orbit.orientation.up, UP);
});

test('exact top and bottom presets have stable axes and ordinary drag respects the poles', () => {
  const orbit = navigation();
  for (const name of allViews) {
    assert.equal(orbit.setViewPreset(name), true);
    near(dot(orbit.frame.up, orbit.frame.forward), 0);
    near(magnitude(orbit.frame.right), 1);
  }
  for (const [name, sign] of [['top', 1], ['bottom', -1]]) {
    orbit.setViewPreset(name);
    nearVector(orbit.frame.backward, UP.map(value => value * sign));
    const exact = orbit.frame;
    orbit.turn(.45, 0);
    nearVector(orbit.frame.eye, exact.eye);
    nearVector(orbit.frame.up, exact.up);
    orbit.turn(.45, sign * .05);
    const pole = orbit.frame;
    nearVector(pole.backward, UP.map(value => value * sign));
    nearVector(pole.right, exact.right);
    orbit.turn(0, -sign * .06);
    near(orbit.pitch, sign * (Math.PI / 2 - .06));
    nearVector(orbit.frame.right, pole.right);
    assert.ok(dot(orbit.frame.up, pole.up) > .99);
    orbit.turn(0, sign * 2);
    near(orbit.pitch, sign * TURN_LIMIT);
    assert.ok(dot(orbit.frame.up, UP) > 0);
  }
});

test('upright adjustment and setting a new front preserve the current eye, then reload as reference axes', () => {
  const orbit = navigation();
  orbit.turn(.63, .4);
  orbit.pan(5, -3, 400);
  const before = orbit.frame;
  orbit.rotateHorizon(Math.PI / 7);
  nearVector(orbit.frame.eye, before.eye);
  nearVector(orbit.frame.target, before.target);
  near(dot(orbit.frame.up, before.up), Math.cos(Math.PI / 7));
  assert.ok(dot(orbit.orientation.up, UP) < .999);

  const afterManualRoll = orbit.frame;
  assert.equal(orbit.setFront({alignUp: true}), true);
  nearVector(orbit.frame.eye, afterManualRoll.eye);
  nearVector(orbit.frame.up, afterManualRoll.up);
  nearVector(orbit.orientation.front, afterManualRoll.backward);
  nearVector(orbit.orientation.up, afterManualRoll.up);

  const saved = JSON.parse(JSON.stringify(orbit.orientation));
  const reopened = navigation();
  reopened.fit([2, 3, 4], 1, null, null, saved);
  nearVector(reopened.orientation.front, saved.front);
  nearVector(reopened.orientation.up, saved.up);
  nearVector(reopened.frame.backward, saved.front);
  assert.equal(reopened.setOrientation({...saved, front: saved.up}), false);
  reopened.fit([2, 3, 4], 1, null, null, null);
  nearVector(reopened.orientation.up, [0, 1, 0]);
});

test('sensor principal point controls measured camera footprint in unchanged solve coordinates', () => {
  const camera = {position: [0, 0, 0], forward: [0, 0, 1], up: [0, -1, 0],
                  size: [400, 200], focal: [100, 100], principal: [100, 50]};
  const frustum = cameraFrustum(camera, 1);
  nearVector(frustum.corners[0], [-1, -.5, 1]);
  nearVector(frustum.corners[2], [3, 1.5, 1]);
  assert.equal(frustum.edges.length, 8);
  assert.equal(cameraFrustum({...camera, up: camera.forward}, 1), null);
});

test('frustum picking uses the current projection and screen offsets at oblique and top views', () => {
  const orbit = navigation();
  const target = orbit.center;
  const close = {id: 'close', position: target, forward: [0, 0, 1], up: [0, 1, 0]};
  const width = 840, height = 440, left = 30, top = 46;
  const canvas = {getBoundingClientRect: () => ({width, height, left, top})};
  for (const preset of ['front', 'left', 'top']) {
    orbit.setViewPreset(preset);
    const far = {...close, id: 'far', position: target.map((value, index) => value + orbit.frame.forward[index])};
    const projection = perspective(orbit.frame, width, height);
    const [x, y] = projection.point(target);
    assert.equal(pickCamera(canvas, orbit, {cameras: [far, close]}, x + left, y + top)?.id, 'close');
    assert.equal(pickCamera(canvas, orbit, {cameras: [far, close]}, left - 1, top - 1), null);
  }
});

test('sparse and result overlays use identical projected camera coordinates for the same view', () => {
  const orbit = navigation();
  orbit.turn(.6, .15);
  const traced = [];
  const ctx = {setTransform() {}, clearRect() {}, beginPath() {}, stroke() {}, fillRect() {},
               moveTo(x, y) { traced.push([x, y]); }, lineTo(x, y) { traced.push([x, y]); }};
  const canvas = {getBoundingClientRect: () => ({width: 840, height: 440}), getContext: () => ctx};
  const alignment = {cameras: [{id: 'camera', position: orbit.center, forward: [0, 0, 1], up: [0, 1, 0]}]};
  globalThis.window = {devicePixelRatio: 2};
  const draw = view => {
    drawAlignment(canvas, orbit, alignment, view, [], 'camera', {showPoints: false, showCoverage: false});
    return traced.splice(0);
  };
  const sparse = draw('sparse');
  assert.ok(sparse.length > 0);
  assert.deepEqual(sparse, draw('coverage'));
  assert.deepEqual(sparse, draw('result'));
});

test('overlay projection agrees with the shipped PlayCanvas camera at every preset and after an upright edit', () => {
  const orbit = navigation();
  const width = 839.5;
  const height = 439.25;
  const eventHandlers = new Map();
  const app = {
    _entityIndex: {}, graphicsDevice: {width: 839, height: 439, clientRect: {width, height}}, scene: {layers: {}},
    on(event, handler, owner) { eventHandlers.set(event, () => handler.call(owner)); },
  };
  const system = new CameraComponentSystem(app);
  const entity = new Entity('view-camera', app);
  const camera = system.addComponent(entity, {enabled: false, horizontalFov: false, aspectRatioMode: 1});
  system.addCamera(camera);
  camera.aspectRatio = width / height;
  const verify = () => {
    const {eye, target, up, fov, near: nearClip, far: farClip} = orbit.frame;
    entity.setPosition(...eye);
    entity.lookAt(new Vec3(...target), new Vec3(...up));
    camera.fov = fov;
    camera.nearClip = nearClip;
    camera.farClip = farClip;
    eventHandlers.get('prerender')();
    const project = perspective(orbit.frame, width, height);
    for (const point of [target, [1.2, 3, 4.6], [2.4, 2.2, 4.1], [2.8, 3.4, 3.2]]) {
      const [x, y] = project.point(point);
      const screen = camera.worldToScreen(new Vec3(...point));
      near(x, screen.x, .0001);
      near(y, screen.y, .0001);
    }
  };
  for (const preset of allViews) {
    orbit.setViewPreset(preset);
    verify();
  }
  orbit.turn(-.62, .41);
  orbit.rotateHorizon(.32);
  verify();
});

test('a frustum tap has no orbit drift and orbit or two-pointer drags do not trigger selection', () => {
  const {canvas, send} = pointerSurface(840, 440);
  const picks = [];
  const orbit = new Orbit([canvas], () => {}, (_canvas, event) => picks.push(event.pointerId));
  const start = orbit.frame.eye;
  send('pointerdown', 100, 100);
  send('pointermove', 102, 101);
  send('pointerup', 102, 101);
  nearVector(orbit.frame.eye, start);
  assert.deepEqual(picks, [1]);
  send('pointerdown', 100, 100);
  send('pointermove', 140, 100);
  send('pointerup', 140, 100);
  assert.ok(magnitude(sub(orbit.frame.eye, start)) > .5);
  send('pointerdown', 100, 100);
  send('pointerdown', 103, 14, {pointerId: 2});
  send('pointerup', 103, 14, {pointerId: 2});
  send('pointerup', 100, 100);
  assert.deepEqual(picks, [1]);
});

test('short pointer-handler fixtures move a near-surface feature along the chosen screen axes', () => {
  const width = 840;
  const height = 440;
  const {canvas, send} = pointerSurface(width, height);
  const orbit = navigation();
  orbit.attach(canvas);
  for (const preset of ['front', 'back', 'left', 'right']) {
    for (const [dx, dy] of [[8, 0], [0, 8], [8, 8], [-8, -8]]) {
      orbit.setViewPreset(preset);
      const before = orbit.frame;
      const marker = add(before.target, add(scale(before.backward, .55),
                                           add(scale(before.right, .14), scale(before.up, .12))));
      const screenBefore = perspective(before, width, height).point(marker);
      send('pointerdown', 400, 200);
      send('pointermove', 400 + dx, 200 + dy);
      send('pointerup', 400 + dx, 200 + dy);
      const projected = perspective(orbit.frame, width, height).point(marker);
      const [mx, my] = sub(projected, screenBefore);
      if (dx) assert.ok(Math.sign(dx) * mx > 3.5);
      else assert.ok(Math.abs(mx) < .3);
      if (dy) assert.ok(Math.sign(dy) * my > 3.5);
      else assert.ok(Math.abs(my) < .3);
      near(dot(orbit.frame.right, UP), 0);
      nearVector(orbit.frame.target, before.target);
    }
  }
});

test('orbit speed is proportional for short drags and normalizes to the canvas CSS size', () => {
  const run = (height, dx, dy) => {
    const orbit = navigation();
    const {canvas, send} = pointerSurface(2 * height, height);
    orbit.attach(canvas);
    send('pointerdown', 30, 30);
    send('pointermove', 30 + dx, 30 + dy);
    send('pointerup', 30 + dx, 30 + dy);
    return [orbit.yaw, orbit.pitch];
  };
  const short = run(440, 6, 8);
  nearVector(run(440, 12, 16), scale(short, 2));
  nearVector(run(220, 3, 4), short);
});

test('focus preserves current orientation while recentering on the fitted subject', () => {
  const orbit = navigation();
  orbit.turn(.37, .42);
  orbit.pan(40, -20, 440);
  orbit.zoom(.25);
  const before = orbit.frame;
  orbit.focusSubject();
  nearVector(orbit.frame.target, orbit.center);
  nearVector(orbit.frame.forward, before.forward);
  nearVector(orbit.frame.up, before.up);
  near(orbit.distance, orbit.initialDistance);
});

test('inspection movement eases across the shortest bearing and stops on manual input', t => {
  const callbacks = new Map();
  let next = 0;
  const frameDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'requestAnimationFrame');
  const cancelDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'cancelAnimationFrame');
  t.after(() => {
    for (const [key, value] of [['requestAnimationFrame', frameDescriptor], ['cancelAnimationFrame', cancelDescriptor]]) {
      if (value) Object.defineProperty(globalThis, key, value);
      else delete globalThis[key];
    }
  });
  globalThis.requestAnimationFrame = callback => {
    const handle = ++next;
    callbacks.set(handle, callback);
    return handle;
  };
  globalThis.cancelAnimationFrame = handle => callbacks.delete(handle);
  const advance = time => {
    const frame = callbacks.entries().next().value;
    assert.ok(frame);
    callbacks.delete(frame[0]);
    frame[1](time);
  };
  const orbit = navigation();
  orbit.turn(-3, .2);
  const right = orbit.axes.right;
  const bearing = -3;
  const subjectToCamera = add(scale(orbit.axes.front, Math.cos(bearing)), scale(right, Math.sin(bearing)));
  const camera = add(orbit.center, scale(subjectToCamera, 4));
  orbit.highlight(camera, {animate: true});
  near(orbit.yaw, 3);
  advance(0);
  advance(110);
  assert.ok(Math.abs(orbit.yaw) > 3);
  near(dot(orbit.frame.right, UP), 0);
  advance(480);
  near(orbit.yaw, bearing);
  nearVector(orbit.frame.backward, subjectToCamera);

  orbit.setViewPreset('top', {animate: true});
  advance(500);
  advance(590);
  const pointer = pointerSurface(500, 450);
  orbit.attach(pointer.canvas);
  pointer.send('pointerdown', 50, 50);
  const stopped = orbit.frame;
  assert.equal(callbacks.size, 0);
  nearVector(orbit.frame.eye, stopped.eye);
  assert.ok(orbit.pitch < Math.PI / 2);
  orbit.setViewPreset('front', {animate: false});
  nearVector(orbit.frame.backward, FRONT);
});

test('Pan mode, Shift drag and middle drag translate the view while preserving camera orientation', () => {
  const width = 840;
  const height = 440;
  const {canvas, send} = pointerSurface(width, height);
  const orbit = navigation();
  orbit.attach(canvas);
  const cases = [
    {mode: 'pan', preset: 'front', details: {}},
    {mode: 'pan', preset: 'top', details: {}},
    {mode: 'orbit', preset: 'back', details: {shiftKey: true}},
    {mode: 'orbit', preset: 'right', details: {button: 1, buttons: 4}},
  ];
  for (const {mode, preset, details} of cases) {
    assert.equal(orbit.setNavigationMode(mode), true);
    orbit.setViewPreset(preset);
    const before = orbit.frame;
    const point = before.target;
    const reference = perspective(before, width, height).point(point);
    send('pointerdown', 400, 200, details);
    send('pointermove', 415, 211, details);
    send('pointerup', 415, 211, details);
    const after = orbit.frame;
    const measured = perspective(after, width, height).point(point);
    nearVector(sub(measured, reference), [15, 11, 0]);
    nearVector(after.forward, before.forward);
    nearVector(after.up, before.up);
    nearVector(after.right, before.right);
    nearVector(orbit.orientation.up, UP);
  }
  assert.equal(orbit.setNavigationMode('unknown'), false);
  assert.equal(orbit.navigationMode, 'orbit');
});

test('measured camera connections and new camera highlights use only the supplied alignment evidence', () => {
  const orbit = navigation();
  const colors = [];
  const context = {setTransform() {}, clearRect() {}, beginPath() {}, fillRect() {}, moveTo() {}, lineTo() {},
                   stroke() { colors.push(this.strokeStyle); }};
  const canvas = {getBoundingClientRect: () => ({width: 840, height: 440}), getContext: () => context};
  const cameras = [{id: 'a', position: [2, 3, 4], forward: [0, 0, 1], up: [0, 1, 0]},
                   {id: 'b', position: [2, 3.4, 4.3], forward: [0, 0, 1], up: [0, 1, 0]}];
  const alignment = {cameras, connections: [{a: 'a', b: 'b', sharedTracks: 12},
    {a: 'a', b: 'missing', sharedTracks: 12}, {a: 'b', b: 'a', sharedTracks: 0}]};
  globalThis.window = {devicePixelRatio: 1};
  drawAlignment(canvas, orbit, alignment, 'coverage', [], 'a', {showConnections: true, showCameras: false});
  assert.deepEqual(colors.splice(0), ['#ffd2988f']);
  drawAlignment(canvas, orbit, alignment, 'coverage', [], 'a', {highlightedCameras: new Set(['b'])});
  assert.equal(colors.filter(color => color === '#9deaff').length, 8);
});

test('alignment crossfade renders two measured point positions without interpolating correspondence', () => {
  const orbit = navigation();
  const draws = [];
  const context = {setTransform() {}, clearRect() {},
                   fillRect(x, y) { draws.push({x, y, color: this.fillStyle}); }};
  const canvas = {getBoundingClientRect: () => ({width: 840, height: 440}), getContext: () => context};
  const oldPoint = [2, 3, 4, 200, 100, 50];
  const newPoint = [2, 3.3, 4.1, 90, 120, 160];
  globalThis.window = {devicePixelRatio: 1};
  const options = {previousPoints: [oldPoint], pointsMix: .25, showCameras: false, showConnections: false};
  drawAlignment(canvas, orbit, {points: [newPoint]}, 'alignment', [], null, options);
  assert.equal(draws.length, 2);
  const projection = perspective(orbit.frame, 840, 440);
  for (const [index, point] of [oldPoint, newPoint].entries()) {
    nearVector([draws[index].x, draws[index].y], projection.point(point.slice(0, 3)).slice(0, 2));
    assert.ok(draws[index].color.startsWith(`rgba(${point.slice(3).join(',')},`));
  }
  near(Number(draws[0].color.match(/,([^,]+)\)$/)[1]), .66);
  near(Number(draws[1].color.match(/,([^,]+)\)$/)[1]), .22);
  draws.length = 0;
  drawAlignment(canvas, orbit, {points: [newPoint]}, 'gaussian', [], null, options);
  assert.equal(draws.length, 1);
});

test('the orientation compass projects saved object axes and keeps all six handles pickable at exact poles', () => {
  const orbit = navigation();
  for (const preset of allViews) {
    orbit.setViewPreset(preset);
    const handles = projectViewCube(orbit.frame, orbit.orientation);
    assert.equal(handles.filter(item => item.active).length, 1);
    const active = handles.find(item => item.active);
    assert.equal(active.preset, preset);
    near(active.anchorX, 56);
    near(active.anchorY, 56);
    for (const first of handles) {
      for (const second of handles.filter(item => item !== first)) {
        assert.ok(Math.hypot(first.x - second.x, first.y - second.y) >= 24);
      }
    }
  }
  orbit.setViewPreset('front');
  const front = projectViewCube(orbit.frame, orbit.orientation);
  assert.ok(front.find(item => item.preset === 'top').anchorY < 56);
  assert.ok(front.find(item => item.preset === 'right').anchorX > 56);
});

test('compass directions are native named buttons that dispatch the selected preset', () => {
  const document = {createElement: element};
  function element(tagName) {
    const properties = new Map();
    return {tagName, ownerDocument: document, dataset: {}, style: {}, children: [], properties, classList: {toggle() {}},
            append(child) { this.children.push(child); }, setAttribute(key, value) { properties.set(key, value); },
            addEventListener(event, fn) { properties.set(event, fn); }, getContext() { return null; }};
  }
  const host = {ownerDocument: document, replaceChildren(child) { this.child = child; }};
  const orbit = navigation();
  const update = mountViewCube(host, name => { orbit.setViewPreset(name); update(orbit); });
  update(orbit);
  const buttons = host.child.children.filter(item => item.tagName === 'button');
  assert.equal(buttons.length, 6);
  assert.ok(buttons.every(button => button.type === 'button' && button.properties.get('aria-label')));
  const top = buttons.find(item => item.textContent === '+Y');
  assert.equal(top.properties.get('aria-pressed'), 'false');
  top.properties.get('click')();
  nearVector(orbit.frame.backward, UP);
  assert.equal(top.properties.get('aria-pressed'), 'true');
});
