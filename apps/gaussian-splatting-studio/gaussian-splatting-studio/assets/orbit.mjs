import {add, clamp, cross, dot, magnitude, scale, sub, unit, vector} from './view-geometry.mjs';

export {drawAlignment, pickCamera} from './view-geometry.mjs';

export const ORIENTATION_SCHEMA = 'gaussian-studio/orientation-v1';
export const TURN_LIMIT = 89 * Math.PI / 180;
const FOV = 50;
const HALF_PI = Math.PI / 2;
const TAU = Math.PI * 2;
const EPSILON = 1e-8;
const DRAG_THRESHOLD = 3;
const ARROW_PIXELS = 16;
const DEFAULT_UP = [0, 1, 0];
const DEFAULT_FRONT = [0, 0, 1];
const PRESETS = new Map([
  ['front', [0, 0]], ['back', [Math.PI, 0]], ['left', [-HALF_PI, 0]],
  ['right', [HALF_PI, 0]], ['top', [0, HALF_PI]], ['bottom', [0, -HALF_PI]],
]);

const wrapAngle = angle => Math.atan2(Math.sin(angle % TAU), Math.cos(angle % TAU));
const perpendicular = (direction, up) => sub(direction, scale(up, dot(direction, up)));
const isUnit = value => vector(value) && Math.abs(magnitude(value) - 1) <= 1e-4;

function projectAxes(up, front) {
  const vertical = unit(up);
  const azimuth = unit(perpendicular(front, vertical));
  return {up: vertical, front: azimuth, right: cross(vertical, azimuth)};
}

function canonicalAxes() {
  return projectAxes(DEFAULT_UP, DEFAULT_FRONT);
}

function savedAxes(preference) {
  if (preference?.schema !== ORIENTATION_SCHEMA || !isUnit(preference.up) || !isUnit(preference.front)
      || Math.abs(dot(preference.up, preference.front)) > 1e-4) return null;
  return projectAxes(preference.up, preference.front);
}

function determineAxes(center, camera, basis) {
  const cameraUp = vector(camera?.up) && magnitude(camera.up) > EPSILON ? unit(camera.up) : null;
  const planeUp = isUnit(basis?.[2]) ? unit(basis[2]) : null;
  const agree = planeUp && cameraUp ? dot(planeUp, cameraUp) : 0;
  const up = Math.abs(agree) >= .65 ? scale(planeUp, Math.sign(agree)) : cameraUp || planeUp || DEFAULT_UP;
  const look = vector(camera?.position) ? sub(camera.position, center) : DEFAULT_FRONT;
  const alternate = Math.abs(dot(up, DEFAULT_FRONT)) < .8 ? DEFAULT_FRONT : [1, 0, 0];
  const horizontal = perpendicular(look, up);
  return projectAxes(up, magnitude(horizontal) > EPSILON ? horizontal : alternate);
}

function rotate(vector, axis, angle) {
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  return add(add(scale(vector, cosine), scale(cross(axis, vector), sine)),
             scale(axis, dot(axis, vector) * (1 - cosine)));
}

export class Orbit {
  constructor(canvases, update, onPick) {
    this.update = update;
    this.onPick = onPick;
    this.center = [0, 0, 0];
    this.radius = 1;
    this.autoAxes = canonicalAxes();
    this.axes = this.autoAxes;
    this.autoPose = [0.56, 0.28];
    this.homePose = this.autoPose;
    this.initialDistance = 3.7;
    this.navigationMode = 'orbit';
    this.reset();
    for (const canvas of canvases) this.attach(canvas);
  }

  get worldUp() {
    return this.axes.up;
  }

  get orientation() {
    return {schema: ORIENTATION_SCHEMA, up: [...this.axes.up], front: [...this.axes.front]};
  }

  setNavigationMode(mode) {
    if (mode !== 'orbit' && mode !== 'pan') return false;
    this.navigationMode = mode;
    return true;
  }

