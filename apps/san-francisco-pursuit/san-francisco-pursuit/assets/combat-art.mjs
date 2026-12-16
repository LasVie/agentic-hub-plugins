import { ARMORY } from './weapons.mjs';
import { ALTITUDE_OFFSET, pixelEllipse } from './pixel-view.mjs';

const turn = Math.PI * 2;
const style = id => ARMORY[id] ?? { color: '#ffad58', style: 'cannon', recoil: 1.1 };
const fade = (color, opacity) => color + Math.round(Math.min(1, Math.max(0, opacity)) * 255).toString(16).padStart(2, '0');
const lift = (y, z) => ({x:0, y:-y - z * ALTITUDE_OFFSET});
const number = (seed, index) => ((Math.imul(seed + 17, 1664525) ^ Math.imul(index + 9, 2654435761)) >>> 0) / 4294967296;

function oval(ctx, x, y, radius, depth, color) {
  pixelEllipse(ctx, x, y, radius, depth, color);
}

function glow(ctx, x, y, radius, color, intensity) {
  const grad = ctx.createRadialGradient(x, y, 1, x, y, radius);
  grad.addColorStop(0, fade(color, intensity));
  grad.addColorStop(.34, fade(color, intensity * .38));
  grad.addColorStop(1, fade(color, 0));
  ctx.fillStyle = grad;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

function line(ctx, ax, ay, bx, by, width, color) {
  ctx.beginPath();
  ctx.moveTo(ax, ay);
  ctx.lineTo(bx, by);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

function flash(ctx, x, y, angle, size, color, intensity, reduced) {
  if (!reduced) glow(ctx, x, y, size * 2.7, color, intensity * .42);
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.fillStyle = fade(color, intensity * .89);
  ctx.beginPath();
  ctx.moveTo(-size * .34, 0);
  ctx.lineTo(size * .08, -size * .31);
  ctx.lineTo(size * .64, -size * .43);
  ctx.lineTo(size * .44, -size * .16);
  ctx.lineTo(size * 1.55, 0);
  ctx.lineTo(size * .45, size * .17);
  ctx.lineTo(size * .66, size * .39);
  ctx.lineTo(size * .09, size * .29);
  ctx.closePath();
  ctx.fill();
  oval(ctx, size * .22, 0, size * .43, size * .14, fade('#fff5cf', intensity));
  ctx.restore();
}

function muzzle(ctx, event, opacity, reduced) {
  const { x, y, z = 0, weapon, angle, kind } = event;
  const spec = style(weapon);
  const recoil = event.strength ?? .45;
  const muzzleDistance = kind === 'turret' ? 24 : kind === 'launch' ? 10 : 13;
  const shift = lift(kind === 'turret' ? 0 : 7, z);
  const mx = x + Math.cos(angle) * muzzleDistance + shift.x;
  const my = y + Math.sin(angle) * muzzleDistance + shift.y;
  const rays = event.traces ?? (Number.isFinite(event.x2) ? [{ x: event.x2, y: event.y2, struck: true }] : []);
  const impactStrength = Math.max(0, opacity * 2 - .35);
  const pulse = spec.style === 'pulse';
  const sparse = spec.style === 'shotgun';
  const main = spec.style === 'sniper' || kind === 'turret';
  const age = 1 - opacity;
  for (const [index, target] of rays.entries()) {
    const tail = lift(0, z);
    const endX = target.x + tail.x, endY = target.y + tail.y;
    const startX = mx + (endX - mx) * (reduced ? .12 : age * (main ? .31 : .7));
    const startY = my + (endY - my) * (reduced ? .12 : age * (main ? .31 : .7));
    if (!reduced) line(ctx, startX, startY, endX, endY, main || pulse ? 6 : sparse ? 2.7 : 4, fade(spec.color, (main ? .35 : .24) * impactStrength));
    line(ctx, startX, startY, endX, endY, main ? 1.8 : 1.05, fade(spec.color, impactStrength * (reduced ? .54 : .91)));
    if (target.struck && !reduced) {
      for (let spark = 0; spark < (main ? 7 : sparse ? 2 : 4); spark++) {
        const a = angle + Math.PI + (number(index + 17, spark * 5) - .5) * 2.35;
        const d = age * (12 + 14 * number(index + 11, spark + 31));
        line(ctx, endX + Math.cos(a) * d * .45, endY + Math.sin(a) * d * .45,
          endX + Math.cos(a) * (d + 3), endY + Math.sin(a) * (d + 3), 1.1, fade(spec.color, opacity * .8));
      }
    }
  }
  if (weapon !== 'grenade') flash(ctx, mx, my, angle, (7 + recoil * 8) * (reduced ? .7 : 1), spec.color,
    Math.min(1, Math.pow(opacity, 2.3) * 1.28), reduced);
  if (!reduced && age > .17) {
    const drift = age * 10;
    oval(ctx, mx + Math.cos(angle) * drift, my + Math.sin(angle) * drift,
      3 + age * 7, 2 + age * 3, fade('#bdc5c3', opacity * .19));
  }
}

function blast(ctx, event, age, reduced) {
  const { x, y, radius, weapon, seed, z = 0 } = event;
  const warmer = weapon !== 'launcher';
  const inner = Math.min(1, age * 5.5);
  const peak = Math.pow(1 - inner, 1.9);
  const wave = Math.min(1, age * 2.5);
  const outer = radius * (.14 + .92 * (1 - (1 - wave) ** 2));
  const shift = lift(0, z);
  const cx = x + shift.x, cy = y + shift.y;
  const base = warmer ? '#ffae55' : '#ffc56c';
  if (!reduced && peak > .005) {
    glow(ctx, cx, cy, radius * 1.44, base, peak * .5);
    glow(ctx, cx, cy, radius * .52, '#fff3c1', peak * .91);
  }
  const ringSteps = reduced ? 24 : 44;
  for (let i = 0; i < ringSteps; i++) {
    const angle = i * turn / ringSteps;
    const vx = Math.cos(angle), vy = Math.sin(angle);
    const size = i % 3 === 0 ? 5.6 : 3.8;
    ctx.fillStyle = fade(i % 3 === 0 ? '#fff1b7' : base, (1 - wave) * (reduced ? .43 : .8));
    ctx.fillRect(Math.round((cx + outer * vx) / 2) * 2,
      Math.round((cy + outer * vy) / 2) * 2, size, size);
    if (!reduced && wave < .83 && i % 2 === 0) {
      ctx.fillStyle = fade('#ffc184', (1 - wave) * .48);
      ctx.fillRect(cx + outer * .8 * vx, cy + outer * .8 * vy, 2.2, 2.2);
    }
  }
  const lobes = reduced ? 5 : 13;
  for (let i = 0; i < lobes; i++) {
    const phase = number(seed, i * 4) * turn;
    const magnitude = .27 + number(seed, i * 4 + 1) * .62;
    const drift = radius * (.11 + age * .37) * magnitude;
    const rise = lift(age * (19 + 26 * magnitude), 0);
    const bx = cx + Math.cos(phase) * drift + rise.x;
    const by = cy + Math.sin(phase) * drift + rise.y;
    const r = radius * (.09 + magnitude * .095 + age * .2);
    if (inner < .85 && !reduced) {
      oval(ctx, bx, by, r * .84, r * .67, fade(i % 3 ? '#fa703a' : '#fdb46a', (1 - inner) * .74));
      oval(ctx, bx, by + rise.y * .34, r * .47, r * .4, fade('#fff2bc', (1 - inner) * .86));
    }
    if (age > .08) {
      oval(ctx, bx, by, r, r * .61, fade(i % 4 ? '#2d3541' : '#424b53', (1 - age) * .53));
      oval(ctx, bx - 3, by - 4, r * .83, r * .52, fade('#788086', (1 - age) * .34));
    }
  }
  if (reduced) return;
  for (let i = 0; i < 37; i++) {
    const a = number(seed + 6, i * 3) * turn, d = number(seed + 25, i * 3 + 1) * .8 + .24;
    const progress = 1 - (1 - age) ** 2;
    const scatter = radius * d * progress * .94;
    const rise = lift(Math.sin(Math.PI * age) * (20 + 31 * d), 0);
    const sx = cx + Math.cos(a) * scatter + rise.x, sy = cy + Math.sin(a) * scatter + rise.y;
    const opacity = (1 - age) ** 1.65;
    if (i % 4 === 0) {
      ctx.fillStyle = fade('#14202b', (1 - age) * .82);
      ctx.fillRect(sx, sy, 2.8 + d * 2.2, 2.3);
    } else {
      const tail = 7 + d * 9 * (1 - age);
      line(ctx, sx - Math.cos(a) * tail, sy - Math.sin(a) * tail, sx, sy, 1.25 + (1 - age),
        fade(i % 3 === 0 ? '#fff0b2' : '#ffac63', opacity));
    }
  }
}

export function drawCombatEffect(ctx, event, reduced) {
  if (!['shot','turret','launch','blast','reload'].includes(event.kind)) return false;
  const age = Math.min(1, Math.max(0, 1 - event.ttl / event.duration));
  if (event.kind === 'reload') return true;
  ctx.save();
  ctx.lineCap = 'round';
  if (event.kind === 'blast') blast(ctx, event, age, reduced);
  else muzzle(ctx, event, 1 - age, reduced);
  ctx.restore();
  return true;
}

export function drawProjectiles(ctx, shots, reduced) {
  for (const shot of shots) {
    const rocket = shot.weapon === 'launcher';
    ctx.save();
    ctx.lineCap = 'round';
    let previous = null;
    for (const [i, p] of shot.tail.entries()) {
      const shift = lift(0, p.z);
      const x = p.x + shift.x, y = p.y + shift.y;
      if (previous && !reduced) {
        if (rocket) oval(ctx, x, y, (shot.tail.length - i) * .9 + 2.7, 2.5, fade('#c3c9c6', .11 + i * .025));
        line(ctx, previous.x, previous.y, x, y, 1 + i * .18, fade(rocket ? '#8be0ff' : '#ffc678', i * .043));
      }
      previous = { x, y };
    }
    const shift = lift(0, shot.z), x = shot.x + shift.x, y = shot.y + shift.y;
    if (rocket) {
      if (!reduced) glow(ctx, x, y, 15, '#82d9ff', .53);
      line(ctx, x - Math.cos(shot.angle) * 8, y - Math.sin(shot.angle) * 8,
        x + Math.cos(shot.angle) * 6, y + Math.sin(shot.angle) * 6, 4, '#dce4d9');
      line(ctx, x - Math.cos(shot.angle) * 11, y - Math.sin(shot.angle) * 11, x, y, 2.5, '#8ddfff');
    } else {
      oval(ctx, x + 1, y + 1, 4, 3.6, '#24362b');
      oval(ctx, x, y, 3.3, 3.1, '#afb488');
      if (shot.landed && (reduced || Math.floor(shot.age * 13) % 2 === 0)) oval(ctx, x, y, 1.6, 1.6, '#f6bd68');
    }
    ctx.restore();
  }
}

const bodyLengths = { pistol: 8, revolver: 10, smg: 13, shotgun: 22, rifle: 20, sniper: 26, launcher: 21, pulse: 18 };
const bodyWidths = { pistol: 2.6, revolver: 3.5, smg: 3.1, shotgun: 3.8, rifle: 3.6, sniper: 3, launcher: 5.1, pulse: 4.1 };

// The pedestrian renderer calls this at the actor's top-down pivot.
export function drawHeldWeapon(ctx, actor, time) {
  const spec = ARMORY[actor.weapon];
  if (!spec || spec.mode === 'melee') return;
  const angle = actor.angle || 0;
  const dx = Math.cos(angle);
  const dy = Math.sin(angle);
  const recoilTime = time - actor.firedAt;
  const recoil = actor.firedWeapon === actor.weapon ? Math.max(0, 1 - recoilTime / .16) ** 2 * spec.recoil * 5 : 0;
  const facing = dx >= 0 ? 1 : -1;
  const ready = actor.reload ? Math.sin(Math.PI * Math.min(1, Math.max(0, 1 - (actor.reload.until - time) / spec.reload))) : 0;
  ctx.save();
  ctx.translate(dx * (4 - recoil * .7), -7 + dy * (4 - recoil * .7) + ready * 3);
  ctx.rotate(Math.atan2(dy, dx) - facing * ready * .6 - facing * recoil * .03);
  ctx.scale(.78, .85 * facing);
  if (spec.mode === 'throw') {
    oval(ctx, 4, 0, 3.4, 3, '#7d875d');
    ctx.fillStyle = '#f4c275'; ctx.fillRect(4, -2.6, 2.3, 1.1);
  } else {
    const length = bodyLengths[spec.style], width = bodyWidths[spec.style];
    line(ctx, -1.5, 2.7, width, 0, 3.2, '#e7bc8c');
    ctx.fillStyle = '#192833'; ctx.fillRect(0, -width * .6, length, width);
    ctx.fillStyle = spec.color; ctx.fillRect(2, -width * .62, length * .62, .72);
    ctx.fillStyle = '#a8adb0'; ctx.fillRect(length * .8, -width * .36, length * .16, .82);
    if (spec.style === 'sniper') ctx.fillRect(length * .34, -width * 1.02, length * .26, 1.35);
    if (spec.style === 'smg' || spec.style === 'rifle') {
      ctx.fillStyle = '#3e4c58'; ctx.fillRect(length * .28, width * .3, 3.2, 3.4);
    } else if (spec.style === 'revolver') oval(ctx, length * .44, -.15, 2.5, 1.35, '#a08465');
  }
  ctx.restore();
}
