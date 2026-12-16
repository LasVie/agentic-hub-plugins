import { CITY, mapLegacyPosition } from './city.mjs';
import { VEHICLES, aimTurn, clamp, driveVehicle, hitRadius, isAircraft, modAngle } from './vehicles.mjs';
import { AMMO_WEAPONS, ARMORY, STARTING_ARMORY_CREDIT } from './weapons.mjs';
import { footprintTouchesCircle, rayFootprint } from './map-geometry.mjs';
import { CREATURES, POWER_GEAR, damageCreature, damageScenery, queueBroadcast, repairScenery,
  restoreDistrictSystems, saveDistrictSystems, stepEncounters } from './district-systems.mjs';

export { VEHICLES } from './vehicles.mjs';
export { ARMORY } from './weapons.mjs';
export { POWER_GEAR, queueBroadcast } from './district-systems.mjs';

export const MISSIONS = Object.freeze([
  { id: 'market-run', label: '夜市突围', objective: '到夜市见线人，带着警星回到车库。', reward: 110 },
  { id: 'foundry-trial', label: '锻炉街竞速', objective: '驾驶地面载具，按顺序驶过计时门。', reward: 130 },
  { id: 'fort-run', label: '潮闸封锁', objective: '进入要塞、驾驶军用载具离开并解除通缉。', reward: 250 },
]);

const CREW = Object.freeze({
  civilian: { title: '市民', hp: 72, walk: 54, flee: 131 },
  officer: { title: '巡警', hp: 100, walk: 62, flee: 112 },
  military: { title: '守卫', hp: 138, walk: 65, flee: 120 },
  contact: { title: '线人', hp: 92, walk: 58, flee: 117 },
});

const HEAT_MIN = [0, 1, 3, 5, 8, 12, 16];
const HEAT_MAX = HEAT_MIN[6];
const RESERVE_LIMIT = [0, 1, 2, 3, 4, 5, 7];
const RESTRICTED = new Set(['cruiser', 'suv', 'carrier', 'tank', 'helicopter', 'plane', 'ufo']);
const SOLDIER_VEHICLES = new Set(['carrier', 'tank', 'helicopter', 'plane', 'ufo']);
const FACTION_NPCS = new Set(['officer', 'military']);
const PLAYER_RADIUS = 6;
const minLandZ = 3;
const maxEffects = 94;
const maxProjectiles = 24;
const maxNotices = 4;
const maxSkidMarks = 2400;
const savedSkidMarks = 320;
const cellSize = 192;
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const heading = (a, b) => Math.atan2(b.y - a.y, b.x - a.x);
const finite = n => typeof n === 'number' && Number.isFinite(n);
const inside = (r, x, y) => Boolean(r && x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h);
const point = (x, y) => ({ x, y });
let fallbackNamespaceSequence = 0;

function newRequestNamespace() {
  const crypto = globalThis.crypto;
  if (typeof crypto?.randomUUID === 'function') return crypto.randomUUID();
  if (typeof crypto?.getRandomValues === 'function') {
    return Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
  }
  const clock = globalThis.performance;
  const origin = Math.round((clock?.timeOrigin ?? Date.now()) * 1000).toString(36);
  const tick = Math.round((clock?.now() ?? 0) * 1000).toString(36);
  return `${origin}-${tick}-${(++fallbackNamespaceSequence).toString(36)}`;
}

const breakables = new Map((CITY.breakables??[]).map(item=>[item.id,item]));
const sceneryBodies=[...breakables.values()].map(item=>({x:item.x-item.w/2,y:item.y-item.h/2,
  w:item.w,h:item.h,height:item.height??(item.kind==='building'?39:15),sceneryId:item.id,solid:item.blocks}));
const terrain = [...CITY.buildings, ...(CITY.water ?? []), ...sceneryBodies];
const sceneryStanding = (world,body) => !body.sceneryId || (world.scenery?.[body.sceneryId]?.hp??1)>0;
const waterTerrain = new Set(CITY.water ?? []);
const terrainCells = new Map();
for (const rect of terrain) {
  for (let x = Math.floor(rect.x / cellSize); x <= Math.floor((rect.x + rect.w) / cellSize); x++) {
    for (let y = Math.floor(rect.y / cellSize); y <= Math.floor((rect.y + rect.h) / cellSize); y++) {
      const key = y * 128 + x;
      if (!terrainCells.has(key)) terrainCells.set(key, []);
      terrainCells.get(key).push(rect);
    }
  }
}

function keyFor(index, prefix) {
  return `${prefix}-${index + 1}`;
}

function random(world) {
  world.rng = (Math.imul(1664525, world.rng) + 1013904223) >>> 0;
  return world.rng / 4294967296;
}

function registry(vehicles) {
  return Object.fromEntries(vehicles.map(value => [value.id, value]));
}

function createVehicle(spec, id) {
  const profile = VEHICLES[spec.type];
  if (!profile) throw new Error(`未知载具 ${spec.type}`);
  return {
    id, type: spec.type, x: spec.x, y: spec.y, angle: spec.angle ?? 0,
    z: spec.z ?? 0, turretAngle: spec.angle ?? 0, speed: 0, vx: 0, vy: 0,
    hp: profile.maxHp, driver: null, wrecked: false, fireAfter: 0, bumpAfter: 0,
  };
}

function createNpc(spec, id, world) {
  const role = Object.hasOwn(CREW, spec.role) ? spec.role : 'civilian';
  return {
    id, role, name: spec.name ?? `${CREW[role].title} ${world.npcs.length + 1}`,
    x: spec.x, y: spec.y, home: point(spec.x, spec.y), angle: spec.angle ?? random(world) * Math.PI * 2,
    hp: CREW[role].hp, maxHp: CREW[role].hp, state: 'normal', stateUntil: 0, vehicleId: null,
    walkAt: 0, navigateAt: 0, nextStrike: 0, nextImpact: 0, lastReport: 0, goal: null, route: [],
    response: Boolean(spec.response), position: spec.position ?? null, gear: spec.gear ?? '',
    personality: spec.personality,
  };
}

export function createWorld({ seed = 61427, save } = {}) {
  const spawn = CITY.playerSpawn;
  const world = {
    time: 0, rng: Number(seed) >>> 0, serial: 0, round: 0,
    player: {
      x: spawn.x, y: spawn.y, z: 0, angle: 0, hp: 100, maxHp: 100,
      weapon: 'fists', ammo: Object.fromEntries(AMMO_WEAPONS.map(id => [id, 0])),
      reserve: Object.fromEntries(AMMO_WEAPONS.map(id => [id, 0])),
      inventory: Object.fromEntries(AMMO_WEAPONS.map(id => [id, false])),
      cash: 0, armoryCredit: STARTING_ARMORY_CREDIT, vehicleId: null,
      attackAt: 0, firedAt: -Infinity, triggerHeld: false, burst: 0, reload: null, hitAt: -1, walking: false,
    },
    vehicles: CITY.vehicleSpawns.map((spec, i) => createVehicle(spec, spec.id ?? keyFor(i, 'car'))),
    npcs: [], effects: [], projectiles: [], skidMarks: [], notices: [], marker: null, gates: {}, recent: [],
    wanted: { level: 0, heat: 0, phase: 'patrol', searchSector: null, lastContact: 0, lastKnown: point(spawn.x, spawn.y), decayAt: 0, changedAt: 0 },
    mission: { status: 'idle' }, progress: { completed: [], caches: [], bestTime: null },
    requests: { namespace: newRequestNamespace(), npc: null, dispatch: null, nextDispatch: 0, lastDispatch: '', revision: 0 },
    nextResponse: 0, nextCheck: 0, recoverAt: 0, saveRevision: 0, inFort: false,
    nextSceneryCheck:0,conversation:null,
    director:{events:[],spoken:new Map(),tours:new Map(),lastAt:null,lastPoint:null,nextTour:0,
      alertLevel:0,reportedDistrict:null,reportedWanted:null,reportedMission:null},
    scene: CITY, roadById: registry(CITY.roadNodes),
  };
  for (const [i, spec] of CITY.npcSpawns.entries()) {
    const npc = createNpc(spec, spec.id ?? keyFor(i, 'person'), world);
    world.npcs.push(npc);
    if (Number.isInteger(spec.vehicleIndex)) seatNpc(world, npc, world.vehicles[spec.vehicleIndex]);
    if (spec.vehicleId) seatNpc(world, npc, world.vehicles.find(v => v.id === spec.vehicleId));
  }
  restoreDistrictSystems(world,save,CITY);
  addTraffic(world);
  restoreSave(world, save);
  world.director.lastPoint=point(world.player.x,world.player.y);
  return world;
}

function seatNpc(world, npc, vehicle) {
  if (!vehicle || vehicle.driver || vehicle.wrecked) return;
  vehicle.driver = npc.id;
  npc.vehicleId = vehicle.id;
  npc.x = vehicle.x;
  npc.y = vehicle.y;
}

function addTraffic(world) {
  const types = ['sedan', 'van', 'sedan', 'bike', 'van', 'sedan', 'sedan'];
  const nodes = CITY.roadNodes.filter(n => !inside(CITY.militaryZone, n.x, n.y));
  const specs = CITY.trafficSpawns ?? nodes.filter((_, i) => i > 2 && i % 6 === 3).slice(0, types.length)
    .map((n, i) => ({ type: types[i], x: n.x + 20, y: n.y, angle: i % 2 ? Math.PI : 0 }));
  for (const [i, spec] of specs.entries()) {
    if (blocked(world, spec.x, spec.y, 0, hitRadius(spec.type)) || world.vehicles.some(v => distance(v, spec) < 45)) continue;
    const v = createVehicle(spec, keyFor(i, 'traffic'));
    const npc = createNpc({ ...spec, role: 'civilian' }, keyFor(i, 'driver'), world);
    world.npcs.push(npc);
    world.vehicles.push(v);
    seatNpc(world, npc, v);
  }
}

function restoreSave(world, save) {
  if (!save || save.version !== 1) return;
  const p = world.player;
  const ids = new Set(MISSIONS.map(m => m.id));
  const caches = new Set((CITY.landmarks ?? []).filter(m => m.kind === 'cache' || m.id.startsWith('cache')).map(m => m.id));
  const select = (arr, valid) => Array.isArray(arr) ? [...new Set(arr.filter(id => valid.has(id)))] : [];
  world.progress.completed = select(save.completed, ids);
  world.progress.caches = select(save.caches, caches);
  world.progress.bestTime = finite(save.bestTime) && save.bestTime > 0 ? clamp(save.bestTime, 0, 150) : null;
  p.cash = Number.isSafeInteger(save.cash) ? clamp(save.cash, 0, 999999) : 0;
  if (Number.isSafeInteger(save.armoryCredit)) p.armoryCredit = clamp(save.armoryCredit, 0, STARTING_ARMORY_CREDIT);
  for (const id of AMMO_WEAPONS) {
    p.inventory[id] = save.inventory?.[id] === true;
    p.ammo[id] = p.inventory[id] && Number.isSafeInteger(save.ammo?.[id]) ? clamp(save.ammo[id], 0, ARMORY[id].clip) : 0;
    p.reserve[id] = p.inventory[id] && Number.isSafeInteger(save.reserve?.[id]) ? clamp(save.reserve[id], 0, ARMORY[id].stock) : 0;
  }
  p.weapon = Object.hasOwn(ARMORY, save.weapon) && p.inventory[save.weapon] ? save.weapon : 'fists';
  const currentMap = save.mapRevision === CITY.mapRevision;
  const position = currentMap ? save.position : mapLegacyPosition(save.position?.x, save.position?.y, save.mapRevision);
  const { x, y } = position ?? {};
  if (finite(x) && finite(y) && !inside(CITY.militaryZone, x, y) && !blocked(world, x, y, 0, PLAYER_RADIUS)) {
    p.x = x;
    p.y = y;
  }
  if ((currentMap || save.mapRevision === 3 || save.mapRevision === 4) && Array.isArray(save.skidMarks)) {
    for (const mark of save.skidMarks.slice(-savedSkidMarks)) {
      if (!Array.isArray(mark) || mark.length !== 6 || !mark.every(finite)) continue;
      const [ax, ay, bx, by, width, strength] = mark;
      if (Math.min(ax, bx, ay, by) < 0 || Math.max(ax, bx) > CITY.width ||
          Math.max(ay, by) > CITY.height || Math.hypot(ax - bx, ay - by) > 40 ||
          width < 1 || width > 12 || strength < 0.1 || strength > 1) continue;
      if (!currentMap && !CITY.roads.some(road => {
        if (road.grade) return false;
        const vx = road.x2 - road.x, vy = road.y2 - road.y, length = vx*vx + vy*vy;
        const room = road.width / 2 - width;
        if (!length || room <= 0) return false;
        const contains = (x, y) => {
          const position = clamp(((x-road.x)*vx + (y-road.y)*vy) / length, 0, 1);
          return Math.hypot(x-road.x-position*vx, y-road.y-position*vy) < room;
        };
        return contains(ax, ay) && contains(bx, by);
      })) continue;
      if (!lineClear(world, {x: ax, y: ay}, {x: bx, y: by}, 0, 1)) continue;
      world.skidMarks.push({ ax, ay, bx, by, width, strength, at: 0 });
    }
  }
}

export function serializeSave(world) {
  const p = world.player;
  const position = !world.wanted.level && !p.vehicleId && !world.inFort ? point(p.x, p.y) : CITY.playerSpawn;
  return {
    version: 1, mapRevision: CITY.mapRevision, position: point(position.x, position.y), cash: p.cash,
    armoryCredit: p.armoryCredit, weapon: p.weapon,
    inventory: { ...p.inventory }, ammo: { ...p.ammo }, reserve: { ...p.reserve },
    completed: [...world.progress.completed], caches: [...world.progress.caches], bestTime: world.progress.bestTime,
    ...saveDistrictSystems(world),
    skidMarks: world.skidMarks.slice(-savedSkidMarks).map(({ ax, ay, bx, by, width, strength }) =>
      [ax, ay, bx, by].map(value => Math.round(value * 2) / 2).concat(width, Math.round(strength * 100) / 100)),
  };
}

