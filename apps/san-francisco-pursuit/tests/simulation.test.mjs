import assert from 'node:assert/strict';
import test from 'node:test';
import { CITY, mapLegacyPosition } from '../san-francisco-pursuit/assets/city.mjs';
import {
  ARMORY, VEHICLES, applyDecision, armoryAction, beginConversation, createWorld, directorContext, dispatchContext,
  endConversation, fallbackDecision, gearAction, interact, missionAction, nearestInteraction, npcContext,
  queueBroadcast, serializeSave, stepWorld, weaponState,
} from '../san-francisco-pursuit/assets/simulation.mjs';

const step = 1 / 60;
const run = (world, count, input = {}) => {
  for (let i = 0; i < count; i++) stepWorld(world, input, step);
};
const weapon = (world, id = 'sidearm') => Object.assign(world.player, { weapon: id, inventory: { [id]: true }, ammo: { [id]: 8 }, reserve: { [id]: 24 } });
const move = (actor, x, y) => Object.assign(actor, { x, y });
const output = (context, choiceId, source = 'workswarm') => ({ requestId: context.requestId, revision: context.revision, choiceId, source, dialogue: '测试说明' });
const lot = CITY.parking.find(area => area.id === 'market-parking');
const apron = { x: lot.x + lot.w / 2, y: lot.y + lot.h / 2 };
const fortEntry = CITY.fortEntry;
const obstacle = CITY.buildings.find(b => b.w > 75 && b.w < 195 && b.height < 83 &&
  ![...CITY.water, ...CITY.buildings.filter(other => other !== b)].some(other =>
    other.x < b.x + b.w + 33 && other.x + other.w > b.x - 61 &&
    other.y < b.y + b.h / 2 + 27 && other.y + other.h > b.y + b.h / 2 - 27));

function singleVehicle(type) {
  const world = createWorld();
  const v = world.vehicles.find(candidate => candidate.type === type);
  world.vehicles = [v];
  world.npcs = [];
  for (let i = 0; i < 8; i++) {
    const angle = i * Math.PI / 4;
    move(world.player, v.x + 14 * Math.cos(angle), v.y + 14 * Math.sin(angle));
    if (nearestInteraction(world).vehicleId === v.id) break;
  }
  assert.equal(nearestInteraction(world).vehicleId, v.id);
  interact(world);
  assert.equal(world.player.vehicleId, v.id);
  return { world, v };
}

function streetNpc(role) {
  const world = createWorld();
  const npc = world.npcs.find(n => n.role === role && !n.vehicleId);
  world.npcs = [npc];
  world.vehicles = [];
  move(world.player, apron.x - 30, apron.y);
  move(npc, apron.x + 8, apron.y);
  npc.home = { x: npc.x, y: npc.y };
  npc.walkAt = Infinity;
  return { world, npc };
}

const ground = ['bike', 'sedan', 'sport', 'van', 'cruiser', 'suv', 'carrier', 'tank'];
const aircraft = ['helicopter', 'plane', 'ufo'];

test('the expanded city places 26 operable classes including the original 11 and has active background drivers', () => {
  const w = createWorld();
  for (const id of [...ground, ...aircraft]) assert.ok(VEHICLES[id]);
  assert.equal(Object.keys(VEHICLES).length, 26);
  assert.deepEqual([...new Set(w.vehicles.map(v => v.type))].sort(), Object.keys(VEHICLES).sort());
  const drivers = w.npcs.filter(n => n.vehicleId);
  assert.ok(drivers.length >= 4, 'street traffic has actual NPC drivers');
  const snapshots = drivers.map(n => ({ id: n.id, x: n.x, y: n.y }));
  run(w, 240);
  assert.ok(snapshots.some(s => {
    const n = w.npcs.find(a => a.id === s.id);
    return Math.hypot(n.x - s.x, n.y - s.y) > 10;
  }), 'traffic moves through the actual map');
});

test('civilian drivers circulate without using the restricted fort as a through-road', () => {
  const world = createWorld({seed:61427});
  const fort = CITY.militaryZone;
  const traffic = world.npcs.filter(n => n.role === 'civilian' && n.vehicleId);
  const start = traffic.map(n => ({x:n.x,y:n.y}));
  for (let frame = 0; frame < 6000; frame++) {
    stepWorld(world);
    if (frame % 6 !== 0) continue;
    for (const driver of traffic) {
      assert.ok(driver.x < fort.x || driver.x > fort.x+fort.w ||
        driver.y < fort.y || driver.y > fort.y+fort.h, driver.id);
    }
  }
  assert.ok(traffic.every((driver,i)=>Math.hypot(driver.x-start[i].x,driver.y-start[i].y)>80));
});

test('all eight ground classes can enter, accelerate, steer, brake and exit', () => {
  const signatures = new Set();
  for (const type of ground) {
    const { world, v } = singleVehicle(type);
    move(v, apron.x - 90, apron.y - 40);
    const start = v.x;
    v.angle = 0;
    run(world, 30, { up: true });
    const speed = v.speed;
    assert.ok(v.x > start + 7 && speed > 40, type);
    const angle = v.angle;
    run(world, 8, { up: true, right: true });
    assert.ok(v.angle > angle, type);
    signatures.add([speed.toFixed(1), v.angle.toFixed(4)].join(':'));
    run(world, 95, { brake: true });
    assert.ok(Math.abs(v.speed) < 1, type);
    assert.equal(nearestInteraction(world).unavailable, false, type);
    interact(world);
    assert.equal(world.player.vehicleId, null, type);
    assert.equal(v.driver, null, type);
  }
  assert.equal(signatures.size, ground.length);
});

