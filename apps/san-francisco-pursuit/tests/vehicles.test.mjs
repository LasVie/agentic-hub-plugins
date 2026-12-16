import assert from 'node:assert/strict';
import test from 'node:test';
import { driveVehicle, hitRadius, isAircraft, VEHICLES } from '../san-francisco-pursuit/assets/vehicles.mjs';
import { createWorld, interact, nearestInteraction, stepWorld } from '../san-francisco-pursuit/assets/simulation.mjs';

const dt = 1 / 60;
const sample = (type, controls = {}) => ({
  type, x: 0, y: 0, z: 0, angle: 0, speed: 0, vx: 0, vy: 0, ...controls,
});
function move(vehicle, input, seconds, runway) {
  let landed = false;
  for (let i = 0; i < Math.round(seconds / dt); i++) {
    const frame = driveVehicle(vehicle, input, dt, runway);
    landed ||= frame.touchdown;
    vehicle.x += vehicle.vx * dt;
    vehicle.y += vehicle.vy * dt;
  }
  return landed;
}

const newGround = ['pickup','boxTruck','semi','cityBus','schoolBus','ambulance','fireEngine','motorPatrol','interceptor','apc'];
const newAircraft = ['gunship','tiltrotor','jet','hover'];

test('every ground addition accelerates, steers, brakes and reverses with its own handling', () => {
  const samples = new Set();
  for (const type of newGround) {
    const v = sample(type);
    assert.equal(isAircraft(type), false);
    move(v, {up:true, localDriver:true, streetHandling:true}, .8);
    assert.ok(v.x > 25 && v.speed > 55, `${type} moves forward`);
    const forward = v.speed;
    move(v, {up:true, right:true, localDriver:true, streetHandling:true}, .33);
    assert.ok(v.angle > .15 && v.y > 2, `${type} steers into a curve`);
    samples.add([forward, v.angle].map(number => number.toFixed(2)).join(' '));
    move(v, {brake:true, localDriver:true, streetHandling:true}, 2.8);
    assert.ok(Math.hypot(v.vx, v.vy) < .5, `${type} comes to a stop`);
    move(v, {down:true, localDriver:true, streetHandling:true}, .7);
    assert.ok(v.speed < -26, `${type} backs up after stopping`);
  }
  assert.equal(samples.size, newGround.length, 'independently sampled responses');
});

test('mech aims independently, strafes on the ground and brakes without producing tire skid', () => {
  const v = sample('mech');
  move(v, {aimX:0, aimY:100}, .55);
  assert.equal(v.x, 0, 'pivoting in place leaves the vehicle center fixed');
  assert.ok(v.angle > 1.4);
  move(v, {walkX:1, walkY:0, aimX:0, aimY:1000}, .8);
  assert.ok(v.x > 60);
  assert.ok(v.angle > 1.5 && Math.abs(v.y) < 1e-8, 'the hull retains aim while strafing');
  assert.equal(v.z, 0);
  move(v, {brake:true, walkX:1}, 1);
  assert.equal(v.speed, 0);
  assert.equal(v.skid, 0);
  assert.equal(VEHICLES.mech.ability, 'shockwave');
});

test('rotor, tiltrotor and hover craft can lift off laterally, climb and land', () => {
  for (const type of newAircraft) assert.equal(isAircraft(type), true);
  const altitudes = new Set();
  for (const type of ['gunship','tiltrotor','hover']) {
    const v = sample(type);
    move(v, {climb:true, up:true}, .75);
    assert.ok(v.z > 50 && v.speed > 70, `${type} flies under its own profile`);
    altitudes.add(v.z);
    assert.ok(type === 'hover' ? v.y < -25 && Math.abs(v.x) < 1e-8 : v.x > 20, `${type} has the expected lateral controls`);
    assert.ok(move(v, {descend:true, brake:true}, 1.35));
    assert.equal(v.z, 0);
    assert.ok(v.speed < .5);
  }
  assert.equal(altitudes.size, 3);
});

test('jet take-off needs speed, runway and alignment, with a separate climb and speed profile', () => {
  const runway = { x: -50, y: -35, w: 1800, h: 70, angle: 0 };
  const jet = sample('jet');
  const wrong = sample('jet', {angle: Math.PI / 2});
  move(jet, {up:true, climb:true}, .42, runway);
  assert.ok(jet.speed > 80 && jet.speed < VEHICLES.jet.takeoffSpeed && !jet.z);
  move(wrong, {up:true, climb:true}, .85, runway);
  assert.equal(wrong.z, 0);
  move(jet, {up:true, climb:true}, .6, runway);
  assert.ok(jet.z > 20 && jet.z < VEHICLES.jet.ceiling);
  move(jet, {up:true, climb:true}, 1.5, runway);
  assert.ok(jet.speed > VEHICLES.plane.maxSpeed);
  assert.ok(jet.z > VEHICLES.helicopter.ceiling);
});

test('all added vehicles enter, travel, stop and exit at their actual city spawn locations', () => {
  const initial = createWorld();
  assert.deepEqual(new Set(initial.vehicles.map(vehicle => vehicle.type)), new Set(Object.keys(VEHICLES)));
  for (const type of [...newGround, ...newAircraft, 'mech']) {
    const world = createWorld();
    const vehicle = world.vehicles.find(candidate => candidate.type === type);
    assert.ok(vehicle, type);
    world.vehicles = [vehicle];
    world.npcs = world.npcs.filter(npc => npc.id === vehicle.driver);
    outer: for (const spacing of [10, 13, 18, 24]) {
      for (let angle = 0; angle < 16; angle++) {
        const turn = angle * Math.PI / 8;
        const reach = hitRadius(type) + spacing;
        world.player.x = vehicle.x + reach * Math.cos(turn);
        world.player.y = vehicle.y + reach * Math.sin(turn);
        if (nearestInteraction(world).vehicleId === vehicle.id) break outer;
      }
    }
    assert.equal(nearestInteraction(world).vehicleId, vehicle.id, `${type} has an accessible approach`);
    interact(world);
    assert.equal(world.player.vehicleId, vehicle.id, `${type} has a useable seat`);
    const {x, y} = vehicle;
    const flies = isAircraft(type);
    for (let i = 0; i < (flies ? 63 : 36); i++) stepWorld(world, {up:true, climb:flies, localDriver:true});
    assert.ok(Math.hypot(vehicle.x - x, vehicle.y - y) > 8, `${type} travels from its assigned spot`);
    if (flies) assert.ok(vehicle.z > 5, `${type} can take off`);
    for (let i = 0; i < 100; i++) stepWorld(world, {brake:true, descend:flies, localDriver:true});
    assert.equal(nearestInteraction(world).unavailable, false, `${type} can exit when stopped`);
    interact(world);
    assert.equal(world.player.vehicleId, null, `${type} exits onto traversable ground`);
  }
});