function effect(world, kind, x, y, options = {}) {
  const { duration = 0.27, ...rest } = options;
  world.effects.push({ kind, x, y, ttl: duration, duration, ...rest });
  if (world.effects.length > maxEffects) world.effects.shift();
}

function notice(world, text, kind = 'info', duration = 3.8) {
  const id = ++world.serial;
  world.notices.push({ id, text, kind, ttl: duration, duration });
  if (world.notices.length > maxNotices) world.notices.shift();
}

function record(world, message) {
  world.recent.push(message);
  if (world.recent.length > 5) world.recent.shift();
}

export function districtAt(x, y) {
  const candidates = CITY.zones ?? [];
  const region = candidates.find(r => r.id === 'fort' && inside(r, x, y)) ?? candidates.find(r => inside(r, x, y));
  return region?.id ?? 'tidefront';
}

function terrainBetween(left, top, right, bottom) {
  const seen = new Set();
  for (let column = Math.floor(left / cellSize); column <= Math.floor(right / cellSize); column++) {
    for (let row = Math.floor(top / cellSize); row <= Math.floor(bottom / cellSize); row++) {
      for (const shape of terrainCells.get(row * 128 + column) ?? []) seen.add(shape);
    }
  }
  return seen;
}

function blocked(world, x, y, z, radius) {
  if (x < radius || y < radius || x > CITY.width - radius || y > CITY.height - radius) return true;
  for (let column = Math.floor((x - radius) / cellSize); column <= Math.floor((x + radius) / cellSize); column++) {
    for (let row = Math.floor((y - radius) / cellSize); row <= Math.floor((y + radius) / cellSize); row++) {
      const rects = terrainCells.get(row * 128 + column) ?? [];
      if (rects.some(rect => rect.solid!==false && sceneryStanding(world,rect) &&
        z < (rect.height ?? 12) && footprintTouchesCircle(rect, x, y, radius))) return true;
    }
  }
  return (world.activeGates ?? []).some(rect => z < 56 && footprintTouchesCircle(rect, x, y, radius));
}

function moveSolid(world, actor, deltaX, deltaY, radius, z) {
  let collided = false;
  if (!blocked(world, actor.x + deltaX, actor.y + deltaY, z, radius)) {
    actor.x += deltaX;
    actor.y += deltaY;
  } else {
    if (!blocked(world, actor.x + deltaX, actor.y, z, radius)) actor.x += deltaX;
    if (!blocked(world, actor.x, actor.y + deltaY, z, radius)) actor.y += deltaY;
    collided = true;
  }
  return collided;
}

function lineClear(world, a, b, height = 4, radius = 3) {
  const checks = Math.ceil(distance(a, b) / 10);
  for (let j = 1; j < checks; j++) {
    const i = j / checks;
    if (blocked(world, a.x + (b.x - a.x) * i, a.y + (b.y - a.y) * i, height, radius)) return false;
  }
  return true;
}

const roadCells = new Map();
for (const node of CITY.roadNodes) {
  const key = Math.floor(node.y / cellSize) * 128 + Math.floor(node.x / cellSize);
  const cell = roadCells.get(key) ?? [];
  cell.push(node);
  roadCells.set(key, cell);
}

const zone = CITY.militaryZone;
const publicBuffer = 16;
const reservedRoadArea = {
  x: zone.x - publicBuffer, y: zone.y - publicBuffer,
  w: zone.w + publicBuffer * 2, h: zone.h + publicBuffer * 2,
};
const lx = reservedRoadArea.x, rx = lx + reservedRoadArea.w;
const ty = reservedRoadArea.y, by = ty + reservedRoadArea.h;
const reservedOutline = [[[lx,ty],[rx,ty],[rx,by],[lx,by]]];
const publicNode = ({x,y}) => !inside(reservedRoadArea,x,y);

function publicSegment(a,b) {
  const length = distance(a,b);
  return publicNode(a) && publicNode(b) && (!length ||
    rayFootprint(a,(b.x-a.x)/length,(b.y-a.y)/length,reservedOutline) > length);
}

function closestNode(world, target, publicOnly = false) {
  let best;
  let bestDist = Infinity;
  let visible;
  let visibleDist = Infinity;
  const x = Math.floor(target.x / cellSize), y = Math.floor(target.y / cellSize);
  const close = [];
  for (let column = x - 1; column <= x + 1; column++) {
    for (let row = y - 1; row <= y + 1; row++) close.push(...(roadCells.get(row * 128 + column) ?? []));
  }
  for (const node of close.length ? close : CITY.roadNodes) {
    if (publicOnly && !publicSegment(target,node)) continue;
    const value = distance(node, target);
    if (value >= Math.max(bestDist, visibleDist) || blocked(world, node.x, node.y, 0, 5)) continue;
    if (value < bestDist) {
      best = node;
      bestDist = value;
    }
    if (value < visibleDist && lineClear(world, target, node, 3, 5)) {
      visible = node;
      visibleDist = value;
    }
  }
  return visible ?? best;
}

const graphNodes = registry(CITY.roadNodes);
const noGates = { activeGates: [] };
const roadPair = (a, b) => a < b ? a + '|' + b : b + '|' + a;
const graphRoads = new Map(CITY.roads.map(road => [roadPair(road.from, road.to), road]));
const staticLinks = Object.fromEntries(CITY.roadNodes.map(node => [node.id, (node.links ?? []).flatMap(id => {
  const end = graphNodes[id];
  const road = graphRoads.get(roadPair(node.id, id));
  if (!end || !road || !lineClear(noGates, node, end, 2, road.surveyed ? 2.3 : 8)) return [];
  if ((road.oneway === 'F' && node.id !== road.from) || (road.oneway === 'T' && node.id !== road.to)) return [];
  return [{ end, length: distance(node, end), surveyed: road.surveyed, public:publicSegment(node,end) }];
})]));

function routeBetween(world, start, goal, publicOnly) {
  const origin = closestNode(world, start, publicOnly);
  const destination = closestNode(world, goal, publicOnly);
  if (!origin || !destination) return [publicOnly ? point(start.x,start.y) : goal];
  const scores = new Map([[origin.id, 0]]);
  const previous = new Map();
  const pending = [origin];
  while (pending.length) {
    pending.sort((a, b) => scores.get(b.id) + distance(b, destination) - scores.get(a.id) - distance(a, destination));
    const node = pending.pop();
    if (node.id === destination.id) break;
    for (const { end, length, surveyed, public:publicLink } of staticLinks[node.id]) {
      if (publicOnly && !publicLink) continue;
      if (world.activeGates?.length && !lineClear(world, node, end, 2, surveyed ? 2.3 : 8)) continue;
      const score = scores.get(node.id) + length;
      if (score >= (scores.get(end.id) ?? Infinity)) continue;
      scores.set(end.id, score);
      previous.set(end.id, node.id);
      if (!pending.includes(end)) pending.push(end);
    }
  }
  if (!scores.has(destination.id)) return publicOnly ? [origin] : [origin,goal];
  const route = [goal];
  for (let id = destination.id; id; id = previous.get(id)) route.unshift(world.roadById[id]);
  if (distance(start, route[0]) < 12) route.shift();
  return route;
}

function directionThrough(world, npc, goal, dt, vehicle) {
  const actor = vehicle ?? npc;
  const radius = vehicle ? hitRadius(vehicle.type) : 7;
  const followsStreet = vehicle && !isAircraft(vehicle.type);
  const publicOnly = followsStreet && npc.role === 'civilian';
  if ((!followsStreet && distance(actor, goal) < 384 || (actor.z ?? 0) > 62) &&
      lineClear(world, actor, goal, actor.z ?? 4, radius)) return goal;
  const waypoint = npc.route[0];
  const refresh = world.time >= npc.navigateAt;
  const goalMoved = !npc.routeGoal || distance(npc.routeGoal, goal) > 112;
  const routeBlocked = refresh && waypoint && !lineClear(world, actor, waypoint, actor.z ?? 4, radius);
  const stalled = refresh && npc.routeOrigin && distance(actor, npc.routeOrigin) < (followsStreet ? 3 : 19);
  if (!waypoint || refresh && (goalMoved || routeBlocked || stalled)) {
    npc.route = routeBetween(world, actor, goal, publicOnly);
    npc.routeGoal = point(goal.x, goal.y);
    npc.routeOrigin = point(actor.x, actor.y);
    npc.navigateAt = world.time + 0.84 + dt + (npc.id.length % 7) * 0.12;
  } else if (refresh) {
    npc.routeOrigin = point(actor.x, actor.y);
    npc.navigateAt = world.time + 0.92;
  }
  if (npc.route.length > 1 && distance(actor, npc.route[0]) < (followsStreet ? 7 : vehicle ? 39 : 20) &&
      (!publicOnly || publicSegment(actor,npc.route[1])) &&
      lineClear(world, actor, npc.route[1], actor.z ?? 4, radius)) npc.route.shift();
  if (publicOnly && !publicSegment(actor,npc.route[0] ?? goal)) return actor;
  return npc.route[0] ?? goal;
}

function severity(heat) {
  for (let level = HEAT_MIN.length - 1; level > 0; level--) if (heat >= HEAT_MIN[level]) return level;
  return 0;
}

function refreshWanted(world) {
  const state = world.wanted;
  const next = severity(state.heat);
  if (next === state.level) return;
  state.level = next;
  state.changedAt = world.time;
  state.decayAt = world.time + 8 + next;
  world.requests.revision++;
  if (next === 6) {
    world.requests.dispatch = null;
    world.requests.nextDispatch = world.time;
  }
  if (!next) {
    state.phase = 'patrol';
    state.searchSector = null;
    notice(world, '通缉解除', 'success');
  } else {
    state.phase = next === 1 ? 'investigate' : 'chase';
    notice(world, `通缉升至 ${next} 星`, 'warning');
  }
}

function offense(world, amount, description) {
  const state = world.wanted;
  state.heat = clamp(state.heat + amount, 0, HEAT_MAX);
  state.lastContact = world.time;
  state.lastKnown = point(world.player.x, world.player.y);
  state.decayAt = world.time + 8 + severity(state.heat);
  record(world, description);
  refreshWanted(world);
}

function updateFort(world) {
  const fort = inside(CITY.militaryZone, world.player.x, world.player.y);
  if (fort && !world.inFort) {
    world.inFort = true;
    world.requests.revision++;
    world.requests.nextDispatch = world.time;
    offense(world, HEAT_MAX, '闯入潮闸要塞');
    notice(world, '进入禁区 · 六星封锁', 'warning', 4.8);
    world.nextResponse = world.time;
  } else if (!fort && world.inFort) {
    world.inFort = false;
    world.requests.revision++;
    notice(world, '已离开禁区 · 仍在搜捕范围', 'info');
  }
  if (world.inFort) world.wanted.heat = HEAT_MAX;
}

function activeOfficers(world) {
  return world.npcs.filter(n => n.hp > 0 && FACTION_NPCS.has(n.role));
}

function updateWanted(world) {
  const state = world.wanted;
  if (!state.level) return;
  const p = world.player;
  if (world.time < world.nextCheck) return;
  world.nextCheck = world.time + 0.21;
  const contact = activeOfficers(world).some(npc => {
    const v = vehicleFor(world, npc);
    const range = v?.z > 8 ? 305 : p.z > 60 ? 145 : 214 + state.level * 14;
    const height = Math.min(v?.z ?? 0, p.z) + 5;
    return distance(npc, p) <= range && lineClear(world, npc, p, height);
  });
  if (contact || world.inFort) {
    state.lastContact = world.time;
    state.lastKnown = point(p.x, p.y);
    state.decayAt = world.time + 8 + state.level;
    const phase = state.level === 1 ? 'investigate' : 'chase';
    if (state.phase !== phase) world.requests.revision++;
    state.phase = phase;
    return;
  }
  if (world.time - state.lastContact > 3.2 && state.phase !== 'search') {
    state.phase = 'search';
    state.searchSector = districtAt(state.lastKnown.x, state.lastKnown.y);
    world.requests.revision++;
    notice(world, '进入搜查阶段 · 躲开地图高亮区域', 'info');
  }
  if (world.time >= state.decayAt) {
    state.heat = HEAT_MIN[state.level] - 1;
    const level = severity(state.heat);
    state.level = level;
    state.changedAt = world.time;
    state.decayAt = world.time + 5 + state.level;
    world.requests.revision++;
    if (state.level > 0) notice(world, `搜捕减弱 · ${state.level} 星`, 'success', 2.8);
    else {
      state.phase = 'patrol';
      state.searchSector = null;
      notice(world, '通缉解除', 'success');
    }
  }
}

export function vehicleFor(world, actor = world.player) {
  return world.vehicles.find(v => v.id === actor.vehicleId);
}

function responsePoint(world, aircraft) {
  const player = world.player;
  if (aircraft) {
    const candidate = (CITY.responseSpawns ?? []).find(s => s.kind === 'air') ?? CITY.runway;
    if (candidate) return point(candidate.x + (candidate.w ?? 0) / 2, candidate.y + (candidate.h ?? 0) / 2);
  }
  const allowed = (CITY.responseSpawns ?? []).filter(p => p.kind !== 'air');
  const nodes = allowed.length ? allowed : CITY.roadNodes;
  const eligible = nodes.filter(n => distance(n, player) > 250 && distance(n, player) < 970 &&
    !blocked(world, n.x, n.y, 0, 26) && !world.vehicles.some(v => distance(v, n) < 52))
    .sort((a, b) => distance(a, player) - distance(b, player));
  if (eligible.length) return eligible[Math.floor(random(world) * Math.min(3, eligible.length))];
  return nodes.filter(n => !blocked(world, n.x, n.y, 0, 26) && !world.vehicles.some(v => distance(v, n) < 52))
    .sort((a, b) => distance(a, player) - distance(b, player))[0];
}