test('the tank independently aims and can fire while the hull faces elsewhere', () => {
  const { world, v } = singleVehicle('tank');
  move(v, apron.x - 64, apron.y);
  v.angle = Math.PI / 2;
  v.turretAngle = v.angle;
  const hull = v.angle;
  run(world, 40, { aimX: apron.x + 89, aimY: apron.y });
  assert.equal(v.angle, hull);
  assert.ok(Math.abs(v.turretAngle) < 0.01);
  stepWorld(world, { aimX: apron.x + 89, aimY: apron.y, altFire: true });
  assert.ok(world.effects.some(e => e.kind === 'turret' && e.x2 > v.x));
  assert.ok(v.fireAfter > world.time);
});

test('helicopter and UFO can rise, move, hover and land with distinct motion', () => {
  for (const type of ['helicopter', 'ufo']) {
    const { world, v } = singleVehicle(type);
    const start = { x: v.x, y: v.y };
    run(world, 60, { climb: true });
    assert.ok(v.z >= 84, type);
    assert.ok(Math.hypot(v.x - start.x, v.y - start.y) < 1, type);
    assert.equal(nearestInteraction(world).unavailable, true);
    interact(world);
    assert.equal(world.player.vehicleId, v.id, 'exit denied aloft');
    run(world, 24, { up: true, left: type === 'helicopter' });
    assert.ok(Math.hypot(v.x - start.x, v.y - start.y) > 3, type);
    run(world, 160, { brake: true, descend: true });
    assert.equal(v.z, 0, type);
    assert.equal(nearestInteraction(world).unavailable, false, type);
    interact(world);
    assert.equal(world.player.vehicleId, null, type);
  }
  const h = singleVehicle('helicopter');
  const u = singleVehicle('ufo');
  for (const { world } of [h, u]) run(world, 65, { right: true, climb: true });
  assert.ok(u.v.z > h.v.z && u.v.vx > 60 && Math.abs(h.v.vx) < 1, 'UFO strafes, helicopter yaws');
});

test('airplane requires runway acceleration to lift and makes a real runway touchdown', () => {
  const { world, v } = singleVehicle('plane');
  run(world, 28, { climb: true });
  assert.equal(v.z, 0, 'stationary plane cannot lift');
  run(world, 66, { up: true, climb: true });
  assert.ok(v.z > 30 && v.speed > 115);
  assert.equal(nearestInteraction(world).unavailable, true);
  run(world, 40, { descend: true });
  assert.equal(v.z, 0);
  assert.ok(world.effects.some(e => e.kind === 'land'));
  assert.equal(v.hp, VEHICLES.plane.maxHp, 'landing aligned on runway avoids damage');
  run(world, 55, { brake: true });
  interact(world);
  assert.equal(world.player.vehicleId, null);
  const off = singleVehicle('plane');
  move(off.v, apron.x - 84, apron.y);
  off.v.angle = 0;
  run(off.world, 79, { up: true, climb: true });
  assert.equal(off.v.z, 0, 'ordinary street cannot be used for takeoff');
});

test('airborne vehicle clears a rooftop and cannot descend into it', () => {
  const { world, v } = singleVehicle('ufo');
  const building = obstacle;
  move(v, building.x - 36, building.y + building.h * 0.5);
  run(world, 36, { right: true });
  assert.ok(v.x < building.x, 'ground travel is blocked');
  run(world, 53, { climb: true, brake: true });
  run(world, 36, { right: true });
  assert.ok(v.x > building.x + 12, 'sufficient altitude clears the building');
  run(world, 90, { brake: true, descend: true });
  assert.ok(v.z >= building.height, 'descent pauses at roof collision');
});

for (const role of ['civilian', 'officer', 'military', 'contact']) {
  test(`${role} can be touched, punched, aimed at and affected by a contextual decision`, () => {
    const { world, npc } = streetNpc(role);
    assert.equal(nearestInteraction(world).npcId, npc.id);
    const context = npcContext(world, npc.id, 'help');
    assert.equal(context.npc.role, role);
    const choice = role === 'civilian' || role === 'contact' ? context.choices[0].id : 'npc:hold';
    assert.ok(applyDecision(world, context, output(context, choice)));
    assert.equal(world.lastDecision.role, role);
    assert.ok(world.marker || npc.state === 'paused');
    stepWorld(world, { attack: true, aimX: npc.x, aimY: npc.y });
    assert.ok(npc.hp < npc.maxHp, 'punch hit');
    assert.equal(npc.state, 'staggered');
    assert.ok(world.wanted.level >= 1);
    const afterPunch = npc.hp;
    run(world, 24);
    weapon(world);
    stepWorld(world, { attack: true, aimX: npc.x, aimY: npc.y });
    assert.ok(npc.hp < afterPunch, 'firearm hit');
    assert.equal(world.player.ammo.sidearm, 7);
  });
}

test('scenery blocks arcade shots and owned weapons reload from an unlimited supply', () => {
  const { world, npc } = streetNpc('civilian');
  const b = obstacle;
  move(world.player, b.x - 14, b.y + b.h / 2);
  move(npc, b.x + b.w + 20, b.y + b.h / 2);
  weapon(world);
  const hp = npc.hp;
  stepWorld(world, { attack: true, aimX: npc.x, aimY: npc.y });
  assert.equal(npc.hp, hp);
  assert.equal(world.player.ammo.sidearm, 7);
  world.player.reserve.sidearm = 0;
  run(world, 60, { reload: true });
  assert.equal(world.player.ammo.sidearm, 8);
  assert.equal(world.player.reserve.sidearm, 0);
});

