"""三单匹配员可调用的固定阶段工具。"""
from pathlib import Path
from runpy import run_path

ReviewStageTool = run_path(str(Path(__file__).resolve().parents[3] / "scripts" / "review_tools.py"))["ReviewStageTool"]


class ThreeWayMatch(ReviewStageTool):
    def __init__(self):
        super().__init__("match", "three_way_match", "汇总明确引用并写入匹配交接。")