function spawnResponse(world, type) {
  const level = world.wanted.level;
  const response = world.npcs.filter(n => n.response && n.hp > 0);
  if (!level) return false;
  const airborne = response.some(n => vehicleFor(world, n)?.type === 'helicopter');
  if (type === 'helicopter' ? airborne : response.length - Number(airborne) >= RESERVE_LIMIT[level]) return false;
  const spawn = responsePoint(world, type === 'helicopter');
  if (!spawn) return false;
  const role = level === 6 && type !== 'cruiser' ? 'military' : 'officer';
  const id = ++world.serial;
  const npc = createNpc({ ...spawn, role, response: true, name: role === 'military' ? '要塞增援' : '增援巡警' }, `response-${id}`, world);
  world.npcs.push(npc);
  if (type !== 'foot') {
    const v = createVehicle({ type, ...spawn, angle: heading(spawn, world.player), z: type === 'helicopter' ? 92 : 0 }, `response-car-${id}`);
    world.vehicles.push(v);
    seatNpc(world, npc, v);
  }
  effect(world, 'spawn', spawn.x, spawn.y, { z: type === 'helicopter' ? 92 : 0, duration: 0.88 });
  return true;
}

function updateResponse(world) {
  if (!world.wanted.level || world.time < world.nextResponse) return;
  const level = world.wanted.level;
  const playerVehicle = vehicleFor(world);
  let type = level < 2 ? 'foot' : level >= 6 ? 'carrier' : level >= 5 ? 'suv' : 'cruiser';
  const airNeeded = isAircraft(playerVehicle?.type) && playerVehicle.z > 13 && level >= 3;
  if (airNeeded && !world.vehicles.some(v => v.type === 'helicopter' && v.driver?.startsWith('response-'))) type = 'helicopter';
  if (spawnResponse(world, type)) {
    if (type === 'helicopter') notice(world, '空中响应已启动', 'warning');
    else if (level >= 3) notice(world, '增援已进入街区', 'warning', 2.2);
  }
  world.nextResponse = world.time + (level >= 5 ? 3.7 : 5.3);
}

function retireResponses(world) {
  if (world.time < (world.retireAt ?? 0)) return;
  world.retireAt = world.time + 4;
  const removed = new Set();
  world.npcs = world.npcs.filter(n => {
    if (!n.response || distance(n, world.player) < 720 || (n.hp > 0 && world.wanted.level)) return true;
    if (n.vehicleId) removed.add(n.vehicleId);
    return false;
  });
  world.vehicles = world.vehicles.filter(v => !removed.has(v.id) &&
    !(v.id.startsWith('response-car-') && v.driver === null && distance(v, world.player) >= 720));
}

function recover(world, cause = '你已撤回车库。') {
  const p = world.player;
  const v = vehicleFor(world);
  if (v?.driver === 'player') v.driver = null;
  p.vehicleId = null;
  p.x = CITY.playerSpawn.x;
  p.y = CITY.playerSpawn.y;
  p.z = 0;
  p.angle = 0;
  p.hp = p.maxHp;
  p.shield=POWER_GEAR[p.suit]?.shield??0;
  endConversation(world);
  p.cash = Math.max(0, p.cash - Math.min(40, Math.ceil(p.cash * 0.15)));
  p.reload = null;
  p.burst = 0;
  p.triggerHeld = false;
  world.recoverAt = 0;
  world.inFort = false;
  world.round++;
  world.gates = {};
  world.marker = null;
  world.projectiles.length = 0;
  world.requests.npc = null;
  world.requests.dispatch = null;
  world.requests.director = null;
  world.requests.revision++;
  world.director.events.length=0;
  world.director.lastPoint=point(p.x,p.y);
  world.director.alertLevel=0;
  world.wanted.heat = 0;
  world.wanted.level = 0;
  world.wanted.phase = 'patrol';
  world.wanted.searchSector = null;
  if (world.mission.status === 'active') failMission(world, '本次行动中止。');
  notice(world, cause, 'warning', 4.4);
  world.saveRevision++;
}

function hurtPlayer(world, damage, cause) {
  const p = world.player;
  if (world.recoverAt || world.time < p.hitAt + 0.36) return;
  const suit=POWER_GEAR[p.suit];
  if (suit) {
    damage*=suit.resist;
    const absorbed=Math.min(p.shield,damage);
    p.shield-=absorbed;
    damage-=absorbed;
    if(absorbed>0)effect(world,'shield',p.x,p.y,{radius:28,color:suit.color,duration:.46});
  }
  p.hp = Math.max(0, p.hp - damage);
  if(world.conversation)endConversation(world);
  p.hitAt = world.time;
  effect(world, 'hit', p.x, p.y, { z: p.z, duration: 0.28 });
  if (!p.hp) {
    world.recoverAt = world.time + 0.72;
    world.recoverCause = cause;
  }
}

function ejectPosition(world, v) {
  const radius = hitRadius(v.type) + PLAYER_RADIUS + 8;
  for (const angle of [v.angle + Math.PI / 2, v.angle - Math.PI / 2, v.angle + Math.PI, v.angle]) {
    const x = v.x + Math.cos(angle) * radius;
    const y = v.y + Math.sin(angle) * radius;
    if (!blocked(world, x, y, 0, PLAYER_RADIUS) && !world.vehicles.some(other => other.id !== v.id && other.z < 7 && distance(other, { x, y }) < hitRadius(other.type) + PLAYER_RADIUS)) return point(x, y);
  }
  return null;
}

function wreckVehicle(world, v) {
  if (v.wrecked) return;
  v.wrecked = true;
  const air = v.z > 4;
  v.hp = 0;
  v.speed = 0;
  v.vx = 0;
  v.vy = 0;
  v.z = 0;
  effect(world, 'collision', v.x, v.y, { duration: 0.88 });
  if (v.driver === 'player') {
    const position = ejectPosition(world, v);
    if (!air && position) Object.assign(world.player, position, { vehicleId: null, z: 0 });
    else {
      world.recoverAt = world.time + 0.8;
      world.recoverCause = '载具已毁 · 恢复至车库。';
    }
    hurtPlayer(world, 28, '载具已毁 · 恢复至车库。');
    notice(world, '载具已损毁', 'warning');
  } else if (v.driver) {
    const npc = world.npcs.find(n => n.id === v.driver);
    if (npc) {
      const position = ejectPosition(world, v) ?? point(v.x, v.y);
      Object.assign(npc, position, { vehicleId: null });
      hitNpc(world, npc, air ? npc.hp : 44, v, false);
    }
  }
  v.driver = null;
}

function hitVehicle(world, v, damage, playerCaused) {
  if (v.wrecked) return;
  v.hp = Math.max(0, v.hp - damage);
  effect(world, 'hit', v.x, v.y, { z: v.z, duration: 0.16 });
  if (!v.hp) wreckVehicle(world, v);
  if (playerCaused && v.driver !== 'player') record(world, '载具受到撞击');
}

function hitNpc(world, npc, damage, source, playerCaused, heat = 0) {
  if (npc.hp <= 0) return;
  npc.hp = Math.max(0, npc.hp - damage);
  npc.hitAngle = heading(source, npc);
  npc.state = npc.hp ? 'staggered' : 'incapacitated';
  npc.stateUntil = npc.hp ? world.time + 0.37 : Infinity;
  npc.alertUntil = world.time + 8;
  if (!npc.vehicleId && npc.hp) moveSolid(world, npc, Math.cos(npc.hitAngle) * 11, Math.sin(npc.hitAngle) * 11, PLAYER_RADIUS, 0);
  if (npc.vehicleId && !npc.hp) {
    const vehicle = vehicleFor(world, npc);
    if (vehicle) {
      vehicle.driver = null;
      vehicle.speed = 0;
      vehicle.vx = 0;
      vehicle.vy = 0;
      Object.assign(npc, ejectPosition(world, vehicle) ?? point(vehicle.x, vehicle.y));
    }
    npc.vehicleId = null;
  }
  if (!npc.hp && npc.role === 'contact' && world.mission.id === 'market-run' && world.mission.status === 'active' && world.mission.stage === 0) {
    failMission(world, '线人暂时无法行动。');
  }
  effect(world, 'hit', npc.x, npc.y, { duration: 0.3, angle: npc.hitAngle, z: vehicleFor(world, npc)?.z ?? 0 });
  if (playerCaused) offense(world, heat + (!npc.hp ? 3 : 0), npc.hp ? `${CREW[npc.role].title}遭到袭击` : `${CREW[npc.role].title}失去行动能力`);
}

function rayCircle(origin, dx, dy, x, y, radius) {
  const ox = x - origin.x;
  const oy = y - origin.y;
  const projection = ox * dx + oy * dy;
  const d2 = ox * ox + oy * oy - projection * projection;
  if (projection < 0 || d2 >= radius * radius) return Infinity;
  return Math.max(0, projection - Math.sqrt(radius * radius - d2));
}

function rayRect(origin, dx, dy, rect) {
  const axis = (value, direction, min, max) => {
    if (Math.abs(direction) < 0.00001) return value >= min && value <= max ? [-Infinity, Infinity] : [Infinity, -Infinity];
    const a = (min - value) / direction;
    const b = (max - value) / direction;
    return [Math.min(a, b), Math.max(a, b)];
  };
  const x = axis(origin.x, dx, rect.x, rect.x + rect.w);
  const y = axis(origin.y, dy, rect.y, rect.y + rect.h);
  const near = Math.max(x[0], y[0], 0);
  return near <= Math.min(x[1], y[1]) ? near : Infinity;
}

function observeShot(world, source) {
  let observed = false;
  for (const npc of world.npcs) {
    if (npc.hp <= 0 || distance(npc, source) > 390 || !lineClear(world, npc, source)) continue;
    npc.alertUntil = Math.max(npc.alertUntil ?? 0, world.time + 6.2);
    npc.fleeOrigin = point(source.x, source.y);
    observed = true;
  }
  if (observed && world.time >= (world.nextShotHeat ?? 0)) {
    offense(world, 2, '目击开火');
    world.nextShotHeat = world.time + 1.2;
  }
}

function traceRay(world, origin, angle, range) {
  const dx = Math.cos(angle);
  const dy = Math.sin(angle);
  const z = origin.z ?? 0;
  let maximum = range;
  let target = null;
  let vehicle = null;
  let scenery = null;
  let creature = null;
  const endX = origin.x + dx * range, endY = origin.y + dy * range;
  const bounds = [Math.min(origin.x, endX), Math.min(origin.y, endY), Math.max(origin.x, endX), Math.max(origin.y, endY)];
  for (const rect of [...terrainBetween(...bounds), ...(world.activeGates ?? [])]) {
    if (rect.x > Math.max(origin.x, endX) || rect.x + rect.w < Math.min(origin.x, endX) ||
        rect.y > Math.max(origin.y, endY) || rect.y + rect.h < Math.min(origin.y, endY)) continue;
    if (z < (rect.height ?? 48) && !waterTerrain.has(rect) && sceneryStanding(world,rect)) {
      const distance = rect.rings ? rayFootprint(origin, dx, dy, rect.rings) : rayRect(origin, dx, dy, rect);
      if(distance<maximum){maximum=distance;scenery=breakables.get(rect.sceneryId)??null;}
    }
  }
  for (const npc of world.npcs) {
    if (npc.hp <= 0 || Math.abs((vehicleFor(world, npc)?.z ?? 0) - z) > 12) continue;
    const v = vehicleFor(world, npc);
    const d = rayCircle(origin, dx, dy, npc.x, npc.y, v ? Math.max(10, hitRadius(v.type)) : PLAYER_RADIUS + 2);
    if (d < maximum) {
      target = npc;
      vehicle = null;
      maximum = d;
    }
  }
  for (const v of world.vehicles) {
    if (v === origin || v.driver === 'player' || Math.abs(v.z - z) > 15) continue;
    const d = rayCircle(origin, dx, dy, v.x, v.y, hitRadius(v.type));
    if (d < maximum - 0.01) {
      target = null;
      vehicle = v;
      maximum = d;
    }
  }
  if (z<17) for(const foe of world.creatures) {
    if (foe.hp<=0) continue;
    const d=rayCircle(origin,dx,dy,foe.x,foe.y,foe.radius);
    if (d<maximum) {
      creature=foe;target=null;vehicle=null;maximum=d;
    }
  }
  if (target||vehicle||creature)scenery=null;
  return { x: origin.x + dx * maximum, y: origin.y + dy * maximum,
    hit: target ?? vehicle ?? creature ?? scenery,target,vehicle,creature,scenery,
    length: maximum, struck: maximum < range - 0.01 };
}