test('all seven incoming wanted states jump to six on the first fort entry tick', () => {
  const threshold = [0, 1, 3, 5, 8, 12, 16];
  for (let level = 0; level <= 6; level++) {
    const world = createWorld();
    world.npcs = [];
    world.vehicles = [];
    Object.assign(world.wanted, { level, heat: threshold[level] });
    move(world.player, CITY.militaryZone.x - 0.3, fortEntry.y);
    stepWorld(world, { right: true });
    assert.equal(world.inFort, true);
    assert.equal(world.wanted.level, 6);
    assert.equal(world.wanted.heat, 16);
  }
});

test('the express arrives in public space and cannot extract a wanted player through the actual fort gate', () => {
  const world = createWorld();
  const [hayes, west] = CITY.transit.stops;
  move(world.player, hayes.x, hayes.y);
  assert.equal(nearestInteraction(world).stopId, hayes.id);
  assert.equal(interact(world).arrived, true);
  assert.deepEqual({ x: world.player.x, y: world.player.y }, west.arrival);
  assert.equal(world.inFort, false);
  assert.equal(world.wanted.level, 0);

  run(world, 13, { up: true, sprint: true });
  assert.equal(world.wanted.level, 0);
  run(world, 7, { right: true, sprint: true });
  assert.equal(world.inFort, true);
  assert.equal(world.wanted.level, 6);

  run(world, 5, { left: true, sprint: true });
  run(world, 21, { down: true, sprint: true });
  assert.equal(world.inFort, false);
  assert.equal(world.wanted.level, 6);
  assert.equal(nearestInteraction(world).stopId, west.id);
  const before = { x: world.player.x, y: world.player.y };
  assert.equal(interact(world).arrived, false);
  assert.deepEqual({ x: world.player.x, y: world.player.y }, before);
  assert.equal(world.wanted.level, 6);
});

test('a fresh zero-star session at the public west stop can depart for Hayes Valley', () => {
  const [hayes, west] = CITY.transit.stops;
  const saved = serializeSave(createWorld());
  const world = createWorld({ save: { ...saved, position: west.arrival } });
  assert.deepEqual({ x: world.player.x, y: world.player.y }, west.arrival);
  assert.equal(world.wanted.level, 0);
  assert.equal(nearestInteraction(world).stopId, west.id);
  assert.equal(interact(world).arrived, true);
  assert.deepEqual({ x: world.player.x, y: world.player.y }, hayes.arrival);
  assert.equal(world.inFort, false);
  assert.equal(world.wanted.level, 0);
});

test('aerial restricted entry immediately spawns an appropriate air response', () => {
  const { world, v } = singleVehicle('ufo');
  move(v, CITY.militaryZone.x - 1, fortEntry.y);
  v.z = 123;
  v.vx = 109;
  stepWorld(world, { right: true });
  assert.ok(world.inFort && world.wanted.level === 6);
  assert.ok(world.vehicles.some(car => car.type === 'helicopter' && car.z > 40 && car.driver?.startsWith('response-')));
});

test('search cools down off-contact and apprehension restores a garage checkpoint', () => {
  const world = createWorld();
  world.npcs = [];
  world.vehicles = [];
  world.nextResponse = Infinity;
  Object.assign(world.wanted, { level: 2, heat: 3, phase: 'chase', lastContact: 0, decayAt: 9 });
  run(world, 220);
  assert.equal(world.wanted.phase, 'search');
  run(world, 700);
  assert.equal(world.wanted.level, 0);
  world.player.cash = 150;
  world.player.hp = 0;
  world.recoverAt = world.time + 0.2;
  world.progress.completed.push('market-run');
  run(world, 15);
  assert.ok(Math.abs(world.player.x - CITY.playerSpawn.x) < 0.1);
  assert.equal(world.player.hp, 100);
  assert.equal(world.player.cash, 127);
  assert.deepEqual(world.progress.completed, ['market-run']);
});

test('genuine-shaped replies commit only once and survive a timely 11-second turn', () => {
  const { world, npc } = streetNpc('civilian');
  const context = npcContext(world, npc.id, 'help');
  world.time += 11;
  const result = output(context, 'npc:mark');
  assert.ok(applyDecision(world, context, result));
  assert.equal(world.lastDecision.source, 'workswarm');
  assert.equal(applyDecision(world, context, result), false);
});

test('a fresh browser world uses new turn IDs for the same persisted game and seed', () => {
  const original = streetNpc('civilian');
  const saved = JSON.parse(JSON.stringify(serializeSave(original.world)));
  const first = npcContext(original.world, original.npc.id, 'help');
  const next = npcContext(original.world, original.npc.id, 'help');
  assert.equal(original.world.requests.namespace, first.requestId.split('-').slice(1, -2).join('-'));
  assert.equal(original.world.requests.namespace, next.requestId.split('-').slice(1, -2).join('-'));
  assert.notEqual(first.requestId, next.requestId);
  const restored = createWorld({ save: saved });
  const restoredNpc = restored.npcs.find(n => n.id === original.npc.id);
  move(restored.player, apron.x - 30, apron.y);
  move(restoredNpc, apron.x + 8, apron.y);
  const fresh = npcContext(restored, restoredNpc.id, 'help');
  assert.equal(fresh.revision, first.revision);
  assert.deepEqual(fresh.npc, first.npc);
  assert.notEqual(fresh.requestId, first.requestId);
  assert.equal(applyDecision(restored, fresh, output(first, 'npc:mark')), false);
  assert.equal(applyDecision(restored, fresh, output(fresh, 'npc:mark')), true);
});

test('the public checkpoint has an approachable military liaison outside the six-star zone', () => {
  const world = createWorld();
  const liaison = world.npcs.find(n => n.id === 'fort-liaison');
  assert.equal(liaison.role, 'military');
  move(world.player, liaison.x, liaison.y + 28);
  stepWorld(world);
  assert.equal(world.inFort, false);
  assert.equal(world.wanted.level, 0);
  assert.equal(nearestInteraction(world).npcId, liaison.id);
  const context = npcContext(world, liaison.id, 'help');
  assert.equal(context.npc.role, 'military');
  assert.ok(context.choices.length >= 2);
  run(world, 270);
  assert.equal(nearestInteraction(world).npcId, liaison.id);
  assert.ok(applyDecision(world, context, output(context, 'npc:mark')));
  assert.equal(world.marker.label, CITY.landmarks.find(l => l.id === 'fort').name);
});

