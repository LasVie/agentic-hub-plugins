"""Render the storefront images: workswarm-theme/assets/avatar.png and workswarm-theme/assets/preview.png.

    python tools/storefront/build_storefront.py

The avatar is avatar.svg next to this script (stacked wallpapers on deep blue). The preview lays the four
built-in themes out in a grid. Both are rendered by the local headless Chromium, so the SVGs draw
exactly as in the browser. Limits follow the host's system plugin package guide section 4:
avatar PNG at most 1 MB, preview PNG at most 5 MB (SkillHub recompresses it to 2 MB).
"""

from __future__ import annotations

import json
import os
import subprocess
import tempfile
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
ASSETS = ROOT / "workswarm-theme" / "assets"
THEMES = ASSETS / "themes"
AVATAR_SVG = Path(__file__).with_name("avatar.svg")
CHROME = os.environ.get("CHROME_HEADLESS_SHELL", "chrome-headless-shell")
AVATAR_LIMIT = 1024 * 1024
PREVIEW_LIMIT = 5 * 1024 * 1024
#: Built-in themes in settings order, with the picture and the caption that represent each one.
TILES = (
    ("workswarm-theme-research-terminal", "preview.svg", "系统自检式开场 · 分子晶格动态背景"),
    ("workswarm-theme-blueprint", "background.svg", "工程蓝图静态背景，适合长时间工作"),
    ("workswarm-theme-aurora", "poster.svg", "流动极光背景 · 问候开场"),
    ("workswarm-theme-hive", "preview.jpg", "3D 小蜜蜂开场 · 开场音乐"),
)


def _screenshot(page: Path, target: Path, width: int, height: int) -> None:
    """Render a local page with headless Chromium and save it as an optimized RGB PNG."""
    with tempfile.TemporaryDirectory(prefix="workswarm-storefront-") as work:
        shot = Path(work) / "shot.png"
        subprocess.run([str(CHROME), f"--user-data-dir={Path(work) / 'profile'}", "--hide-scrollbars",
                        "--allow-file-access-from-files", f"--window-size={width},{height}", "--virtual-time-budget=4000",
                        f"--screenshot={shot}", page.as_uri()],
                       check=True, capture_output=True, timeout=120)
        Image.open(shot).convert("RGB").save(target, optimize=True)


def build_avatar(size: int = 512) -> Path:
    """The stacked-wallpapers icon from avatar.svg, full bleed so any rounded crop works."""
    target = ASSETS / "avatar.png"
    _screenshot(AVATAR_SVG, target, size, size)
    return target


PREVIEW_HTML = """<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><style>
html, body {{ margin: 0; width: 1600px; height: 1000px; overflow: hidden;
  font-family: -apple-system, 'PingFang SC', 'Segoe UI', sans-serif; }}
body {{ background: radial-gradient(circle at 18% 0%, #2a1d0a 0%, #0f172a 55%, #0b1020 100%); color: #f1f5f9; }}
header {{ position: absolute; left: 72px; top: 52px; }}
h1 {{ margin: 0; font-size: 46px; font-weight: 700; letter-spacing: -0.5px; }}
h1 small {{ margin-left: 16px; font-size: 24px; font-weight: 500; color: #94a3b8; }}
p {{ margin: 10px 0 0; font-size: 22px; color: #cbd5e1; }}
main {{ position: absolute; left: 72px; right: 72px; top: 196px; bottom: 56px;
  display: grid; grid-template-columns: 1fr 1fr; grid-template-rows: 1fr 1fr; gap: 28px; }}
figure {{ position: relative; margin: 0; border-radius: 18px; overflow: hidden;
  box-shadow: 0 14px 40px rgba(0, 0, 0, 0.45); background: #111827; }}
figure img {{ width: 100%; height: 100%; object-fit: cover; display: block; }}
figcaption {{ position: absolute; left: 0; right: 0; bottom: 0; padding: 14px 22px;
  background: rgba(2, 6, 23, 0.74); font-size: 26px; font-weight: 600; }}
figcaption span {{ margin-left: 14px; font-size: 18px; font-weight: 400; color: #cbd5e1; }}
</style></head><body>
<header><h1>主题壁纸<small>Theme Wallpaper</small></h1>
<p>动态背景 · 界面配色 · 主页吉祥物 · 启动开场动画　内置 4 套主题，可导入主题包</p></header>
<main>{tiles}</main>
</body></html>
"""


def build_preview() -> Path:
    tiles = []
    for theme_id, picture, caption in TILES:
        manifest = json.loads((THEMES / theme_id / "theme.json").read_text(encoding="utf-8"))
        tiles.append(f'<figure><img src="{(THEMES / theme_id / picture).as_uri()}" alt="">'
                     f'<figcaption>{manifest["name"]}<span>{caption}</span></figcaption></figure>')
    target = ASSETS / "preview.png"
    with tempfile.TemporaryDirectory(prefix="workswarm-storefront-page-") as work:
        page = Path(work) / "preview.html"
        page.write_text(PREVIEW_HTML.format(tiles="".join(tiles)), encoding="utf-8")
        _screenshot(page, target, 1600, 1000)
    return target


def main() -> None:
    for path, limit in ((build_avatar(), AVATAR_LIMIT), (build_preview(), PREVIEW_LIMIT)):
        size = path.stat().st_size
        if size > limit:
            raise SystemExit(f"{path.name} is {size} bytes, over the {limit} byte limit")
        print(f"{path.relative_to(ROOT)}  {Image.open(path).size}  {size} bytes")


if __name__ == "__main__":
    main()
