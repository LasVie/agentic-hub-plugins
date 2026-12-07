"""宾客名单整理员可调用的固定阶段工具。"""
from pathlib import Path
from runpy import run_path

SeatingStageTool = run_path(str(Path(__file__).resolve().parents[3] / "scripts" / "seating_tools.py"))["SeatingStageTool"]


class SeatingIntake(SeatingStageTool):
    def __init__(self):
        super().__init__("intake", "seating_intake", "归一化宾客名单、桌位和规则并写入资料交接。只使用任务描述中「输入目录」「输出目录」两行给出的路径；缺少时用 send_message 向 team-leader 报告，不得改用其他目录或手写产物。")
