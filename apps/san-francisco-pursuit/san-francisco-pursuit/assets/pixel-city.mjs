import { boundsOf, containsPoint, indexGeometry, prepareStreets, traceRings } from './street-surfaces.mjs';
import { pixelEllipse } from './pixel-view.mjs';

const TILE = 384;
const PIXEL = 2;
const TILE_LIMIT = 80;
const INK = '#171b30';
const LAND = '#454858';
const WATER = '#203c59';
const ASPHALT = '#31364b';
const WALK = '#747887';
const LIGHT = '#ffd38a';
const shapeSets = {
  residential: [
    ['#754957', '#a86772', '#c88a7d', '#634b69', '#d494a1'],
    ['#45576a', '#557c88', '#81a6a3', '#3c546c', '#7ccbb5'],
    ['#6b4c57', '#a6756c', '#cea480', '#654657', '#eac099'],
    ['#695368', '#8c7290', '#b797aa', '#514763', '#caaad8'],
  ],
  market: [
    ['#6c455c', '#a35c6e', '#d9877d', '#604264', '#f7b575'],
    ['#3b576b', '#4b7d88', '#77acaf', '#3b536a', '#7ad7c5'],
    ['#625462', '#a78376', '#d7b686', '#52415c', '#ffd18a'],
  ],
  tower: [
    ['#435670', '#55748d', '#88a4ad', '#344861', '#83dbcd'],
    ['#4d4867', '#706382', '#a38da8', '#433e60', '#c2a8e1'],
  ],
  civic: [
    ['#77696d', '#ac9486', '#e0c2a1', '#574b61', '#ffe2a0'],
    ['#54706d', '#779485', '#acc4a2', '#454e62', '#ace5b4'],
  ],
  dock: [
    ['#465c68', '#527d86', '#81a5a3', '#334f65', '#87d8bd'],
    ['#674a5b', '#a16a67', '#cd9477', '#5e4561', '#f2b477'],
  ],
  industrial: [
    ['#4c5461', '#71818a', '#9eabb0', '#454756', '#89c6c2'],
    ['#616053', '#877f63', '#b4a482', '#524b55', '#ebc68c'],
  ],
  fort: [
    ['#46595e', '#667e78', '#97a393', '#394751', '#b4d797'],
    ['#53626b', '#768b8f', '#a3b4ad', '#3b4e60', '#ade9c9'],
  ],
};
const groundTones = {
  fort: '#3d4b55', market: '#4d485b', foundry: '#46465c', tidefront: '#3c4c56',
  heights: '#454f5b', 'foundry-south': '#414a56', marina: '#3c5058', exchange: '#48485d',
};
const vehicleRoads = new Set(['arterial', 'avenue', 'street', 'quay', 'junction']);
const rect = (ctx, x, y, w, h, color) => {
  if (w <= 0 || h <= 0) return;
  ctx.fillStyle = color;
  ctx.fillRect(Math.round(x / PIXEL) * PIXEL, Math.round(y / PIXEL) * PIXEL,
    Math.max(PIXEL, Math.round(w / PIXEL) * PIXEL), Math.max(PIXEL, Math.round(h / PIXEL) * PIXEL));
};
const offsetBounds = ({ x, y, w, h }, size) => ({ x: x - size, y: y - size, w: w + size * 2, h: h + size * 2 });
const pointBounds = ({ x, y }, size) => ({ x: x - size, y: y - size, w: size * 2, h: size * 2 });
const boxRing = ({ x, y, w, h }) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
const armsOf = span => span.points.slice(1).map((point, i) => [span.points[i], point]);
function hash(x, y, salt = 0) {
  const raw = Math.imul(x | 0, 1973) ^ Math.imul(y | 0, 9277) ^ Math.imul(salt | 0, 10913);
  return ((raw ^ raw >>> 16) >>> 0) % 997;
}

function polygon(ctx, rings, color, outline, width = 2) {
  ctx.beginPath();
  traceRings(ctx, rings);
  if (color) {
    ctx.fillStyle = color;
    ctx.fill();
  }
  if (outline) {
    ctx.strokeStyle = outline;
    ctx.lineWidth = width;
    ctx.stroke();
  }
}

function stroke(ctx, points, color, width) {
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (const point of points.slice(1)) ctx.lineTo(...point);
  ctx.lineWidth = width;
  ctx.strokeStyle = color;
  ctx.stroke();
}

function label(ctx, name, x, y, color, limit) {
  if (!name || limit < 20) return;
  ctx.font = 'bold 12px system-ui';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  ctx.fillText(name, x, y, limit);
}

function texture(ctx, area, step, colors) {
  const startX = Math.floor(area.x / step) * step;
  const startY = Math.floor(area.y / step) * step;
  for (let x = startX; x < area.x + area.w; x += step) {
    for (let y = startY; y < area.y + area.h; y += step) {
      const seed = hash(x, y);
      if (seed % 5 < 2) rect(ctx, x + seed % 9, y + seed % 17, seed % 2 ? 2 : 6, 2, colors[seed % colors.length]);
    }
  }
}

function earth(ctx, city, area, water) {
  rect(ctx, area.x, area.y, area.w, area.h, LAND);
  for (const zone of city.zones) rect(ctx, zone.x, zone.y, zone.w, zone.h, groundTones[zone.id] ?? LAND);
  texture(ctx, area, 18, ['#8e809819', '#b2ada719', '#1d24323c']);
  for (const rings of water) {
    polygon(ctx, rings, '#847b80', null);
    polygon(ctx, rings, WATER, '#b4a38c', 3);
    ctx.save();
    ctx.clip();
    for (let y = Math.floor(area.y / 14) * 14; y < area.y + area.h + 14; y += 14) {
      const rowOffset = hash(0, y) % 30;
      for (let x = Math.floor(area.x / 44) * 44 + rowOffset - 44; x < area.x + area.w; x += 44) {
        const distance = hash(x, y, 13);
        if (distance % 7 === 0) continue;
        const len = 8 + 2 * (distance % 7);
        rect(ctx, x, y, len, 2, distance % 4 ? '#2b4e6c' : '#477788');
        if (distance % 6 === 0) rect(ctx, x + 10, y + 4, 6, 2, '#397288');
      }
    }
    ctx.restore();
  }
}

function drawRoadMarks(ctx, road) {
  if (road.length < 14) return;
  const half = road.width / 2;
  const major = road.width >= 56;
  const oneWay = road.oneway === 'F' || road.oneway === 'T';
  ctx.save();
  ctx.translate(road.x, road.y);
  ctx.rotate(road.angle);
  const { markStart: start, markEnd: end } = road;
  if (vehicleRoads.has(road.kind) && end - start > 6) {
    if (!oneWay) {
      for (const laneY of major ? [-4, 2] : [-2]) rect(ctx, start, laneY, end - start, 2, '#b1906e');
    }
    const dashLanes = oneWay ? [-2] : major ? [-half / 2, half / 2] : [];
    for (const y of dashLanes) {
      for (let x = start; x < end - 4; x += 24) rect(ctx, x, y, Math.min(10, end - x), 2, '#848d95');
    }
    for (const y of [-half + 4, half - 5]) rect(ctx, start, y, end - start, 2, '#50586c');
    for (let x = start + 16; x < end - 5; x += 55) {
      const y = hash(x, road.y) % 2 ? half * .62 : -half * .62;
      rect(ctx, x, y, 6, 4, '#252a3e');
      rect(ctx, x + 2, y, 2, 2, '#627082');
    }
  }
  for (const [crossing, near] of [[road.fromCrossing, true], [road.toCrossing, false]]) {
    if (!crossing) continue;
    const band = Math.min(7, road.width * .15);
    const location = near ? crossing.offset : road.length - crossing.offset - band;
    for (let y = -half + 4; y < half - 4; y += 7) rect(ctx, location, y, band, 4, '#b6bac1');
    if (road.width >= 54) {
      const stop = near ? location + band + 4 : location - 4;
      rect(ctx, stop, near ? -half + 6 : 2, 2, half - 6, '#858e9b');
    }
  }
  ctx.restore();
}

