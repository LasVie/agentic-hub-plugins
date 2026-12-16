import assert from 'node:assert/strict';
import test from 'node:test';
import { topDownFrame } from '../san-francisco-pursuit/assets/pixel-view.mjs';

test('pointer projection matches the snapped canvas at odd viewport sizes and at aircraft zoom', () => {
  for (const [width, height, zoom] of [[725, 427, 1.39], [1600, 900, 1.82], [513.5, 395.7, 1.03]]) {
    const frame = topDownFrame(width, height, zoom, 2741.23, 809.49);
    const actor = {x: 2801.5, y: 838.25};
    const cssX = (actor.x * zoom * frame.scaleX + frame.dx) / frame.scaleX;
    const cssY = (actor.y * zoom * frame.scaleY + frame.dy) / frame.scaleY;
    const actual = frame.point(cssX, cssY);
    assert.ok(Math.abs(actor.x - actual.x) < 1e-8);
    assert.ok(Math.abs(actor.y - actual.y) < 1e-8);
    assert.ok(Math.abs(frame.point(width / 2, height / 2).x - 2741.23) < 1.2);
    assert.ok(Number.isInteger(frame.dx) && Number.isInteger(frame.dy));
  }
});
