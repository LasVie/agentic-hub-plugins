"""安装仅供绒光修图使用的轻量本机神经生成环境。"""

import argparse
import hashlib
import os
from pathlib import Path
import platform
import subprocess
import sys

ROOT = Path.home() / "Library/Application Support/LumaLop/engines/magenta-v1"
MODELS = {
    "prediction.tflite": "df9578b4141ef1d826f33b5f8e6e8e31bdbbb507b4e1f7ccbd2547ac1299da42",
    "transfer.tflite": "53b5243ed5aa33e408db7976c8a8e51a90a0f7708fd122a31428cd00fbdf6aa6",
}


def verify(venv):
    for name, sha in MODELS.items():
        if hashlib.sha256((Path(__file__).parent / name).read_bytes()).hexdigest() != sha:
            raise RuntimeError("随包神经模型校验失败，请重新安装原始 App。")
    subprocess.run(
        [
            str(venv),
            "-c",
            "import sys\n"
            "from importlib.metadata import version\n"
            "from ai_edge_litert.interpreter import Interpreter\n"
            "from PIL import Image\n"
            "import numpy\n"
            "if version('ai-edge-litert') != '2.4.1':\n"
            "    sys.exit('推理库版本与应用不一致。')\n"
            "for path in sys.argv[1:]:\n"
            "    model = Interpreter(model_path=path, num_threads=1)\n"
            "    model.allocate_tensors()\n",
            *(str(Path(__file__).parent / name) for name in MODELS),
        ],
        stdin=subprocess.DEVNULL,
        check=True,
    )
    receipt = ROOT / "quick.verified.new"
    receipt.write_text("ai-edge-litert==2.4.1\n", encoding="utf-8")
    os.replace(receipt, ROOT / "quick.verified")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--install", action="store_true", help="在独立环境中安装本机推理依赖")
    parser.add_argument("--verify", action="store_true", help="只校验已安装的环境和随包模型")
    args = parser.parse_args()
    if not (args.install or args.verify):
        parser.print_help()
        sys.exit(0)
    try:
        if platform.system() != "Darwin" or platform.machine() != "arm64":
            raise RuntimeError("当前支持 Apple Silicon Mac。")
        ROOT.mkdir(parents=True, exist_ok=True, mode=0o700)
        python = ROOT / "python/bin/python"
        if args.install:
            if not python.exists():
                if not (3, 10) <= sys.version_info[:2] <= (3, 14):
                    raise RuntimeError("请使用本机 Python 3.10–3.14 运行安装器。")
                subprocess.run([sys.executable, "-m", "venv", str(ROOT / "python")], check=True)
            subprocess.run(
                [
                    str(python),
                    "-m",
                    "pip",
                    "install",
                    "--only-binary=:all:",
                    "--retries",
                    "3",
                    "--timeout",
                    "90",
                    "ai-edge-litert==2.4.1",
                    "Pillow>=10.1,<14",
                    "numpy>=1.26,<3",
                ],
                check=True,
            )
        verify(python)
        print("轻量神经生成引擎已就绪。照片仅在本机处理。")
    except (OSError, RuntimeError, subprocess.SubprocessError) as exc:
        sys.exit(f"轻量引擎安装或核对失败：{exc}")