function drawRoads(ctx, streetPlan, area, grade) {
  const roads = streetPlan.frameIndex(area).filter(road => road.grade === grade);
  const joints = streetPlan.jointIndex(area).filter(joint => joint.grade === grade);
  const sidewalks = roads.map(road => road.walk).concat(joints.map(joint => joint.sidewalk)).filter(ring => ring.length);
  const lanes = roads.map(road => road.asphalt).concat(joints.map(joint => joint.asphalt));
  if (!lanes.length) return;
  ctx.save();
  if (grade === 0) {
    for (const ring of sidewalks) polygon(ctx, [ring], INK, INK, 4);
    for (const ring of sidewalks) polygon(ctx, [ring], WALK);
    ctx.save();
    ctx.beginPath();
    for (const ring of sidewalks) traceRings(ctx, [ring]);
    ctx.clip();
    for (let x = Math.floor(area.x / 10) * 10; x < area.x + area.w; x += 10) {
      rect(ctx, x, area.y, 2, area.h, '#5c627383');
    }
    for (let y = Math.floor(area.y / 10) * 10; y < area.y + area.h; y += 10) {
      rect(ctx, area.x, y, area.w, 2, '#5c627383');
    }
    ctx.restore();
  } else {
    ctx.save();
    ctx.translate(5, 7);
    for (const ring of lanes) polygon(ctx, [ring], '#171c31aa', '#171c3199', 6);
    ctx.restore();
    for (const ring of lanes) polygon(ctx, [ring], '#646e80', '#8a95a3', 4);
  }
  for (const ring of lanes) polygon(ctx, [ring], grade > 0 ? '#41475d' : ASPHALT);
  for (const road of roads) drawRoadMarks(ctx, road);
  ctx.restore();
}

function foliage(ctx, x, y, seed, small = false) {
  const scale = small ? .65 : 1;
  const greens = seed % 2 ? ['#214b4c', '#397062', '#5d9275', '#91ab80'] : ['#3c5158', '#5a735e', '#859069', '#b3a679'];
  ctx.save();
  ctx.translate(Math.round(x / 2) * 2, Math.round(y / 2) * 2);
  ctx.scale(scale, scale);
  pixelEllipse(ctx, 6, 7, 14, 9, '#121c318c');
  rect(ctx, -3, 2, 6, 11, '#655254');
  rect(ctx, -1, 4, 2, 7, '#a07861');
  pixelEllipse(ctx, 0, -2, 13, 10, INK);
  pixelEllipse(ctx, 0, -3, 11, 9, greens[0]);
  pixelEllipse(ctx, -3, -5, 9, 6, greens[1]);
  pixelEllipse(ctx, -5, -7, 6, 4, greens[2]);
  rect(ctx, -6, -10, 6, 2, greens[3]);
  rect(ctx, 2, -7, 4, 2, greens[2]);
  rect(ctx, 4, 1, 4, 2, greens[1]);
  ctx.restore();
}

function lamp(ctx, x, y) {
  for (const [radius, color] of [[24, '#f4bf6220'], [17, '#ffd8902d'], [9, '#ffdb9c50']]) {
    pixelEllipse(ctx, x + 2, y + 2, radius, radius * .67, color);
  }
  rect(ctx, x, y, 8, 4, '#201f36');
  rect(ctx, x + 2, y - 11, 2, 13, '#232b46');
  rect(ctx, x + 3, y - 12, 7, 5, INK);
  rect(ctx, x + 5, y - 10, 4, 2, '#fff0b5');
}

function planter(ctx, x, y) {
  rect(ctx, x - 9, y - 4, 18, 10, INK);
  rect(ctx, x - 7, y - 4, 14, 8, '#957a72');
  rect(ctx, x - 5, y - 2, 10, 4, '#587a66');
  rect(ctx, x - 3, y - 2, 2, 2, '#e69793');
  rect(ctx, x + 3, y, 2, 2, '#e9bb77');
}

function prop(ctx, item) {
  const { x, y, kind } = item;
  if (kind === 'tree' || kind === 'palm') return foliage(ctx, x, y, hash(x, y));
  if (kind === 'light' || kind === 'lamp') return lamp(ctx, x, y);
  if (kind === 'planter') return planter(ctx, x, y);
  if (kind === 'fountain') {
    pixelEllipse(ctx, x, y, 14, 13, INK);
    pixelEllipse(ctx, x, y - 2, 12, 11, '#b0a18f');
    pixelEllipse(ctx, x, y - 2, 9, 8, '#42948d');
    pixelEllipse(ctx, x - 2, y - 5, 4, 3, '#a2e6cd');
    return;
  }
  if (kind === 'bench') {
    rect(ctx, x - 8, y - 4, 16, 9, INK);
    rect(ctx, x - 7, y - 4, 14, 6, '#936e5c');
    rect(ctx, x - 7, y - 3, 14, 2, '#c8936c');
    return;
  }
  if (kind === 'gantry') {
    rect(ctx, x - 18, y + 2, 39, 10, '#1c2a44aa');
    for (const leg of [-16, 14]) {
      rect(ctx, x + leg, y - 12, 6, 24, '#3e5360');
      rect(ctx, x + leg + 1, y - 11, 2, 19, '#c19272');
    }
    rect(ctx, x - 21, y - 14, 43, 8, INK);
    rect(ctx, x - 19, y - 14, 39, 4, '#c19272');
    for (let c = x - 15; c < x + 16; c += 6) rect(ctx, c, y - 10, 2, 3, '#eac48d');
    return;
  }
  if (kind === 'container') {
    const tones = { rust: ['#9e5b59', '#d18a70'], blue: ['#4d7d91', '#8cb1b8'],
      cream: ['#ae9b7f', '#d0b899'], olive: ['#6b7f6c', '#9ba88b'] };
    const [panel, strip] = tones[item.variant] ?? tones.blue;
    rect(ctx, x - 14, y - 7, 30, 16, INK);
    rect(ctx, x - 12, y - 8, 24, 13, panel);
    for (let c = x - 9; c < x + 12; c += 4) rect(ctx, c, y - 7, 2, 11, strip);
    rect(ctx, x - 13, y - 8, 26, 2, strip);
    return;
  }
  const color = { crate: '#a47259', bin: '#679080', signal: '#ffbf7a', container: '#6e8e9d' }[kind] ?? '#8c8e8b';
  rect(ctx, x - 4, y - 4, 10, 8, INK);
  rect(ctx, x - 4, y - 6, 8, 8, color);
  rect(ctx, x - 4, y - 6, 6, 2, '#d4aca18d');
}

