#!/usr/bin/env python3
"""Install verified optional vision dependencies into this App's private runtime."""

import argparse
import hashlib
import platform
import re
import shutil
import subprocess
import sys
import tarfile
from pathlib import Path
from tempfile import TemporaryDirectory


WHEEL = 'opencv_python_headless-4.13.0.92-cp37-abi3-macosx_13_0_arm64.whl'
YUNET = 'face_detection_yunet_2023mar.onnx'
LLAMA = 'llama-b12977-bin-macos-arm64.tar.gz'
MODEL = 'SmolVLM-256M-Instruct-Q8_0.gguf'
PROJECTOR = 'mmproj-SmolVLM-256M-Instruct-Q8_0.gguf'
FILES = {
    WHEEL: (46_247_192, '1a7d040ac656c11b8c38677cc8cccdc149f98535089dbe5b081e80a4e5903209'),
    YUNET: (232_589, '8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4'),
    LLAMA: (17_066_377, '3eca6041c3a4e1a42c56136c34b88c55f5dc52028b8947f3e688548de1d7b1c9'),
    MODEL: (175_054_528, '2a31195d3769c0b0fd0a4906201666108834848db768af11de1d2cef7cd35e65'),
    PROJECTOR: (103_769_856, '7e943f7c53f0382a6fc41b6ee0c2def63ba4fded9ab8ed039cc9e2ab905e0edd'),
}
LIBRARY = re.compile(r'lib(?:llama(?:-common)?|mtmd|ggml(?:-base|-cpu|-metal|-blas|-rpc)?)(?:\.\d+)*\.dylib\Z')


def verify_asset(path, name):
    size, digest = FILES[name]
    if path.is_symlink() or not path.is_file() or path.stat().st_size != size:
        raise ValueError(f'运行文件缺失或大小不符：{name}')
    with path.open('rb') as source:
        if hashlib.file_digest(source, 'sha256').hexdigest() != digest:
            raise ValueError(f'运行文件 SHA-256 不符：{name}')


def extract_runner(path, target):
    target.mkdir(mode=0o700)
    with tarfile.open(path, 'r:gz') as archive:
        members = {}
        for entry in archive.getmembers():
            parent, _, name = entry.name.rpartition('/')
            if parent == 'llama-b12977' and (name in ('llama-mtmd-cli', 'LICENSE') or LIBRARY.fullmatch(name)):
                if name in members:
                    raise ValueError('本机视觉工具压缩包包含重复条目。')
                members[name] = entry
        aliases = []
        for name, member in members.items():
            if member.isfile() and 0 < member.size <= 10_000_000:
                with archive.extractfile(member) as source, (target / name).open('xb') as output:
                    shutil.copyfileobj(source, output)
                (target / name).chmod(0o700 if name != 'LICENSE' else 0o600)
            elif member.issym() and LIBRARY.fullmatch(name) and LIBRARY.fullmatch(member.linkname):
                aliases.append((name, member.linkname))
            else:
                raise ValueError('本机视觉工具压缩包包含不支持的条目。')
        for name, destination in aliases:
            if destination not in members:
                raise ValueError('本机视觉工具压缩包缺少所需动态库。')
            (target / name).symlink_to(destination)
    runner = target / 'llama-mtmd-cli'
    subprocess.run(['/usr/bin/codesign', '--verify', '--strict', str(runner)], check=True)
    subprocess.run([str(runner), '--offline', '--help'], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def install(archives, runtime):
    target = runtime / 'visual'
    python = runtime / 'venv' / 'bin' / 'python'
    if not python.is_file():
        raise ValueError('请先安装本工作室的 PyCOLMAP 和 Brush 运行组件。')
    if target.exists() or target.is_symlink():
        raise ValueError('目标视觉运行目录已存在。保留该目录，修复时选用一个新运行目录。')
    for name in FILES:
        verify_asset(archives / name, name)
    with TemporaryDirectory(prefix='.gaussian-studio-visual-', dir=runtime) as directory:
        candidate = Path(directory) / 'visual'
        candidate.mkdir(mode=0o700)
        subprocess.run([str(python), '-I', '-m', 'pip', '--disable-pip-version-check', 'install', '--no-index',
                        '--no-deps', '--no-cache-dir', '--only-binary=:all:', '--target', str(candidate / 'opencv'),
                        str(archives / WHEEL)], check=True)
        for name in (YUNET, MODEL, PROJECTOR):
            shutil.copyfile(archives / name, candidate / name)
            verify_asset(candidate / name, name)
        extract_runner(archives / LLAMA, candidate / 'llama')
        subprocess.run([str(python), '-I', '-c',
                        'import sys; sys.path.insert(0, sys.argv[1]); import cv2; '
                        'assert cv2.__version__ == "4.13.0"; '
                        'assert cv2.FaceDetectorYN.create(sys.argv[2], "", (640,640)) is not None',
                        str(candidate / 'opencv'), str(candidate / YUNET)], check=True)
        if target.exists() or target.is_symlink():
            raise ValueError('另一个任务已准备视觉组件，安装没有覆盖它。')
        candidate.rename(target)
    return target


def main():
    parser = argparse.ArgumentParser(description='从已下载的固定版本文件安装本机物体识别与朝向组件。')
    parser.add_argument('--archives', type=Path, required=True, help='五个已下载的官方文件所在目录。')
    parser.add_argument('--runtime', type=Path,
                        default=Path.home() / 'Library' / 'Application Support' / 'Gaussian Splatting Studio' / 'runtime')
    args = parser.parse_args()
    if platform.system() != 'Darwin' or platform.machine() != 'arm64' or sys.version_info[:2] != (3, 12):
        parser.error('需要 Apple Silicon macOS 和原生 arm64 Python 3.12。')
    try:
        target = install(args.archives.expanduser().resolve(strict=True), args.runtime.expanduser().resolve(strict=True))
    except (OSError, ValueError, subprocess.CalledProcessError, tarfile.TarError) as error:
        parser.exit(1, f'本机视觉组件未就绪：{error}\n')
    print(f'本机视觉组件已校验：{target}')


if __name__ == '__main__':
    main()