test('expired, invalid, and out-of-range contextual replies cannot publish an effect', () => {
  for (const mutate of [
    ({ world }) => { world.time += 26.1; },
    ({ npc }) => { npc.x += 480; },
    ({ result }) => { result.choiceId = 'invented'; },
  ]) {
    const fixture = streetNpc('civilian');
    const { world, npc } = fixture;
    const context = npcContext(world, npc.id);
    const result = output(context, 'npc:mark');
    mutate({ ...fixture, result });
    assert.equal(applyDecision(world, context, result), false);
    assert.equal(world.marker, null);
  }
});

test('dispatcher choices alter a real unit or an eligible gate without altering the star rules', () => {
  const world = createWorld();
  world.nextResponse = Infinity;
  Object.assign(world.wanted, { level: 4, heat: 8, phase: 'chase' });
  const c = dispatchContext(world);
  assert.ok(c.choices.some(a => a.id === 'search:foundry'));
  assert.ok(applyDecision(world, c, output(c, 'search:foundry')));
  assert.equal(world.wanted.searchSector, 'foundry');
  assert.ok(world.npcs.some(n => n.commandTarget && n.commandUntil > 0));
  assert.equal(world.wanted.level, 4);
  move(world.player, CITY.militaryZone.x + 17, fortEntry.y);
  stepWorld(world);
  const fort = dispatchContext(world);
  const gate = fort.choices.find(a => a.id.startsWith('gate:'));
  assert.ok(gate);
  assert.ok(applyDecision(world, fort, output(fort, gate.id)));
  assert.ok(world.gates[gate.id.split(':')[1]] > world.time);
  assert.equal(world.wanted.level, 6);
});

test('all tactical fort and air choices fit the native dispatch envelope after expansion', () => {
  const { world, v } = singleVehicle('ufo');
  world.nextResponse = Infinity;
  move(v, CITY.militaryZone.x + 35, fortEntry.y);
  v.z = 110;
  stepWorld(world);
  assert.equal(world.wanted.level, 6);
  const request = dispatchContext(world);
  assert.equal(request.vehicle, 'ufo');
  assert.ok(request.choices.length <= 10);
  assert.ok(request.choices.some(choice => choice.id.startsWith('search:')));
  assert.ok(request.choices.some(choice => choice.id.startsWith('gate:')));
  assert.ok(request.choices.some(choice => choice.id === 'reserve:carrier'));
  assert.ok(request.choices.some(choice => choice.id === 'air:intercept'));
  assert.ok(applyDecision(world, request, output(request, 'air:intercept')));
  const helicopter = world.vehicles.find(car => car.type === 'helicopter' && car.z > 45 && car.driver?.startsWith('response-'));
  assert.ok(helicopter);
  assert.ok(world.npcs.find(actor => actor.id === helicopter.driver).commandTarget);
  assert.equal(world.marker.label, '空中截查点');
});

test('local fallback resolves the same slot and market mission rewards survive serialization', () => {
  const { world, npc } = streetNpc('contact');
  assert.ok(missionAction(world, 'start', 'market-run'));
  const c = npcContext(world, npc.id, 'talk');
  const fallback = fallbackDecision(c);
  assert.ok(applyDecision(world, c, fallback));
  assert.equal(world.lastDecision.source, 'local');
  assert.equal(world.mission.stage, 1);
  Object.assign(world.wanted, { level: 1, heat: 1, phase: 'investigate', decayAt: world.time + 10 });
  stepWorld(world);
  assert.equal(world.mission.stage, 2);
  world.wanted.level = 0;
  world.wanted.heat = 0;
  const garage = CITY.landmarks.find(l => l.id === 'garage');
  move(world.player, garage.x, garage.y);
  stepWorld(world);
  assert.equal(world.mission.status, 'complete');
  assert.equal(world.player.cash, 110);
  const fresh = createWorld({ save: JSON.parse(JSON.stringify(serializeSave(world))) });
  assert.equal(fresh.player.cash, 110);
  assert.deepEqual(fresh.progress.completed, ['market-run']);
  assert.equal(fresh.wanted.level, 0);
});

test('ground responders drive into the city and continue a foot pursuit after dismounting', () => {
  const w = createWorld({ seed: 232 });
  w.npcs = [];
  w.vehicles = [];
  const junction = CITY.roadNodes.filter(n => n.links.length >= 3)
    .sort((a, b) => Math.hypot(a.x - apron.x, a.y - apron.y) - Math.hypot(b.x - apron.x, b.y - apron.y))[0];
  move(w.player, junction.x, junction.y);
  Object.assign(w.wanted, { level: 2, heat: 3, phase: 'chase', lastContact: 0,
    lastKnown: { x: junction.x, y: junction.y }, decayAt: 30 });
  stepWorld(w);
  const responder = w.npcs.find(n => n.response);
  assert.equal(responder.role, 'officer');
  const cruiser = w.vehicles.find(vehicle => vehicle.id === responder.vehicleId);
  assert.equal(cruiser.type, 'cruiser');
  const start = { x: cruiser.x, y: cruiser.y };
  const initialDistance = Math.hypot(start.x - w.player.x, start.y - w.player.y);
  run(w, 290);
  assert.ok(Math.hypot(cruiser.x - start.x, cruiser.y - start.y) > 120, 'cruiser moves beyond its spawn');
  assert.ok(Math.hypot(responder.x - w.player.x, responder.y - w.player.y) < initialDistance - 64, 'police close the distance');
  for (let i = 0; i < 450 && responder.vehicleId; i++) stepWorld(w);
  assert.equal(responder.vehicleId, null, 'police leave their cruiser to approach an on-foot target');
  for (let i = 0; i < 150 && w.player.hp === w.player.maxHp && !w.recoverAt; i++) stepWorld(w);
  assert.ok(w.player.hp < w.player.maxHp || w.recoverAt, 'foot pursuit can apprehend a stationary player');
});