function brokenFixture(ctx, item) {
  const { x, y, w, h, kind } = item;
  const wood = ['tree', 'crate', 'bench'].includes(kind);
  const halfW = w / 2, halfH = h / 2;
  pixelEllipse(ctx, x + 2, y + 2, halfW + 9, halfH + 6, '#212638bd');
  if (kind === 'hut' || kind === 'kiosk') {
    rect(ctx, x - halfW, y - halfH, w, h, '#3b3b46');
    rect(ctx, x - halfW + 3, y - halfH + 3, w - 6, h - 6, '#665c59');
    stroke(ctx, [[x - halfW + 3, y + halfH], [x - halfW + 7, y + 4], [x + 4, y + 4],
      [x + 4, y - halfH + 3], [x + halfW, y - halfH + 3]], '#8f8176', 4);
  }
  if (kind === 'tree') {
    rect(ctx, x - 4, y - 3, 10, 8, '#775b58');
    rect(ctx, x - 3, y - 4, 8, 4, '#c69776');
    stroke(ctx, [[x + 11, y - 9], [x + 20, y + 6]], '#556a60', 5);
  } else if (kind === 'light' || kind === 'sign') {
    rect(ctx, x - 3, y - 2, 6, 5, '#877988');
    stroke(ctx, [[x - 9, y + 6], [x + 3, y - 1], [x + 11, y - 3]], '#626d7a', 3);
    rect(ctx, x + 10, y - 6, 6, 4, '#6a6d79');
  } else if (kind === 'planter') {
    rect(ctx, x - 4, y - 3, 10, 7, '#493e49');
    rect(ctx, x - 6, y - 5, 5, 3, '#60766b');
  }
  const colors = wood ? ['#624c4e', '#99745e', '#c49b74'] : ['#454c58', '#696e75', '#ad9283'];
  const reach = Math.max(halfW, 11);
  for (let i = 0; i < (kind === 'hut' ? 13 : 5); i++) {
    const salt = hash(x + i * 13, y, 301);
    const dx = salt % (reach * 2) - reach;
    const dy = hash(x, y + i * 13, 302) % (halfH * 2 + 12) - halfH - 6;
    rect(ctx, x + dx, y + dy, 2 + 2 * (salt % 3), 2 + 2 * (salt % 2), colors[salt % colors.length]);
  }
}

function drawBreakable(ctx, item, states) {
  const state = states instanceof Map ? states.get(item.id) : states?.[item.id];
  const hp = typeof state === 'number' ? state : state?.hp ?? item.hp;
  if (hp <= 0) return brokenFixture(ctx, item);
  const { x, y, w, h, kind, variant } = item;
  const left = x - w / 2, top = y - h / 2;
  if (kind === 'hut' || kind === 'kiosk') {
    const tones = {
      market: ['#6b5368','#9c656f','#d39a8e','#ffe191'],
      dock: ['#425972','#597689','#88a7ae','#aad4be'],
      fort: ['#465752','#6e7c6c','#9ba488','#c5d2a7'],
      garden: ['#594b58','#87715a','#ae9371','#e2c590'],
    };
    const [shadow, roof, trim, warm] = tones[variant] ?? tones.dock;
    rect(ctx, left + 4, top + 5, w, h, '#253142b9');
    rect(ctx, left, top, w, h, INK);
    rect(ctx, left + 2, top + 2, w - 4, h - 4, shadow);
    rect(ctx, left + 3, top + 2, w - 6, h - 12, roof);
    rect(ctx, left + 3, top + 2, w - 6, 2, trim);
    for (let col = left + 6; col < left + w - 4; col += 6) rect(ctx, col, top + 4, 2, h - 14, trim);
    rect(ctx, x - 5, top + h - 11, 11, 9, '#30374c');
    rect(ctx, x + 8, top + h - 9, 6, 3, warm);
    if (kind === 'kiosk') rect(ctx, left + 2, top + h - 9, w - 4, 3, warm);
  } else if (kind === 'barrier') {
    rect(ctx, left - 2, top + 2, w + 4, h + 3, '#252c43');
    rect(ctx, left, top, w, h, '#85808a');
    rect(ctx, left, top, w, 2, '#c1a99b');
    for (let col = left + 2; col < left + w - 2; col += 8) {
      rect(ctx, col, top + 4, 4, 3, '#d8a26e');
    }
  } else if (kind === 'crate') {
    rect(ctx, left + 2, top + 3, w + 2, h + 1, '#343044');
    rect(ctx, left, top, w, h, '#614950');
    rect(ctx, left + 2, top + 2, w - 4, h - 6, '#a47759');
    rect(ctx, left + 2, top, w - 4, 2, '#c7a680');
    stroke(ctx, [[left + 3, top + 3], [left + w - 3, top + h - 5]], '#735651', 2);
  } else if (kind === 'fence') {
    rect(ctx, left, top + 4, w + 3, 6, '#202a3cac');
    rect(ctx, left, top - 5, w, 9, '#4d5264');
    for (let px = left + 2; px < left + w - 1; px += 4) rect(ctx, px, top - 4, 2, 10, '#a1a297');
    rect(ctx, left, top - 4, w, 2, '#c9be9e');
  } else if (kind === 'barrel') {
    const cool = variant === 'cargo' || variant === 'boardwalk';
    pixelEllipse(ctx, x + 1, y + 3, 8, 6, '#21263bcc');
    rect(ctx, x - 6, y - 6, 12, 10, cool ? '#628c8d' : '#a86564');
    rect(ctx, x - 6, y - 3, 12, 2, cool ? '#91bfad' : '#d09373');
    pixelEllipse(ctx, x, y - 6, 6, 3.5, cool ? '#a4c8b7' : '#d7ab88');
  } else if (kind === 'hydrant') {
    rect(ctx, x - 6, y - 3, 12, 9, '#29283c9c');
    rect(ctx, x - 4, y - 7, 8, 10, '#ba625d');
    rect(ctx, x - 6, y - 5, 3, 4, '#8d585a');
    rect(ctx, x + 3, y - 5, 3, 4, '#8d585a');
    rect(ctx, x - 4, y - 9, 8, 3, '#eea47b');
  } else if (kind === 'sign') {
    const caution = variant === 'warning' || variant === 'fort';
    rect(ctx, x - 1, y - 8, 3, 14, '#838493');
    rect(ctx, x - 7, y - 14, 14, 8, '#1b2539');
    rect(ctx, x - 6, y - 13, 12, 6, caution ? '#ce9665' : '#63908f');
    rect(ctx, x - 3, y - 11, 6, 2, caution ? '#634a4e' : '#b4dbbd');
  } else {
    prop(ctx, item);
  }
  if (hp / item.hp <= .68) {
    const scar = Math.max(3, Math.min(w, h) * .45);
    stroke(ctx, [[x - scar, y - scar], [x - 2, y - 2], [x - 4, y + 2], [x + scar, y + scar * .66]], '#453141', 2);
    if (hp / item.hp < .36) {
      rect(ctx, x - 4, y + 3, 8, 3, '#523b4b');
      rect(ctx, x - 2, y + 3, 3, 2, '#f1a367');
    }
  }
}

