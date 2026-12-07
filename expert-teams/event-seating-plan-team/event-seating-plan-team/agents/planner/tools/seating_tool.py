"""座位编排员可调用的固定阶段工具。"""
from pathlib import Path
from runpy import run_path

SeatingStageTool = run_path(str(Path(__file__).resolve().parents[3] / "scripts" / "seating_tools.py"))["SeatingStageTool"]


class SeatingPlan(SeatingStageTool):
    def __init__(self):
        super().__init__("plan", "seating_plan", "按硬性规则编排座位或载入用户座位表，写入编排交接。")
