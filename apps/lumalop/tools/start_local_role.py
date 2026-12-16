"""Restart the verified LumaLop model in its own loopback slot for manual testing."""

import argparse
import hashlib
import json
from pathlib import Path
import socket
import subprocess
import time
from urllib.error import URLError
from urllib.request import ProxyHandler, build_opener

HOST, PORT = "127.0.0.1", 24261
MODEL_ID = "lumalop-local"
QWEN_SHA = "74a4da8c9fdbcd15bd1f6d01d621410d31c6fc00986f5eb687824e7b93d7a9db"


def report_route(opener):
    try:
        with opener.open(f"http://{HOST}:{PORT}/v1/models", timeout=2) as response:
            return [row["id"] for row in json.load(response)["data"]]
    except (URLError, OSError, KeyError, ValueError):
        return []


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("runtime", type=Path, help="LumaLop 专用 role-runtime 目录")
    args = parser.parse_args()
    runtime = args.runtime.resolve(strict=True)
    opener = build_opener(ProxyHandler({}))
    if MODEL_ID in report_route(opener):
        print("LumaLop 的本机专用模型已就绪。")
        return
    with socket.socket() as probe:
        if probe.connect_ex((HOST, PORT)) == 0:
            raise SystemExit("专用端口已在使用或仍在启动，请稍后重试。")
    model = runtime / "qwen25.gguf"
    verified = hashlib.sha256()
    with model.open("rb") as handle:
        for part in iter(lambda: handle.read(2**20), b""):
            verified.update(part)
    if verified.hexdigest() != QWEN_SHA:
        raise SystemExit("本机 Qwen 模型的校验值与测试版本不一致。")
    binary = runtime / "llama-b12977" / "llama-server"
    command = [
        str(binary),
        "-m",
        str(model),
        "--host",
        HOST,
        "--port",
        str(PORT),
        "--alias",
        MODEL_ID,
        "-c",
        "4096",
        "-np",
        "1",
        "-ngl",
        "0",
        "-t",
        "4",
    ]
    with (runtime / "llama.log").open("ab") as log:
        child = subprocess.Popen(
            command,
            cwd=binary.parent,
            stdout=log,
            stderr=log,
            stdin=subprocess.DEVNULL,
            start_new_session=True,
        )
    (runtime / "pid").write_text(str(child.pid), encoding="ascii")
    for _ in range(45):
        if MODEL_ID in report_route(opener):
            print("LumaLop 的本机专用模型已就绪。")
            return
        if child.poll() is not None:
            break
        time.sleep(1)
    raise SystemExit("模型尚未就绪。请检查专用目录内的 llama.log。")


if __name__ == "__main__":
    main()
