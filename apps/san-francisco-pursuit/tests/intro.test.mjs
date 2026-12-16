import assert from 'node:assert/strict';
import test from 'node:test';
import { createOpening } from '../san-francisco-pursuit/assets/intro.mjs';

function node() {
  return {
    children: [],
    dataset: {},
    events: new Map(),
    focused: false,
    removed: false,
    addEventListener(type, callback) { this.events.set(type, callback); },
    removeEventListener(type) { this.events.delete(type); },
    setAttribute() {},
    append(...children) { this.children.push(...children); },
    focus() { this.focused = true; },
    remove() { this.removed = true; },
  };
}

function setup(t) {
  const start = node();
  const stage = node();
  stage.querySelector = selector => selector === '#start' ? start : null;
  const window = node();
  const store = new Map();
  const globals = {
    document: { createElement: node, hidden: false },
    window,
    localStorage: {
      getItem: key => store.get(key),
      setItem: (key, value) => store.set(key, value),
    },
  };
  for (const [name, value] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => {
      if (old) Object.defineProperty(globalThis, name, old);
      else delete globalThis[name];
    });
  }
  const draws = [];
  const painter = { draw: (world, dt, options) => draws.push({ world, dt, options }) };
  return { stage, start, window, store, painter, draws };
}

test('first launch draws an independent city flyover and hands input to the menu in 3.25 seconds', t => {
  const { stage, start, window, painter, draws } = setup(t);
  const opening = createOpening(stage);
  const [emblem, lockup] = stage.children[0].children[0].children;
  assert.equal(emblem.src, './assets/app-icon.png');
  assert.deepEqual(lockup.children.map(label => label.textContent), ['San Francisco Pursuit', '旧金山追缉']);
  assert.equal(opening.blocksInput(), true);
  assert.equal(opening.draw(painter, 1000), true);
  assert.equal(opening.draw(painter, 4160), true);
  assert.notDeepEqual(draws[0].options.opening, draws[1].options.opening);
  assert.equal(draws[0].world, draws[1].world);
  assert.equal(draws[0].world.saveRevision, 0);
  assert.equal(opening.draw(painter, 4250), false);
  assert.equal(opening.blocksInput(), false);
  assert.equal(stage.children[0].removed, true);
  assert.equal(start.focused, true);
  assert.equal(window.events.has('keydown'), false);
  assert.equal(createOpening(stage).blocksInput(), false);
});

test('skip gives immediate access and remembers completion', t => {
  const { stage, start, store, painter } = setup(t);
  const opening = createOpening(stage);
  const skip = stage.children[0].children[1];
  assert.equal(skip.textContent, '跳过');
  skip.events.get('click')();
  assert.equal(opening.draw(painter, 1), false);
  assert.equal(start.focused, true);
  assert.deepEqual([...store], [['san-francisco-pursuit-opening-1.0-pixel', 'seen']]);
});

test('the old opening marker is copied in place without modifying it', t => {
  const { stage, store } = setup(t);
  store.set('rustbay-opening-1.0-pixel', 'seen');
  assert.equal(createOpening(stage).blocksInput(), false);
  assert.equal(store.get('san-francisco-pursuit-opening-1.0-pixel'), 'seen');
  assert.equal(store.get('rustbay-opening-1.0-pixel'), 'seen');
  assert.equal(stage.children.length, 0);
});

test('a read-only old preference still skips the opening', t => {
  const { stage, store } = setup(t);
  store.set('rustbay-opening-1.0-pixel', 'seen');
  localStorage.setItem = () => { throw new Error('read-only'); };
  assert.equal(createOpening(stage).blocksInput(), false);
  assert.equal(store.size, 1);
});

test('Escape skips the opening without also toggling game settings', t => {
  const { stage, window } = setup(t);
  const opening = createOpening(stage);
  let defaultPrevented = false;
  let propagationStopped = false;
  const keydown = window.events.get('keydown');
  keydown({ code: 'Enter' });
  assert.equal(opening.blocksInput(), true);
  keydown({
    code: 'Escape',
    preventDefault() { defaultPrevented = true; },
    stopImmediatePropagation() { propagationStopped = true; },
  });
  assert.equal(opening.blocksInput(), false);
  assert.equal(defaultPrevented && propagationStopped, true);
});

test('reduced motion uses a fixed image and hands off after 1.38 seconds', t => {
  const { stage, start, painter, draws } = setup(t);
  const opening = createOpening(stage, { reduced: false });
  opening.setReduced(true);
  opening.draw(painter, 1000);
  assert.equal(opening.draw(painter, 2379), true);
  assert.equal(draws[0].options.reduced, true);
  assert.deepEqual(draws[0].options.opening, draws[1].options.opening);
  assert.equal(draws[0].world.time, 0);
  assert.equal(opening.draw(painter, 2380), false);
  assert.equal(start.focused, true);
});
