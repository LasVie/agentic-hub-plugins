"""由一张主图生成浏览器、触屏和可遮罩 PWA 图标。"""

import argparse, re, math
from pathlib import Path
from common import main_guard, fresh_output, save_json


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("image")
    p.add_argument("output")
    p.add_argument("--name", default="我的应用")
    p.add_argument("--background", default="#ffffff")
    a = p.parse_args()
    try:
        from PIL import Image, ImageOps
    except ImportError:
        raise ValueError("运行需要 Pillow，请在 Python 环境中安装 Pillow 后重试")
    if not re.fullmatch(r"#[0-9A-Fa-f]{6}", a.background) or not a.name.strip():
        raise ValueError("需要非空应用名以及十六进制背景色，例如 #14325a")
    with Image.open(a.image) as source:
        if getattr(source, "n_frames", 1) > 1:
            raise ValueError("请选择静态主图")
        im = ImageOps.exif_transpose(source).convert("RGBA")
    bounds = im.getchannel("A").getbbox()
    if not bounds:
        raise ValueError("主图完全透明")
    im = im.crop(bounds)

    def padded(size, ratio, bg):
        cap = max(1, int(size * ratio))
        scale = cap / max(im.size)
        mark = im.resize(
            (max(1, round(im.width * scale)), max(1, round(im.height * scale))),
            Image.Resampling.LANCZOS,
        )
        out = Image.new("RGBA", (size, size), bg)
        out.alpha_composite(mark, ((size - mark.width) // 2, (size - mark.height) // 2))
        return out

    with fresh_output(a.output) as out:
        padded(64, 0.96, (0, 0, 0, 0)).save(
            out / "favicon.ico", sizes=[(16, 16), (32, 32), (48, 48), (64, 64)]
        )
        padded(180, 0.9, a.background).convert("RGB").save(out / "apple-touch-icon.png")
        icons = []
        for size, purpose, ratio in [
            (192, "any", 0.92),
            (512, "any", 0.92),
            (512, "maskable", 0.8 / math.sqrt(2)),
        ]:
            filename = f"icon-{size}-{purpose}.png"
            padded(size, ratio, a.background).convert("RGB").save(out / filename)
            icons.append(
                {
                    "src": filename,
                    "sizes": f"{size}x{size}",
                    "type": "image/png",
                    "purpose": purpose,
                }
            )
        save_json(
            out / "site.webmanifest",
            {
                "name": a.name,
                "short_name": a.name,
                "display": "standalone",
                "background_color": a.background,
                "theme_color": a.background,
                "icons": icons,
            },
        )
        (out / "head.html").write_text(
            '<link rel="icon" href="./favicon.ico" sizes="any">\n<link rel="apple-touch-icon" href="./apple-touch-icon.png">\n<link rel="manifest" href="./site.webmanifest">\n',
            encoding="utf-8",
        )
    print("图标、Web Manifest 与 HTML 引用片段已生成")


if __name__ == "__main__":
    main_guard(main)
