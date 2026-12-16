import assert from 'node:assert/strict';
import test from 'node:test';
import { CITY } from '../san-francisco-pursuit/assets/city.mjs';
import { footprintBounds, footprintTouchesCircle, rayFootprint } from '../san-francisco-pursuit/assets/map-geometry.mjs';
import { createWorld, interact, serializeSave, stepWorld } from '../san-francisco-pursuit/assets/simulation.mjs';
import { hitRadius } from '../san-francisco-pursuit/assets/vehicles.mjs';

const blockingFixtures = CITY.breakables.filter(item => item.blocks).map(item => ({
  ...item, x: item.x - item.w / 2, y: item.y - item.h / 2,
}));

test('polygon collision and line-of-sight recognize an open courtyard and diagonal facade', () => {
  const rings = [
    [[10, 0], [20, 10], [10, 20], [0, 10]],
    [[8, 8], [12, 8], [12, 12], [8, 12]],
  ];
  const footprint = footprintBounds(rings);
  assert.equal(footprintTouchesCircle(footprint, 2, 2, 1), false);
  assert.equal(footprintTouchesCircle(footprint, 10, 10, 1), false);
  assert.equal(footprintTouchesCircle(footprint, 10, 10, 3), true);
  assert.equal(footprintTouchesCircle(footprint, 5, 10, 1), true);
  assert.equal(rayFootprint({ x: 0, y: 3 }, 1, 0, rings), 7);
  assert.equal(rayFootprint({ x: 10, y: 10 }, 1, 0, rings), 2);
});

test('the authored city joins its neighborhood grid, coast, peninsula and fort through one road network', () => {
  const flatRoads = CITY.roads.filter(road => road.grade === 0);
  const nodes = new Map(CITY.roadNodes.map(node => [node.id, node]));
  const seen = new Set();
  const queue = [CITY.roadNodes[0].id];
  while (queue.length) {
    const id = queue.pop();
    if (seen.has(id)) continue;
    seen.add(id);
    for (const next of nodes.get(id).links) {
      assert.ok(nodes.get(next).links.includes(id));
      queue.push(next);
    }
  }
  assert.equal(seen.size, CITY.roadNodes.length);
  for (const bridge of CITY.bridges) {
    const span = CITY.roads.filter(road => road.source === bridge.id);
    assert.ok(span.length >= 1);
    assert.ok(span.every(road => road.grade > 0));
    const bridgeNodes = new Set(span.flatMap(road => [road.from, road.to]));
    const ramps = flatRoads.flatMap(road => [road.from, road.to]).filter(id => bridgeNodes.has(id));
    assert.equal(new Set(ramps).size, 2, bridge.id);
  }
  assert.ok(flatRoads.some(road => road.source === 'MARIN LANDING'));
  assert.ok(flatRoads.some(road => road.source === 'SWITCHBACK'));
  assert.ok(flatRoads.some(road => road.source === 'WATERFRONT'));
  assert.ok(flatRoads.some(road => road.kind === 'base'));
  assert.ok(CITY.buildings.length > 100);
  assert.deepEqual(CITY.buildings.filter(building => building.landmarkModel)
    .map(building => building.landmarkModel).filter((model, i, all) => all.indexOf(model) === i).sort(),
  ['coit', 'ferry', 'paintedLady', 'pyramid']);
});

test('roads clear buildings and landscaped lots, with sedan and armored clearance through both crossings', () => {
  const surfaces = [...CITY.buildings, ...CITY.parks, ...CITY.parking, ...CITY.courtyards,
    ...CITY.districtPlaces, ...blockingFixtures];
  const ferry = CITY.buildings.find(building => building.landmarkModel === 'ferry');
  for (const road of CITY.roads) {
    const { x, y, x2, y2, width } = road;
    const steps = Math.ceil(Math.hypot(x2 - x, y2 - y) / 6);
    for (let i = 0; i <= steps; i++) {
      const px = x + (x2 - x) * i / steps;
      const py = y + (y2 - y) * i / steps;
      const pavedRadius = width / 2;
      const obstruction = surfaces.find(surface => footprintTouchesCircle(surface, px, py, pavedRadius - 3));
      assert.equal(obstruction, undefined, road.source);
      assert.ok(!footprintTouchesCircle(ferry, px, py, pavedRadius + 30), 'clock tower facade clears the whole corridor');
      assert.ok(!CITY.water.some(box => footprintTouchesCircle(box, px, py, 12)), road.source);
    }
  }
});

