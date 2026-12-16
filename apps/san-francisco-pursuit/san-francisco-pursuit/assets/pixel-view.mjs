// One raster pixel covers this many CSS pixels at the native scene resolution.
export const DISPLAY_PIXEL = 2;
export const ALTITUDE_OFFSET = 0.4;

export function topDownFrame(width, height, scale, x, y) {
  const scaleX = Math.max(1, Math.round(width / DISPLAY_PIXEL)) / width;
  const scaleY = Math.max(1, Math.round(height / DISPLAY_PIXEL)) / height;
  const dx = Math.round((width / 2 - x * scale) * scaleX);
  const dy = Math.round((height / 2 - y * scale) * scaleY);
  return {
    width: Math.round(width * scaleX),
    height: Math.round(height * scaleY),
    scaleX,
    scaleY,
    dx,
    dy,
    point(px, py) {
      return {x: (px * scaleX - dx) / (scale * scaleX), y: (py * scaleY - dy) / (scale * scaleY)};
    },
  };
}

export function pixelEllipse(ctx, x, y, rx, ry, color, unit = 2) {
  ctx.fillStyle = color;
  const originX = Math.round(x / unit) * unit;
  const originY = Math.round(y / unit) * unit;
  const height = Math.max(0, Math.floor(ry / unit));
  for (let row = -height; row <= height; row++) {
    const distance = row * unit / Math.max(ry, unit);
    const cells = Math.floor(rx * Math.sqrt(1 - distance * distance) / unit);
    ctx.fillRect(originX - cells * unit, originY + row * unit, (cells * 2 + 1) * unit, unit);
  }
}
