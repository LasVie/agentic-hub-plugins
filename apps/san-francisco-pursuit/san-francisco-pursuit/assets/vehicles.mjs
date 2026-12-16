const streetScale = 0.46;
const ground = (name, kind, width, length, maxHp, maxSpeed, accel, brake, steer, grip, color, details = {}) =>
  Object.freeze({ name, kind, width: width * streetScale, length: length * streetScale,
    drawScale: streetScale, maxHp, maxSpeed, accel, brake, steer, grip, color, family: 'civil', sound: 'road', ...details });

const air = (name, kind, width, length, maxHp, maxSpeed, accel, brake, steer, lift, ceiling, color, details = {}) =>
  Object.freeze({ name, kind, width, length, maxHp, maxSpeed, accel, brake, steer, lift, ceiling, color,
    family: 'military', sound: kind === 'plane' ? 'propeller' : kind === 'ufo' ? 'field' : 'rotor', ...details });

const truckHandling = { sound: 'diesel', turnFloor: .15, streetAssist: .66 };
const turret = (slew, interval, range, radius, damage, strength) => Object.freeze({ slew, interval, range, radius, damage, strength });

export const VEHICLES = Object.freeze({
  bike: ground('熔线摩托', 'bike', 17, 35, 55, 340, 285, 305, 3.15, 6.8, '#d4b463', {sound: 'bike'}),
  sedan: ground('港湾轿车', 'ground', 29, 52, 98, 255, 160, 235, 2.55, 5.0, '#a1c4c3'),
  sport: ground('夜虹跑车', 'ground', 31, 51, 82, 400, 265, 285, 2.23, 3.8, '#d7556b'),
  van: ground('锻炉厢车', 'ground', 35, 62, 138, 205, 126, 174, 1.86, 6.2, '#bc8e52'),
  cruiser: ground('夜巡警车', 'ground', 31, 54, 120, 327, 231, 280, 2.58, 5.8, '#7ca8e5', {family: 'response', ability: 'siren'}),
  suv: ground('截巡越野车', 'ground', 36, 60, 160, 282, 197, 222, 2.16, 6.9, '#6385bb', {family: 'response', ability: 'siren'}),
  carrier: ground('潮闸装甲车', 'ground', 43, 69, 265, 172, 106, 178, 1.66, 7.2, '#8d9d6d', {family: 'military', sound: 'diesel'}),
  tank: ground('岩脊坦克', 'tank', 50, 73, 330, 139, 98, 206, 1.53, 8.5, '#899076',
    { family: 'military', sound: 'tracked', ability: 'turret', turret: turret(2.6, 1.13, 390, 101, 114, 1.15) }),
  helicopter: air('海燕直升机', 'helicopter', 34, 66, 140, 258, 187, 225, 2.39, 87, 178, '#6faab1'),
  plane: air('银翼飞机', 'plane', 57, 65, 127, 425, 219, 237, 1.52, 68, 235, '#dfb876'),
  ufo: air('蓝环飞碟', 'ufo', 49, 49, 155, 320, 274, 310, 2.95, 115, 255, '#69dbc6', {family: 'experimental'}),
  pickup: ground('海雾皮卡', 'ground', 37, 64, 150, 281, 185, 212, 2.23, 5.72, '#72ad9b', {sound: 'diesel'}),
  boxTruck: ground('湾仓箱式卡车', 'ground', 46, 92, 237, 186, 103, 168, 1.58, 6.6, '#ddb27a', truckHandling),
  semi: ground('长岬牵引货车', 'ground', 52, 113, 310, 203, 94, 167, 1.20, 7.1, '#ba7566',
    { ...truckHandling, turnFloor: .10, streetAssist: .54 }),
  cityBus: ground('海岸公交车', 'ground', 49, 106, 252, 179, 105, 207, 1.55, 7.5, '#e4897c',
    { ...truckHandling, turnFloor: .20 }),
  schoolBus: ground('金松校车', 'ground', 44, 97, 226, 191, 122, 177, 1.72, 6.3, '#e9b368', truckHandling),
  ambulance: ground('湾区急救车', 'ground', 40, 74, 171, 275, 177, 248, 2.04, 6.15, '#e6d6b9',
    { family: 'emergency', ability: 'siren', sound: 'diesel' }),
  fireEngine: ground('赤潮消防车', 'ground', 51, 103, 285, 192, 131, 249, 1.72, 7.45, '#d66567',
    { ...truckHandling, family: 'emergency', ability: 'siren' }),
  motorPatrol: ground('蓝线巡逻摩托', 'bike', 20, 39, 74, 356, 315, 338, 3.38, 7.15, '#a8ccdb',
    { family: 'response', ability: 'siren', sound: 'bike' }),
  interceptor: ground('弯道截击警车', 'ground', 34, 57, 126, 365, 254, 294, 2.68, 6.12, '#86a2e1',
    { family: 'response', ability: 'siren' }),
  apc: ground('石湾重装巡防车', 'ground', 54, 83, 338, 190, 116, 196, 1.78, 8.1, '#929872',
    { ...truckHandling, family: 'military', ability: 'turret', turret: turret(3.15, .58, 306, 55, 66, .78) }),
  gunship: air('风隼武装直升机', 'helicopter', 39, 72, 216, 242, 172, 247, 1.96, 81, 214, '#91a083',
    { ability: 'turret', sound: 'heavyRotor', turret: turret(3.8, .72, 348, 68, 81, .93) }),
  jet: air('霜线喷气机', 'plane', 49, 72, 168, 521, 261, 253, 1.29, 99, 297, '#a8b9c9',
    { sound: 'jet', takeoffSpeed: 160, taxiSpeed: 250, stallSpeed: 129, coastingSpeed: 197 }),
  tiltrotor: air('双桨倾转机', 'helicopter', 58, 71, 193, 343, 216, 203, 1.88, 93, 224, '#d0ad86',
    { sound: 'heavyRotor' }),
  hover: air('曳光磁浮艇', 'ufo', 33, 49, 131, 295, 303, 389, 3.51, 74, 98, '#95d3ca',
    { family: 'experimental', sound: 'field' }),
  mech: ground('熔芯步行机', 'mech', 70, 69, 386, 152, 232, 284, 3.65, 8.25, '#e3a771',
    { family: 'experimental', ability: 'shockwave', sound: 'mech' }),
});

