"""本成员在 WorkSwarm 中可调用的核验工具。"""
from pathlib import Path
from runpy import run_path

ReviewStageTool = run_path(str(Path(__file__).resolve().parents[3] / "scripts" / "review_tools.py"))["ReviewStageTool"]


class TrainingVerify(ReviewStageTool):
    def __init__(self):
        super().__init__('verify', 'training_verify', '按原始输入复算并校核两份交接。')