function arcadeFire(world, origin, weapon, angle) {
  const profile = ARMORY[weapon];
  const pellets = profile.pellets ?? 1;
  const hits = new Map();
  const traces = [];
  for (let i = 0; i < pellets; i++) {
    const offset = pellets > 1 ? (i / (pellets - 1) - 0.5) * profile.spread :
      (random(world) - 0.5) * profile.spread;
    const ray = traceRay(world, origin, angle + offset, profile.range);
    traces.push({ x: ray.x, y: ray.y, struck: ray.struck });
    if (!ray.hit) continue;
    const damage = profile.damage * (pellets > 1 ? 1 - ray.length / profile.range * 0.38 : 1);
    const entry = hits.get(ray.hit);
    hits.set(ray.hit, { ...ray, damage: (entry?.damage ?? 0) + damage });
  }
  const center = traces[Math.floor(traces.length / 2)];
  effect(world, 'shot', origin.x, origin.y, {
    weapon, angle, traces, x2: center.x, y2: center.y, strength: profile.recoil, z: origin.z, duration: profile.pulse,
  });
  for (const hit of hits.values()) {
    if (hit.target) {
      const ride = vehicleFor(world, hit.target);
      hitNpc(world, hit.target, hit.damage, origin, true);
      if (ride && !ride.wrecked) hitVehicle(world, ride, hit.damage * 0.32, true);
    } else if (hit.vehicle) hitVehicle(world, hit.vehicle, hit.damage, true);
    else if (hit.creature) damageCreature(world,hit.creature,hit.damage,effect);
    else if (hit.scenery) damageScenery(world,hit.scenery,hit.damage,effect);
  }
  observeShot(world, origin);
}

function detonate(world, center, weapon, radius, power, excludedVehicle) {
  const z = center.z ?? 0;
  const strength = weapon === 'grenade' ? 0.78 : weapon === 'turret' ? 0.99 : 1.12;
  effect(world, 'blast', center.x, center.y, {
    weapon, z, radius, strength, seed: ++world.serial, duration: weapon === 'grenade' ? 1.45 : 1.85,
  });
  const weight = actor => {
    const range = Math.hypot(actor.x - center.x, actor.y - center.y, ((actor.z ?? 0) - z) * 1.5);
    if (range >= radius || !lineClear(world, center, actor, Math.max(4,z), 1)) return 0;
    return 1 - range / radius * 0.78;
  };
  if(z<28)for (const item of breakables.values()) {
    const d=distance(item,center), rim=Math.max(item.w,item.h)/2;
    if(d>radius+rim || (world.scenery[item.id]?.hp??1)<=0)continue;
    const end=point(item.x+(center.x-item.x)*Math.min(1,(rim+5)/Math.max(1,d)),
      item.y+(center.y-item.y)*Math.min(1,(rim+5)/Math.max(1,d)));
    if(d<=rim+6||lineClear(world,center,end,Math.max(4,z),1))
      damageScenery(world,item,power*Math.max(.29,1-d/(radius+rim)),effect);
  }
  for(const creature of world.creatures) {
    const fraction=weight(creature);
    if(fraction)damageCreature(world,creature,power*fraction,effect);
  }
  for (const npc of world.npcs) {
    if (npc.hp <= 0 || distance(npc, center) > radius * 1.75) continue;
    const ride = vehicleFor(world, npc);
    npc.alertUntil = Math.max(npc.alertUntil ?? 0, world.time + 8.8);
    npc.fleeOrigin = point(center.x, center.y);
    const fraction = weight({ x: npc.x, y: npc.y, z: ride?.z ?? 0 });
    if (fraction > 0) hitNpc(world, npc, power * fraction * (ride ? 0.48 : 1), center, true);
  }
  for (const v of world.vehicles) {
    if (v === excludedVehicle || v.wrecked) continue;
    const fraction = weight(v);
    if (!fraction) continue;
    hitVehicle(world, v, power * fraction * (v.type === 'tank' || v.type === 'carrier' ? 0.52 : 0.88), true);
    if (v.driver && !v.wrecked) {
      const angle = heading(center, v);
      v.vx += Math.cos(angle) * fraction * 74;
      v.vy += Math.sin(angle) * fraction * 74;
    }
  }
  if (!world.player.vehicleId) {
    const self = weight(world.player);
    if (self > 0) hurtPlayer(world, Math.ceil(power * self * 0.36), '爆炸波及 · 恢复至车库。');
  }
  offense(world, weapon === 'grenade' ? 3 : 5, '城区爆炸');
}

function launchProjectile(world, player, weapon, input) {
  const profile = ARMORY[weapon];
  const grenade = profile.mode === 'throw';
  const angle = player.angle;
  const aimDistance = finite(input.aimX) && finite(input.aimY) ?
    Math.hypot(input.aimX - player.x, input.aimY - player.y) : profile.range * 0.63;
  const travel = grenade ? clamp(aimDistance, 64, profile.range) : profile.range;
  const speed = grenade ? 245 : 465;
  const x = player.x + Math.cos(angle) * 16;
  const y = player.y + Math.sin(angle) * 16;
  if (world.projectiles.length >= maxProjectiles) return;
  world.projectiles.push({ weapon, x, y, z: grenade ? 11 : 8, angle, vx: Math.cos(angle) * speed,
    vy: Math.sin(angle) * speed, age: 0, flight: travel / speed, tail: [], nextTail: 0, landed: false });
  effect(world, 'launch', x, y, { weapon, angle, strength: profile.recoil, duration: profile.pulse });
  if (!grenade) observeShot(world, player);
}

function updateProjectiles(world, dt) {
  const remaining = [];
  for (const shot of world.projectiles) {
    shot.age += dt;
    const profile = ARMORY[shot.weapon];
    if (profile.mode === 'throw') {
      const progress = clamp(shot.age / shot.flight, 0, 1);
      if (!shot.landed) {
        shot.z = 6 + Math.sin(Math.PI * progress) * 48;
        const x = shot.x + shot.vx * dt, y = shot.y + shot.vy * dt;
        if (progress >= 1 || blocked(world, x, y, shot.z, 2)) {
          shot.landed = true;
          shot.z = 3;
          shot.fuse = shot.age + 0.43;
        } else Object.assign(shot, { x, y });
      }
      if (shot.landed && shot.age >= shot.fuse) {
        detonate(world, shot, shot.weapon, profile.blastSize, profile.damage);
        continue;
      }
    } else {
      const range = Math.hypot(shot.vx, shot.vy) * dt;
      const ray = traceRay(world, shot, shot.angle, range);
      if (ray.struck || blocked(world, ray.x, ray.y, shot.z, 2) || shot.age >= shot.flight) {
        detonate(world, { x: ray.struck && !ray.hit ? shot.x : ray.x, y: ray.struck && !ray.hit ? shot.y : ray.y, z: shot.z },
          shot.weapon, profile.blastSize, profile.damage);
        continue;
      }
      Object.assign(shot, { x: ray.x, y: ray.y });
    }
    if (shot.age >= shot.nextTail) {
      shot.tail.push({ x: shot.x, y: shot.y, z: shot.z });
      if (shot.tail.length > 9) shot.tail.shift();
      shot.nextTail = shot.age + 0.036;
    }
    remaining.push(shot);
  }
  world.projectiles = remaining;
}

function punch(world, angle) {
  const p = world.player;
  effect(world, 'punch', p.x, p.y, { angle, duration: 0.2 });
  let target;
  let min = ARMORY.fists.range;
  for (const npc of world.npcs) {
    const d = distance(npc, p);
    if (npc.hp > 0 && (vehicleFor(world, npc)?.z ?? 0) < 6 && d < min &&
        Math.abs(modAngle(heading(p, npc) - angle)) <= 0.74 && lineClear(world, p, npc, 4, 2)) {
      min = d;
      target = npc;
    }
  }
  const ray=traceRay(world,p,angle,Math.min(min,ARMORY.fists.range));
  if(ray.creature) damageCreature(world,ray.creature,ARMORY.fists.damage,effect);
  else if(ray.scenery) damageScenery(world,ray.scenery,ARMORY.fists.damage,effect);
  else if (target) hitNpc(world, target, ARMORY.fists.damage, p, true, 1);
}

function reload(world) {
  const p = world.player;
  const profile = ARMORY[p.weapon];
  if (!profile.clip || p.ammo[p.weapon] >= profile.clip || !p.inventory[p.weapon] || p.reload) return;
  p.burst = 0;
  p.reload = { weapon: p.weapon, until: world.time + profile.reload };
  effect(world, 'reload', p.x, p.y, { weapon: p.weapon, duration: 0.24 });
}

function equip(world, id) {
  const p = world.player;
  if (!Object.hasOwn(ARMORY, id) || (id !== 'fists' && !p.inventory[id])) return false;
  if (p.weapon !== id) {
    p.reload = null;
    p.burst = 0;
    p.weapon = id;
  }
  return true;
}

function updateWeapon(world, input) {
  const p = world.player;
  if (input.weapon) equip(world, input.weapon);
  const trigger = Boolean(input.attack);
  const pressed = trigger && !p.triggerHeld;
  p.triggerHeld = trigger;
  if (p.reload && world.time >= p.reload.until) {
    const id = p.reload.weapon;
    p.ammo[id] = ARMORY[id].clip;
    p.reload = null;
  }
  if (input.reload) reload(world);
  const profile = ARMORY[p.weapon];
  const continuous = profile.mode === 'auto' || profile.mode === 'melee';
  if (p.reload || world.time + 1e-9 < p.attackAt || !(pressed || p.burst || (continuous && trigger))) return;
  if (p.weapon === 'fists') {
    p.attackAt = world.time + profile.delay;
    return punch(world, p.angle);
  }
  if (!p.ammo[p.weapon]) {
    p.burst = 0;
    p.attackAt = world.time + 0.3;
    reload(world);
    return;
  }
  if (profile.mode === 'burst' && !p.burst) p.burst = Math.min(3, p.ammo[p.weapon]);
  p.ammo[p.weapon]--;
  if (p.burst) p.burst--;
  p.attackAt = world.time + (p.burst ? profile.burstDelay : profile.delay);
  p.firedAt = world.time;
  p.firedWeapon = p.weapon;
  if (profile.mode === 'throw' || profile.mode === 'rocket') launchProjectile(world, p, p.weapon, input);
  else arcadeFire(world, p, p.weapon, p.angle);
  queueBroadcast(world,'combat','当前街区发生街机交火。');
}

function leaveTireMarks(world, v) {
  const profile = VEHICLES[v.type];
  const intensity = v.skid ?? 0;
  if (profile.lift || profile.kind === 'tank' || intensity < 0.17 || v.z > minLandZ || Math.abs(v.speed) < 52) {
    v.skidAnchor = null;
    return;
  }
  const previous = v.skidAnchor;
  if (previous && distance(previous, v) < 5) return;
  const current = { x: v.x, y: v.y, angle: v.angle };
  v.skidAnchor = current;
  const rear = profile.length * (profile.kind === 'bike' ? 0.33 : 0.28);
  const halfTrack = profile.kind === 'bike' ? 0 : profile.width * 0.34;
  const contact = (p, offset) => point(
    p.x - Math.cos(p.angle) * rear - Math.sin(p.angle) * offset,
    p.y - Math.sin(p.angle) * rear + Math.cos(p.angle) * offset,
  );
  if (previous && distance(previous, current) < 31) {
    for (const offset of halfTrack ? [-halfTrack, halfTrack] : [0]) {
      const a = contact(previous, offset), b = contact(current, offset);
      if (blocked(world, b.x, b.y, 0, 1)) continue;
      world.skidMarks.push({ ax: a.x, ay: a.y, bx: b.x, by: b.y,
        width: profile.kind === 'bike' ? 1 : 1.45, strength: intensity, at: world.time });
    }
    if (world.skidMarks.length > maxSkidMarks) world.skidMarks.splice(0, world.skidMarks.length - maxSkidMarks);
  }
  if (intensity > 0.31 && world.time >= (v.smokeAfter ?? 0)) {
    const side = Math.floor(world.time * 10) % 2 ? -halfTrack : halfTrack;
    const tail = contact(current, side);
    v.smokeAfter = world.time + 0.095;
    effect(world, 'tireSmoke', tail.x, tail.y, { angle: v.angle, strength: intensity, duration: 0.83 });
  }
}

