"""本成员在 WorkSwarm 中可调用的核验工具。"""
from pathlib import Path
from runpy import run_path

ReviewStageTool = run_path(str(Path(__file__).resolve().parents[3] / "scripts" / "review_tools.py"))["ReviewStageTool"]


class TrainingPreflight(ReviewStageTool):
    def __init__(self):
        super().__init__('validate', 'training_preflight', '检查输入和空输出目录，不写入文件。')


class TrainingPublish(ReviewStageTool):
    def __init__(self):
        super().__init__('publish', 'training_publish', '校验复核产物后生成中文报告。')
