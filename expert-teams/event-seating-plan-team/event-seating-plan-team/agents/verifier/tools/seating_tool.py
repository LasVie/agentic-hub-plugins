"""独立复核员可调用的固定阶段工具。"""
from pathlib import Path
from runpy import run_path

SeatingStageTool = run_path(str(Path(__file__).resolve().parents[3] / "scripts" / "seating_tools.py"))["SeatingStageTool"]


class SeatingVerify(SeatingStageTool):
    def __init__(self):
        super().__init__("verify", "seating_verify", "从原始资料独立重查每条规则与每桌统计，写入复核交接。只使用任务描述中「输入目录」「输出目录」两行给出的路径；缺少时用 send_message 向 team-leader 报告，不得改用其他目录或手写产物。")