function updateVehiclePhysics(world, v, input, dt) {
  if (v.wrecked) return;
  const previousZ = v.z;
  const currentSpeed = Math.hypot(v.vx, v.vy);
  const controls = !isAircraft(v.type) ? { ...input, streetHandling: true } : input;
  const drive = driveVehicle(v, controls, dt, CITY.runway);
  const radius = hitRadius(v.type);
  if (v.z < previousZ && blocked(world, v.x, v.y, v.z, radius)) {
    v.z = previousZ;
    if (VEHICLES[v.type].kind === 'plane' && world.time >= v.bumpAfter) {
      v.bumpAfter = world.time + 0.28;
      hitVehicle(world, v, 15, v.driver === 'player');
    }
    if (v.driver === 'player' && world.time > (world.landingWarning ?? 0)) {
      notice(world, '下方有障碍，无法降落', 'warning', 1.6);
      world.landingWarning = world.time + 2.5;
    }
  } else if (drive.touchdown) {
    effect(world, 'land', v.x, v.y, { duration: 0.6, angle: v.angle });
    if (drive.hardLanding) {
      if (v.driver === 'player') notice(world, '硬着陆 · 返回跑道可平稳降落', 'warning');
      hitVehicle(world, v, 42 + currentSpeed * 0.22, v.driver === 'player');
      v.speed *= 0.43;
      v.vx *= 0.43;
      v.vy *= 0.43;
    }
  }
  const originX = v.x, originY = v.y;
  const deltaX = v.vx * dt, deltaY = v.vy * dt;
  const collided = moveSolid(world, v, deltaX, deltaY, radius, v.z);
  if (collided && (currentSpeed > 45 || Math.abs(v.speed) > 66)) {
    const hitX = Math.abs(v.x - originX - deltaX) > 0.01;
    const hitY = Math.abs(v.y - originY - deltaY) > 0.01;
    const impact = Math.hypot(hitX ? v.vx : 0, hitY ? v.vy : 0);
    if (impact > 40 && world.time >= v.bumpAfter) {
      v.bumpAfter = world.time + 0.31;
      effect(world, 'collision', v.x + (hitX ? Math.sign(v.vx) * radius : 0),
        v.y + (hitY ? Math.sign(v.vy) * radius : 0),
        { z: v.z, angle: Math.atan2(v.vy, v.vx), strength: clamp(impact / 200, 0.2, 1), duration: 0.46 });
      hitVehicle(world, v, impact * 0.054, v.driver === 'player');
    }
    if (!isAircraft(v.type)) {
      v.vx *= hitX ? -0.16 : 0.77;
      v.vy *= hitY ? -0.16 : 0.77;
      v.speed = Math.sign(v.speed || 1) * Math.hypot(v.vx, v.vy);
    } else {
      v.speed *= 0.47;
      v.vx *= 0.56;
      v.vy *= 0.56;
    }
  }
  if (v.driver !== 'player') {
    if (!world.player.vehicleId && v.z < 7 && currentSpeed > 55 &&
        distance(v, world.player) < radius + PLAYER_RADIUS - 2) {
      hurtPlayer(world, clamp(Math.ceil(currentSpeed * 0.11), 5, 24), '你已受伤 · 恢复至车库。');
      v.speed *= 0.76;
      v.vx *= 0.76;
      v.vy *= 0.76;
    }
    if (Math.abs(v.speed) > 105 || v.skidAnchor) leaveTireMarks(world, v);
    return;
  }
  for (const other of world.vehicles) {
    if (other === v || Math.abs(v.z - other.z) > 11) continue;
    const separation = radius + hitRadius(other.type);
    const d = distance(v, other);
    if (d >= separation) continue;
    const angle = heading(other, v);
    const correction = Math.min(19, separation - d + 0.3);
    moveSolid(world, v, Math.cos(angle) * correction, Math.sin(angle) * correction, radius, v.z);
    const impact = Math.hypot(v.vx - other.vx, v.vy - other.vy);
    if (impact > 58 && world.time >= v.bumpAfter) {
      v.bumpAfter = world.time + 0.4;
      hitVehicle(world, v, impact * 0.045, false);
      hitVehicle(world, other, impact * 0.05, true);
      effect(world, 'collision', (v.x + other.x) / 2, (v.y + other.y) / 2,
        { z: v.z, angle: heading(v, other), strength: clamp(impact / 200, 0.2, 1), duration: 0.38 });
    }
    v.speed *= 0.88;
    v.vx *= 0.88;
    v.vy *= 0.88;
  }
  if (v.z < 7 && currentSpeed > 44) {
    for (const npc of world.npcs) {
      if (npc.vehicleId || npc.hp <= 0 || world.time < npc.nextImpact || distance(v, npc) >= radius + PLAYER_RADIUS - 2) continue;
      npc.nextImpact = world.time + 1.1;
      npc.fleeOrigin = point(v.x, v.y);
      hitNpc(world, npc, clamp(currentSpeed * 0.29, 15, 104), v, true, 2);
      v.speed *= 0.79;
    }
  }
  leaveTireMarks(world, v);
}

function playerStep(world, input, dt) {
  const p = world.player;
  const v = vehicleFor(world);
  const hasAim = finite(input.aimX) && finite(input.aimY);
  if (v) {
    const profile = VEHICLES[v.type];
    const turret = profile.turret;
    if (turret) {
      if (hasAim) v.turretAngle = aimTurn(v.turretAngle, heading(v, { x: input.aimX, y: input.aimY }), turret.slew * dt);
      if ((input.altFire || input.attack) && world.time >= v.fireAfter) {
        v.fireAfter = world.time + turret.interval;
        const ray = traceRay(world, v, v.turretAngle, turret.range);
        effect(world, 'turret', v.x, v.y, {
          weapon: 'turret', angle: v.turretAngle, x2: ray.x, y2: ray.y, z: v.z, strength: turret.strength, duration: 0.37,
        });
        const x = ray.x - Math.cos(v.turretAngle) * (ray.struck && !ray.hit ? 5 : 0);
        const y = ray.y - Math.sin(v.turretAngle) * (ray.struck && !ray.hit ? 5 : 0);
        detonate(world, { x, y, z: v.z }, 'turret', turret.radius, turret.damage, v);
        observeShot(world, v);
      }
    }
    if ((input.altFire || input.power) && profile.ability==='shockwave' && world.time>=v.fireAfter) {
      v.fireAfter=world.time+3.25;
      powerWave(world,v,124,92,'#c0a2ff');
    }
    if (input.power && profile.ability==='siren' && world.time>=v.fireAfter) {
      v.fireAfter=world.time+4;
      v.sirenUntil=world.time+2.9;
      effect(world,'signal',v.x,v.y,{radius:56,duration:.7,color:'#a8cfff'});
      for(const npc of world.npcs)if(npc.role==='civilian'&&distance(npc,v)<145){
        npc.alertUntil=world.time+2.4;npc.fleeOrigin=point(v.x,v.y);
      }
    }
    updateVehiclePhysics(world, v, input, dt);
    if (p.vehicleId) Object.assign(p, { x: v.x, y: v.y, z: v.z, angle: v.angle, walking: false });
    return;
  }
  const dx = finite(input.walkX) ? input.walkX : Number(Boolean(input.right)) - Number(Boolean(input.left));
  const dy = finite(input.walkY) ? input.walkY : Number(Boolean(input.down)) - Number(Boolean(input.up));
  const movement = Math.hypot(dx, dy);
  p.walking = movement > 0;
  p.running = Boolean(input.sprint && movement);
  if (hasAim && Math.hypot(input.aimX - p.x, input.aimY - p.y) > 0.5) p.angle = heading(p, { x: input.aimX, y: input.aimY });
  else if (movement) p.angle = Math.atan2(dy, dx);
  if (movement) {
    const speed = (input.sprint ? 202 : 139)*(POWER_GEAR[p.suit]?.speed??1);
    const before = point(p.x, p.y);
    moveSolid(world, p, dx / movement * speed * dt, dy / movement * speed * dt, PLAYER_RADIUS, 0);
    const carBlocks = world.vehicles.some(v => v.z < 6 && distance(v, p) < PLAYER_RADIUS + hitRadius(v.type) &&
      distance(v, p) < distance(v, before));
    const actorBlocks = world.npcs.some(n => n.hp > 0 && !n.vehicleId && distance(n, p) < PLAYER_RADIUS * 1.55 &&
      distance(n, p) < distance(n, before));
    if (carBlocks || actorBlocks) Object.assign(p, before);
  }
  if(input.power && p.suit && world.time>=p.powerAfter){
    const suit=POWER_GEAR[p.suit];
    p.powerAfter=world.time+(p.suit==='aegis'?4.8:3.2);
    if(p.suit==='comet'){
      for(let i=0;i<9;i++){
        const x=p.x,y=p.y;
        if(moveSolid(world,p,Math.cos(p.angle)*7,Math.sin(p.angle)*7,PLAYER_RADIUS,0))break;
        effect(world,'boost',x,y,{angle:p.angle,color:suit.color,radius:18,duration:.52});
      }
    }else powerWave(world,p,98,70,suit.color);
  }
  if(p.suit && world.time-p.hitAt>3 && p.shield<POWER_GEAR[p.suit].shield)
    p.shield=Math.min(POWER_GEAR[p.suit].shield,p.shield+11*dt);
  updateWeapon(world, input);
}

function powerWave(world,origin,radius,damage,color){
  effect(world,'energy',origin.x,origin.y,{z:origin.z,color,radius,duration:.72,seed:++world.serial});
  for(const actor of world.creatures){
    if(distance(origin,actor)<radius&&lineClear(world,origin,actor))
      damageCreature(world,actor,damage,effect);
  }
  for(const item of breakables.values()){
    if(distance(origin,item)<radius+item.w*.2)damageScenery(world,item,damage*.78,effect);
  }
}

function zonePoint(id) {
  const zone = CITY.zones.find(z => z.id === id);
  const direct = CITY.landmarks.find(m => m.sector === id || m.district === id);
  if (direct) return direct;
  if (zone) {
    const center = point(zone.x + zone.w / 2, zone.y + zone.h / 2);
    return CITY.roadNodes.filter(n => inside(zone, n.x, n.y)).sort((a, b) => distance(a, center) - distance(b, center))[0] ?? center;
  }
  return CITY.playerSpawn;
}

function npcStep(world, npc, dt) {
  if(world.conversation?.id===npc.id){
    const p=world.player;
    const threatened=npc.hp<world.conversation.health||world.wanted.level>world.conversation.wanted+1||
      (npc.alertUntil??0)>world.conversation.alertUntil;
    if(!npcWithin(world,npc,82)||p.vehicleId||threatened||world.recoverAt){
      endConversation(world);
    }else{
      npc.angle=heading(npc,p);
      npc.walking=false;
      npc.running=false;
      const vehicle=vehicleFor(world,npc);
      if(vehicle)updateVehiclePhysics(world,vehicle,{brake:true},dt);
      return;
    }
  }
  if (npc.hp <= 0) return;
  if (npc.state === 'staggered' && world.time < npc.stateUntil) return;
  const p = world.player;
  const v = vehicleFor(world, npc);
  const law = FACTION_NPCS.has(npc.role);
  const managed = npc.commandUntil > world.time && npc.commandTarget;
  const holding = NPC_HOLD_STATES.has(npc.state) && world.time < npc.stateUntil;
  const pursuit = law && (npc.response || distance(npc, p) < 445 || npc.state === 'pursuit') && world.wanted.level > 0;
  const alert = !law && (npc.alertUntil ?? 0) > world.time;
  const chatting = npc.chatUntil > world.time && !pursuit && !alert && !npc.vehicleId;
  if ((holding || chatting) && !managed) return;
  if (v && (npc.role === 'civilian' && alert) && Math.abs(v.speed) < 32) {
    const exit = ejectPosition(world, v);
    if (exit) {
      Object.assign(npc, exit, { vehicleId: null, state: 'panic' });
      v.driver = null;
      v.speed = 0;
      v.vx = 0;
      v.vy = 0;
      return;
    }
  }
  let goal;
  let speed = CREW[npc.role].walk;
  if (managed) {
    goal = npc.commandTarget;
    npc.state = 'investigating';
    speed *= 1.44;
  } else if (pursuit) {
    const w = world.wanted;
    const pursuingAir = Boolean(v && v.z > 12);
    npc.state = w.phase === 'search' ? 'searching' : w.level === 1 ? 'investigating' : 'pursuit';
    goal = w.phase === 'search' ? w.lastKnown :
      (pursuingAir || distance(npc, p) < 320 || npc.response ? p : w.lastKnown);
    speed = 112 + w.level * 8;
  } else if (alert) {
    const source = npc.fleeOrigin ?? p;
    const away = heading(source, npc);
    goal = point(clamp(npc.x + Math.cos(away) * 87, PLAYER_RADIUS + 3, CITY.width - PLAYER_RADIUS - 3),
      clamp(npc.y + Math.sin(away) * 87, PLAYER_RADIUS + 3, CITY.height - PLAYER_RADIUS - 3));
    npc.state = 'panic';
    speed = CREW[npc.role].flee;
  } else {
    npc.state = 'normal';
    if (world.time >= npc.walkAt && (v || npc.role !== 'contact')) {
      const angle = random(world) * Math.PI * 2;
      const span = v ? 407 : 57 + random(world) * 40;
      const candidate = v ? CITY.roadNodes.filter(n =>
        (npc.role !== 'civilian' || publicNode(n)) && distance(n,v) > 135 && distance(n,v) < 790) : [];
      npc.goal = candidate.length ? candidate[Math.floor(random(world) * candidate.length)] : point(npc.home.x + Math.cos(angle) * span, npc.home.y + Math.sin(angle) * span);
      npc.walkAt = world.time + (v ? 7 : 3.9 + random(world) * 3);
    }
    goal = npc.goal;
  }
  if (!goal) return;
  const target = directionThrough(world, npc, goal, dt, v);
  if (v) {
    const delta = modAngle(heading(v, target) - v.angle);
    const range = distance(v, goal);
    const profiler = VEHICLES[v.type];
    const air = profiler.kind === 'helicopter';
    const near = target === v || range < (pursuit ? 39 : air ? 26 : 12);
    const flightGoal = air && pursuit ? clamp(p.z + 14, 61, 165) : 78;
    const brake = near || Math.abs(delta) > (air ? 1.4 : 0.89);
    const straightSpeed = air ? (pursuit ? 182 : 89) : (pursuit ? 145 : 75);
    const speedLimit = Math.min(straightSpeed, distance(v, target) * 1.3 + (air ? 32 : 12));
    const throttle = !near && !brake;
    updateVehiclePhysics(world, v, {
      up: throttle, left: delta < -0.09, right: delta > 0.09, brake,
      localDriver: true, speedLimit, climb: air && v.z < flightGoal - 3, descend: air && v.z > flightGoal + 5,
    }, dt);
    if (v.driver === npc.id) Object.assign(npc, { x: v.x, y: v.y, angle: v.angle });
    if (pursuit && v.driver === npc.id && v.z < 4 && !p.vehicleId && range < 68 && v.speed < 29 && !air) {
      const spot = ejectPosition(world, v);
      if (spot) {
        Object.assign(npc, spot, { vehicleId: null });
        v.driver = null;
        v.speed = 0;
        v.vx = 0;
        v.vy = 0;
      }
    }
    if (pursuit && v.driver === npc.id && range < (air ? 82 : 33) && Math.abs(p.z - v.z) < (air ? 36 : 12) && world.time >= npc.nextStrike) {
      npc.nextStrike = world.time + (air ? 1.44 : 1.07);
      if (p.vehicleId) {
        const playerVehicle = vehicleFor(world, p);
        hitVehicle(world, playerVehicle, air ? 12 : 8, false);
        effect(world, 'hit', p.x, p.y, { z: p.z, duration: 0.24 });
      } else hurtPlayer(world, 11 + world.wanted.level, '你已被截停 · 恢复至车库。');
    }
    return;
  }
  const remaining = distance(npc, target);
  if (remaining > 10) {
    npc.angle = heading(npc, target);
    const travel = Math.min(speed * dt, remaining);
    const hit = moveSolid(world, npc, Math.cos(npc.angle) * travel, Math.sin(npc.angle) * travel, PLAYER_RADIUS, 0);
    if (hit && alert) moveSolid(world, npc, -Math.sin(npc.angle) * travel, Math.cos(npc.angle) * travel, PLAYER_RADIUS, 0);
  }
  if (pursuit && p.z < 10 && distance(npc, p) < (world.wanted.level > 2 ? 52 : 30) && world.time >= npc.nextStrike) {
    npc.nextStrike = world.time + 0.92;
    effect(world, 'punch', npc.x, npc.y, { angle: heading(npc, p), duration: 0.17 });
    hurtPlayer(world, world.wanted.level >= 5 ? 23 : 12, '你已被捕 · 恢复至车库。');
  }
}

