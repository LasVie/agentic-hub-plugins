"""负责人可调用的预检和发布工具。"""
from pathlib import Path
from runpy import run_path

SeatingStageTool = run_path(str(Path(__file__).resolve().parents[3] / "scripts" / "seating_tools.py"))["SeatingStageTool"]


class SeatingPreflight(SeatingStageTool):
    def __init__(self):
        super().__init__("preflight", "seating_preflight", "检查宾客、桌位和规则文件并写入绑定预检回执。")


class SeatingPublish(SeatingStageTool):
    def __init__(self):
        super().__init__("publish", "seating_publish", "校验全部交接后生成中文座位表、餐食统计、座位卡和核验报告。")
