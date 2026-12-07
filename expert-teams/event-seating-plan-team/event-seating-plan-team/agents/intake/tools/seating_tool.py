"""宾客名单整理员可调用的固定阶段工具。"""
from pathlib import Path
from runpy import run_path

SeatingStageTool = run_path(str(Path(__file__).resolve().parents[3] / "scripts" / "seating_tools.py"))["SeatingStageTool"]


class SeatingIntake(SeatingStageTool):
    def __init__(self):
        super().__init__("intake", "seating_intake", "归一化宾客名单、桌位和规则并写入资料交接。")
