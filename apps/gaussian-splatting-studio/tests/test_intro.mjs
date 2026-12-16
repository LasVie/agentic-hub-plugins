import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createIntro, INTRO_SECONDS, introComposition, introSceneState} from '../gaussian-splatting-studio/assets/intro.mjs';

test('the authored camera, sparse inspection and Gaussian illustration are bounded and deterministic', () => {
  assert.ok(INTRO_SECONDS >= 3 && INTRO_SECONDS <= 6);
  const start = introSceneState(0), survey = introSceneState(1.55);
  const formation = introSceneState(2.90), result = introSceneState(INTRO_SECONDS);
  assert.equal(start.cameraCount, 4);
  assert.equal(start.sparse, 0);
  assert.equal(start.splats, 0);
  assert.ok(survey.sparse > 0 && survey.sparse <= 132);
  assert.equal(survey.splats, 0);
  assert.ok(formation.splats > 0 && formation.splats < result.splats);
  assert.equal(result.splats, result.totalSplats);
  assert.ok(result.totalSplats > 3000);
  assert.deepEqual(introSceneState(INTRO_SECONDS + 4), result);
  assert.deepEqual(introSceneState(NaN), start);
  assert.deepEqual([start, survey, formation, result].map(scene => scene.phase), [0, 1, 2, 3]);
});

test('wide and compact openings reserve a safe area for artwork and title', () => {
  for (const [width, height] of [[1200, 760], [1728, 1030], [1800, 520]]) {
    const {x, y, scale, spread} = introComposition(width, height, true);
    assert.ok(x - 230 * scale > 0 && x + 230 * scale < width * .62);
    assert.ok(y - 230 * scale > 0 && y + 230 * scale < height);
    assert.ok(spread > 1);
  }
  const portrait = introComposition(390, 780, true);
  assert.equal(portrait.x, 195);
  assert.ok(portrait.y + 230 * portrait.scale < 780 * .77);
  const still = introComposition(300, 400, false);
  assert.equal(still.y, 200);
  assert.equal(still.spread, 1);
});

test('skip cancels animation immediately, replay starts fresh and reduced motion keeps a final still', t => {
  let activeFrame;
  let change;
  let current = 0;
  const motion = {matches: false, addEventListener(_name, callback) { change = callback; }};
  const globals = {
    matchMedia: () => motion,
    requestAnimationFrame: callback => { activeFrame = callback; return ++current; },
    cancelAnimationFrame: () => { activeFrame = undefined; },
    devicePixelRatio: 2,
  };
  for (const [key, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, {configurable: true, value});
    t.after(() => original ? Object.defineProperty(globalThis, key, original) : delete globalThis[key]);
  }
  const noop = () => {};
  const context = new Proxy({createRadialGradient: () => ({addColorStop: noop}), canvas: {}}, {
    get: (target, key) => target[key] ?? noop,
  });
  let size = {width: 350, height: 400};
  const canvas = {width: 0, height: 0, dataset: {}, getContext: () => context,
                  getBoundingClientRect: () => size};
  const events = [];
  const intro = createIntro(canvas, playing => events.push(playing));
  intro.play();
  assert.deepEqual(events, [true]);
  assert.equal(canvas.dataset.introPlaying, 'true');
  assert.equal(canvas.width, 525);
  assert.equal(canvas.height, 600);
  size = {width: 2200, height: 1200};
  intro.render();
  assert.ok(canvas.width * canvas.height <= 2_202_000);
  const skipped = activeFrame;
  intro.stop();
  assert.equal(activeFrame, undefined);
  skipped(performance.now() + 5000);
  assert.deepEqual(events, [true, false]);
  assert.equal(canvas.dataset.introPlaying, 'false');
  intro.play();
  activeFrame(performance.now() + 5000);
  assert.deepEqual(events, [true, false, true, false]);
  motion.matches = true;
  change();
  intro.play();
  assert.equal(activeFrame, undefined);
  assert.deepEqual(events.slice(-2), [false, false]);
});