export const isAircraft = type => Boolean(VEHICLES[type]?.lift);
export const hitRadius = type => VEHICLES[type].width * 0.48;
export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
export const approach = (value, target, maxChange) => value + clamp(target - value, -maxChange, maxChange);
export const modAngle = angle => Math.atan2(Math.sin(angle), Math.cos(angle));
export const aimTurn = (from, to, maxChange) => modAngle(from + clamp(modAngle(to - from), -maxChange, maxChange));

function groundDrive(vehicle, profile, input, dt) {
  const throttle = Number(Boolean(input.up)) - Number(Boolean(input.down));
  const steer = Number(Boolean(input.right)) - Number(Boolean(input.left));
  const tracked = profile.kind === 'tank';
  const motorcycle = profile.kind === 'bike';
  const vx = vehicle.vx, vy = vehicle.vy;
  const previousCos = Math.cos(vehicle.angle), previousSin = Math.sin(vehicle.angle);
  const forward = vx * previousCos + vy * previousSin;
  const actualSpeed = Math.hypot(vx, vy);
  const reversing = forward < -9;
  const directionBraking = (throttle < 0 && forward > 14) || (throttle > 0 && reversing);
  const handbrake = Boolean(input.brake) && !tracked;
  const sliding = handbrake && steer !== 0 && actualSpeed > 62;
  const speedRatio = clamp(actualSpeed / profile.maxSpeed, 0, 1);
  vehicle.steerVisual = approach(vehicle.steerVisual ?? 0, steer, (input.localDriver ? 16 : 8.5) * dt);
  vehicle.handbrake = handbrake;
  const maneuverSpeed = input.streetHandling ? 42 : 105;
  const citySteering = input.streetHandling && !tracked
    ? 1 + 1.15 * (profile.streetAssist ?? 1) * (1 - clamp(actualSpeed / 95, 0, 1)) : 1;
  const turnWeight = tracked ? 0.67 + speedRatio * 0.42 :
    clamp(Math.abs(forward) / maneuverSpeed, input.localDriver ? (profile.turnFloor ?? 0.47) : 0, 1) * (1 - speedRatio * 0.35);
  const yaw = vehicle.steerVisual * profile.steer * turnWeight * citySteering * (sliding ? 1.26 : 1);
  vehicle.angle = modAngle(vehicle.angle + yaw * (reversing && !tracked ? -1 : 1) * dt);

  const cos = Math.cos(vehicle.angle), sin = Math.sin(vehicle.angle);
  const signedVelocity = vx * cos + vy * sin;
  const sideways = vy * cos - vx * sin;
  const cap = Math.min(profile.maxSpeed, input.speedLimit ?? profile.maxSpeed);
  const target = throttle > 0 ? cap : -cap * 0.32;
  let longitudinal;
  if (input.brake || directionBraking) {
    const brakeRate = profile.brake * (sliding ? 0.70 : 1.26);
    longitudinal = approach(signedVelocity, 0, brakeRate * dt);
  } else if (throttle) {
    const power = profile.accel * (1.14 - speedRatio * 0.37);
    longitudinal = approach(signedVelocity, target, power * dt);
  } else {
    longitudinal = approach(signedVelocity, 0, (profile.brake * 0.10 + actualSpeed * 0.155) * dt);
  }
  const cornerLoad = Math.max(0, speedRatio - 0.42) * Math.abs(vehicle.steerVisual);
  const lateralGrip = tracked ? profile.grip * 1.9 :
    profile.grip * (sliding ? (motorcycle ? 0.53 : 0.33) : 1.32 - cornerLoad * 0.52);
  let lateral = sideways * Math.exp(-lateralGrip * dt);
  if (Math.abs(lateral) < 1) lateral = 0;
  vehicle.vx = cos * longitudinal - sin * lateral;
  vehicle.vy = sin * longitudinal + cos * lateral;
  vehicle.speed = Math.sign(longitudinal || forward || 1) * Math.hypot(longitudinal, lateral);
  const slip = clamp((Math.abs(lateral) - (motorcycle ? 31 : 19)) / 88, 0, 1);
  const hardBrake = handbrake || directionBraking;
  const locked = hardBrake ? clamp((actualSpeed - 74) / 153, 0, 0.77) : 0;
  vehicle.skid = tracked ? 0 : Math.max(slip, locked);
}