test('the expanded neighborhoods populate distinct locations and the scenery uses unique authored identities', () => {
  const ids = new Set(CITY.breakables.map(item => item.id));
  assert.equal(ids.size, CITY.breakables.length);
  assert.deepEqual([...new Set(CITY.breakables.map(item => item.kind))].sort(),
    ['barrel', 'barrier', 'bench', 'container', 'crate', 'fence', 'hut', 'hydrant', 'kiosk', 'light', 'planter', 'sign', 'tree']);
  for (const { id, x, y, w, h, hp } of CITY.breakables) {
    assert.ok(x > 0 && x < CITY.width && y > 0 && y < CITY.height && w > 0 && h > 0 && hp > 0, id);
  }
  assert.deepEqual([...new Set(CITY.districtPlaces.map(place => place.style))].sort(),
    ['boardwalk', 'cargo', 'garden', 'market', 'plaza', 'sports', 'transport']);
  for (const zone of CITY.zones) {
    const contains = (x, y) => x > zone.x && y > zone.y && x < zone.x + zone.w && y < zone.y + zone.h;
    assert.ok(CITY.buildings.some(b => contains(b.x + b.w / 2, b.y + b.h / 2)), zone.id);
    assert.ok(CITY.districtPlaces.some(place => contains(place.x + place.w / 2, place.y + place.h / 2)), zone.id);
    assert.ok(CITY.breakables.some(item => contains(item.x, item.y)), zone.id);
  }
  const starter = CITY.breakables.filter(item => Math.hypot(item.x - CITY.playerSpawn.x, item.y - CITY.playerSpawn.y) < 330);
  assert.ok(starter.length >= 55);
  assert.ok(new Set(starter.map(item => item.kind)).size >= 8);
});

test('every vehicle spawn and all four encounter centers leave room for their actors', () => {
  const obstacles = [...CITY.buildings, ...CITY.water, ...blockingFixtures];
  for (const [index, vehicle] of CITY.vehicleSpawns.entries()) {
    const { type, x, y } = vehicle;
    const radius = hitRadius(type);
    assert.ok(!obstacles.some(shape => footprintTouchesCircle(shape, x, y, radius)), type);
    assert.ok(CITY.vehicleSpawns.slice(index + 1).every(other =>
      Math.hypot(x - other.x, y - other.y) >= radius + hitRadius(other.type)), type);
  }
  assert.deepEqual(CITY.encounterZones.map(zone => zone.id).sort(),
    ['breakwater-annex', 'coldwater-yard', 'hayes-anomaly', 'ridge-reserve']);
  assert.equal(CITY.encounterZones.filter(zone => zone.boss).length, 1);
  assert.equal(CITY.encounterZones.filter(zone => zone.intro && zone.kind === 'infected').length, 1);
  for (const { id, x, y } of CITY.encounterZones) {
    assert.ok(!obstacles.some(shape => footprintTouchesCircle(shape, x, y, 45)), id);
  }
});

