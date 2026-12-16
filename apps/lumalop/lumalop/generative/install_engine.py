"""安装本机专用的 FLUX.2 Klein 生成引擎；不读取或传输照片。"""

import argparse
import hashlib
import json
import os
from pathlib import Path
import platform
import shutil
import subprocess
import sys
import tempfile
import zipfile
from concurrent.futures import ThreadPoolExecutor


ROOT = Path.home() / "Library/Application Support/LumaLop/engines/klein4b-v1"
RELEASE = "master-1221-9e2415c"
ARCHIVE = "sd-master-9e2415c-bin-Darwin-macOS-26.7.3-arm64.zip"
FILES = {
    "runtime.zip": (
        f"https://github.com/leejet/stable-diffusion.cpp/releases/download/{RELEASE}/{ARCHIVE}",
        48482591,
        "558b0c3712e6158b0c27eedac4410d194a241b460f00161d175271e518e653b4",
    ),
    "klein.gguf": (
        "https://huggingface.co/leejet/FLUX.2-klein-4B-GGUF/resolve/3b1f5a9dc3abb32238b053aeb3d823c30afdacbd/flux-2-klein-4b-Q4_0.gguf",
        2460378560,
        "d1023499ef3f2f82ff7c50e6778495195c1b6cc34835741778868428111f9ff4",
    ),
    "qwen.gguf": (
        "https://huggingface.co/unsloth/Qwen3-4B-GGUF/resolve/22c9fc8a8c7700b76a1789366280a6a5a1ad1120/Qwen3-4B-Q4_0.gguf",
        2375773472,
        "92f4a83cdfe691b216a949f915e47f35f0ed85b833aa03490c719160ac5cdf7a",
    ),
    "vae.safetensors": (
        "https://huggingface.co/Comfy-Org/flux2-klein-4B/resolve/5b3abca5c0dc1ecd4eaf3340868d09063fc1c965/split_files/vae/flux2-vae.safetensors",
        336211292,
        "868fe7b343cc8f3a19dbcfcafbc3d5f888802be3f89bd81b65b3621a066ce8f3",
    ),
}


def digest(path):
    sha = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(8 * 1024 * 1024), b""):
            sha.update(chunk)
    return sha.hexdigest()


def download_ranges(url, size, part):
    """Append verified HTTP ranges; retain separately completed pieces after interruption."""
    start = part.stat().st_size if part.exists() else 0
    chunk = 4 * 1024 * 1024
    cache = ROOT / (part.name + ".pieces")
    cache.mkdir(exist_ok=True)
    retained = {}
    for data in cache.iterdir():
        ends = data.name.split("-")
        if len(ends) == 2 and all(v.isdecimal() for v in ends):
            first, last = map(int, ends)
            if start <= first <= last < size and data.stat().st_size == last - first + 1:
                retained[first] = last
    segments = []
    pos = start
    for first, last in sorted(retained.items()):
        if first < pos:
            continue
        while pos < first:
            end = min(pos + chunk, first) - 1
            segments.append((pos, end))
            pos = end + 1
        segments.append((first, last))
        pos = last + 1
    while pos < size:
        last = min(pos + chunk, size) - 1
        segments.append((pos, last))
        pos = last + 1

    def fetch(segment):
        first, last = segment
        data = cache / f"{first}-{last}"
        if data.is_file() and data.stat().st_size == last - first + 1:
            return data
        tmp = data.with_suffix(".download")
        headers = data.with_suffix(".headers")
        subprocess.run(
            [
                "/usr/bin/curl",
                "--fail",
                "--location",
                "--silent",
                "--show-error",
                "--connect-timeout",
                "30",
                "--speed-limit",
                "250",
                "--speed-time",
                "180",
                "--max-time",
                "900",
                "--retry",
                "3",
                "--retry-all-errors",
                "--range",
                f"{first}-{last}",
                "--max-filesize",
                str(last - first + 1),
                "--dump-header",
                str(headers),
                "--output",
                str(tmp),
                url + f"?download=true&part={first}-{last}",
            ],
            check=True,
        )
        expected = f"content-range: bytes {first}-{last}/{size}"
        if (
            expected not in headers.read_text(encoding="latin-1").lower().splitlines()
            or tmp.stat().st_size != last - first + 1
        ):
            raise RuntimeError("下载服务器返回的模型分段无效。")
        headers.unlink()
        tmp.replace(data)
        return data

    with part.open("ab") as dest, ThreadPoolExecutor(max_workers=12) as workers:
        for data in workers.map(fetch, segments):
            with data.open("rb") as src:
                shutil.copyfileobj(src, dest)
            dest.flush()
            data.unlink()


