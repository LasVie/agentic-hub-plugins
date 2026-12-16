// A point represents an actual centre from the current exported Gaussian PLY.
const SAMPLE_LIMIT = 10_000;
const SH_DC = .28209479177387814;
const levels = 8;
const palette = Array.from({length: levels ** 3}, (_, index) => {
  const linear = value => Math.round(value * 255 / (levels - 1));
  return `rgb(${linear(index >> 6)},${linear((index >> 3) & 7)},${linear(index & 7)})`;
});
const quantize = value => Math.round((levels - 1) * Math.min(1, Math.max(0, .5 + SH_DC * value)));

export function sampleGaussianCentres(resource) {
  const source = resource.gsplatData;
  const xyz = resource.centers;
  const count = source?.numSplats;
  if (!Number.isInteger(count) || count < 1 || xyz?.length !== count * 3) return null;
  const channels = [0, 1, 2].map(axis => source.getProp(`f_dc_${axis}`));
  if (channels.some(channel => channel?.length !== count)) return null;
  const samples = Math.min(count, SAMPLE_LIMIT);
  const points = new Float32Array(samples * 3);
  const colors = new Uint16Array(samples);
  let retained = 0;
  for (let slot = 0; slot < samples; slot += 1) {
    const index = Math.floor((slot + .5) * count / samples);
    const start = index * 3;
    const x = xyz[start];
    const y = xyz[start + 1];
    const z = xyz[start + 2];
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
    points[retained * 3] = x;
    points[retained * 3 + 1] = y;
    points[retained * 3 + 2] = z;
    const r = quantize(channels[0][index]);
    const g = quantize(channels[1][index]);
    const b = quantize(channels[2][index]);
    colors[retained] = (r << 6) | (g << 3) | b;
    retained += 1;
  }
  if (!retained) return null;
  return {count, sampled: retained, points, colors};
}

function paint(context, cloud, orbit, width, height, opacity) {
  if (!cloud || opacity <= 0) return;
  const {eye, forward, up, right, near, far, fov} = orbit.frame;
  const focal = height / (2 * Math.tan(fov * Math.PI / 360));
  const halfWidth = width / 2;
  const halfHeight = height / 2;
  const coords = cloud.points;
  const colors = cloud.colors;
  let lastColor = -1;
  context.globalAlpha = opacity;
  for (let index = 0, start = 0; index < cloud.sampled; index += 1, start += 3) {
    const dx = coords[start] - eye[0];
    const dy = coords[start + 1] - eye[1];
    const dz = coords[start + 2] - eye[2];
    const depth = forward[0] * dx + forward[1] * dy + forward[2] * dz;
    if (depth < near || depth > far) continue;
    const perspective = focal / depth;
    const x = halfWidth + perspective * (right[0] * dx + right[1] * dy + right[2] * dz);
    const y = halfHeight - perspective * (up[0] * dx + up[1] * dy + up[2] * dz);
    if (!(x > -3 && x < width + 3 && y > -3 && y < height + 3)) continue;
    if (colors[index] !== lastColor) {
      lastColor = colors[index];
      context.fillStyle = palette[lastColor];
    }
    const size = Math.max(1, Math.min(3, orbit.radius * 5 / depth));
    context.fillRect(x - size / 2, y - size / 2, size, size);
  }
  context.globalAlpha = 1;
}

export function drawGaussianCentres(canvas, orbit, current, previous, opacity = 1) {
  if (canvas.hidden) return;
  const {width, height} = canvas.getBoundingClientRect();
  if (!width || !height) return;
  const ratio = Math.min(devicePixelRatio || 1, 1.5);
  const pixelWidth = Math.max(1, Math.round(width * ratio));
  const pixelHeight = Math.max(1, Math.round(height * ratio));
  if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
    canvas.width = pixelWidth;
    canvas.height = pixelHeight;
  }
  const context = canvas.getContext('2d');
  context.setTransform(pixelWidth / width, 0, 0, pixelHeight / height, 0, 0);
  context.clearRect(0, 0, width, height);
  // No identity correspondence between successive PLYs is assumed. Blend the two actual point populations.
  paint(context, previous, orbit, width, height, .78 * (1 - opacity));
  paint(context, current, orbit, width, height, .88 * opacity);
}