function paintPark(ctx, park) {
  const { x, y, w, h } = park;
  const rings = park.rings ?? [boxRing(park)];
  polygon(ctx, rings, '#3f6259', '#2c3c49', 4);
  ctx.save();
  ctx.clip();
  const middle = y + h * .5;
  const upright = x + w * .5;
  rect(ctx, x + 4, middle - 5, w - 8, 10, '#948a79');
  rect(ctx, upright - 5, y + 4, 10, h - 8, '#948a79');
  rect(ctx, x + 4, middle - 5, w - 8, 2, '#bab09a');
  rect(ctx, upright - 5, y + 4, 2, h - 8, '#bab09a');
  texture(ctx, park, 15, ['#657d66', '#89977b6a', '#2a594f']);
  if (park.style === 'formal') prop(ctx, { x: upright, y: middle, kind: 'fountain' });
  ctx.restore();
}

function paintLot(ctx, lot) {
  const { x, y, w, h, style } = lot;
  const paved = style === 'pavers' || style === 'court';
  rect(ctx, x - 2, y - 2, w + 4, h + 4, '#292c43');
  rect(ctx, x, y, w, h, paved ? '#767584' : '#464c62');
  rect(ctx, x + 2, y + 2, w - 4, 2, paved ? '#94949d' : '#6f7a87');
  if (style === 'ufo') {
    pixelEllipse(ctx, x + w / 2, y + h / 2, 35, 31, '#65918b');
    pixelEllipse(ctx, x + w / 2, y + h / 2, 33, 29, '#434d68');
    for (let row = 12; row < h - 10; row += 14) {
      rect(ctx, x + 8, y + row, 4, 4, '#76b2a8');
      rect(ctx, x + w - 12, y + row, 4, 4, '#76b2a8');
    }
  } else if (paved) {
    texture(ctx, lot, 8, ['#aaa4aa50', '#4a566283']);
    for (const corner of [[x + 12, y + 12], [x + w - 12, y + 12], [x + 12, y + h - 12], [x + w - 12, y + h - 12]]) planter(ctx, ...corner);
    if (lot.theme === 'ferryMarket') paintFerryMarket(ctx, lot);
  } else {
    for (let row = 7; row + 16 < h; row += Math.max(24, h - 29)) {
      for (let col = 9; col < w - 10; col += 23) rect(ctx, x + col, y + row, 2, 15, '#858c96');
      rect(ctx, x + 8, y + row, w - 16, 2, '#858c96');
    }
  }
}

function paintFerryMarket(ctx, { x, y, w, h }) {
  const awnings = [['#a66268', '#ed9a94'], ['#507d81', '#8cd5bb'], ['#ae805d', '#f1c783']];
  for (const [index, [fabric, stripe]] of awnings.entries()) {
    const left = x + 12 + index * (w - 24) / 3;
    const top = y + 26;
    rect(ctx, left + 3, top + 3, 20, 20, '#29344c9e');
    rect(ctx, left, top, 20, 18, INK);
    rect(ctx, left + 2, top, 16, 12, fabric);
    for (let col = 3; col < 18; col += 5) rect(ctx, left + col, top, 2, 11, stripe);
    rect(ctx, left + 1, top + 12, 18, 2, stripe);
    rect(ctx, left + 5, top + 14, 10, 3, '#d4b18a');
  }
  for (const side of [17, w - 17]) {
    prop(ctx, { x: x + side, y: y + h - 26, kind: 'bench' });
  }
  label(ctx, '渡轮市场', x + w * .5, y + h - 9, '#dfc2a1', w - 32);
}

const placeStyles = {
  garden: ['#4d6f66', '#b9a384', '#7ba486'],
  market: ['#66566e', '#b08d88', '#eba385'],
  sports: ['#537b77', '#a2b39a', '#91a89c'],
  plaza: ['#636779', '#b0abb0', '#a69aac'],
  boardwalk: ['#826c6c', '#c6a887', '#9d8a7a'],
  cargo: ['#454e61', '#8b9498', '#7f7f84'],
  transport: ['#49556a', '#aeae9c', '#726f82'],
};

function paintPlace(ctx, place) {
  const { x, y, w, h, style, theme } = place;
  const [floor, edge, trim] = placeStyles[style];
  rect(ctx, x - 2, y - 2, w + 4, h + 4, '#29364b');
  rect(ctx, x, y, w, h, floor);
  rect(ctx, x + 2, y + 2, w - 4, 2, edge);
  rect(ctx, x + 2, y + h - 4, w - 4, 2, trim);
  if (style === 'garden') {
    rect(ctx, x + 6, y + h / 2 - 4, w - 12, 8, '#9b957e');
    for (const [row, factor] of [[0, .24], [1, .74]]) {
      const py = y + h * factor;
      for (let px = x + 20; px < x + w - 9; px += 28) {
        rect(ctx, px - 8, py - 4, 20, 10, '#375e5b');
        planter(ctx, px, py);
        rect(ctx, px + 3, py - 3, 2, 2, row ? '#f3bd7d' : '#c290a5');
      }
    }
  } else if (style === 'sports') {
    const midX = x + w / 2, midY = y + h / 2;
    rect(ctx, x + 10, y + 12, w - 20, h - 24, '#4b777d');
    for (const py of [y + 12, y + h - 12]) rect(ctx, x + 10, py, w - 20, 2, edge);
    for (const px of [x + 10, midX, x + w - 10]) rect(ctx, px, y + 12, 2, h - 22, edge);
    pixelEllipse(ctx, midX, midY, 16, 16, edge);
    pixelEllipse(ctx, midX, midY, 13, 13, '#4b777d');
    for (const px of [x + 22, x + w - 22]) {
      rect(ctx, px - 3, midY - 11, 6, 22, '#356274');
      rect(ctx, px - 3, midY - 4, 6, 8, '#b9a58d');
    }
  } else if (theme === 'airbase') {
    const padX = x + w / 2, padY = y + h / 2 - 5;
    rect(ctx, x + 10, y + 10, w - 20, h - 20, '#3d4b60');
    pixelEllipse(ctx, padX, padY, 36, 36, '#a7b2a2');
    pixelEllipse(ctx, padX, padY, 33, 33, '#46546a');
    for (const px of [padX - 9, padX + 5]) rect(ctx, px, padY - 11, 4, 22, '#d1c7a0');
    rect(ctx, padX - 8, padY - 2, 16, 4, '#d1c7a0');
    for (const px of [x + 15, x + w - 15]) for (const py of [y + 16, y + h - 17]) {
      pixelEllipse(ctx, px, py, 8, 8, '#72adab6b');
      rect(ctx, px - 2, py - 1, 4, 3, '#a6d5bb');
    }
  } else if (style === 'transport' || style === 'cargo') {
    for (let px = x + 19; px < x + w - 15; px += 34) {
      rect(ctx, px, y + 14, 2, 27, edge);
      rect(ctx, px, y + h - 39, 2, 27, edge);
      if ((px - x) % 68 === 19) {
        rect(ctx, px + 4, y + h * .47, 18, 3, '#b3a176');
        rect(ctx, px + 12, y + h * .42, 2, 9, '#d5c68f');
      }
    }
    rect(ctx, x + 9, y + 44, w - 18, 2, trim);
    rect(ctx, x + 9, y + h - 45, w - 18, 2, trim);
    if (theme === 'armory') {
      rect(ctx, x + 12, y + 58, w - 24, h - 112, '#414b5d');
      for (let px = x + 20; px < x + w - 12; px += 15) {
        rect(ctx, px, y + 58, 7, 4, '#b69472');
        rect(ctx, px, y + h - 57, 7, 4, '#a68e76');
      }
    } else if (theme === 'station') {
      for (const dx of [11, w - 29]) {
        rect(ctx, x + dx + 2, y + h - 45, 20, 28, '#343f55');
        rect(ctx, x + dx, y + h - 48, 20, 24, '#668183');
        rect(ctx, x + dx, y + h - 48, 20, 3, '#bbceaf');
        rect(ctx, x + dx + 3, y + h - 29, 14, 2, '#b7bb9b');
      }
    }
  } else if (style === 'boardwalk') {
    for (let px = x + 6; px < x + w - 3; px += 11) rect(ctx, px, y + 6, 2, h - 12, '#655c67');
    for (let px = x + 13; px < x + w - 7; px += 28) {
      prop(ctx, { x: px, y: y + h - 13, kind: 'bollard' });
    }
  } else if (style === 'market') {
    paintFerryMarket(ctx, place);
  } else {
    texture(ctx, place, 8, ['#9a8ca057', '#514c68ba', '#9f9aa289']);
    pixelEllipse(ctx, x + w / 2, y + h / 2, 19, 19, trim);
    prop(ctx, { x: x + w / 2, y: y + h / 2, kind: 'fountain' });
  }
  rect(ctx, x + 7, y + h - 19, Math.min(w - 14, place.name.length * 10 + 13), 15, '#29344de5');
  label(ctx, place.name, x + 7 + Math.min(w - 14, place.name.length * 10 + 13) / 2,
    y + h - 11, '#e1cbb2', w - 17);
}

