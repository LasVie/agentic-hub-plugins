"""本成员在 WorkSwarm 中可调用的核验工具。"""
from pathlib import Path
from runpy import run_path

ReviewStageTool = run_path(str(Path(__file__).resolve().parents[3] / "scripts" / "review_tools.py"))["ReviewStageTool"]


class TrainingCoverage(ReviewStageTool):
    def __init__(self):
        super().__init__('coverage', 'training_coverage', '验证资质交接并汇总班次人数缺口。')