test('Foundry objectives require ground vehicle route progress and completion can resupply', () => {
  const { world, v } = singleVehicle('sedan');
  assert.ok(missionAction(world, 'start', 'foundry-trial'));
  for (let i = 0; i < 5; i++) {
    const next = world.mission.target;
    move(v, next.x, next.y);
    stepWorld(world);
  }
  assert.equal(world.mission.status, 'complete');
  assert.equal(world.player.cash, 130);
  assert.ok(world.progress.bestTime > 0);
  const garage = CITY.landmarks.find(m => m.id === 'garage');
  move(v, garage.x, garage.y);
  stepWorld(world);
  weapon(world);
  world.player.ammo.sidearm = 0;
  assert.ok(missionAction(world, 'resupply'));
  assert.equal(world.player.cash, 130);
  assert.equal(world.player.ammo.sidearm, 8);
});

test('Fort run can start from zero, seize an armored class, exit, and earn a durable unlock', () => {
  const world = createWorld();
  world.npcs = [];
  world.nextResponse = Infinity;
  const v = world.vehicles.find(v => v.type === 'carrier');
  world.vehicles = [v];
  move(world.player, v.x - 12, v.y + 16);
  assert.ok(missionAction(world, 'start', 'fort-run'));
  stepWorld(world);
  assert.equal(world.wanted.level, 6);
  assert.equal(world.mission.stage, 1);
  world.npcs = [];
  world.vehicles = [v];
  world.nextResponse = Infinity;
  interact(world);
  stepWorld(world);
  assert.equal(world.player.vehicleId, v.id);
  assert.equal(world.mission.stage, 2);
  move(v, apron.x, apron.y);
  run(world, 3500);
  assert.equal(world.inFort, false);
  assert.equal(world.wanted.level, 0);
  assert.equal(world.mission.status, 'complete');
  assert.equal(world.player.cash, 250);
  assert.ok(world.player.inventory.repeater);
  const restored = createWorld({ save: serializeSave(world) });
  assert.ok(restored.player.inventory.repeater);
  assert.ok(restored.progress.completed.includes('fort-run'));
});

test('the authored city has its own bent street network, public parking and connected districts', () => {
  assert.ok(CITY.width * CITY.height > 1.9 * 3820 * 2740);
  assert.ok(CITY.buildings.length >= 100 && CITY.parking.length >= 3);
  assert.ok(lot.w >= 270 && lot.h >= 260);
  const byId = new Map(CITY.roadNodes.map(point => [point.id, point]));
  const diagonalCount = CITY.roads.filter(r => {
    const a = byId.get(r.from), b = byId.get(r.to);
    return Math.abs(a.x - b.x) > 24 && Math.abs(a.y - b.y) > 24;
  }).length;
  assert.ok(diagonalCount > 18, 'non-orthogonal asphalt paths drive the graph');
  const seen = new Set();
  const pending = [CITY.roadNodes[0]];
  while (pending.length) {
    const node = pending.pop();
    if (seen.has(node.id)) continue;
    seen.add(node.id);
    for (const id of node.links) {
      const neighbor = byId.get(id);
      assert.ok(neighbor?.links.includes(node.id), 'street links are reciprocal');
      if (!seen.has(id)) pending.push(neighbor);
    }
  }
  assert.equal(seen.size, CITY.roadNodes.length, 'no isolated driveable intersections');
});

test('handbrake slip produces paired marks, tire smoke and persistent world geometry', () => {
  const { world, v } = singleVehicle('sport');
  world.nextResponse = Infinity;
  move(v, apron.x - 80, apron.y - 55);
  Object.assign(v, { angle: 0, speed: 220, vx: 220, vy: 0 });
  run(world, 29, { right: true, brake: true });
  assert.ok(v.angle > 0.43, 'chassis rotates into the bend');
  assert.ok(v.skid > 0.35, 'existing momentum slips sideways');
  assert.ok(world.skidMarks.length >= 8 && world.skidMarks.length % 2 === 0);
  assert.ok(world.effects.some(effect => effect.kind === 'tireSmoke'));
  assert.notEqual(world.skidMarks[0].ay, world.skidMarks[1].ay, 'separate rear tires');
  const mark = { ...world.skidMarks[0] };
  run(world, 880);
  assert.deepEqual(world.skidMarks[0], mark);
  assert.ok(!world.effects.some(effect => effect.kind === 'tireSmoke'));
  const saved = JSON.parse(JSON.stringify(serializeSave(world)));
  const restored = createWorld({ save: saved });
  assert.equal(restored.skidMarks.length, saved.skidMarks.length);
  assert.deepEqual(serializeSave(restored).skidMarks, saved.skidMarks);
});

test('a hard straight brake produces tracks but tracked and air vehicles do not paint tire pairs', () => {
  for (const type of ['sedan', 'tank', 'ufo']) {
    const { world, v } = singleVehicle(type);
    move(v, apron.x - 75, apron.y);
    Object.assign(v, { angle: 0, speed: 155, vx: 155, vy: 0, z: type === 'ufo' ? 90 : 0 });
    run(world, 19, { down: true, brake: true });
    assert.equal(world.skidMarks.length > 0, type === 'sedan', type);
  }
});