function paintExpressStop(ctx, stop) {
  const { x, y } = stop;
  rect(ctx, x - 15, y - 16, 30, 32, '#26354e');
  rect(ctx, x - 13, y - 15, 26, 29, '#475e70');
  rect(ctx, x - 13, y + 7, 26, 3, '#9fdcc0');
  for (let px = x - 12; px < x + 9; px += 7) rect(ctx, px, y + 11, 4, 3, '#d4bb8a');
  rect(ctx, x - 11, y - 13, 22, 5, '#386b79');
  rect(ctx, x - 10, y - 14, 20, 2, '#9fe4ce');
  rect(ctx, x - 11, y - 8, 3, 12, '#bed9c9');
  rect(ctx, x + 8, y - 8, 3, 12, '#bed9c9');
  rect(ctx, x - 18, y - 29, 36, 14, '#1b2e45');
  label(ctx, '快线', x, y - 22, '#baf1d9', 31);
}

function paintEquipmentSign(ctx, { x, y }) {
  const faceY = y + 33;
  rect(ctx, x - 29, faceY - 8, 58, 16, '#222943');
  rect(ctx, x - 28, faceY - 8, 56, 2, '#e4aa8e');
  rect(ctx, x - 24, faceY + 8, 4, 8, '#595166');
  rect(ctx, x + 21, faceY + 8, 4, 8, '#595166');
  label(ctx, '军械与动力', x, faceY, '#f7d4ab', 51);
}

function paintEncounter(ctx, zone) {
  const { x, y, radius, kind } = zone;
  const span = radius * .52;
  if (kind === 'stalker') {
    pixelEllipse(ctx, x, y, span, span * .78, '#4c6a5e');
    pixelEllipse(ctx, x, y, span - 7, span * .73, '#584e66');
    for (let i = 0; i < 18; i++) {
      const px = x + (hash(x, i, 511) % 91) - 45;
      const py = y + (hash(y, i, 432) % 67) - 34;
      rect(ctx, px, py, 4, 3, i % 3 ? '#8a8c83' : '#ddaa99');
    }
  } else {
    const ground = kind === 'sentinel' ? '#49566b' : '#564e66';
    rect(ctx, x - span, y - span * .73, span * 2, span * 1.46, '#303a50');
    rect(ctx, x - span + 4, y - span * .73 + 4, span * 2 - 8, span * 1.46 - 8, ground);
    for (let px = x - span + 10; px < x + span - 10; px += 12) {
      rect(ctx, px, y - span * .7 + 6, 6, 5, '#a78b75');
      rect(ctx, px, y + span * .7 - 9, 6, 5, '#a78b75');
    }
    const trim = kind === 'sentinel' ? '#82a8ac' : '#b17982';
    pixelEllipse(ctx, x, y, 30, 25, trim);
    pixelEllipse(ctx, x, y, 27, 22, ground);
    stroke(ctx, [[x - 12, y + 8], [x, y - 9], [x + 12, y + 8]], trim, 2);
  }
  rect(ctx, x - 40, y + span * .78 - 4, 80, 16, '#251f39e8');
  label(ctx, zone.name, x, y + span * .78 + 4, '#f2ba91', 74);
}

function paintRunway(ctx, runway) {
  const { x, y, w, h } = runway;
  rect(ctx, x - 4, y - 4, w + 8, h + 8, INK);
  rect(ctx, x, y, w, h, '#393e53');
  ctx.save();
  ctx.translate(x + w * .5, y + h * .5);
  if (h > w) ctx.rotate(Math.PI / 2);
  const length = Math.max(w, h), span = Math.min(w, h);
  for (const side of [-1, 1]) {
    rect(ctx, -length * .5 + 4, side * (span * .5 - 10), length - 8, 2, '#bfc1c4');
    for (let a = -length * .5 + 14; a < length * .5 - 10; a += 28) {
      rect(ctx, a, side * (span * .5 - 5), 5, 3, '#8af1d4');
    }
  }
  for (let a = -length * .5 + 42; a < length * .5 - 42; a += 30) rect(ctx, a, -1, 15, 2, '#c6cacc');
  for (const end of [-1, 1]) {
    for (let row = -span * .29; row < span * .3; row += 9) rect(ctx, end * (length * .5 - 22) - 8, row, 16, 4, '#c6cacc');
    label(ctx, end < 0 ? '09' : '27', end * (length * .5 - 33), 0, '#e4d9be', 24);
  }
  ctx.restore();
}

function paintHelipad(ctx, pad) {
  const { x, y, radius } = pad;
  pixelEllipse(ctx, x, y, radius + 3, radius + 3, '#2c354d');
  pixelEllipse(ctx, x, y, radius, radius, '#6b7b80');
  pixelEllipse(ctx, x, y, radius - 7, radius - 7, '#363d55');
  pixelEllipse(ctx, x, y, radius - 14, radius - 14, '#808c91');
  pixelEllipse(ctx, x, y, radius - 17, radius - 17, '#535d71');
  rect(ctx, x - 10, y - 12, 4, 24, '#d9cbaf');
  rect(ctx, x + 6, y - 12, 4, 24, '#d9cbaf');
  rect(ctx, x - 10, y - 2, 20, 4, '#d9cbaf');
}