const NPC_HOLD_STATES = new Set(['calmed', 'paused']);

export function stepWorld(world, input = {}, dt = 1 / 60) {
  if (!finite(dt) || dt <= 0) return;
  dt = Math.min(dt, 0.05);
  world.time += dt;
  const keep = list => list.filter(item => (item.ttl -= dt) > 0);
  world.effects = keep(world.effects);
  world.notices = keep(world.notices);
  if (world.marker && world.marker.until <= world.time) world.marker = null;
  world.activeGates = CITY.gates.filter(gate => (world.gates[gate.id] ?? 0) > world.time);
  if (world.recoverAt) {
    if (world.time >= world.recoverAt) recover(world, world.recoverCause);
    return;
  }
  playerStep(world, input, dt);
  if (world.projectiles.length) updateProjectiles(world, dt);
  updateFort(world);
  updateWanted(world);
  updateDirectorEvents(world);
  updateResponse(world);
  for (const npc of world.npcs) npcStep(world, npc, dt);
  retireResponses(world);
  updateMission(world, dt);
  if(CITY.breakables?.length)repairScenery(world,CITY.breakables,effect);
  if(CITY.encounterZones?.length)stepEncounters(world,CITY.encounterZones,dt,encounterOps);
}

const encounterOps={
  blocked,move:moveSolid,clear:lineClear,notice,fx:effect,
  hit(world,damage){
    const vehicle=vehicleFor(world);
    if(vehicle)hitVehicle(world,vehicle,damage*.85,false);
    else hurtPlayer(world,damage,'异常生物袭击 · 恢复至车库。');
  },
};

function availableVehicle(world, v, range = 34) {
  return !v.wrecked && v.z <= minLandZ && Math.abs(v.speed) <= 27 &&
    distance(world.player, v) <= range + hitRadius(v.type) && lineClear(world, world.player, v, 3, 2);
}

function npcWithin(world, npc, radius = 61) {
  const vehicle = vehicleFor(world, npc);
  return npc && npc.hp > 0 && (!vehicle || vehicle.z <= minLandZ && Math.abs(vehicle.speed) <= 28) &&
    distance(world.player, npc) <= radius && lineClear(world, world.player, npc, 4, 2);
}

function cacheLandmark(landmark) {
  return landmark.kind === 'cache' || landmark.id.startsWith('cache');
}

export function nearestInteraction(world) {
  const p = world.player;
  const active = vehicleFor(world);
  if (world.recoverAt) return { kind: 'none' };
  if (active) {
    const unavailable = active.z > minLandZ || Math.abs(active.speed) > 29 || Math.hypot(active.vx, active.vy) > 37;
    return { kind: 'vehicle_exit', vehicleId: active.id, label: unavailable ? '降落或停车后离开' : '离开载具', unavailable };
  }
  const options = [];
  for (const npc of world.npcs) {
    if (npcWithin(world, npc, 48)) options.push({ kind: 'npc', npcId: npc.id, label: `与${npc.name}交谈`, distance: distance(p, npc) });
  }
  for (const v of world.vehicles) {
    if (availableVehicle(world, v)) options.push({ kind: 'vehicle', vehicleId: v.id, label: `驾驶${VEHICLES[v.type].name}`,
      distance: Math.max(0, distance(p, v) - (v.privateGear ? 17 : 9)) });
  }
  for(const stop of CITY.transit.stops){
    const range=distance(p,stop);
    if(range>34||!lineClear(world,p,stop))continue;
    options.push({kind:'transit',stopId:stop.id,distance:range,
      label:world.wanted.level?'断波快线 · 通缉解除后恢复通行':`搭乘断波快线 · ${stop.id==='hayes-stop'?'断波西门':'海斯谷'}`});
  }
  for (const landmark of CITY.landmarks) {
    if (distance(p, landmark) > 58 || !lineClear(world, p, landmark)) continue;
    const kind = landmark.id === 'armory' ? 'armory' :
      landmark.id === 'garage' || landmark.id === 'arena' ? 'mission_board' : cacheLandmark(landmark) ? 'cache' : 'landmark';
    if (kind === 'cache' && world.progress.caches.includes(landmark.id)) continue;
    if (kind === 'landmark') continue;
    const labels = { cache: '打开补给箱', mission_board: '打开行动清单', armory: '进入旧金山军械店' };
    options.push({ kind, landmarkId: landmark.id, label: labels[kind], distance: distance(p, landmark) });
  }
  return options.sort((a, b) => a.distance - b.distance)[0] ?? { kind: 'none' };
}

export function beginConversation(world,npcId){
  const npc=world.npcs.find(actor=>actor.id===npcId);
  if(!npcWithin(world,npc,65)||world.player.vehicleId||world.recoverAt)return false;
  if(world.conversation?.id!==npcId)endConversation(world);
  world.conversation={id:npcId,health:npc.hp,wanted:world.wanted.level,alertUntil:npc.alertUntil??0};
  npc.angle=heading(npc,world.player);
  npc.walking=false;
  return true;
}

export function endConversation(world){
  const actor=world.npcs?.find(item=>item.id===world.conversation?.id);
  if(actor)actor.chatUntil=0;
  world.conversation=null;
  world.requests.npc=null;
}

function enterVehicle(world, v) {
  const p = world.player;
  if (!v || !availableVehicle(world, v) || p.vehicleId) return false;
  if (v.driver && v.driver !== 'player') {
    const npc = world.npcs.find(actor => actor.id === v.driver);
    const exit = ejectPosition(world, v);
    if (!npc || !exit) return false;
    Object.assign(npc, exit, { vehicleId: null, state: FACTION_NPCS.has(npc.role) ? 'pursuit' : 'panic', alertUntil: world.time + 8, fleeOrigin: point(p.x, p.y) });
    offense(world, 2, '夺取了在用载具');
  }
  const profile=VEHICLES[v.type];
  if (!v.privateGear && (RESTRICTED.has(v.type)||['military','response','experimental'].includes(profile.family)))
    offense(world,SOLDIER_VEHICLES.has(v.type)||profile.family==='military'?3:2,`接手受限载具 ${profile.name}`);
  endConversation(world);
  v.driver = 'player';
  p.vehicleId = v.id;
  p.x = v.x;
  p.y = v.y;
  p.z = v.z;
  p.angle = v.angle;
  p.walking = false;
  p.running = false;
  p.reload = null;
  p.burst = 0;
  p.triggerHeld = false;
  effect(world, 'enter', v.x, v.y, { angle: v.angle, z: v.z, duration: 0.35 });
  if(profile.kind==='mech')effect(world,'armor',v.x,v.y,{color:'#c0a2ff',radius:42,duration:.9});
  queueBroadcast(world,'vehicle',`已进入${profile.name}。`);
  world.requests.revision++;
  notice(world, VEHICLES[v.type].name, 'info', 2.2);
  return true;
}

function exitVehicle(world, v) {
  if (!v || v.z > minLandZ || Math.abs(v.speed) > 29 || Math.hypot(v.vx, v.vy) > 37) return false;
  const exit = ejectPosition(world, v);
  if (!exit) return false;
  Object.assign(world.player, exit, { vehicleId: null, z: 0, angle: v.angle });
  v.driver = null;
  v.speed = 0;
  v.vx = 0;
  v.vy = 0;
  effect(world, 'exit', exit.x, exit.y, { angle: v.angle, duration: 0.33 });
  if(VEHICLES[v.type].kind==='mech')effect(world,'armor',exit.x,exit.y,{color:'#c0a2ff',radius:32,duration:.7});
  queueBroadcast(world,'vehicle',`已离开${VEHICLES[v.type].name}，当前为步行。`);
  world.requests.revision++;
  return true;
}

function giveWeapon(world, id, bonus) {
  const p = world.player;
  const fresh = !p.inventory[id];
  p.inventory[id] = true;
  if (fresh) p.ammo[id] = ARMORY[id].clip;
  p.reserve[id] = clamp((p.reserve[id] ?? 0) + bonus, 0, ARMORY[id].stock);
  if (fresh && p.weapon === 'fists') equip(world, id);
  world.saveRevision++;
}

function takeCache(world, landmark) {
  if (world.progress.caches.includes(landmark.id)) return;
  world.progress.caches.push(landmark.id);
  giveWeapon(world, 'sidearm', 22);
  giveWeapon(world, 'repeater', 36);
  world.player.cash += 12;
  notice(world, '补给已领取 · 两种武器及弹药已入库', 'success');
}

function rideExpress(world, stopId) {
  if(world.wanted.level){
    notice(world,'解除通缉后可搭乘快线。','warning');
    return false;
  }
  const stops=CITY.transit.stops;
  if(!stops.some(stop=>stop.id===stopId))return false;
  const destination=stops.find(stop=>stop.id!==stopId);
  const {x,y}=destination.arrival;
  const arrivals=[point(x,y),point(x-11,y),point(x,y+11),point(x-11,y+11)];
  const arrival=arrivals.find(position=>!inside(CITY.militaryZone,position.x,position.y)&&!blocked(world,position.x,position.y,0,8)
    &&!world.vehicles.some(vehicle=>!vehicle.wrecked&&vehicle.z<4&&distance(vehicle,position)<hitRadius(vehicle.type)+10)
    &&!world.npcs.some(npc=>npc.hp>0&&!npc.vehicleId&&distance(npc,position)<15));
  if(!arrival){
    notice(world,'到站站台暂时有人或载具占用。','warning');
    return false;
  }
  endConversation(world);
  Object.assign(world.player,arrival,{z:0,walking:false,running:false,triggerHeld:false,burst:0});
  world.requests.revision++;
  world.transitAt=world.time;
  world.saveRevision++;
  queueBroadcast(world,'district',`乘坐断波快线到达${destination.name}。要塞界线仍须从街面进入。`);
  effect(world,'signal',arrival.x,arrival.y,{radius:43,duration:.96,color:'#9df6dc'});
  notice(world,`断波快线 · 已到达${destination.name}`,'success');
  return true;
}

export function interact(world) {
  const candidate = nearestInteraction(world);
  switch (candidate.kind) {
    case 'vehicle':
      if (!enterVehicle(world, world.vehicles.find(v => v.id === candidate.vehicleId))) notice(world, '此处空间不足，无法进入。', 'warning');
      break;
    case 'vehicle_exit':
      if (!exitVehicle(world, vehicleFor(world))) notice(world, '需要停稳并留出下车空间。', 'warning');
      break;
    case 'cache':
      takeCache(world, CITY.landmarks.find(l => l.id === candidate.landmarkId));
      break;
    case 'transit':
      candidate.arrived=rideExpress(world,candidate.stopId);
      break;
    case 'mission_board':
      if (candidate.landmarkId === 'garage' && !world.wanted.level) {
        const p = world.player;
        p.hp = p.maxHp;
        if (!p.inventory.sidearm) {
          giveWeapon(world, 'sidearm', 16);
          notice(world, '车库配发：轻型手枪', 'success');
        }
        world.saveRevision++;
      }
      break;
  }
  return candidate;
}

const trialGates = CITY.trialGates;
const landmarks = Object.fromEntries(CITY.landmarks.map(landmark => [landmark.id, landmark]));

function canShop(world) {
  const p = world.player;
  return Boolean(landmarks.armory && !p.vehicleId && !world.recoverAt &&
    distance(p, landmarks.armory) < 69 && lineClear(world, p, landmarks.armory));
}

export function weaponState(world) {
  const p = world.player;
  return {
    id: p.weapon, label: ARMORY[p.weapon].name,
    ammo: p.ammo[p.weapon] ?? 0, reserve: p.reserve[p.weapon] ?? 0,
    reloading: Boolean(p.reload), cash: p.cash, credit: p.armoryCredit, infinite:p.weapon!=='fists',
    owned: ['fists', ...AMMO_WEAPONS.filter(id => p.inventory[id])], shopAvailable: canShop(world),
  };
}

export function armoryAction(world, action, id) {
  const p = world.player;
  if (action === 'equip') {
    if (!equip(world, id)) return false;
    world.saveRevision++;
    return true;
  }
  if (!canShop(world) || !Object.hasOwn(ARMORY, id) || id === 'fists') return false;
  const profile = ARMORY[id];
  const buying = action === 'buy' && !p.inventory[id];
  if (!buying) return false;
  const price = profile.price;
  if (p.cash + p.armoryCredit < price) return false;
  const credit = Math.min(price, p.armoryCredit);
  p.armoryCredit -= credit;
  p.cash -= price - credit;
  giveWeapon(world,id,profile.starterAmmo);
  queueBroadcast(world,'purchase',`已解锁${profile.name}，弹药可无限补装。`);
  world.saveRevision++;
  return true;
}