test('an old save keeps progress and resolves to a valid position on the redesigned map', () => {
  const legacy = { version: 1, position: { x: 775, y: 1075 }, cash: 110, completed: ['market-run'],
    weapon: 'sidearm', inventory: { sidearm: true }, ammo: { sidearm: 3 }, reserve: { sidearm: 10 } };
  const world = createWorld({ save: legacy });
  const expected = mapLegacyPosition(legacy.position.x, legacy.position.y);
  assert.ok(expected && Math.hypot(world.player.x - expected.x, world.player.y - expected.y) < 0.01);
  assert.equal(world.player.cash, 110);
  assert.equal(world.player.ammo.sidearm, 3);
  assert.deepEqual(world.progress.completed, ['market-run']);
  assert.equal(world.wanted.level, 0);
  const saved = serializeSave(world);
  assert.equal(saved.mapRevision, CITY.mapRevision);
  const loaded = createWorld({ save: { ...saved, skidMarks: [[Infinity, 0, 0, 0, 3, 1]] } });
  assert.deepEqual(serializeSave(loaded).position, saved.position);
  assert.equal(loaded.skidMarks.length, 0);
});

test('the starting shop buys multiple arcade classes and its starter budget cannot refill on reload', () => {
  const w = createWorld();
  const shop = CITY.landmarks.find(site => site.id === 'armory');
  assert.ok(shop);
  assert.ok(Math.hypot(shop.x - w.player.x, shop.y - w.player.y) < 115);
  move(w.player, apron.x, apron.y);
  assert.equal(armoryAction(w, 'buy', 'launcher'), false);
  move(w.player, shop.x, shop.y);
  assert.equal(interact(w).kind, 'armory');
  assert.equal(weaponState(w).shopAvailable, true);
  assert.equal(weaponState(w).credit, 360);
  assert.equal(armoryAction(w, 'equip', 'sniper'), false);
  for (const id of ['sidearm','launcher','grenade','revolver']) {
    assert.ok(armoryAction(w, 'buy', id), id);
    assert.equal(w.player.ammo[id], ARMORY[id].clip);
  }
  assert.deepEqual(weaponState(w).owned.sort(), ['fists','grenade','launcher','revolver','sidearm'].sort());
  assert.equal(weaponState(w).credit, 7);
  assert.equal(armoryAction(w, 'buy', 'sidearm'), false);
  assert.equal(armoryAction(w, 'ammo', 'launcher'), false);
  assert.ok(armoryAction(w, 'equip', 'launcher'));
  const restored = createWorld({ save: serializeSave(w) });
  assert.equal(weaponState(restored).credit, 7);
  assert.equal(weaponState(restored).id, 'launcher');
  assert.equal(weaponState(restored).reserve, ARMORY.launcher.starterAmmo);
});

function combatWorld(type) {
  const world = createWorld();
  world.npcs = [];
  world.vehicles = [];
  world.nextResponse = Infinity;
  move(world.player, apron.x - 87, apron.y);
  world.player.inventory[type] = true;
  world.player.ammo[type] = ARMORY[type].clip;
  world.player.reserve[type] = ARMORY[type].starterAmmo;
  assert.ok(armoryAction(world, 'equip', type));
  return world;
}

test('single, automatic, burst, fan and precision fire each follow their own firing contract', () => {
  const hold = { attack: true, aimX: apron.x + 240, aimY: apron.y };
  const cases = [['sidearm',1],['revolver',1],['smg',6],['shotgun',1],['rifle',3],['sniper',1],['repeater',4]];
  for (const [id, count] of cases) {
    const world = combatWorld(id);
    stepWorld(world, hold);
    const first = world.effects.find(e => e.kind === 'shot');
    assert.equal(first.weapon, id);
    assert.equal(first.strength, ARMORY[id].recoil);
    assert.equal(first.traces.length, id === 'shotgun' ? 7 : 1);
    if (id === 'shotgun') assert.ok(new Set(first.traces.map(ray => Math.round(ray.y))).size > 5);
    run(world, 27, hold);
    assert.equal(ARMORY[id].clip - world.player.ammo[id], count, id);
  }
});

for (const id of ['grenade','launcher']) {
  test(`${id} travels before detonation, damages nearby actors and raises wanted`, () => {
    const world = combatWorld(id);
    const sample = createWorld();
    const close = sample.npcs.find(n => n.role === 'civilian');
    const far = sample.npcs.find(n => n !== close && n.role === 'civilian');
    const targetCar = sample.vehicles.find(v => v.type === 'sedan');
    move(close, apron.x + 20, apron.y + 26);
    move(far, apron.x + 105, apron.y + 320);
    close.home = { x: close.x, y: close.y };
    far.home = { x: far.x, y: far.y };
    close.walkAt = far.walkAt = Infinity;
    move(targetCar, apron.x + 9, apron.y);
    world.npcs = [close, far];
    world.vehicles = [targetCar];
    stepWorld(world, { attack: true, aimX: targetCar.x, aimY: targetCar.y });
    assert.equal(world.projectiles.length, 1);
    assert.equal(world.player.ammo[id], 0);
    run(world, id === 'grenade' ? 38 : 5);
    assert.ok(!world.effects.some(e => e.kind === 'blast'), 'flight precedes impact');
    run(world, 43);
    assert.equal(world.projectiles.length, 0);
    assert.ok(world.effects.some(e => e.kind === 'blast' && e.weapon === id));
    assert.ok(world.wanted.level >= 2);
    assert.ok(targetCar.hp < VEHICLES.sedan.maxHp);
    assert.ok(close.hp < close.maxHp || close.alertUntil > world.time);
    assert.equal(far.hp, far.maxHp);
  });
}

