"""座位编排员可调用的固定阶段工具。"""
from pathlib import Path
from runpy import run_path

SeatingStageTool = run_path(str(Path(__file__).resolve().parents[3] / "scripts" / "seating_tools.py"))["SeatingStageTool"]


class SeatingPlan(SeatingStageTool):
    def __init__(self):
        super().__init__("plan", "seating_plan", "按硬性规则编排座位或载入用户座位表，写入编排交接。只使用任务描述中「输入目录」「输出目录」两行给出的路径；缺少时用 send_message 向 team-leader 报告，不得改用其他目录或手写产物。")
