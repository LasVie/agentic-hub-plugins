"""负责人可调用的预检和发布工具。"""
from pathlib import Path
from runpy import run_path

SeatingStageTool = run_path(str(Path(__file__).resolve().parents[3] / "scripts" / "seating_tools.py"))["SeatingStageTool"]


class SeatingPreflight(SeatingStageTool):
    def __init__(self):
        super().__init__("preflight", "seating_preflight", (
            "宴席座位专家团的第一步：先调用 build_team 组建团队，再用本工具检查用户授权的输入目录并在空输出目录写入预检回执。"
            "若被拒绝，只把原因原样告诉用户并结束：不得修改、去重或复制用户资料后换目录重试，不得手写任何交接文件或交付文件。"))


class SeatingPublish(SeatingStageTool):
    def __init__(self):
        super().__init__("publish", "seating_publish", (
            "仅在 intake、planner、verifier 三个成员任务都已用各自工具完成后调用，校验全部交接并生成中文座位表、餐食统计、座位卡和核验报告。"
            "失败时如实告诉用户并结束，不得手写交接文件或交付文件代替。"))