function mechDrive(vehicle, profile, input, dt) {
  const x = Number(input.right > 0) - Number(input.left > 0);
  const y = Number(input.down > 0) - Number(input.up > 0);
  const dx = Number.isFinite(input.walkX) ? input.walkX : x;
  const dy = Number.isFinite(input.walkY) ? input.walkY : y;
  const magnitude = Math.hypot(dx, dy);
  const aimX = input.aimX - vehicle.x, aimY = input.aimY - vehicle.y;
  const aiming = Math.hypot(aimX, aimY) > 4;
  if (aiming || magnitude > 0) {
    const heading = aiming ? Math.atan2(aimY, aimX) : Math.atan2(dy, dx);
    vehicle.angle = aimTurn(vehicle.angle, heading, profile.steer * dt);
  }
  const speed = input.brake ? 0 : Math.min(input.speedLimit ?? profile.maxSpeed, profile.maxSpeed) / Math.max(1, magnitude);
  const change = (speed && magnitude ? profile.accel : profile.brake) * dt;
  vehicle.vx = approach(vehicle.vx, dx * speed, change);
  vehicle.vy = approach(vehicle.vy, dy * speed, change);
  vehicle.speed = Math.hypot(vehicle.vx, vehicle.vy);
  vehicle.skid = 0;
}

