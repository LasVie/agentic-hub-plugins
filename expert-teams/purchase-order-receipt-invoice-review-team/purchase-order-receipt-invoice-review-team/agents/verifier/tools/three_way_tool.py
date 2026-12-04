"""独立复核员可调用的固定阶段工具。"""
from pathlib import Path
from runpy import run_path

ReviewStageTool = run_path(str(Path(__file__).resolve().parents[3] / "scripts" / "review_tools.py"))["ReviewStageTool"]


class ThreeWayVerify(ReviewStageTool):
    def __init__(self):
        super().__init__("verify", "three_way_verify", "从原始文件独立重算并验证匹配交接。")
