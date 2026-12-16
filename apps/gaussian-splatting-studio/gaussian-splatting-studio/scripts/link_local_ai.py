"""Link this WorkSwarm project to an existing, dedicated loopback AI model."""

import argparse
import json
from pathlib import Path
import sys
from time import monotonic
from uuid import uuid4

from harnessless import Gateway, SETTINGS_DIR, _address, _approved_model, _model_base, _open_gateway, _valid_id


def main():
    parser = argparse.ArgumentParser(description="为高斯重建工作室绑定已在 WorkSwarm 中登记的本机模型。")
    parser.add_argument("--project-dir", required=True, type=Path, help="工作室绑定的 WorkSwarm 项目目录")
    parser.add_argument("--gateway", required=True, help="当前桌面 WebChannel，例如 ws://127.0.0.1:19000/ws")
    parser.add_argument("--api-base", required=True, help="本机推理服务 API，例如 http://127.0.0.1:24187/v1")
    parser.add_argument("--model-name", required=True, help="本机推理服务模型名")
    args = parser.parse_args()
    url = _address(args.gateway, {"ws", "wss"}, "/ws")
    base = _model_base(args.api_base)
    project = args.project_dir.resolve(strict=True)
    if not url or not base or not _valid_id(args.model_name) or not project.is_dir():
        raise ValueError("请输入本机 WebChannel、项目目录和本机模型配置。")

    with _open_gateway(url) as socket:
        gateway = Gateway(socket)
        gateway.wait(lambda row: row.get("event") == "connection.ack", monotonic() + 4)
        models = gateway.request("models.list", {}, monotonic() + 4).get("models", [])
    models = [model for model in models if _approved_model(model, args.model_name, base)]
    if len(models) != 1:
        raise ValueError("没有找到唯一的工作室专用本机模型。请先在 WorkSwarm 模型设置中添加 Gaussian Studio Local。")

    settings = project / SETTINGS_DIR
    if settings.is_symlink():
        raise ValueError("工作室设置目录必须直接位于当前项目内。")
    settings.mkdir(mode=0o700, exist_ok=True)
    path = settings / "ai-route.json"
    if path.is_symlink():
        raise ValueError("工作室路由文件必须直接位于当前项目内。")
    temporary = settings / f"ai-route-{uuid4().hex}.tmp"
    try:
        with temporary.open("x", encoding="utf-8") as file:
            json.dump({"model_id": models[0]["model_id"], "model_name": args.model_name, "api_base": base}, file)
            file.write("\n")
        temporary.replace(path)
    finally:
        temporary.unlink(missing_ok=True)
    print("已绑定本地模型。刷新工作室后可在配准检查点申请诊断。")


if __name__ == "__main__":
    try:
        main()
    except ValueError as error:
        sys.exit(str(error))
    except Exception:
        sys.exit("无法连接 WorkSwarm 或写入项目内的设置。请核对桌面应用、项目目录和本地 WebChannel。")