function drawWindow(ctx, x, y, w, h, light, illuminated) {
  rect(ctx, x - 1, y - 1, w + 2, h + 2, INK);
  rect(ctx, x, y, w, h, illuminated ? light : '#3a4b67');
  rect(ctx, x, y, w, 2, illuminated ? '#ffe2a899' : '#7492a373');
  if (w >= 8) rect(ctx, x + w * .5, y + 2, 2, h - 2, '#232d4880');
}

function facade(ctx, w, band, face, color, trim, light, type, name, seed) {
  rect(ctx, 0, 0, w, band, color);
  rect(ctx, 0, band - 2, w, 2, INK);
  const tall = type === 'tower';
  const shop = type === 'market' || type === 'dock';
  const width = shop ? 10 : tall ? 5 : 6;
  const spacing = shop ? 13 : tall ? 8 : 10;
  for (let x = 4; x < w - 6; x += spacing) {
    const isDoor = Math.abs(x + 3 - w / 2) < spacing / 2;
    if (!isDoor || tall) {
      drawWindow(ctx, x, 3, Math.min(width, w - x - 2), Math.max(2, band - 6), light, hash(x, seed, 9) % 6 > 1);
    } else {
      rect(ctx, x, 2, Math.min(8, w - x - 1), band - 2, '#272e46');
      rect(ctx, x + 2, 4, 4, band - 5, '#718a95');
    }
  }
  if (shop && w >= 28) {
    rect(ctx, 2, -4, w - 4, 5, trim);
    for (let x = 4; x < w - 4; x += 8) rect(ctx, x, -4, 4, 5, light);
    rect(ctx, 2, 0, w - 4, 2, '#1b243aae');
  }
  if (name && w >= 34 && face === 's') {
    const signW = Math.min(w - 8, Math.max(26, name.length * 12 + 6));
    rect(ctx, (w - signW) * .5, -17, signW, 14, INK);
    rect(ctx, (w - signW) * .5 + 2, -16, signW - 4, 12, type === 'market' ? '#604161' : '#2b4758');
    label(ctx, name, w / 2, -10, light, signW - 5);
  }
}

function roofEquipment(ctx, w, h, color, bright, shadow, seed) {
  for (let x = 10; x < w - 11; x += 19) {
    for (let y = 10; y < h - 11; y += 20) {
      const options = hash(x, y, seed) % 13;
      if (options === 0 || options === 1) {
        rect(ctx, x + 2, y + 2, 12, 10, shadow);
        rect(ctx, x, y, 10, 8, '#47536b');
        rect(ctx, x + 2, y + 2, 6, 4, '#93a0a5');
        rect(ctx, x + 4, y + 2, 2, 4, '#48586b');
      } else if (options === 2 && x > w * .62) {
        rect(ctx, x, y, 5, 5, shadow);
        rect(ctx, x, y, 4, 2, bright);
      } else if (options < 5) {
        rect(ctx, x, y + 1, 7, 2, color);
      }
    }
  }
}

function shapedRoof(ctx, b, w, h, color, tile, light, shadow, seed) {
  const { variant, style } = b;
  if (variant === 'gable' || variant === 'sawtooth' || style === 'residential') {
    const ridges = variant === 'sawtooth' ? Math.max(2, Math.round(w / 24)) : 1;
    const pitch = w / ridges;
    for (let i = 0; i < ridges; i++) {
      const x = pitch * i;
      rect(ctx, x + 2, 2, pitch * .53, h - 4, color);
      rect(ctx, x + pitch * .55, 2, pitch * .45 - 2, h - 4, shadow);
      rect(ctx, x + pitch * .51, 2, 2, h - 4, tile);
      for (let y = 7; y < h - 3; y += 6) {
        rect(ctx, x + 3, y, pitch - 6, 2, '#131a302e');
        for (let strip = x + 9 + (y % 5); strip < x + pitch - 4; strip += 8) rect(ctx, strip, y, 2, 5, '#e3b3ab29');
      }
    }
    if (w >= 31 && h >= 30) {
      rect(ctx, w * .68 + 2, h * .23 + 3, 10, 9, '#2327419a');
      rect(ctx, w * .68, h * .23, 8, 8, tile);
      rect(ctx, w * .68, h * .23, 8, 2, light);
    }
    return;
  }
  if (variant === 'courtyard' && w > 60 && h > 55) {
    const courtyard = { x: w * .29, y: h * .26, w: w * .42, h: h * .43 };
    rect(ctx, courtyard.x - 2, courtyard.y - 2, courtyard.w + 4, courtyard.h + 4, '#25293d');
    rect(ctx, courtyard.x, courtyard.y, courtyard.w, courtyard.h, '#687a70');
    prop(ctx, { x: w * .5, y: h * .48, kind: 'fountain' });
    planter(ctx, courtyard.x + 7, courtyard.y + 8);
    planter(ctx, courtyard.x + courtyard.w - 7, courtyard.y + courtyard.h - 8);
    return;
  }
  const glass = variant === 'glass' || style === 'tower';
  if (glass && w >= 29 && h >= 29) {
    const left = w * .17;
    const width = w * .54;
    const height = h * .51;
    rect(ctx, left + 3, h * .16 + 3, width + 2, height, shadow);
    rect(ctx, left, h * .16, width, height, '#45647b');
    rect(ctx, left, h * .16, width, 2, light);
    for (let y = h * .2; y < h * .6; y += 6) {
      rect(ctx, left, y, width, 2, '#2a3b59');
      rect(ctx, left + 4, y + 2, width * .62, 2, '#82b6be8f');
    }
  } else if (variant === 'hangar' && w > 33) {
    for (let x = 7; x < w - 5; x += 5) rect(ctx, x, 4, 2, h - 12, '#c6b19a57');
    rect(ctx, w * .2, h * .34, w * .6, h * .16, '#263b51');
    rect(ctx, w * .2, h * .34 + 1, w * .6, 3, tile);
  }
  roofEquipment(ctx, w, h, tile, light, shadow, seed);
}