export function gearAction(world,action,id){
  const p=world.player, gear=POWER_GEAR[id];
  if(p.vehicleId||world.recoverAt||!gear)return false;
  if(action==='buy'){
    if(!canShop(world)||p.gear[id]||p.techCredit+p.cash<gear.price)return false;
    const credit=Math.min(gear.price,p.techCredit);
    p.techCredit-=credit;p.cash-=gear.price-credit;p.gear[id]=true;
    queueBroadcast(world,'purchase',`已解锁${gear.name}。`);
  }else if(!p.gear[id])return false;
  else if(action==='deploy'){
    if(!gear.vehicle||!VEHICLES[gear.vehicle]||!canShop(world))return false;
    const previous=world.vehicles.find(v=>v.id==='gear-walker'&&!v.wrecked);
    if(previous){
      world.marker={x:previous.x,y:previous.y,label:gear.name,until:world.time+42};
      return true;
    }
    let v;
    const radius=hitRadius(gear.vehicle);
    for(const angle of [p.angle,p.angle+Math.PI/2,p.angle-Math.PI/2,p.angle+Math.PI]){
      const x=p.x+Math.cos(angle)*44,y=p.y+Math.sin(angle)*44;
      if(blocked(world,x,y,0,radius)||!lineClear(world,p,{x,y})||world.vehicles.some(
        other=>distance(other,{x,y})<radius+hitRadius(other.type)+5))continue;
      v=createVehicle({type:gear.vehicle,x,y,angle},'gear-walker');
      break;
    }
    if(!v)return false;
    world.vehicles=world.vehicles.filter(item=>item.id!=='gear-walker');
    world.vehicles.push(v);v.privateGear=true;
    world.marker={x:v.x,y:v.y,label:gear.name,until:world.time+42};
    effect(world,'armor',v.x,v.y,{color:gear.color,radius:42,duration:1.05});
    queueBroadcast(world,'equipment',`${gear.name}已部署，可按 E 搭乘。`);
  }else if((action==='fit'||action==='remove')&&gear.hp){
    if(action==='remove'&&p.suit!==id || action==='fit'&&p.suit===id)return false;
    const oldMaximum=p.maxHp;
    p.suit=action==='fit'?id:null;
    p.maxHp=POWER_GEAR[p.suit]?.hp??100;
    p.hp=Math.max(1,Math.min(p.maxHp,p.hp/oldMaximum*p.maxHp));
    p.shield=0;
    p.powerAfter=world.time+1;
    effect(world,'armor',p.x,p.y,{color:gear.color,radius:33,duration:1.08});
    queueBroadcast(world,'equipment',`${gear.name}${p.suit?'已穿戴':'已解除'}。`);
  }else return false;
  world.saveRevision++;
  return true;
}

export function missionAction(world, action, id) {
  if (action === 'resupply') {
    const p = world.player;
    if (world.wanted.level || distance(p, landmarks.garage) > 92) {
      notice(world, '请先返回车库并解除通缉。', 'warning');
      return false;
    }
    for (const id of AMMO_WEAPONS) if (p.inventory[id]) p.ammo[id] = ARMORY[id].clip;
    p.reload = null;
    world.saveRevision++;
    notice(world, '已装填持有的武器。', 'success');
    return true;
  }
  if (action === 'cancel') {
    if (world.mission.status !== 'active') return false;
    failMission(world, '行动已取消。');
    return true;
  }
  if (action !== 'start' || world.mission.status === 'active' || world.recoverAt) return false;
  const spec = MISSIONS.find(m => m.id === id);
  if (!spec) return false;
  const mission = { id: spec.id, status: 'active', stage: 0, label: spec.label, objective: spec.objective, progress: 0, total: 3, startedAt: world.time };
  if (id === 'market-run') {
    const contact = world.npcs.find(n => n.role === 'contact' && n.hp > 0);
    if (!contact) {
      notice(world, '当前没有可以行动的线人。', 'warning');
      return false;
    }
    mission.npcId = contact.id;
    mission.target = point(contact.x, contact.y);
  } else if (id === 'foundry-trial') {
    mission.total = trialGates.length;
    mission.target = trialGates[0];
    mission.timeRemaining = 58;
    mission.objective = '到达第一道计时门开始计时。';
  } else mission.target = landmarks.fort;
  world.mission = mission;
  world.requests.revision++;
  notice(world, `已开启 · ${spec.label}`, 'info');
  return true;
}

function completeMission(world) {
  const mission = world.mission;
  const spec = MISSIONS.find(m => m.id === mission.id);
  if (mission.status !== 'active' || !spec) return;
  const first = !world.progress.completed.includes(mission.id);
  const award = first ? spec.reward : Math.ceil(spec.reward * 0.39);
  if (first) world.progress.completed.push(mission.id);
  if (mission.id === 'foundry-trial') {
    const time = 58 - mission.timeRemaining;
    world.progress.bestTime = Math.min(time, world.progress.bestTime ?? Infinity);
  }
  if (mission.id === 'fort-run') giveWeapon(world, 'repeater', 36);
  world.player.cash += award;
  world.mission = { ...mission, status: 'complete', progress: mission.total, target: null, objective: `行动完成 · 奖励 $${award}` };
  world.requests.revision++;
  world.saveRevision++;
  notice(world, `行动完成 · ${mission.label} · +$${award}`, 'success', 5.1);
}

function failMission(world, message) {
  world.mission = { ...world.mission, status: 'failed', objective: message, target: null };
  world.requests.revision++;
  notice(world, message, 'warning');
}

function updateMission(world, dt) {
  const m = world.mission;
  if (m.status !== 'active') return;
  const p = world.player;
  switch (m.id) {
    case 'market-run': {
      if (m.stage === 0) {
        const npc = world.npcs.find(person => person.id === m.npcId);
        if (!npc || npc.hp <= 0) return failMission(world, '线人暂时无法行动。');
        m.target = point(npc.x, npc.y);
      } else if (m.stage === 1 && world.wanted.level > 0) {
        Object.assign(m, { stage: 2, progress: 2, target: landmarks.garage, objective: '甩掉追逐，回到大轮车房。' });
      } else if (m.stage === 2 && !world.wanted.level && distance(p, landmarks.garage) < 68) completeMission(world);
      break;
    }
    case 'foundry-trial': {
      const v = vehicleFor(world);
      if (m.stage > 0) m.timeRemaining = Math.max(0, m.timeRemaining - dt);
      if (!m.timeRemaining) return failMission(world, '时间已到。');
      if (v && !isAircraft(v.type) && m.target && distance(p, m.target) < 59) {
        m.stage++;
        m.progress = m.stage;
        if (m.stage === trialGates.length) return completeMission(world);
        m.target = trialGates[m.stage];
        m.objective = `计时门 ${m.stage + 1} / ${trialGates.length}`;
        effect(world, 'gate', p.x, p.y, { duration: 0.65 });
      }
      break;
    }
    case 'fort-run': {
      const v = vehicleFor(world);
      if (m.stage === 0 && world.inFort) Object.assign(m, { stage: 1, progress: 1, objective: '取得一辆军用载具。' });
      if (m.stage === 1 && v && SOLDIER_VEHICLES.has(v.type) && world.inFort) Object.assign(m, { stage: 2, progress: 2, target: landmarks.checkpoint, objective: '驶离禁区并解除通缉。' });
      if (m.stage === 2 && !world.inFort && !world.wanted.level) completeMission(world);
      break;
    }
  }
}

const npcEffects = Object.freeze({
  'npc:calm': '这名角色停止当前惊慌并短暂冷静下来。',
  'npc:mark': '地图标出当前街区的相关地点。',
  'npc:report': '这名角色提交一次虚构游戏事件报告。',
  'npc:hold': '该角色暂停自己的行动并停在当前地点。',
  'npc:search': '警员或守卫移动到该区预设搜查点。',
  'npc:mission': '线人正式确认当前夜市行动，任务进度增加。',
  'npc:trial': '地图标出一个可参与的街区挑战。',
});

function option(id, effect = npcEffects[id]) {
  return { id, effect };
}

function availableNpcChoices(world, npc, intent) {
  if (world.mission.id === 'market-run' && world.mission.status === 'active' && world.mission.stage === 0 && world.mission.npcId === npc.id) {
    return [option('npc:mission'), option('npc:mark')];
  }
  if (npc.role === 'contact') return [option('npc:trial'), option('npc:mark')];
  const reportAllowed = world.wanted.level > 0 && world.time - npc.lastReport > 4 && world.recent.length > 0;
  if (npc.role === 'civilian') {
    if (intent === 'challenge' && reportAllowed) return [option('npc:report'), option('npc:calm')];
    if (npc.state === 'panic' || npc.state === 'staggered') return [option('npc:calm'), option('npc:mark')];
    return [option('npc:mark'), option('npc:calm')];
  }
  if (world.wanted.level >= 2) return [option('npc:search'), option('npc:hold'), ...(reportAllowed ? [option('npc:report')] : [])];
  return [option('npc:mark'), option('npc:hold')];
}

function publicContext(world, kind, choices) {
  return {
    kind, requestId: `${kind}-${world.requests.namespace}-${world.round}-${++world.serial}`,
    revision: `${world.round}-${world.requests.revision}`,
    district: districtAt(world.player.x, world.player.y), wanted: world.wanted.level, phase: world.wanted.phase,
    vehicle: vehicleFor(world)?.type ?? 'foot', recent: [...world.recent], choices,
  };
}

export function npcContext(world, npcId, intent = 'talk',inputText = '') {
  const npc = world.npcs.find(n => n.id === npcId);
  if (!npc || world.recoverAt || world.player.vehicleId || !npcWithin(world, npc)) return null;
  if (!['talk', 'help', 'challenge','free'].includes(intent)) intent = 'talk';
  const context = publicContext(world, 'npc', availableNpcChoices(world, npc, intent));
  context.npc = { id: npc.id, role: npc.role, name: npc.name, state: npc.state };
  context.intent = intent;
  if(npc.role==='contact'&&npc.personality==='shopkeeper')context.npc.personality='shopkeeper';
  if(intent==='free'){
    const message=String(inputText).replace(/[\r\n\t]+/g,' ').trim().slice(0,180);
    if(!message)return null;
    context.message=message;
  }
  npc.chatUntil = world.time + 26;
  world.requests.npc = { context, expires: world.time + 26 };
  return context;
}

function updateDirectorEvents(world){
  const d=world.director,p=world.player,area=districtAt(p.x,p.y);
  if(d.reportedDistrict!==area){
    if(d.reportedDistrict!==null)queueBroadcast(world,'district',`进入${districtName(area)}。`);
    d.reportedDistrict=area;
  }
  if(d.reportedWanted!==world.wanted.level){
    if(d.reportedWanted!==null||world.wanted.level)queueBroadcast(world,'wanted',`目前通缉等级 ${world.wanted.level} 星。`);
    d.alertLevel=0;
    d.reportedWanted=world.wanted.level;
  }
  const mission=world.mission;
  const signature=`${mission.id??''}/${mission.status}/${mission.stage??0}/${mission.progress??0}`;
  if(d.reportedMission!==signature){
    d.reportedMission=signature;
    if(mission.id)queueBroadcast(world,'mission',`${mission.label??'当前行动'}进度更新。`);
  }
}

function availableEncounter(world){
  return (CITY.encounterZones??[]).filter(site=>!world.completedEncounters.has(site.id)&&districtAt(site.x,site.y)!=='fort')
    .sort((a,b)=>distance(world.player,a)-distance(world.player,b))[0];
}

const directorPacing=Object.freeze({
  quiet:{active:16,idle:30,distance:330},standard:{active:10,idle:19,distance:230},
  lively:{active:6,idle:12,distance:145},
});
const directorEventLifetime = { combat:9,destruction:14,vehicle:15,district:18,wanted:18 };
const touristSites=[...(CITY.landmarkSites??[]),...(CITY.districtPlaces??[]),...CITY.landmarks]
  .filter(site=>site.id!=='fort'&&site.id!=='cache')
  .map(site=>({...site,x:site.x+(site.w??0)/2,y:site.y+(site.h??0)/2}));

function districtName(id){return CITY.zones.find(zone=>zone.id===id)?.name??'旧金山';}

function tourCue(world){
  const p=world.player,d=world.director,area=districtAt(p.x,p.y),v=vehicleFor(world);
  const nearby=touristSites.map(site=>({site,range:distance(p,site)}))
    .filter(item=>item.range<625&&districtAt(item.site.x,item.site.y)!=='fort')
    .sort((a,b)=>a.range-b.range).slice(0,4);
  const cues=nearby.map(({site})=>[`place:${site.id}`,`游戏地图上，${site.name}在当前街区附近。`]);
  if(v)cues.push([`vehicle:${v.type}`,`玩家目前驾驶${VEHICLES[v.type].name}，正在探索${districtName(area)}。`]);
  if(world.mission.status==='active')cues.push([`mission:${world.mission.id}:${world.mission.stage??0}`,
    `当前行动为${world.mission.label??'街区行动'}，请留意行动清单。`]);
  cues.push([`district:${area}`,`当前在${districtName(area)}，可以查阅地图了解周边。`]);
  const cue=cues.find(([id])=>world.time-(d.tours.get(id)??-Infinity)>105);
  if(!cue)return null;
  d.tours.set(cue[0],world.time);
  return {type:'tour',detail:cue[1]};
}

