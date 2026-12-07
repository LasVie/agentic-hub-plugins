"""独立复核员可调用的固定阶段工具。"""
from pathlib import Path
from runpy import run_path

SeatingStageTool = run_path(str(Path(__file__).resolve().parents[3] / "scripts" / "seating_tools.py"))["SeatingStageTool"]


class SeatingVerify(SeatingStageTool):
    def __init__(self):
        super().__init__("verify", "seating_verify", "从原始资料独立重查每条规则与每桌统计，写入复核交接。")
