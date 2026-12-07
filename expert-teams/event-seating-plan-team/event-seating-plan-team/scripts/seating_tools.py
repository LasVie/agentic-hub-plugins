"""将座位编排与复核阶段绑定到 WorkSwarm 结构化工具，不启动命令解释器。"""
import ctypes
from hashlib import sha256
import os
from pathlib import Path
from runpy import run_path
from string import ascii_letters

from openjiuwen.core.foundation.tool import Tool, ToolCard  # pyright: ignore[reportMissingImports]

_engine = run_path(str(Path(__file__).with_name("seating.py")))
LOCAL_DRIVE_TYPES = {2, 3, 5, 6}
LEADER_STOP = ("下一步：把上述原因原样告诉用户并结束本次运行，请用户修正资料后使用新的空输出目录重新开始。"
               "不要修改、去重或复制用户资料后换目录重试，也不要手写任何交接文件或座位表、餐食统计、座位卡、核验报告。")
MEMBER_STOP = "下一步：用 send_message 把此错误原样报告给 team-leader 并停止；不要改用其他目录、终端或手写产物。"


class SeatingStageTool(Tool):
    def __init__(self, stage, name, description):
        self.stage = stage
        super().__init__(ToolCard(
            id=name,
            name=name,
            description=description,
            input_params={
                "type": "object",
                "properties": {
                    "input_dir": {"type": "string", "description": "用户明确授权的本地输入目录绝对路径"},
                    "output_dir": {"type": "string", "description": "用户明确授权的本地输出目录绝对路径"},
                },
                "required": ["input_dir", "output_dir"],
                "additionalProperties": False,
            },
        ))

    async def invoke(self, inputs, **kwargs):
        if os.name != "nt":
            return failure("unsupported_platform", "本版本只在可验证本地磁盘类型的 Windows 主机上运行。")
        keys = ("input_dir", "output_dir")
        if not isinstance(inputs, dict) or set(inputs) != set(keys) or any(
            not valid_path(inputs[key]) for key in keys
        ):
            return failure("invalid_arguments", "只接受用户授权的两个本地目录绝对路径。")
        try:
            raw_paths = tuple(Path(inputs[key]) for key in keys)
            if not all(local_drive(path) for path in raw_paths):
                return nonlocal_failure()
            input_dir, output_dir = (path.resolve(strict=True) for path in raw_paths)
            if not all(local_drive(path) for path in (input_dir, output_dir)):
                return nonlocal_failure()
            if (input_dir == output_dir or input_dir in output_dir.parents
                    or output_dir in input_dir.parents):
                return failure("overlapping_directories", "输入目录和输出目录必须彼此独立，不能相同或互相包含。")
            result = _engine["run"](self.stage, input_dir, output_dir)
            if isinstance(result, dict):
                mode = "按名单编排" if result["mode"] == "plan" else "复核已有座位表"
                header = (f"输入目录：{result['input_dir']}\n输出目录：{result['output_dir']}\n"
                          f"预检回执：{result['absolute_path']}")
                return {"success": True, **result, "task_header": header, "message": (
                    f"输入预检通过（{mode}），已写入目录绑定回执。下一步：若尚未调用 build_team 先调用；"
                    "然后每次只创建一个成员任务，依次为 intake → planner → verifier，"
                    f"每个任务描述开头逐字写入以下三行：\n{header}")}
            payload = result.read_bytes()
            if not payload:
                return failure("invalid_result", "阶段产物为空；请勿继续交接。")
            return {
                "success": True,
                "status": "ok",
                "code": "stage_complete",
                "message": f"已写入并核对阶段产物：{result.name}。" + (
                    f"实际结果：{summary}。" if (summary := _engine["stage_summary"](result)) else ""),
                "absolute_path": str(result),
                "exists": True,
                "format": result.suffix.lstrip("."),
                "size_bytes": len(payload),
                "sha256": sha256(payload).hexdigest(),
            }
        except _engine["SeatingError"] as error:
            return {
                **failure(error.code, f"{error}。{self.next_step()}", error.status),
                "file": error.file,
                "line": error.line,
            }
        except (OSError, ValueError, RuntimeError):
            return failure("io_error", f"无法访问目录或确认安全写入；请检查权限与目录状态。{self.next_step()}")

    def next_step(self):
        return LEADER_STOP if self.stage in ("preflight", "publish") else MEMBER_STOP

    async def stream(self, inputs, **kwargs):
        yield await self.invoke(inputs, **kwargs)


def failure(code, message, status="unavailable"):
    return {"success": False, "status": status, "code": code, "message": message}


def nonlocal_failure():
    return failure("nonlocal_directory", "请使用本地磁盘目录，不使用网络共享、映射网络驱动器或无法识别的驱动器。")


def local_drive(path):
    if os.name != "nt":
        return False
    drive = path.drive
    if len(drive) != 2 or drive[0] not in ascii_letters or drive[1] != ":":
        return False
    drive_type = ctypes.windll.kernel32.GetDriveTypeW(ctypes.c_wchar_p(path.anchor))  # pyright: ignore[reportAttributeAccessIssue]
    return drive_type in LOCAL_DRIVE_TYPES


def valid_path(value):
    if not isinstance(value, str) or any(ord(char) < 32 for char in value):
        return False
    path = Path(value)
    return path.is_absolute() and ".." not in path.parts and not value.startswith(("//", "\\\\"))
