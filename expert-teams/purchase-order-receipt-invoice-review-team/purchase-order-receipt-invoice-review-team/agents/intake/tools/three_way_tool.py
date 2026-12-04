"""资料归集员可调用的固定阶段工具。"""
from pathlib import Path
from runpy import run_path

ReviewStageTool = run_path(str(Path(__file__).resolve().parents[3] / "scripts" / "review_tools.py"))["ReviewStageTool"]


class ThreeWayIntake(ReviewStageTool):
    def __init__(self):
        super().__init__("intake", "three_way_intake", "归一化输入并写入资料交接。")
