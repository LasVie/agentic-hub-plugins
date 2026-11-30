"""将核验阶段绑定到 WorkSwarm 的结构化工具，不启动命令解释器。"""
import ctypes
from hashlib import sha256
import os
from pathlib import Path
from runpy import run_path
from string import ascii_letters

from openjiuwen.core.foundation.tool import Tool, ToolCard  # pyright: ignore[reportMissingImports]

_engine = run_path(str(Path(__file__).with_name('review.py')))
LOCAL_DRIVE_TYPES = {2, 3, 5, 6}  # 可移动、固定、光盘、内存磁盘


class ReviewStageTool(Tool):
    def __init__(self, stage, name, description):
        self.stage = stage
        super().__init__(ToolCard(
            id=name, name=name, description=description,
            input_params={
                'type': 'object',
                'properties': {
                    'input_dir': {'type': 'string', 'description': '用户明确授权的本地输入目录绝对路径'},
                    'output_dir': {'type': 'string', 'description': '用户明确授权的本地输出目录绝对路径'},
                },
                'required': ['input_dir', 'output_dir'],
                'additionalProperties': False,
            },
        ))

    async def invoke(self, inputs, **kwargs):
        keys = ('input_dir', 'output_dir')
        if not isinstance(inputs, dict) or set(inputs) != set(keys) or any(
            not valid_path(inputs[key]) for key in keys
        ):
            return failure('invalid_arguments', '只接受用户授权的两个本地目录绝对路径。')
        try:
            directories = tuple(Path(inputs[key]) for key in keys)
            if not all(local_drive(path) for path in directories):
                return nonlocal_failure()
            source, out = (path.resolve(strict=True) for path in directories)
            if not all(local_drive(path) for path in (source, out)):
                return nonlocal_failure()
            if self.stage == 'validate':
                verdict = _engine['preflight_document'](source, out)
                return {'success': verdict['status'] == 'ok', **verdict}
            destination = _engine['run'](self.stage, source, out)
            payload = destination.read_bytes()
            if not payload:
                return failure('invalid_result', '阶段产物为空；请勿继续交接。')
            return {
                'success': True, 'status': 'ok', 'code': 'stage_complete',
                'message': f'已写入并核对阶段产物：{destination.name}。',
                'absolute_path': str(destination), 'exists': True,
                'format': destination.suffix.lstrip('.'), 'size_bytes': len(payload),
                'sha256': sha256(payload).hexdigest(),
            }
        except _engine['ReviewError'] as exc:
            return {**failure(exc.code, str(exc), exc.status), 'file': exc.file, 'line': exc.line}
        except (OSError, ValueError, RuntimeError):
            return failure('io_error', '无法访问目录或确认安全写入；请检查权限与目录状态。')

    async def stream(self, inputs, **kwargs):
        yield await self.invoke(inputs, **kwargs)


def failure(code, message, status='unavailable'):
    return {'success': False, 'status': status, 'code': code, 'message': message}


def nonlocal_failure():
    return failure('nonlocal_directory', '请使用本地磁盘目录，不使用网络共享、映射的网络驱动器或无法识别的驱动器。')


def local_drive(path):
    if os.name != 'nt':
        return True
    drive = path.drive
    if len(drive) != 2 or drive[0] not in ascii_letters or drive[1] != ':':
        return False
    drive_type = ctypes.windll.kernel32.GetDriveTypeW(ctypes.c_wchar_p(path.anchor))  # pyright: ignore[reportAttributeAccessIssue]
    return drive_type in LOCAL_DRIVE_TYPES


def valid_path(value):
    if not isinstance(value, str) or any(ord(char) < 32 for char in value):
        return False
    path = Path(value)
    return path.is_absolute() and '..' not in path.parts and not value.startswith(('//', '\\\\'))
