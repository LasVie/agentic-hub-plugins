"""Turn black/white frame pairs from capture.mjs into transparent mascot images.

A pixel drawn over black is c*a, over white c*a + (1 - a); so a = 1 - (white - black) and c = black / a.
All frames are cropped to one square around the bee, so the still image and the animation line up.

Usage: python matte.py <frames-dir> <out-dir> [size=400] [duration-ms-per-frame=40]

The current hive output is kept in tools/mascot/hive/. The plugin does not ship it yet, because the released
host 0.2.9.beta3 has no appearance.mascot field.
"""

import sys
from pathlib import Path

import numpy as np
from PIL import Image


def matte(black: Path, white: Path) -> np.ndarray:
    b = np.asarray(Image.open(black).convert("RGB"), dtype=np.float32) / 255
    w = np.asarray(Image.open(white).convert("RGB"), dtype=np.float32) / 255
    alpha = np.clip(1 - (w - b).mean(axis=2), 0, 1)
    color = np.where(alpha[..., None] > 1e-3, b / np.maximum(alpha[..., None], 1e-3), 0)
    return np.dstack([np.clip(color, 0, 1), alpha])


def main() -> None:
    frames_dir, out_dir = Path(sys.argv[1]), Path(sys.argv[2])
    size = int(sys.argv[3]) if len(sys.argv) > 3 else 400
    duration = int(sys.argv[4]) if len(sys.argv) > 4 else 40
    pairs = sorted(frames_dir.glob("frame-*-black.png"))
    frames = [matte(path, path.with_name(path.name.replace("-black", "-white"))) for path in pairs]
    visible = np.any(np.stack([frame[..., 3] for frame in frames]) > 0.02, axis=0)
    rows, cols = np.where(visible)
    top, bottom, left, right = rows.min(), rows.max(), cols.min(), cols.max()
    side = int(max(bottom - top, right - left) * 1.06)
    cy, cx = (top + bottom) // 2, (left + right) // 2
    box = (cx - side // 2, cy - side // 2, cx - side // 2 + side, cy - side // 2 + side)
    images = []
    for frame in frames:
        image = Image.fromarray((frame * 255).round().astype(np.uint8), "RGBA").crop(box)
        images.append(image.resize((size, size), Image.Resampling.LANCZOS))
    out_dir.mkdir(parents=True, exist_ok=True)
    images[0].save(out_dir / "idle.png", optimize=True)
    images[0].save(out_dir / "fly.webp", save_all=True, append_images=images[1:], duration=duration, loop=0,
                   quality=80, method=6)
    print(f"{len(images)} frames, crop {box}, idle.png {(out_dir / 'idle.png').stat().st_size} B, "
          f"fly.webp {(out_dir / 'fly.webp').stat().st_size} B")


if __name__ == "__main__":
    main()
