"""本成员在 WorkSwarm 中可调用的核验工具。"""
from pathlib import Path
from runpy import run_path

ReviewStageTool = run_path(str(Path(__file__).resolve().parents[3] / "scripts" / "review_tools.py"))["ReviewStageTool"]


class TrainingQualify(ReviewStageTool):
    def __init__(self):
        super().__init__('qualify', 'training_qualify', '逐人核验培训有效期并写入资质交接。')