test('fictional stall damage removes collision, survives a save and restores out of view', () => {
  const world = createWorld();
  world.npcs = [];
  world.vehicles = [];
  const stall = CITY.breakables.find(item => item.id === 'market-shutter-stall');
  move(world.player, stall.x + 40, stall.y);
  run(world, 30, {walkX:-1, walkY:0});
  assert.ok(world.player.x > stall.x + stall.w / 2);
  run(world, 160, {attack:true, aimX:stall.x, aimY:stall.y});
  assert.equal(world.scenery[stall.id].hp, 0);
  assert.ok(world.effects.some(e => e.kind === 'destruction' && e.material === 'hut'));
  run(world, 23, {walkX:-1, walkY:0});
  assert.ok(world.player.x < stall.x);
  const reload = createWorld({ save:serializeSave(world) });
  assert.equal(reload.scenery[stall.id].hp, 0);
  world.time = world.scenery[stall.id].repairAt + 1;
  world.nextSceneryCheck = 0;
  stepWorld(world);
  assert.equal(world.scenery[stall.id].hp, 0, 'cannot rebuild underneath the player');
  move(world.player, CITY.playerSpawn.x + 360, CITY.playerSpawn.y);
  world.nextSceneryCheck = 0;
  stepWorld(world);
  assert.equal(world.scenery[stall.id], undefined);
});

test('opening equipment credit buys a suit and the walk-up mech while preserving a legacy save', () => {
  const world = createWorld();
  const armory = CITY.landmarks.find(l => l.id === 'armory');
  move(world.player, armory.x, armory.y);
  assert.ok(gearAction(world, 'buy', 'aegis'));
  assert.ok(gearAction(world, 'fit', 'aegis'));
  assert.equal(world.player.maxHp, 145);
  run(world, 140);
  assert.ok(world.player.shield > 0);
  assert.ok(gearAction(world, 'remove', 'aegis'));
  assert.equal(world.player.maxHp, 100);
  assert.ok(gearAction(world, 'buy', 'foundry'));
  assert.ok(gearAction(world, 'deploy', 'foundry'));
  const walker = world.vehicles.find(v => v.id === 'gear-walker');
  const angle = Math.atan2(walker.y - world.player.y, walker.x - world.player.x);
  run(world, 22, {walkX:Math.cos(angle), walkY:Math.sin(angle)});
  assert.equal(nearestInteraction(world).vehicleId, walker.id);
  assert.equal(interact(world).kind, 'vehicle');
  assert.equal(world.wanted.level, 0, 'owned gear does not count as taking a restricted vehicle');
  const restored = createWorld({ save:serializeSave(world) });
  assert.ok(restored.player.gear.aegis && restored.player.gear.foundry);
  const legacy = createWorld({save:{version:1,mapRevision:CITY.mapRevision,cash:90}});
  assert.equal(legacy.player.cash,90);
  assert.equal(legacy.player.techCredit,410);
});

test('zone encounters spawn four monster types, telegraph damage and grant one durable completion reward', () => {
  const world = createWorld();
  world.npcs = [];
  world.vehicles = [];
  world.nextResponse = Infinity;
  for (const site of CITY.encounterZones) {
    move(world.player, site.x, site.y);
    stepWorld(world);
  }
  assert.deepEqual(new Set(world.creatures.map(c => c.type)), new Set(['infected','stalker','sentinel','colossus']));
  const boss = world.creatures.find(c => c.type === 'colossus');
  move(world.player,boss.x + 20,boss.y);
  world.inFort = true;
  const hp = world.player.hp;
  run(world, 84);
  assert.ok(world.effects.some(effect => effect.kind === 'creature-cue'));
  run(world, 75);
  assert.ok(world.player.hp < hp);
  const encounter = world.encounters[boss.site];
  for (const creature of encounter.actors) creature.hp = 0;
  stepWorld(world);
  assert.ok(world.completedEncounters.has(boss.site));
  const earned = world.player.cash;
  assert.ok(earned >= 145);
  stepWorld(world);
  assert.equal(world.player.cash, earned);
  world.wanted.level = 0;
  assert.ok(createWorld({save:serializeSave(world)}).completedEncounters.has(boss.site));
});

test('free-text dialogue holds and faces the shopkeeper then resumes the deterministic walk', () => {
  const world = createWorld();
  const npc = world.npcs.find(n => n.personality === 'shopkeeper');
  move(world.player,npc.x + 12,npc.y);
  assert.equal(interact(world).npcId, npc.id);
  assert.ok(beginConversation(world,npc.id));
  const typed = npcContext(world,npc.id,'free','周围有适合试驾的地点吗？');
  assert.equal(typed.npc.personality, 'shopkeeper');
  assert.equal(typed.message,'周围有适合试驾的地点吗？');
  const before = [npc.x,npc.y];
  run(world,80);
  assert.deepEqual([npc.x,npc.y],before);
  assert.ok(Math.abs(npc.angle) < .01);
  assert.ok(applyDecision(world,typed,output(typed,'npc:trial')));
  assert.ok(world.marker?.label);
  endConversation(world);
  assert.equal(world.conversation,null);
  npc.home = {x:npc.x,y:npc.y};
  npc.goal = {x:npc.x+42,y:npc.y};
  npc.walkAt=4;
  run(world,44);
  assert.notDeepEqual([npc.x,npc.y],before);
});

