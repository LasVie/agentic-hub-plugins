"""独立技能包共用的本地输入及新目录输出约定。"""

import json
import sys
from contextlib import contextmanager
from pathlib import Path
from tempfile import TemporaryDirectory


def save_json(path, data):
    path.write_text(
        json.dumps(data, ensure_ascii=False, indent=2, allow_nan=False) + "\n",
        encoding="utf-8",
    )


@contextmanager
def fresh_output(target):
    target = Path(target).absolute()
    if target.exists() or target.is_symlink():
        raise ValueError("输出目录已经存在，请指定一个新目录")
    if not target.parent.is_dir():
        raise ValueError("输出目录的父目录不存在")
    with TemporaryDirectory(prefix=".skill-work-", dir=target.parent) as scratch:
        stage = Path(scratch)
        yield stage
        target.mkdir(exist_ok=False)
        published = []
        try:
            for item in stage.iterdir():
                dest = target / item.name
                item.rename(dest)
                published.append(dest)
        except BaseException:
            for path in reversed(published):
                path.rename(stage / path.name)
            target.rmdir()
            raise


def outside(source_dir, output):
    if Path(output).resolve().is_relative_to(Path(source_dir).resolve()):
        raise ValueError("请选择输入目录以外的新输出目录")


def main_guard(function):
    try:
        function()
    except (
        ValueError,
        OSError,
        KeyError,
        TypeError,
        IndexError,
        ArithmeticError,
    ) as error:
        print(f"未完成：{error}", file=sys.stderr)
        raise SystemExit(2)