test('express stops arrive on public ground and the real west gate leads to operable military staging', () => {
  const obstacles = [...CITY.buildings, ...CITY.water, ...blockingFixtures];
  const inside = ({ x, y }, area) => x > area.x && x < area.x + area.w && y > area.y && y < area.y + area.h;
  const [starter, west] = CITY.transit.stops;
  assert.ok(Math.hypot(starter.x - CITY.playerSpawn.x, starter.y - CITY.playerSpawn.y) < 120);
  for (const stop of CITY.transit.stops) {
    assert.ok(!inside(stop.arrival, CITY.militaryZone), stop.id);
    assert.ok(!obstacles.some(shape => footprintTouchesCircle(shape, stop.arrival.x, stop.arrival.y, 11)), stop.id);
    assert.ok(CITY.landmarkSites.some(site => site.id === stop.id && site.kind === 'transit'), stop.id);
  }
  const gate = { x: CITY.fortEntry.x + 14, y: CITY.fortEntry.y };
  const approach = [west.arrival, { x: west.arrival.x, y: CITY.fortEntry.y }, gate];
  for (const [i, start] of approach.slice(0, -1).entries()) {
    const end = approach[i + 1];
    const steps = Math.ceil(Math.hypot(end.x - start.x, end.y - start.y) / 5);
    for (let j = 0; j <= steps; j++) {
      const x = start.x + (end.x - start.x) * j / steps;
      const y = start.y + (end.y - start.y) * j / steps;
      assert.ok(!obstacles.some(shape => footprintTouchesCircle(shape, x, y, 8)), `${x},${y}`);
    }
  }
  assert.ok(inside(gate, CITY.militaryZone));
  const westVehicles = CITY.vehicleSpawns.filter(vehicle => vehicle.id?.startsWith('west-depot-'));
  assert.deepEqual(westVehicles.map(vehicle => vehicle.type).sort(),
    ['apc', 'gunship', 'interceptor', 'mech', 'tank', 'tiltrotor', 'ufo']);
  for (const vehicle of westVehicles) {
    assert.ok(inside(vehicle, CITY.militaryZone), vehicle.id);
    assert.ok(Math.hypot(vehicle.x - gate.x, vehicle.y - gate.y) < 260, vehicle.id);
  }
});

test('a player actually drives a sedan along both bridge spans in the game simulation', () => {
  for (const bridge of CITY.bridges) {
    const [[ax, ay], [bx, by]] = bridge.points;
    const angle = Math.atan2(by - ay, bx - ax);
    const dx = Math.cos(angle), dy = Math.sin(angle);
    const world = createWorld();
    const car = world.vehicles.find(vehicle => vehicle.type === 'sedan');
    const x = ax + dx * 64, y = ay + dy * 64;
    world.vehicles = [car];
    world.npcs = [];
    Object.assign(world.player, { x: x - dy * 12, y: y + dx * 12 });
    Object.assign(car, { x, y, angle });
    interact(world);
    assert.equal(world.player.vehicleId, car.id);
    for (let i = 0; i < 132; i++) stepWorld(world, { up: true }, 1 / 60);
    assert.ok((car.x - x) * dx + (car.y - y) * dy > 240, bridge.id);
    assert.ok(Math.abs((car.x - x) * dy - (car.y - y) * dx) < 1, bridge.id);
    assert.equal(car.wrecked, false);
  }
});

test('legacy saves retain equipment, progress, money and only skid marks within a matching road', () => {
  const save = {
    version: 1, mapRevision: 3, position: { x: 1135, y: 1422 },
    weapon: 'revolver', inventory: { revolver: true }, ammo: { revolver: 4 },
    reserve: { revolver: 7 }, cash: 230, armoryCredit: 40, completed: ['market-run'],
    skidMarks: [[1000, 2600, 1004, 2601, 2, .9], [1160, 1364, 1170, 1364, 2, .9]],
  };
  const next = serializeSave(createWorld({ save }));
  assert.deepEqual(next.position, CITY.playerSpawn);
  assert.equal(next.mapRevision, CITY.mapRevision);
  assert.equal(next.weapon, save.weapon);
  assert.equal(next.ammo.revolver, save.ammo.revolver);
  assert.equal(next.reserve.revolver, save.reserve.revolver);
  assert.equal(next.cash, save.cash);
  assert.equal(next.armoryCredit, save.armoryCredit);
  assert.deepEqual(next.completed, save.completed);
  assert.deepEqual(next.skidMarks, [save.skidMarks[1]]);
});