  reset() {
    this.stopViewMotion();
    [this.yaw, this.pitch] = this.homePose;
    this.distance = this.initialDistance;
    this.target = [...this.center];
    this.update(this);
  }

  focusSubject() {
    this.stopViewMotion();
    this.target = [...this.center];
    this.distance = this.initialDistance;
    this.update(this);
  }

  fit(center, radius, camera, basis, orientation = null) {
    this.center = vector(center) ? [...center] : [0, 0, 0];
    this.radius = Number.isFinite(radius) ? Math.max(.001, radius) : 1;
    this.autoAxes = determineAxes(this.center, camera, basis);
    const back = vector(camera?.position) ? sub(camera.position, this.center) : null;
    const distance = back ? magnitude(back) : 0;
    this.autoPose = distance > EPSILON
      ? [0, clamp(Math.asin(clamp(dot(unit(back), this.autoAxes.up), -1, 1)), -TURN_LIMIT, TURN_LIMIT)]
      : [0.56, 0.28];
    this.initialDistance = distance > EPSILON
      ? clamp(distance, this.radius * 2.85, this.radius * 4.6) : this.radius * 3.7;
    const restored = savedAxes(orientation);
    this.axes = restored || this.autoAxes;
    this.homePose = restored ? [0, 0] : this.autoPose;
    this.reset();
  }

  setOrientation(orientation) {
    const next = orientation === null ? this.autoAxes : savedAxes(orientation);
    if (!next) return false;
    this.stopViewMotion();
    const {backward, right} = this.frame;
    this.axes = next;
    this.homePose = orientation === null ? this.autoPose : [0, 0];
    this.aimFrom(backward, right);
    this.update(this);
    return true;
  }

  aimFrom(backward, poleRight) {
    [this.yaw, this.pitch] = this.anglesFrom(backward, poleRight);
  }

  anglesFrom(backward, poleRight) {
    const x = dot(backward, this.axes.right);
    const z = dot(backward, this.axes.front);
    const horizontal = Math.hypot(x, z);
    const yaw = horizontal > EPSILON ? Math.atan2(x, z)
      : Math.atan2(-dot(poleRight, this.axes.front), dot(poleRight, this.axes.right));
    return [yaw, Math.atan2(dot(backward, this.axes.up), horizontal)];
  }

  setFront({alignUp = false} = {}) {
    const {backward, up} = this.frame;
    const referenceUp = alignUp ? up : this.axes.up;
    const horizontal = perpendicular(backward, referenceUp);
    const front = magnitude(horizontal) > EPSILON ? unit(horizontal) : this.azimuth;
    return this.setOrientation({schema: ORIENTATION_SCHEMA, up: referenceUp, front});
  }

  setViewPreset(name, options) {
    const preset = PRESETS.get(name);
    if (!preset) return false;
    this.moveView(...preset, this.distance, options);
    return true;
  }

  stopViewMotion() {
    if (this.viewMotion) globalThis.cancelAnimationFrame?.(this.viewMotion.handle);
    this.viewMotion = null;
  }

  moveView(yaw, pitch, distance, {animate = false, target = this.center} = {}) {
    this.stopViewMotion();
    const center = [...target];
    const [startYaw, startPitch, startDistance] = [this.yaw, this.pitch, this.distance];
    const startTarget = this.target;
    const azimuthDelta = wrapAngle(yaw - startYaw);
    const duration = clamp(220 + 80 * Math.hypot(azimuthDelta, pitch - startPitch), 220, 460);
    const finish = () => {
      Object.assign(this, {yaw, pitch, distance, target: center, viewMotion: null});
      this.update(this);
    };
    if (!animate || typeof globalThis.requestAnimationFrame !== 'function') {
      finish();
      return;
    }
    let began;
    const motion = {};
    const advance = time => {
      if (this.viewMotion !== motion) return;
      began ??= time;
      const progress = clamp((time - began) / duration, 0, 1);
      if (progress >= 1) {
        finish();
        return;
      }
      const weight = progress * progress * (3 - 2 * progress);
      this.yaw = wrapAngle(startYaw + azimuthDelta * weight);
      this.pitch = startPitch + (pitch - startPitch) * weight;
      this.distance = startDistance + (distance - startDistance) * weight;
      this.target = add(startTarget, scale(sub(center, startTarget), weight));
      this.update(this);
      if (this.viewMotion === motion) motion.handle = globalThis.requestAnimationFrame(advance);
    };
    this.viewMotion = motion;
    motion.handle = globalThis.requestAnimationFrame(advance);
  }

