#!/usr/bin/env python3
"""Explicit installation of upstream releases into this App's separate runtime."""

import argparse
import hashlib
import json
from pathlib import Path
import platform
import shutil
import subprocess
import sys
import tarfile
from tempfile import TemporaryDirectory
import urllib.request

BRUSH = 'brush-app-aarch64-apple-darwin.tar.xz'
BRUSH_BINARY_HASH = '8380ed40cce870025393e1ea0257e0752351c67a409d827b76dc75ec3a999a71'
ARTIFACTS = {
    BRUSH: (
        'https://github.com/ArthurBrussee/brush/releases/download/v0.3.0/brush-app-aarch64-apple-darwin.tar.xz',
        '65b2631398c839be3c1d4d7160fe2326389dec87830aac0710985e6690a1048c', 41_447_012),
    'pycolmap-4.2.1-cp312-cp312-macosx_14_0_arm64.whl': (
        'https://files.pythonhosted.org/packages/5a/1c/a3a80bb2a2b705b2e94074498fcd8a9de031f16a14fedaeb9a3628e7abb0/pycolmap-4.2.1-cp312-cp312-macosx_14_0_arm64.whl',
        '1cacb57103909bb0adec666b06122add8ea8024682d83fc5903145e01297f243', 20_785_309),
    'numpy-2.5.5-cp312-cp312-macosx_14_0_arm64.whl': (
        'https://files.pythonhosted.org/packages/8a/92/6de34324a266b73c04ba977db5864b9016500076b26f09078a565f527d34/numpy-2.5.5-cp312-cp312-macosx_14_0_arm64.whl',
        'a3856a97e48ed8371c680fb04120b99fbcc29f2076ebe6dc3deb34f77947c5ca', 5_513_680),
    'pillow-13.0.0-cp312-cp312-macosx_11_0_arm64.whl': (
        'https://files.pythonhosted.org/packages/39/4b/f2ed53d83aa44ac19599ac0a54897f867fafb95f406980d1e24083f8cbe3/pillow-13.0.0-cp312-cp312-macosx_11_0_arm64.whl',
        'fc481f742ccda20e9ed760b8f978dff50f2a4e9bc253ac167fb0a05b0783ef52', 4_852_329),
}
PACKAGES = {'numpy': '2.5.5', 'pycolmap': '4.2.1', 'Pillow': '13.0.0'}


def digest(path):
    with path.open('rb') as source:
        return hashlib.file_digest(source, 'sha256').hexdigest()


def download_artifact(path, url, size):
    request = urllib.request.Request(url, headers={'User-Agent': 'GaussianSplattingStudioRuntime/1.0'})
    with urllib.request.urlopen(request, timeout=60) as response, path.open('xb') as output:
        if not response.geturl().startswith('https://'):
            raise ValueError('运行文件必须通过 HTTPS 下载。')
        received = 0
        while block := response.read(1024 * 1024):
            received += len(block)
            if received > size:
                raise ValueError(f'文件大小超出预期：{path.name}')
            output.write(block)


def prepare_archives(archives, download, temporary):
    paths = {}
    for name, (url, sha, size) in ARTIFACTS.items():
        path = (temporary if download else archives) / name
        if download:
            download_artifact(path, url, size)
        if path.stat().st_size != size or digest(path) != sha:
            raise ValueError(f'运行文件 SHA-256 或大小不符：{name}')
        paths[name] = path
    return paths


def extract_brush(archive_path, brush):
    with tarfile.open(archive_path, mode='r:xz') as archive:
        member = archive.getmember('brush-app-aarch64-apple-darwin/brush_app')
        if not member.isfile() or member.size != 150_480_608:
            raise ValueError('Brush 压缩包中缺少预期的普通可执行文件。')
        with archive.extractfile(member) as binary, brush.open('xb') as output:
            shutil.copyfileobj(binary, output)
    if digest(brush) != BRUSH_BINARY_HASH:
        raise ValueError('Brush 可执行文件 SHA-256 不符。')
    brush.chmod(0o700)
    subprocess.run(['/usr/bin/codesign', '--verify', '--strict', str(brush)], check=True)
    if subprocess.check_output([str(brush), '--version'], text=True).strip() != 'brush-cli 0.3.0':
        raise ValueError('Brush 版本不符。')


def verify_runtime(runtime):
    if not (runtime / 'brush').is_file() or digest(runtime / 'brush') != BRUSH_BINARY_HASH:
        raise ValueError('现有运行目录的 Brush 文件不符，请保留该目录并选择新的安装目录。')
    python = runtime / 'venv' / 'bin' / 'python'
    inspection = 'import json, importlib.metadata as m; import numpy, PIL, pycolmap; print(json.dumps({p: m.version(p) for p in ("numpy", "pycolmap", "Pillow")}))'
    versions = json.loads(subprocess.check_output([str(python), '-I', '-B', '-c', inspection], text=True))
    if versions != PACKAGES:
        raise ValueError('现有运行目录的 Python 依赖版本不符，请保留该目录并选择新的安装目录。')


def install(runtime, archives, download):
    if runtime.is_symlink():
        raise ValueError('运行目录不得使用符号链接。')
    if runtime.exists():
        verify_runtime(runtime)
        return
    runtime.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    with TemporaryDirectory(prefix='.gaussian-studio-', dir=runtime.parent) as name:
        work = Path(name)
        paths = prepare_archives(archives, download, work)
        pending = work / 'runtime'
        pending.mkdir(mode=0o700)
        extract_brush(paths[BRUSH], pending / 'brush')
        subprocess.run([sys.executable, '-I', '-m', 'venv', str(pending / 'venv')], check=True)
        python = pending / 'venv' / 'bin' / 'python'
        wheels = [str(paths[name]) for name in ARTIFACTS if name.endswith('.whl')]
        subprocess.run([str(python), '-I', '-m', 'pip', '--disable-pip-version-check', 'install',
                        '--no-index', '--no-deps', '--no-cache-dir', '--only-binary=:all:',
                        *wheels], check=True)
        verify_runtime(pending)
        if runtime.exists() or runtime.is_symlink():
            raise ValueError('运行目录已由其他任务创建，安装没有覆盖它。')
        pending.rename(runtime)
    verify_runtime(runtime)


def main():
    parser = argparse.ArgumentParser(description='安装 AI 高斯重建工作室的本地运行组件。')
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument('--archives', type=Path, help='已下载的四个官方文件所在目录。')
    source.add_argument('--download', action='store_true', help='显式下载固定的官方运行文件。')
    parser.add_argument('--runtime', type=Path, default=Path.home() / 'Library' / 'Application Support'
                        / 'Gaussian Splatting Studio' / 'runtime', help='此应用独占的运行目录。')
    args = parser.parse_args()
    if platform.system() != 'Darwin' or platform.machine() != 'arm64' or sys.version_info[:2] != (3, 12):
        parser.error('安装需要 Apple Silicon macOS 和原生 arm64 Python 3.12。')
    try:
        runtime = args.runtime.expanduser().absolute()
        archives = args.archives.expanduser().resolve(strict=True) if args.archives else None
        install(runtime, archives, args.download)
    except (OSError, ValueError, subprocess.CalledProcessError, tarfile.TarError) as error:
        parser.exit(1, f'本地运行组件未就绪：{error}\n')
    print(f'本地运行组件已校验：{runtime}')


if __name__ == '__main__':
    main()
