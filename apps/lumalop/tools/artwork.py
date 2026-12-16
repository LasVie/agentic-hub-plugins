"""Draw the original LumaLop mark at high resolution with Pillow."""

from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
size = 768
field = Image.new("RGB", (size, size))
px = field.load()
for y in range(size):
    for x in range(size):
        u, v = x / size, y / size
        k = max(0, 1 - ((u - 0.22) ** 2 + (v - 0.12) ** 2) ** 0.5)
        px[x, y] = (
            int(66 + 74 * k + 24 * v),
            int(46 + 45 * k + 10 * v),
            int(87 + 55 * k + 8 * v),
        )
face = Image.new("RGBA", field.size)


def ear(x, y, angle):
    im = Image.new("RGBA", (156, 323))
    d = ImageDraw.Draw(im)
    d.ellipse((13, 12, 144, 311), fill="#fff1e6")
    d.ellipse((52, 49, 111, 263), fill="#eeb8c0")
    im = im.rotate(angle, Image.Resampling.BICUBIC, expand=True)
    face.alpha_composite(im, (x, y))


ear(220, 106, 8)
ear(319, 117, -31)
d = ImageDraw.Draw(face)
d.ellipse((160, 318, 581, 599), fill="#fff2e6")
d.ellipse((228, 451, 272, 477), fill="#f0bdbe")
d.ellipse((472, 451, 516, 477), fill="#f0bdbe")
for x in (294, 430):
    d.ellipse((x, 438, x + 17, 458), fill="#50354e")
d.polygon([(358, 464), (383, 464), (371, 477)], fill="#bd7f88")
d.arc((347, 467, 372, 490), 2, 126, fill="#ac777c", width=4)
d.arc((371, 467, 398, 490), 54, 178, fill="#ac777c", width=4)
d.polygon(
    [
        (590, 182),
        (600, 217),
        (632, 227),
        (600, 239),
        (590, 273),
        (578, 239),
        (548, 227),
        (579, 217),
    ],
    fill="#f9d6aa",
)
d.ellipse((167, 265, 181, 279), fill="#efc5cf")
face.resize((256, 256), Image.Resampling.LANCZOS).save(
    ROOT / "lumalop/assets/rabbit.png"
)
field = Image.alpha_composite(field.convert("RGBA"), face)
for p in (ROOT / "icon.png", ROOT / "lumalop/assets/app-icon.png"):
    field.resize((512, 512), Image.Resampling.LANCZOS).convert("RGB").save(
        p, optimize=True
    )
