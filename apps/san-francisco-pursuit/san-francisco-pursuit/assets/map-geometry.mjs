// Terrain coordinates follow the same axis convention as the road graph and minimap.
export function footprintBounds(rings) {
  let x = Infinity, y = Infinity, right = -Infinity, bottom = -Infinity;
  for (const [px, py] of rings[0]) {
    x = Math.min(x, px);
    y = Math.min(y, py);
    right = Math.max(right, px);
    bottom = Math.max(bottom, py);
  }
  return { x, y, w: right - x, h: bottom - y, rings };
}

export function pointInRing(x, y, ring) {
  let inside = false;
  for (let end = 0, start = ring.length - 1; end < ring.length; start = end++) {
    const [ax, ay] = ring[start], [bx, by] = ring[end];
    if ((ay > y) !== (by > y) && x < ax + (bx - ax) * (y - ay) / (by - ay)) inside = !inside;
  }
  return inside;
}

export function pointInFootprint(x, y, rings) {
  return pointInRing(x, y, rings[0]) && !rings.slice(1).some(ring => pointInRing(x, y, ring));
}

export function distanceToSegmentSquared(x, y, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const lengthSquared = dx * dx + dy * dy;
  const fraction = lengthSquared ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / lengthSquared)) : 0;
  return (x - ax - dx * fraction) ** 2 + (y - ay - dy * fraction) ** 2;
}

export function footprintTouchesCircle(shape, x, y, radius) {
  const dx = x - Math.max(shape.x, Math.min(x, shape.x + shape.w));
  const dy = y - Math.max(shape.y, Math.min(y, shape.y + shape.h));
  const radiusSquared = radius * radius;
  if (dx * dx + dy * dy >= radiusSquared) return false;
  if (!shape.rings || pointInFootprint(x, y, shape.rings)) return true;
  for (const ring of shape.rings) {
    for (let end = 0, start = ring.length - 1; end < ring.length; start = end++) {
      if (distanceToSegmentSquared(x, y, ...ring[start], ...ring[end]) < radiusSquared) return true;
    }
  }
  return false;
}

export function rayFootprint(origin, dx, dy, rings) {
  if (pointInFootprint(origin.x, origin.y, rings)) return 0;
  let nearest = Infinity;
  for (const ring of rings) {
    for (let end = 0, start = ring.length - 1; end < ring.length; start = end++) {
      const [ax, ay] = ring[start], [bx, by] = ring[end];
      const sx = bx - ax, sy = by - ay;
      const ox = ax - origin.x, oy = ay - origin.y;
      const determinant = dx * sy - dy * sx;
      if (Math.abs(determinant) < 1e-10) continue;
      const distance = (ox * sy - oy * sx) / determinant;
      const fraction = (ox * dy - oy * dx) / determinant;
      if (distance >= 0 && fraction >= 0 && fraction <= 1) nearest = Math.min(nearest, distance);
    }
  }
  return nearest;
}