function landmarkRoof(ctx, b, w, h, light) {
  const centerX = w * .5, centerY = h * .44;
  const model = b.landmarkModel;
  if (model === 'ferry') {
    rect(ctx, w * .09, h * .22, w * .82, h * .23, '#5d4964');
    rect(ctx, w * .09, h * .21, w * .82, 5, '#e4b183');
    for (let x = w * .15; x < w * .87; x += 11) drawWindow(ctx, x, h * .42, 7, 8, light, true);
    const clockY = Math.max(23, centerY);
    rect(ctx, centerX - 12, clockY - 18, 24, 32, '#6a5368');
    rect(ctx, centerX - 10, clockY - 16, 20, 28, '#ede1bf');
    rect(ctx, centerX - 8, clockY - 20, 16, 6, '#984f63');
    rect(ctx, centerX - 4, clockY - 23, 8, 5, '#d87672');
    pixelEllipse(ctx, centerX, clockY, 8, 8, '#382f47');
    pixelEllipse(ctx, centerX, clockY, 6, 6, '#fff0bc');
    rect(ctx, centerX, clockY - 4, 2, 5, '#865d69');
    rect(ctx, centerX, clockY, 4, 2, '#865d69');
  } else if (model === 'coit') {
    const radius = Math.min(w, h) * .29;
    pixelEllipse(ctx, centerX + 4, centerY + 5, radius + 5, radius + 5, '#29283e');
    pixelEllipse(ctx, centerX, centerY, radius + 5, radius + 5, '#bda88b');
    pixelEllipse(ctx, centerX, centerY - 1, radius + 3, radius + 3, '#e7d4ab');
    pixelEllipse(ctx, centerX, centerY - 2, radius, radius, '#9c8981');
    pixelEllipse(ctx, centerX, centerY - 3, radius * .67, radius * .67, '#f0ddb4');
    for (let a = 0; a < 6; a++) {
      const angle = a * Math.PI / 3;
      rect(ctx, centerX + Math.cos(angle) * radius - 1, centerY + Math.sin(angle) * radius - 2, 2, 4, '#5c6273');
    }
  } else if (model === 'pyramid' || model === 'transamerica') {
    polygon(ctx, [[[centerX, 4], [w - 6, h * .78], [centerX, h * .68], [6, h * .78]]], '#e4deca', '#3d4c68', 2);
    polygon(ctx, [[[centerX, 4], [w - 6, h * .78], [centerX, h * .68]]], '#a2b0b2');
    stroke(ctx, [[centerX, 5], [centerX, h * .68]], '#f9e1af', 2);
    for (let i = 1; i <= 5; i++) {
      const proportion = i * .115;
      const offset = (centerX - 6) * proportion;
      rect(ctx, centerX - offset, h * proportion, offset * 2, 2, '#77919b');
    }
    rect(ctx, centerX - 1, 0, 3, 5, '#ffe3a0');
  } else if (model === 'paintedLady' || model === 'painted-ladies' || model === 'painted-lady') {
    rect(ctx, w * .21, h * .64, w * .58, 3, '#f0d4b4');
    for (let x = w * .28; x < w * .7; x += 8) drawWindow(ctx, x, h * .67, 5, 7, light, true);
  }
}

function drawBuilding(ctx, b) {
  const { x, y, w, h } = b;
  const seed = hash(x, y, b.landmarkVariant ?? 0);
  const schemes = shapeSets[b.style] ?? shapeSets.residential;
  const [wall, roof, edge, darker, light] = schemes[seed % schemes.length];
  const rings = b.rings ?? [boxRing(b)];
  ctx.save();
  polygon(ctx, rings, INK, INK, 3);
  ctx.clip();
  ctx.translate(x, y);
  rect(ctx, 0, 0, w, h, darker);
  rect(ctx, 2, 2, w - 4, h - 6, roof);
  rect(ctx, 2, 2, w - 4, 3, edge);
  rect(ctx, 2, 2, 2, h - 5, edge);
  rect(ctx, w - 5, 4, 3, h - 7, '#26334c7a');
  const depth = Math.min(16, Math.max(7, Math.min(w, h) * .19));
  const face = b.face || 's';
  const roofWidth = face === 'e' || face === 'w' ? w - depth : w;
  const roofHeight = face === 'n' || face === 's' ? h - depth : h;
  ctx.save();
  ctx.translate(face === 'w' ? depth : 0, face === 'n' ? depth : 0);
  if (roofWidth > 15 && roofHeight > 15) shapedRoof(ctx, b, roofWidth, roofHeight, roof, edge, light, darker, seed);
  landmarkRoof(ctx, b, roofWidth, roofHeight, light);
  ctx.restore();
  ctx.save();
  if (face === 's') ctx.translate(0, h - depth);
  else if (face === 'n') { ctx.translate(w, depth); ctx.rotate(Math.PI); }
  else if (face === 'e') { ctx.translate(w - depth, h); ctx.rotate(-Math.PI / 2); }
  else { ctx.translate(depth, 0); ctx.rotate(Math.PI / 2); }
  const name = b.landmarkModel === 'ferry' ? '' : b.name;
  facade(ctx, face === 's' || face === 'n' ? w : h, depth, face, wall, edge, light, b.style, name, seed);
  ctx.restore();
  ctx.restore();
}

function bridgePart(ctx, first, second, width, model, towers, layer) {
  const [x, y] = first;
  const dx = second[0] - x, dy = second[1] - y;
  const length = Math.hypot(dx, dy), half = width * .5;
  const pier = model === 'pier';
  const gate = model === 'golden-gate';
  const beam = gate ? '#b64f4d' : pier ? '#877878' : '#698596';
  const edge = gate ? '#ed8d65' : pier ? '#d0ae91' : '#b4c2b5';
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(Math.atan2(dy, dx));
  if (layer === 'deck') {
    rect(ctx, 2, -half + 8, length + 8, width + 5, '#13273f92');
    rect(ctx, 0, -half - 3, length, width + 6, INK);
    rect(ctx, 0, -half, length, width, pier ? '#7b6b71' : '#414b60');
    rect(ctx, 0, -half + 4, length, width - 8, pier ? '#a28a7f' : '#46546a');
    if (pier) {
      for (let p = 6; p < length; p += 5) rect(ctx, p, -half + 4, 2, width - 8, '#574d62a8');
      for (let p = 24; p < length - 8; p += 21) {
        const side = p % 2 ? 1 : -1;
        rect(ctx, p, side > 0 ? half : -half - 14, 6, 15, '#8a7c80');
      }
    } else {
      rect(ctx, 0, -3, length, 2, '#cfac78');
      rect(ctx, 0, 2, length, 2, '#c09d6e');
      for (let p = 10; p < length - 4; p += 22) rect(ctx, p, -half + 4, 12, 2, '#9b9eae');
    }
  } else {
    for (const side of [-half, half]) {
      rect(ctx, 0, side - 2, length, 5, beam);
      rect(ctx, 0, side - 3, length, 2, edge);
      for (let p = 12; p < length - 6; p += 21) {
        rect(ctx, p, side - 3, 4, 7, INK);
        rect(ctx, p + 1, side - 3, 2, 3, edge);
      }
    }
    for (const position of towers) {
      const px = length * position;
      // The side towers remain outside traffic lanes in the overhead projection.
      for (const side of [-1, 1]) {
        const py = side < 0 ? -half - 13 : half - 1;
        rect(ctx, px - 9, py, 18, 14, INK);
        rect(ctx, px - 7, py - 2, 14, 12, beam);
        rect(ctx, px - 7, py - 2, 14, 3, edge);
        rect(ctx, px - 3, py + 1, 6, 5, LIGHT);
      }
    }
  }
  ctx.restore();
}

function drawBridge(ctx, span, layer) {
  for (const [first, second] of armsOf(span)) {
    bridgePart(ctx, first, second, span.width, span.model, span.towers ?? [], layer);
  }
}

function localCanvas(w, h) {
  const image = document.createElement('canvas');
  image.width = Math.ceil(w / PIXEL);
  image.height = Math.ceil(h / PIXEL);
  const context = image.getContext('2d');
  context.scale(1 / PIXEL, 1 / PIXEL);
  return { image, context };
}

