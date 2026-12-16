import {clamp, cross, dot, scale} from './view-geometry.mjs';

const SIZE = 112;
const CENTER = SIZE / 2;
const LENGTH = 39;
const BUTTON_SEPARATION = 25;

const DIRECTIONS = [
  {preset: 'front', axis: 'Z', sign: 1, title: '正视', color: '135, 179, 255'},
  {preset: 'back', axis: 'Z', sign: -1, title: '背视', color: '135, 179, 255'},
  {preset: 'left', axis: 'X', sign: -1, title: '左视', color: '255, 145, 153'},
  {preset: 'right', axis: 'X', sign: 1, title: '右视', color: '255, 145, 153'},
  {preset: 'top', axis: 'Y', sign: 1, title: '顶视', color: '144, 224, 177'},
  {preset: 'bottom', axis: 'Y', sign: -1, title: '底视', color: '144, 224, 177'},
];

function separateHandles(handles) {
  // Opposite directions project to the same point when viewed straight down an axis.
  // Keep the six hit areas usable and draw leaders back to their true projections.
  for (let pass = 0; pass < 12; pass += 1) {
    for (let i = 0; i < handles.length; i += 1) {
      const a = handles[i];
      for (let j = i + 1; j < handles.length; j += 1) {
        const b = handles[j];
        let dx = a.x - b.x;
        let dy = a.y - b.y;
        let distance = Math.hypot(dx, dy);
        if (distance >= BUTTON_SEPARATION) continue;
        if (distance < .001) {
          const angle = (i * 5 + j * 3) * Math.PI / 13;
          dx = Math.cos(angle);
          dy = Math.sin(angle);
          distance = 1;
        }
        const shift = (BUTTON_SEPARATION - distance) / (2 * distance);
        a.x = clamp(a.x + dx * shift, 13, SIZE - 13);
        b.x = clamp(b.x - dx * shift, 13, SIZE - 13);
        a.y = clamp(a.y + dy * shift, 13, SIZE - 13);
        b.y = clamp(b.y - dy * shift, 13, SIZE - 13);
      }
    }
  }
  return handles;
}

export function projectViewCube(frame, orientation) {
  const axes = {X: cross(orientation.up, orientation.front), Y: orientation.up, Z: orientation.front};
  const projected = DIRECTIONS.map(direction => {
    const axis = scale(axes[direction.axis], direction.sign);
    const x = CENTER + LENGTH * dot(axis, frame.right);
    const y = CENTER - LENGTH * dot(axis, frame.up);
    const depth = dot(axis, frame.backward);
    return {...direction, x, y, anchorX: x, anchorY: y, depth, active: depth > .99999};
  });
  return separateHandles(projected);
}

function drawAxes(canvas, handles) {
  const density = Math.min(canvas.ownerDocument.defaultView?.devicePixelRatio || 1, 2);
  const pixelSize = Math.round(SIZE * density);
  if (canvas.width !== pixelSize || canvas.height !== pixelSize) {
    canvas.width = pixelSize;
    canvas.height = pixelSize;
  }
  const context = canvas.getContext('2d');
  if (!context) return;
  const factor = pixelSize / SIZE;
  context.setTransform(factor, 0, 0, factor, 0, 0);
  context.clearRect(0, 0, SIZE, SIZE);

  context.beginPath();
  context.arc(CENTER, CENTER, LENGTH, 0, Math.PI * 2);
  context.lineWidth = 1;
  context.strokeStyle = 'rgba(203, 223, 249, .14)';
  context.stroke();

  for (const handle of [...handles].sort((a, b) => a.depth - b.depth)) {
    const {anchorX, anchorY, x, y, color, depth} = handle;
    context.beginPath();
    context.moveTo(CENTER, CENTER);
    context.lineTo(anchorX, anchorY);
    context.lineWidth = 1.6;
    context.strokeStyle = `rgba(${color}, ${depth < 0 ? .44 : .8})`;
    context.stroke();
    if (Math.hypot(x - anchorX, y - anchorY) > 2) {
      context.beginPath();
      context.moveTo(anchorX, anchorY);
      context.lineTo(x, y);
      context.lineWidth = 1;
      context.setLineDash([2, 3]);
      context.stroke();
      context.setLineDash([]);
    }
  }

  context.beginPath();
  context.arc(CENTER, CENTER, 3, 0, Math.PI * 2);
  context.fillStyle = '#e4eafa';
  context.fill();
}

export function mountViewCube(container, onPreset) {
  if (!container) return () => {};
  const document = container.ownerDocument;
  const group = document.createElement('div');
  group.className = 'studio-view-cube';
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', '项目坐标方向');

  const canvas = document.createElement('canvas');
  canvas.className = 'studio-view-cube-axes';
  canvas.setAttribute('aria-hidden', 'true');
  group.append(canvas);

  const buttons = new Map();
  for (const item of DIRECTIONS) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'studio-view-cube-button';
    button.dataset.axis = item.axis.toLowerCase();
    button.textContent = `${item.sign > 0 ? '+' : '−'}${item.axis}`;
    button.title = `${item.title}（${button.textContent}）`;
    button.setAttribute('aria-label', button.title);
    button.setAttribute('aria-pressed', 'false');
    button.addEventListener('click', () => onPreset(item.preset));
    group.append(button);
    buttons.set(item.preset, button);
  }
  container.replaceChildren(group);

  return orbit => {
    const handles = projectViewCube(orbit.frame, orbit.orientation);
    drawAxes(canvas, handles);
    for (const handle of handles) {
      const button = buttons.get(handle.preset);
      button.style.left = `${handle.x.toFixed(2)}px`;
      button.style.top = `${handle.y.toFixed(2)}px`;
      button.classList.toggle('is-behind', handle.depth < 0);
      button.setAttribute('aria-pressed', String(handle.active));
    }
  };
}