test('director batches state changes, reserves a real challenge, and rejects stale or forged effects', () => {
  const world = createWorld();
  queueBroadcast(world,'welcome','欢迎来到旧金山');
  queueBroadcast(world,'vehicle','试驾摩托');
  queueBroadcast(world,'vehicle','已切换装甲车');
  queueBroadcast(world,'purchase','已经购买动力甲');
  const welcome = directorContext(world);
  assert.equal(welcome.events.length,3);
  assert.equal(welcome.events.find(event => event.type==='vehicle').detail,'已切换装甲车');
  assert.ok(applyDecision(world,welcome,output(welcome,'director:encounter')));
  assert.ok(world.marker.label.includes('导演挑战'));
  assert.ok(CITY.encounterZones.some(site => site.id === world.director.signal.id));
  assert.ok(world.effects.some(e => e.kind === 'signal'));
  assert.equal(directorContext(world),null);
  queueBroadcast(world,'combat','发生冲突');
  world.time=20;
  const stale=directorContext(world);
  world.time=51;
  assert.equal(applyDecision(world,stale,output(stale,'director:supply')),false);
  queueBroadcast(world,'destruction','围栏被毁');
  world.time=56;
  const offline=directorContext(world);
  assert.equal(applyDecision(world,offline,output(offline,'director:unlisted')),false);
  world.time=100;
  queueBroadcast(world,'mission','更新任务');
  const local=directorContext(world);
  assert.ok(applyDecision(world,local,fallbackDecision(local)));
  assert.equal(world.lastDecision.source,'local');
  assert.equal(world.lastDecision.choice,'director:observe');
});

test('director paces activity and factual tours and gives consent welcome immediate precedence', () => {
  for (const [pace, active, idle] of [['quiet',16,30],['standard',10,19],['lively',6,12]]) {
    const world=createWorld();
    queueBroadcast(world,'welcome','欢迎进入游戏。');
    const intro=directorContext(world,{pace,auto:false});
    assert.equal(intro?.cadence,'welcome');
    assert.ok(applyDecision(world,intro,fallbackDecision(intro)));
    world.time=1;
    queueBroadcast(world,'vehicle','玩家换了一辆车。');
    assert.equal(directorContext(world,{pace,auto:false}),null);
    world.time=active-.01;
    assert.equal(directorContext(world,{pace,auto:true}),null);
    // Enqueue another live signal near the boundary so it cannot be mistaken for an old event.
    queueBroadcast(world,'vehicle','玩家已离开载具。');
    world.time=active;
    const activity=directorContext(world,{pace,auto:true});
    assert.equal(activity?.cadence,'event');
    assert.deepEqual(activity.events,[{type:'vehicle',detail:'玩家已离开载具。'}]);
    assert.ok(applyDecision(world,activity,fallbackDecision(activity)));
    world.time=active+idle-.01;
    assert.equal(directorContext(world,{pace,auto:true}),null);
    world.time=active+idle;
    const tour=directorContext(world,{pace,auto:true});
    assert.equal(tour?.cadence,'tour');
    assert.equal(tour.events[0].type,'tour');
    assert.ok([...(CITY.landmarkSites??[]),...(CITY.districtPlaces??[]),...CITY.landmarks]
      .some(site=>tour.events[0].detail.includes(site.name)));
    assert.ok(applyDecision(world,tour,fallbackDecision(tour)));
    world.time+=idle;
    const nextTour=directorContext(world,{pace,auto:true});
    assert.notEqual(nextTour.events[0].detail,tour.events[0].detail);
    assert.ok(applyDecision(world,nextTour,fallbackDecision(nextTour)));
    queueBroadcast(world,'welcome','已明确启用 WorkSwarm。');
    assert.equal(directorContext(world,{pace,auto:true})?.cadence,'welcome');
  }
});

test('director ignores old combat backlog, detects meaningful movement and defers to dispatch', () => {
  const world=createWorld();
  queueBroadcast(world,'combat','这里发生过游戏冲突。');
  world.time=11;
  assert.equal(directorContext(world),null);
  world.player.x+=300;
  const exploration=directorContext(world);
  assert.equal(exploration.cadence,'event');
  assert.deepEqual(exploration.events.map(event=>event.type),['exploration']);
  assert.ok(applyDecision(world,exploration,fallbackDecision(exploration)));
  world.time=24;
  world.wanted.level=4;
  const pursuit=dispatchContext(world);
  assert.ok(pursuit);
  queueBroadcast(world,'wanted','目前通缉等级 4 星。');
  assert.equal(directorContext(world),null);
  world.requests.dispatch=null;
  const briefing=directorContext(world);
  assert.deepEqual(briefing.choices.map(choice=>choice.id),['director:observe','director:alert']);
  assert.ok(applyDecision(world,briefing,output(briefing,'director:alert')));
  assert.equal(world.director.alertLevel,4);
  assert.equal(world.notices.at(-1).kind,'warning');
  assert.equal(world.wanted.level,4);
  assert.equal(world.marker,null);
  world.time=37;
  queueBroadcast(world,'combat','遭遇另一场游戏事件。');
  assert.deepEqual(directorContext(world)?.choices.map(choice=>choice.id),['director:observe']);
});

test('director revalidates marked destinations and protects newer player signals', () => {
  const world=createWorld();
  queueBroadcast(world,'welcome','欢迎进入游戏。');
  const forged=directorContext(world);
  assert.equal(applyDecision(world,forged,output(forged,'director:supply','local')),false);
  assert.equal(world.marker,null);
  queueBroadcast(world,'welcome','欢迎进入游戏。');
  const first=directorContext(world);
  assert.ok(first.choices.some(choice=>choice.id==='director:supply'));
  world.marker={x:42,y:51,label:'已有路线',until:50};
  assert.equal(applyDecision(world,first,output(first,'director:supply')),false);
  assert.equal(world.marker.label,'已有路线');
  world.time=18;
  queueBroadcast(world,'purchase','已购买装备。');
  const second=directorContext(world);
  assert.deepEqual(second.choices.map(choice=>choice.id),['director:observe']);
  assert.ok(applyDecision(world,second,fallbackDecision(second)));
});