def download(name):
    url, size, sha = FILES[name]
    target = ROOT / name
    if target.is_file():
        if target.stat().st_size == size and digest(target) == sha:
            return
        raise RuntimeError(f"{name} 已存在但校验失败，请检查文件后重试。")
    part = ROOT / (name + ".part")
    print(f"正在校验或下载 {name}", flush=True)
    if size > 32_000_000 and (not part.exists() or part.stat().st_size < size):
        download_ranges(url, size, part)
    elif not part.exists() or part.stat().st_size < size:
        subprocess.run(
            [
                "/usr/bin/curl",
                "--fail",
                "--location",
                "--silent",
                "--show-error",
                "--connect-timeout",
                "30",
                "--retry",
                "3",
                "--retry-all-errors",
                "--continue-at",
                "-",
                "--output",
                str(part),
                url,
            ],
            check=True,
        )
    if part.stat().st_size != size or digest(part) != sha:
        raise RuntimeError(f"{name} 下载字节数或 SHA-256 不符，未启用引擎。")
    part.replace(target)


def install():
    if platform.system() != "Darwin" or platform.machine() != "arm64":
        raise RuntimeError("该安装器适用于 Apple Silicon Mac。")
    system_version = platform.mac_ver()[0].split(".", 1)[0]
    if not system_version.isdecimal() or int(system_version) < 26:
        raise RuntimeError("此固定版本的 FLUX 运行时需要 macOS 26.0 或更高版本；可选用轻量参考风格引擎。")
    ROOT.mkdir(parents=True, exist_ok=True, mode=0o700)
    import fcntl

    with (ROOT / ".installation.lock").open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as exc:
            raise RuntimeError("已有安装正在进行。") from exc
        remaining = sum(
            max(
                0,
                spec[1]
                - max(
                    (
                        p.stat().st_size
                        for p in (ROOT / name, ROOT / (name + ".part"))
                        if p.is_file()
                    ),
                    default=0,
                ),
            )
            for name, spec in FILES.items()
        )
        if shutil.disk_usage(ROOT).free < remaining + 768 * 1024 * 1024:
            raise RuntimeError("本机剩余空间不足；请提供可用空间后重试。")
        with ThreadPoolExecutor(max_workers=4) as pool:
            list(pool.map(download, FILES))
        receipt = {"runtime": RELEASE, "files": {n: v[2] for n, v in FILES.items()}}
        target = ROOT / "runtime"
        if not target.exists():
            with tempfile.TemporaryDirectory(dir=ROOT, prefix=".extract-") as tmp:
                staging = Path(tmp) / "runtime"
                staging.mkdir()
                with zipfile.ZipFile(ROOT / "runtime.zip") as archive:
                    for item in archive.infolist():
                        name = Path(item.filename)
                        if name.is_absolute() or ".." in name.parts:
                            raise RuntimeError("引擎压缩包路径无效。")
                        if item.is_dir():
                            continue
                        out = staging / name
                        out.parent.mkdir(parents=True, exist_ok=True)
                        with archive.open(item) as source, out.open("xb") as dest:
                            shutil.copyfileobj(source, dest)
                        mode = (item.external_attr >> 16) & 0o777
                        out.chmod(mode or 0o644)
                executables = list(staging.rglob("sd-cli"))
                if len(executables) != 1:
                    raise RuntimeError("未找到唯一的生成引擎程序。")
                executables[0].chmod(0o755)
                staging.rename(target)
        (binary,) = target.rglob("sd-cli")
        subprocess.run([str(binary), "--version"], stdout=subprocess.DEVNULL, check=True)
        receipt["binary"] = str(binary.relative_to(ROOT))
        receipt["binarySha256"] = digest(binary)
        receipt_path = ROOT / "installation.json"
        pending = ROOT / "installation.json.new"
        pending.write_text(json.dumps(receipt, ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(pending, receipt_path)
        print(f"校验成功，生成引擎已安装在 {ROOT}", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--install", action="store_true", help="下载约 5.22 GB 并校验安装")
    if not parser.parse_args().install:
        parser.print_help()
        sys.exit(0)
    try:
        install()
    except (RuntimeError, OSError, subprocess.SubprocessError, ValueError) as exc:
        sys.exit(f"生成引擎安装失败：{exc}")