  get azimuth() {
    return add(scale(this.axes.right, Math.sin(this.yaw)), scale(this.axes.front, Math.cos(this.yaw)));
  }

  get frame() {
    const atPole = Math.abs(this.pitch) === HALF_PI;
    const backward = atPole ? scale(this.axes.up, Math.sign(this.pitch))
      : add(scale(this.azimuth, Math.cos(this.pitch)), scale(this.axes.up, Math.sin(this.pitch)));
    const forward = scale(backward, -1);
    // The tangent to the azimuth remains defined at both exact poles.
    const right = sub(scale(this.axes.right, Math.cos(this.yaw)), scale(this.axes.front, Math.sin(this.yaw)));
    return {
      eye: add(this.target, scale(backward, this.distance)), forward, backward, right,
      up: cross(right, forward), fov: FOV, near: this.radius * .008, far: this.radius * 150,
      target: this.target,
    };
  }

  rotateHorizon(angle) {
    if (!Number.isFinite(angle) || !angle) return;
    this.stopViewMotion();
    const {backward} = this.frame;
    this.axes = projectAxes(rotate(this.axes.up, backward, angle), rotate(this.axes.front, backward, angle));
    this.homePose = [0, 0];
    this.update(this);
  }

  zoom(logScale) {
    this.stopViewMotion();
    this.distance = clamp(this.distance * Math.exp(logScale), this.radius * .07, this.radius * 40);
  }

  turn(dx, dy) {
    this.stopViewMotion();
    // At a straight top/bottom preset, yaw would only spin the image in its own plane.
    // Leave that preset along its meridian before responding to horizontal drag.
    if (Math.abs(this.pitch) === HALF_PI && (!dy || Math.sign(dy) === Math.sign(this.pitch))) return;
    if (dy) this.pitch = clamp(this.pitch + dy, -TURN_LIMIT, TURN_LIMIT);
    const azimuthWeight = Math.min(1, Math.cos(this.pitch) / .35);
    // The near side of the subject follows the pointer: orbit the camera opposite dx.
    this.yaw = wrapAngle(this.yaw - dx * azimuthWeight);
  }

  pan(dx, dy, height) {
    this.stopViewMotion();
    const {right, up} = this.frame;
    const speed = this.distance * 2 * Math.tan(FOV * Math.PI / 360) / Math.max(50, height);
    this.target = add(this.target, add(scale(right, -dx * speed), scale(up, dy * speed)));
  }

  drag(canvas, dx, dy, temporaryPan) {
    const {width, height} = canvas.getBoundingClientRect();
    if (!width || !height) return;
    if (this.navigationMode === 'pan' || temporaryPan) {
      this.pan(dx, dy, height);
      return;
    }
    // Use CSS pixels, so the same fraction of a shorter viewport edge gives the same angle.
    const angle = Math.PI / Math.max(50, Math.min(width, height));
    this.turn(dx * angle, dy * angle);
  }

