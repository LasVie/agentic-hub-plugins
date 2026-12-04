"""负责人可调用的预检和发布工具。"""
from pathlib import Path
from runpy import run_path

ReviewStageTool = run_path(str(Path(__file__).resolve().parents[3] / "scripts" / "review_tools.py"))["ReviewStageTool"]


class ThreeWayPreflight(ReviewStageTool):
    def __init__(self):
        super().__init__("preflight", "three_way_preflight", "检查四个输入文件并写入绑定预检回执。")


class ThreeWayPublish(ReviewStageTool):
    def __init__(self):
        super().__init__("publish", "three_way_publish", "校验全部交接后生成中文交付文件。")