function directorChoices(world){
  const choices=[{...option('director:observe','播报现场近况，不更改游戏状态。'),target:null}];
  if(world.wanted.level>=2){
    if(world.director.alertLevel!==world.wanted.level)
      choices.push({...option('director:alert','显示当前游戏警戒提示，不改变路线、警力或追缉。'),target:null});
    return choices;
  }
  if(world.marker?.until>world.time||world.mission.status==='active')return choices;
  const add=(id,site,effect)=>{
    if(site)choices.push({...option(id,effect),target:site});
  };
  if(!(world.director.signal?.until>world.time)){
    const encounter=availableEncounter(world);
    if(encounter)add('director:encounter',encounter,`标出虚构挑战「${encounter.name}」，限时增加挑战奖励。`);
  }
  if(landmarks.cache&&!world.progress.caches.includes(landmarks.cache.id))
    add('director:supply',landmarks.cache,`标出已存在的公共补给点「${landmarks.cache.name}」。`);
  add('director:power',landmarks.armory,`标出军械店与动力装备体验点「${landmarks.armory?.name??''}」。`);
  add('director:mission',landmarks.arena,`在地图上标出行动联络点「${landmarks.arena?.name??''}」。`);
  return choices;
}

export function directorContext(world,{pace='standard',auto=true}={}){
  const d=world.director,now=world.time;
  if(world.requests.director?.expires<now)world.requests.director=null;
  if(world.recoverAt||world.requests.director||world.requests.dispatch?.expires>now||world.requests.npc?.expires>now)return null;
  d.events=d.events.filter(event=>event.type==='welcome'||now-event.at<=(directorEventLifetime[event.type]??24));
  const timing=Object.hasOwn(directorPacing,pace)?directorPacing[pace]:directorPacing.standard;
  const welcome=d.events.some(event=>event.type==='welcome');
  if(!welcome&&(!auto||d.lastAt!==null&&now-d.lastAt<timing.active))return null;
  const events=d.events.map(({type,detail})=>({type,detail}));
  let cadence=welcome?'welcome':'event';
  if(!events.length&&distance(world.player,d.lastPoint)>=timing.distance){
    const where=districtName(districtAt(world.player.x,world.player.y));
    events.push({type:'exploration',detail:`玩家已继续探索${where}，移动到了新的游戏位置。`});
  }
  if(!events.length&&auto&&world.wanted.level<2&&now>=(d.lastAt??0)+timing.idle&&now>=d.nextTour){
    d.nextTour=now+timing.idle;
    const cue=tourCue(world);
    if(cue){events.push(cue);cadence='tour';}
  }
  if(!events.length)return null;
  const choices=directorChoices(world);
  const context=publicContext(world,'director',choices.map(({id,effect})=>({id,effect})));
  Object.assign(context,{events,cadence});
  for(const event of d.events)d.spoken.set(event.type,{detail:event.detail,at:now});
  d.events.length=0;
  d.lastAt=now;
  d.lastPoint=point(world.player.x,world.player.y);
  world.requests.director={context,expires:now+27,targets:Object.fromEntries(choices.map(choice=>[choice.id,choice.target?.id??null]))};
  return context;
}

function directorEffect(world,id,targetId){
  if(id==='director:observe')return '街区连线';
  const current=directorChoices(world).find(choice=>choice.id===id);
  if(!current||current.target?.id!==(targetId??undefined))return null;
  if(id==='director:alert'){
    world.director.alertLevel=world.wanted.level;
    return `街区警戒 · ${world.wanted.level} 星`;
  }
  const site=current.target;
  const label=id==='director:encounter'?`导演挑战 · ${site.name}`:site.name;
  world.marker={x:site.x,y:site.y,label,until:world.time+90};
  if(id==='director:encounter')world.director.signal={id:site.id,until:world.time+180};
  effect(world,'signal',site.x,site.y,{color:'#9df6dc',radius:40,duration:1.1});
  return `地图已更新 · ${label}`;
}

function dispatchChoices(world) {
  const level = world.wanted.level;
  const choices = [];
  const remaining = RESERVE_LIMIT[level] - world.npcs.filter(n => n.response && n.hp > 0).length;
  if (remaining > 0) {
    choices.push(option('reserve:cruiser', '激活一辆巡逻车增援。'));
    if (level >= 5) choices.push(option(level === 6 ? 'reserve:carrier' : 'reserve:suv', level === 6 ? '激活一辆装甲增援。' : '激活一辆越野增援。'));
  }
  const vehicle = vehicleFor(world);
  if (isAircraft(vehicle?.type) && vehicle.z > 12) {
    const helicopter = world.vehicles.some(v => v.type === 'helicopter' && v.driver?.startsWith('response-'));
    if (helicopter) choices.push(option('air:intercept', '命令当前直升机飞向虚构空中截查点并标在游戏地图。'));
    else if (remaining > 0) choices.push(option('reserve:helicopter', '对空中载具激活一次直升机响应。'));
  }
  if (level === 6 && world.inFort && !Object.values(world.gates).some(until => until > world.time)) {
    for (const gate of (CITY.gates ?? []).slice(0, 2)) choices.push(option(`gate:${gate.id}`, '短时关闭一扇虚构要塞闸门，其余路线保持可用。'));
  }
  const target = world.wanted.lastKnown ?? world.player;
  const sectors = CITY.zones.filter(zone => zone.id !== 'fort' || level === 6)
    .sort((a, b) => {
      const distanceToZone = zone => Math.hypot(
        target.x - clamp(target.x, zone.x, zone.x + zone.w),
        target.y - clamp(target.y, zone.y, zone.y + zone.h)
      );
      return distanceToZone(a) - distanceToZone(b);
    });
  const search = sectors.slice(0, 10 - choices.length)
    .map(zone => option(`search:${zone.id}`, `把一个正在行动的单位调往${zone.name}的预设搜查点，更新小地图。`));
  return [...search, ...choices];
}

export function dispatchContext(world) {
  const w = world.wanted;
  if (w.level < 3 || world.recoverAt || world.time < world.requests.nextDispatch) return null;
  const vehicle = vehicleFor(world);
  const token = `${world.round}:${w.level}:${w.phase}:${world.inFort}:${vehicle?.type ?? 'foot'}:${(vehicle?.z ?? 0) > 12}`;
  if (world.requests.lastDispatch === token || (world.requests.dispatch?.expires ?? 0) > world.time) return null;
  const context = publicContext(world, 'dispatch', dispatchChoices(world));
  world.requests.lastDispatch = token;
  world.requests.nextDispatch = world.time + 9;
  world.requests.dispatch = { context, expires: world.time + 26 };
  return context;
}

const fallbackLines = Object.freeze({
  civilian: '我知道这条街的情况。我在你的地图上做个标记。', officer: '这里有巡查。我会按目前的情况处理。',
  military: '要塞已经戒备。留意地图上的提示。', contact: '听我说，这里有个新机会。看看目标标记。',
  dispatch: '调度台接报，单位按当前街区标记行动。',
});

export function fallbackDecision(context) {
  const broadcast=context.cadence==='welcome'?
    `欢迎来到${districtName(context.district)}。地图和行动清单可帮助你探索街区。`:context.events?.at(-1)?.detail;
  return {
    requestId: context.requestId, revision: context.revision, choiceId: context.choices[0]?.id,
    dialogue: context.kind==='director'?`街区电台：${broadcast}`.slice(0,100):
      fallbackLines[context.npc?.role ?? 'dispatch'], source:'local',
  };
}

function npcEffect(world, npc, id) {
  const label = npc.name;
  switch (id) {
    case 'npc:calm':
      npc.alertUntil = 0;
      npc.state = 'calmed';
      npc.stateUntil = world.time + 4;
      return `${label}已冷静下来`;
    case 'npc:mark': {
      const missingCache = CITY.landmarks.find(l => cacheLandmark(l) && !world.progress.caches.includes(l.id));
      const target = npc.role === 'officer' ? landmarks.checkpoint : npc.role === 'military' ? landmarks.fort : missingCache ?? landmarks.arena;
      world.marker = { x: target.x, y: target.y, label: target.name, until: world.time + 34 };
      if (world.mission.npcId === npc.id && world.mission.status === 'active' && world.mission.stage === 0) {
        Object.assign(world.mission, { stage: 1, progress: 1, target: landmarks.checkpoint, objective: '造成一次骚动，再返回车库。' });
      }
      return `地图已标记 · ${target.name}`;
    }
    case 'npc:hold':
      npc.state = 'paused';
      npc.stateUntil = world.time + 4;
      npc.commandUntil = 0;
      if (npc.vehicleId) {
        const v = vehicleFor(world, npc);
        if (v?.z < 4) Object.assign(v, { speed: 0, vx: 0, vy: 0 });
      }
      return `${label}暂停行动`;
    case 'npc:report':
      npc.lastReport = world.time;
      npc.state = 'reporting';
      offense(world, 1, `${label}报告本区事件`);
      return `${label}提交了报告 · 热度 +1`;
    case 'npc:search': {
      const sector = districtAt(npc.x, npc.y);
      npc.commandTarget = zonePoint(sector);
      npc.commandUntil = world.time + 12;
      world.marker = { ...point(npc.commandTarget.x, npc.commandTarget.y), label: '巡查标记', until: world.time + 14 };
      return `${label}改往巡查点`;
    }
    case 'npc:mission':
      Object.assign(world.mission, { stage: 1, progress: 1, target: landmarks.checkpoint, objective: '造成一次骚动，再返回车库。' });
      return '行动已确认 · 目标已更新';
    case 'npc:trial':
      world.marker = { x: landmarks.arena.x, y: landmarks.arena.y, label: landmarks.arena.name, until: world.time + 36 };
      return `挑战已标记 · ${landmarks.arena.name}`;
    default: return null;
  }
}

function dispatchEffect(world, id) {
  const [action, argument] = id.split(':');
  if (action === 'search') {
    const target = zonePoint(argument);
    const officer = activeOfficers(world)
      .filter(n => !isAircraft(vehicleFor(world, n)?.type) && !NPC_HOLD_STATES.has(n.state))
      .sort((a, b) => distance(a, target) - distance(b, target))[0];
    if (!officer) return null;
    officer.commandTarget = target;
    officer.commandUntil = world.time + 16;
    officer.navigateAt = 0;
    world.wanted.searchSector = argument;
    return `搜查区域已更新 · ${CITY.zones.find(z => z.id === argument).name}`;
  }
  if (action === 'reserve') return spawnResponse(world, argument) ? `已启用增援 · ${VEHICLES[argument].name}` : null;
  if (action === 'air' && argument === 'intercept') {
    const aircraft = vehicleFor(world);
    const patrol = world.vehicles.find(v => v.type === 'helicopter' && v.driver?.startsWith('response-'));
    const pilot = world.npcs.find(n => n.id === patrol?.driver && n.hp > 0);
    if (!pilot || !isAircraft(aircraft?.type) || aircraft.z <= 12) return null;
    const target = point(
      clamp(aircraft.x + Math.cos(aircraft.angle) * 150, 50, CITY.width - 50),
      clamp(aircraft.y + Math.sin(aircraft.angle) * 150, 50, CITY.height - 50)
    );
    pilot.commandTarget = target;
    pilot.commandUntil = world.time + 10;
    pilot.navigateAt = 0;
    world.marker = { ...target, label: '空中截查点', until: world.time + 10 };
    return '直升机正飞往标记的空中截查点';
  }
  if (action === 'gate') {
    const gate = CITY.gates.find(g => g.id === argument);
    const traffic = [world.player, ...world.npcs, ...world.vehicles].some(a =>
      (a.z ?? vehicleFor(world, a)?.z ?? 0) < 53 && footprintTouchesCircle(gate, a.x, a.y, 28));
    if (traffic) return null;
    world.gates[argument] = world.time + 12;
    effect(world, 'gate', gate.x + gate.w / 2, gate.y + gate.h / 2, { duration: 0.61 });
    return '要塞闸门短时关闭，其他路线可通行';
  }
  return null;
}

export function applyDecision(world, context, result) {
  if (!context || !result || !['npc','dispatch','director'].includes(context.kind)) return false;
  const pending = world.requests[context.kind];
  const recorded = pending?.context;
  if (!recorded || recorded.requestId !== context.requestId || result.requestId !== recorded.requestId ||
      result.revision !== recorded.revision || !['workswarm', 'local'].includes(result.source)) return false;
  world.requests[recorded.kind] = null;
  if (pending.expires < world.time || world.recoverAt || recorded.revision !== `${world.round}-${world.requests.revision}` ||
      recorded.district !== districtAt(world.player.x, world.player.y) || recorded.vehicle !== (vehicleFor(world)?.type ?? 'foot') ||
      !recorded.choices.some(choice => choice.id === result.choiceId)) return false;
  let outcome;
  if (recorded.kind === 'npc') {
    const npc = world.npcs.find(n => n.id === recorded.npc.id);
    if (!npc || !npcWithin(world, npc) || !availableNpcChoices(world, npc, recorded.intent).some(choice => choice.id === result.choiceId)) return false;
    npc.chatUntil = 0;
    outcome = npcEffect(world, npc, result.choiceId);
  } else if(recorded.kind==='director'){
    if(result.source==='local'&&result.choiceId!=='director:observe')return false;
    outcome=directorEffect(world,result.choiceId,pending.targets[result.choiceId]);
  } else {
    if (world.wanted.level < 3 || !dispatchChoices(world).some(choice => choice.id === result.choiceId)) return false;
    outcome = dispatchEffect(world, result.choiceId);
  }
  if (!outcome) return false;
  if(recorded.kind!=='director'||result.choiceId!=='director:observe')world.requests.revision++;
  world.lastDecision = { id: recorded.requestId, kind: recorded.kind,
    role: recorded.npc?.role ?? (recorded.kind==='director'?'director':'commander'),
    source:result.source,outcome,choice:result.choiceId };
  if(recorded.kind!=='director'||result.choiceId!=='director:observe')
    notice(world,outcome,result.choiceId==='director:alert'?'warning':'success',4);
  return true;
}