  highlight(position, options) {
    if (!vector(position)) return;
    const focus = vector(options?.anchor) ? options.anchor : this.center;
    const offset = sub(position, focus);
    const distance = magnitude(offset);
    if (distance < this.radius * .001) return;
    const [yaw, pitch] = this.anglesFrom(unit(offset), this.frame.right);
    const desired = options?.anchor ? Math.min(this.distance, this.radius * 2.1) : Math.max(this.radius * 3, distance * 1.15);
    const zoom = clamp(desired, this.radius * .07, this.radius * 40);
    this.moveView(yaw, clamp(pitch, -TURN_LIMIT, TURN_LIMIT), zoom, {...options, target: focus});
  }

  attach(canvas) {
    const pointers = new Map();
    canvas.addEventListener('pointerdown', event => {
      if (![0, 1, 2].includes(event.button)) return;
      this.stopViewMotion();
      canvas.setPointerCapture(event.pointerId);
      const position = [event.clientX, event.clientY];
      pointers.set(event.pointerId, {position, start: position, dragged: false, primary: event.button === 0});
      if (pointers.size > 1) for (const pointer of pointers.values()) pointer.dragged = true;
      canvas.focus({preventScroll: true});
    });
    canvas.addEventListener('pointermove', event => {
      const pointer = pointers.get(event.pointerId);
      if (!pointer) return;
      const next = [event.clientX, event.clientY];
      if (!pointer.dragged && Math.hypot(...sub(next, pointer.start)) < DRAG_THRESHOLD) return;
      const previous = pointer.position;
      pointer.dragged = true;
      pointer.position = next;
      if (pointers.size === 2) {
        const other = Array.from(pointers.values()).find(item => item !== pointer).position;
        const before = Math.hypot(...sub(previous, other));
        const after = Math.hypot(...sub(next, other));
        if (before > 8 && after > 8) this.zoom(Math.log(before / after));
      } else if (pointers.size === 1) {
        const [dx, dy] = sub(next, previous);
        this.drag(canvas, dx, dy, event.shiftKey || (event.buttons & 6));
      }
      this.update(this);
    });
    canvas.addEventListener('pointerup', event => {
      const pointer = pointers.get(event.pointerId);
      pointers.delete(event.pointerId);
      if (pointer?.primary && !pointer.dragged && !event.shiftKey
          && Math.hypot(event.clientX - pointer.start[0], event.clientY - pointer.start[1]) < DRAG_THRESHOLD) {
        this.onPick?.(canvas, event);
      }
    });
    for (const event of ['pointercancel', 'lostpointercapture']) {
      canvas.addEventListener(event, ({pointerId}) => pointers.delete(pointerId));
    }
    canvas.addEventListener('contextmenu', event => event.preventDefault());
    canvas.addEventListener('wheel', event => {
      event.preventDefault();
      const delta = event.deltaY * (event.deltaMode === 1 ? 10 : event.deltaMode === 2 ? 80 : 1);
      this.zoom(clamp(delta * .0016, -.35, .35));
      this.update(this);
    }, {passive: false});
    canvas.addEventListener('keydown', event => {
      switch (event.key) {
        case 'ArrowLeft': this.drag(canvas, -ARROW_PIXELS, 0, event.shiftKey); break;
        case 'ArrowRight': this.drag(canvas, ARROW_PIXELS, 0, event.shiftKey); break;
        case 'ArrowUp': this.drag(canvas, 0, -ARROW_PIXELS, event.shiftKey); break;
        case 'ArrowDown': this.drag(canvas, 0, ARROW_PIXELS, event.shiftKey); break;
        case '+': case '=': this.zoom(-.18); break;
        case '-': this.zoom(.18); break;
        case 'q': this.rotateHorizon(-Math.PI / 8); event.preventDefault(); return;
        case 'e': this.rotateHorizon(Math.PI / 8); event.preventDefault(); return;
        case 'f': case 'F': this.focusSubject(); event.preventDefault(); return;
        case '0': case 'Home': this.reset(); event.preventDefault(); return;
        default: return;
      }
      event.preventDefault();
      this.update(this);
    });
  }
}