function rotorOrSaucer(vehicle, profile, input, dt) {
  const strafe = profile.kind === 'ufo';
  let x = Number(Boolean(input.right)) - Number(Boolean(input.left));
  let y = Number(Boolean(input.down)) - Number(Boolean(input.up));
  const braking = Boolean(input.brake);
  const limit = vehicle.z > 4 ? profile.maxSpeed : 24;
  if (strafe) {
    if (Number.isFinite(input.walkX) && Number.isFinite(input.walkY)) {
      x = input.walkX;
      y = input.walkY;
    }
    const length = Math.hypot(x, y);
    if (length > 0) {
      vehicle.angle = aimTurn(vehicle.angle, Math.atan2(y, x), profile.steer * dt);
      x /= length;
      y /= length;
    }
    vehicle.vx = approach(vehicle.vx, braking ? 0 : x * limit, (braking ? profile.brake : profile.accel) * dt);
    vehicle.vy = approach(vehicle.vy, braking ? 0 : y * limit, (braking ? profile.brake : profile.accel) * dt);
    vehicle.speed = Math.hypot(vehicle.vx, vehicle.vy);
  } else {
    vehicle.angle = modAngle(vehicle.angle + x * profile.steer * dt);
    vehicle.speed = approach(vehicle.speed, braking ? 0 : -y * limit * (y > 0 ? 0.31 : 1), (braking ? profile.brake : profile.accel) * dt);
    const grip = 1 - Math.exp(-4.4 * dt);
    vehicle.vx += (Math.cos(vehicle.angle) * vehicle.speed - vehicle.vx) * grip;
    vehicle.vy += (Math.sin(vehicle.angle) * vehicle.speed - vehicle.vy) * grip;
  }
  const lift = Number(Boolean(input.climb)) - Number(Boolean(input.descend));
  const previous = vehicle.z;
  vehicle.z = clamp(previous + lift * profile.lift * dt, 0, profile.ceiling);
  return previous > 0 && vehicle.z === 0;
}

function runwayContains(runway, vehicle) {
  return runway && vehicle.x >= runway.x + 5 && vehicle.y >= runway.y + 5 &&
    vehicle.x <= runway.x + runway.w - 5 && vehicle.y <= runway.y + runway.h - 5;
}

function aircraftDrive(vehicle, profile, input, dt, runway) {
  const airborne = vehicle.z > 0;
  const strip = runwayContains(runway, vehicle);
  const stallSpeed = profile.stallSpeed ?? 96;
  const coastingSpeed = airborne ? (profile.coastingSpeed ?? 153) : 0;
  const target = input.brake || input.down ? 0 : input.up ? (airborne ? profile.maxSpeed : (profile.taxiSpeed ?? 192)) : coastingSpeed;
  vehicle.speed = approach(vehicle.speed, target, (input.brake || input.down ? profile.brake : profile.accel) * dt);
  const steering = Number(Boolean(input.right)) - Number(Boolean(input.left));
  vehicle.angle = modAngle(vehicle.angle + steering * profile.steer * dt * (airborne ? 1 : 0.92) * clamp(vehicle.speed / 56, 0, 1));
  const z = vehicle.z;
  if (airborne) {
    const stalled = vehicle.speed < stallSpeed;
    const descending = Boolean(input.descend) || stalled;
    const vertical = descending ? -(stalled ? 1.13 : 1) : input.climb ? 1 : 0;
    vehicle.z = clamp(z + vertical * profile.lift * dt, 0, profile.ceiling);
  } else if (input.climb && strip && vehicle.speed >= (profile.takeoffSpeed ?? 115) &&
      (!Number.isFinite(runway.angle) || Math.abs(Math.sin(vehicle.angle - runway.angle)) < 0.35)) {
    vehicle.z = Math.min(profile.lift * dt, profile.ceiling);
  }
  vehicle.vx = Math.cos(vehicle.angle) * vehicle.speed;
  vehicle.vy = Math.sin(vehicle.angle) * vehicle.speed;
  const touchdown = z > 0 && vehicle.z === 0;
  return { touchdown, hardLanding: touchdown && (!strip || vehicle.speed >= (profile.taxiSpeed ?? 192) + 38) };
}

export function driveVehicle(vehicle, input, dt, runway) {
  const profile = VEHICLES[vehicle.type];
  if (profile.kind === 'plane') return aircraftDrive(vehicle, profile, input, dt, runway);
  if (profile.lift) return { touchdown: rotorOrSaucer(vehicle, profile, input, dt), hardLanding: false };
  if (profile.kind === 'mech') mechDrive(vehicle, profile, input, dt);
  else groundDrive(vehicle, profile, input, dt);
  return { touchdown: false, hardLanding: false };
}