export function createPixelCity(city) {
  const roadPlan = prepareStreets(city);
  const bridgeSpans = (city.bridges ?? []).map(span => ({ ...span, model: span.id }));
  const piers = (city.piers ?? []).map(span => ({ ...span, model: 'pier' }));
  const allSpans = [...bridgeSpans, ...piers];
  const streetGrade = [...new Set(roadPlan.frames.map(frame => frame.grade))].filter(grade => grade > 0);
  const spanIndex = indexGeometry(allSpans, span => offsetBounds(boundsOf(span.points), span.width * .5 + 21));
  const waterRings = (city.shorelines ?? []).map(ring => [ring]).concat(city.waterFootprints ?? []);
  const water = indexGeometry(waterRings, rings => boundsOf(rings[0]));
  const buildingIndex = indexGeometry(city.buildings, b => offsetBounds(b, 12));
  const parks = indexGeometry(city.parks ?? [], p => offsetBounds(p, 14));
  const lots = indexGeometry([...(city.parking ?? []), ...(city.courtyards ?? [])], b => offsetBounds(b, 4));
  const places = indexGeometry(city.districtPlaces ?? [], p => offsetBounds(p, 4));
  const encounters = indexGeometry(city.encounterZones ?? [], zone => pointBounds(zone, zone.radius));
  const promenadeIndex = indexGeometry(city.promenades ?? [], route => offsetBounds(boundsOf(route.points), route.width));
  const walkwayIndex = indexGeometry(city.pedestrianWays ?? [], ([, , points]) => offsetBounds(boundsOf(points), 7));
  const fixtureIndex = indexGeometry(city.props ?? [], p => pointBounds(p, 30));
  const breakableIndex = indexGeometry(city.breakables ?? [], b => pointBounds(b, Math.max(b.w / 2 + 12, 28)));
  const expressStops = indexGeometry(city.transit?.stops ?? [], stop => pointBounds(stop, 31));
  const equipmentSigns = indexGeometry((city.landmarkSites ?? []).filter(site => site.kind === 'shop'),
    shop => pointBounds(shop, 53));
  const chunks = new Map();
  const sprites = new Map();
  const bridgeImages = new WeakMap();
  let spritePixels = 0;

  function chunk(cx, cy) {
    const key = `${cx},${cy}`;
    let image = chunks.get(key);
    if (image) {
      chunks.delete(key);
      chunks.set(key, image);
      return image;
    }
    const x = cx * TILE, y = cy * TILE;
    const area = { x, y, w: TILE, h: TILE };
    const tile = localCanvas(TILE, TILE);
    ({ image } = tile);
    const ctx = tile.context;
    ctx.translate(-x, -y);
    earth(ctx, city, area, water(area));
    for (const route of promenadeIndex(area)) {
      stroke(ctx, route.points, '#303949', route.width + 4);
      stroke(ctx, route.points, '#8b8688', route.width);
      stroke(ctx, route.points, '#aaa194', 2);
    }
    for (const lot of lots(area)) paintLot(ctx, lot);
    for (const park of parks(area)) paintPark(ctx, park);
    for (const place of places(area)) paintPlace(ctx, place);
    for (const zone of encounters(area)) paintEncounter(ctx, zone);
    for (const [, , points] of walkwayIndex(area)) {
      stroke(ctx, points, '#4a425a', 13);
      stroke(ctx, points, '#978985', 9);
      stroke(ctx, points, '#b3a296', 3);
    }
    if (city.runway) paintRunway(ctx, city.runway);
    if (city.helipad) paintHelipad(ctx, city.helipad);
    const spans = spanIndex(area);
    for (const span of spans.filter(span => span.model === 'pier')) {
      drawBridge(ctx, span, 'deck');
      drawBridge(ctx, span, 'rail');
    }
    drawRoads(ctx, roadPlan, area, 0);
    for (const span of spans.filter(span => span.model !== 'pier')) drawBridge(ctx, span, 'deck');
    for (const grade of streetGrade) drawRoads(ctx, roadPlan, area, grade);
    for (const stop of expressStops(area)) paintExpressStop(ctx, stop);
    for (const shop of equipmentSigns(area)) paintEquipmentSign(ctx, shop);
    for (const item of fixtureIndex(area)) prop(ctx, item);
    for (const gate of city.gates ?? []) {
      rect(ctx, gate.x, gate.y, gate.w, gate.h, '#3f4255');
      for (let x = gate.x; x < gate.x + gate.w; x += 9) rect(ctx, x, gate.y + 2, 4, 4, '#e28772');
    }
    for (const b of buildingIndex(area)) {
      const rings = b.rings ?? [boxRing(b)];
      ctx.save();
      ctx.translate(5, 7);
      polygon(ctx, rings, '#11172f87', '#131b326d', 3);
      ctx.restore();
    }
    chunks.set(key, image);
    if (chunks.size > TILE_LIMIT) chunks.delete(chunks.keys().next().value);
    return image;
  }

  function ground(ctx, x, y, w, h) {
    const endX = Math.min(Math.ceil(city.width / TILE) - 1, Math.floor((x + w) / TILE));
    const endY = Math.min(Math.ceil(city.height / TILE) - 1, Math.floor((y + h) / TILE));
    ctx.imageSmoothingEnabled = false;
    for (let cx = Math.max(0, Math.floor(x / TILE)); cx <= endX; cx++) {
      for (let cy = Math.max(0, Math.floor(y / TILE)); cy <= endY; cy++) {
        ctx.drawImage(chunk(cx, cy), cx * TILE, cy * TILE, TILE, TILE);
      }
    }
  }

  function building(ctx, b) {
    let cache = sprites.get(b);
    if (cache) sprites.delete(b);
    else {
      const left = Math.floor(b.x / 2) * 2 - 4;
      const top = Math.floor(b.y / 2) * 2 - 4;
      const { image, context } = localCanvas(b.w + 12, b.h + 12);
      context.translate(-left, -top);
      drawBuilding(context, b);
      cache = { image, left, top };
      spritePixels += image.width * image.height;
      while (spritePixels > 1_500_000 && sprites.size) {
        const oldest = sprites.keys().next().value;
        const previous = sprites.get(oldest).image;
        spritePixels -= previous.width * previous.height;
        sprites.delete(oldest);
      }
    }
    sprites.set(b, cache);
    const { image, left, top } = cache;
    ctx.drawImage(image, left, top, image.width * PIXEL, image.height * PIXEL);
  }

  function bridge(ctx, span, layer) {
    if (layer !== 'front') return;
    if (!bridgeImages.has(span)) {
      const bounds = offsetBounds(boundsOf(span.points), span.width * .5 + 23);
      const { image, context } = localCanvas(bounds.w, bounds.h);
      context.translate(-bounds.x, -bounds.y);
      drawBridge(context, span, layer);
      bridgeImages.set(span, { image, bounds });
    }
    const { image, bounds } = bridgeImages.get(span);
    ctx.drawImage(image, bounds.x, bounds.y, image.width * PIXEL, image.height * PIXEL);
  }

  return {
    ground, buildings: (x, y, w, h) => buildingIndex({ x, y, w, h }), building,
    breakables: (x, y, w, h) => breakableIndex({ x, y, w, h }), breakable: drawBreakable,
    destruction: (ctx, bounds, states) => {
      for (const item of breakableIndex(bounds)) drawBreakable(ctx, item, states);
    },
    buildingDepth: b => b.y + b.h,
    occludes: (b, x, y) => b.rings ? containsPoint(b.rings, x, y)
      : x > b.x && x < b.x + b.w && y > b.y && y < b.y + b.h,
    bridges: (x, y, w, h) => spanIndex({ x, y, w, h }).filter(span => span.model !== 'pier'), bridge,
  };
}
