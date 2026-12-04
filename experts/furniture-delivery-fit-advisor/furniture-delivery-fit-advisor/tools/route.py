"""刚性长方体家具在明确摆放姿态下的直线净空复核。"""

from typing import Annotated, Literal

from openjiuwen.core.foundation.tool import Tool, ToolCard
from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator


class InputModel(BaseModel):
    model_config = ConfigDict(
        extra="forbid", allow_inf_nan=False, str_strip_whitespace=True
    )


Unit = Literal["mm", "cm", "m"]
Size = Annotated[float, Field(gt=0, le=100000, strict=True)]
Allowance = Annotated[float, Field(ge=0, le=1000, strict=True)]
Label = Annotated[str, Field(min_length=1, max_length=120)]
Pose = Literal["LWH", "WLH", "LHW", "HLW", "WHL", "HWL"]
MM = {"mm": 1, "cm": 10, "m": 1000}
ZONE_QUESTIONS = {
    "转角": "请量转角前后两段最窄净宽、转角平台长宽、突出物与最低净高，附俯视草图。转动扫过的空间需现场复核。",
    "楼梯": "请量扶手内侧净宽、平台长宽、梯段最低净高并标出坡向与转折。请由配送方现场复尺。",
    "换姿区": "请量换姿区净长宽高，确认前后姿态与可用旋转空间，交配送方核实。",
}
LABELS = {"depth": "前进方向", "width": "横向", "height": "竖向"}


class Parcel(InputModel):
    name: Label
    unit: Unit
    state: Literal["带包装", "已拆包装", "已验证拆件", "待确认"]
    length: Size | None = Field(None, description="物件长 L，未知留空；不得从照片猜测")
    width: Size | None = Field(None, description="物件宽 W")
    height: Size | None = Field(None, description="物件高 H")
    poses: list[Pose] = Field(
        default_factory=list,
        max_length=6,
        description="已获准的摆法，三字母依次为前进、横向、竖向；LWH 和 WLH 为直立两种朝向",
    )

    @model_validator(mode="after")
    def distinct(self):
        if len(self.poses) != len(set(self.poses)):
            raise ValueError("摆放姿态重复")
        return self


class Segment(InputModel):
    name: Label
    kind: Literal["直通门洞", "直通走廊", "电梯轿厢", "转角", "楼梯", "换姿区"]
    unit: Unit
    width: Size | None = Field(None, description="最小横向净宽，扣除门扇、把手等")
    height: Size | None = Field(None, description="最低竖向净高")
    depth: Size | None = Field(None, description="沿进入方向可用净深，电梯轿厢需提供")


class Route(InputModel):
    item: Parcel
    segments: list[Segment] = Field(
        min_length=1,
        max_length=80,
        description="按实际通行次序列出，电梯门和轿厢分别填",
    )
    side_margin_mm: Allowance | None = Field(
        None, description="用户或配送方指定的每侧余量，毫米。两侧合计扣除两倍，未知留空"
    )
    continuous_straight: bool | None = Field(
        None,
        strict=True,
        description="用户是否确认所有已列段同向直通、姿态不用改变且通道完整；不能从各段宽度推断",
    )

    @model_validator(mode="after")
    def unique_segments(self):
        if len({s.name for s in self.segments}) != len(self.segments):
            raise ValueError("请用不同名称分别标识每个路段，例如一楼门和入户门")
        return self


def inspect_segment(segment, dimensions, poses, margin):
    if segment.kind in ZONE_QUESTIONS:
        return {
            "路段": segment.name,
            "状态": "需现场复尺",
            "追问": [ZONE_QUESTIONS[segment.kind]],
            "姿态": [],
        }
    axes = (
        ("width", "height", "depth")
        if segment.kind == "电梯轿厢"
        else ("width", "height")
    )
    pose_index = {"depth": 0, "width": 1, "height": 2}
    questions = []
    for axis in axes:
        if getattr(segment, axis) is None:
            questions.append(
                f"请补量「{segment.name}」的{LABELS[axis]}净尺寸，注明单位。"
            )
    states = []
    for pose in poses:
        gaps = {}
        for axis in axes:
            size = dimensions[pose[pose_index[axis]]]
            if size is None:
                questions.append(
                    f"请补量运输状态下物件的 {pose[pose_index[axis]]} 轴尺寸。"
                )
            clear = getattr(segment, axis)
            if size is not None and clear is not None:
                gaps[axis] = clear * MM[segment.unit] - size
        # 即使余量未知，负的物理净空仍足以排除一个姿态。
        limit = 0 if margin is None else 2 * margin
        net = {axis: distance - limit for axis, distance in gaps.items()}
        if any(v < -1e-7 for v in net.values()):
            state = "不满足"
        elif len(gaps) < len(axes) or margin is None:
            state = "待补证"
        else:
            state = "满足"
        states.append(
            {
                "姿态": pose,
                "判断": state,
                "净空差毫米": {LABELS[k]: round(v, 3) for k, v in gaps.items()},
                "扣余量后毫米": None
                if margin is None
                else {LABELS[k]: round(v, 3) for k, v in net.items()},
            }
        )
    verdicts = {s["判断"] for s in states}
    if "满足" in verdicts:
        grade = "有满足姿态"
    elif verdicts == {"不满足"}:
        grade = "给定姿态均不满足"
    else:
        grade = "待补证"
    return {
        "路段": segment.name,
        "状态": grade,
        "追问": list(dict.fromkeys(questions)),
        "姿态": states,
    }


def assess(case):
    item = case.item
    dims = {
        axis: (None if value is None else value * MM[item.unit])
        for axis, value in zip("LWH", (item.length, item.width, item.height))
    }
    rows = [
        inspect_segment(segment, dims, item.poses, case.side_margin_mm)
        for segment in case.segments
    ]
    questions = [question for row in rows for question in row["追问"]]
    if not item.poses:
        questions.append("请确认配送方允许哪一轴朝上、哪一轴朝前。")
    if item.state == "待确认":
        questions.append("请确认实际搬运时带包装、已拆包装或已有验证的拆件。")
    if case.side_margin_mm is None:
        questions.append("请确认每侧需预留的操作余量（毫米）。")
    if case.continuous_straight is not True:
        questions.append(
            "请按顺序确认每段间能否保持同一朝向直行；转弯、换姿或高差请单列。"
        )

    measured = [row for row in rows if row["状态"] != "需现场复尺"]
    shared = set(item.poses) if measured else set()
    for row in measured:
        shared &= {p["姿态"] for p in row["姿态"] if p["判断"] == "满足"}
    rankings = []
    for pose in sorted(shared):
        clearances = [
            (v, row["路段"], axis)
            for row in measured
            for p in row["姿态"]
            if p["姿态"] == pose
            for axis, v in p["扣余量后毫米"].items()
        ]
        slack, stage, axis = min(clearances)
        rankings.append(
            {"姿态": pose, "最小剩余毫米": slack, "瓶颈": stage, "方向": axis}
        )
    rankings.sort(key=lambda p: (-p["最小剩余毫米"], p["姿态"]))
    if item.state == "待确认":
        verdict = "运输状态待确认"
    elif any(row["状态"] == "给定姿态均不满足" for row in rows):
        verdict = "给定姿态存在受阻路段"
    elif any(row["状态"] == "需现场复尺" for row in rows):
        verdict = "复杂路段需现场复尺"
    elif any(row["状态"] == "待补证" for row in rows):
        verdict = "资料不足，需补测"
    elif not shared:
        verdict = "各段需要不同姿态，需核实换姿空间"
        questions.append("请指出可换姿的位置并实测其净长宽高。")
    elif case.continuous_straight is not True:
        verdict = "已列直段可容纳，衔接待确认"
    else:
        verdict = "给定姿态下直线路段尺寸满足"
    return {
        "物件": item.name,
        "运输状态": item.state,
        "结论": verdict,
        "每侧余量毫米": case.side_margin_mm,
        "已测直段共用姿态": rankings,
        "逐段": rows,
        "下一步": list(dict.fromkeys(questions)),
    }


class DeliveryFitTool(Tool):
    def __init__(self):
        super().__init__(
            ToolCard(
                id="check_delivery_fit",
                name="check_delivery_fit",
                description="按家具姿态和路段净空计算毫米级余量、瓶颈和补测问题。转角与楼梯保留现场复核。",
                input_params=Route.model_json_schema(),
            )
        )

    async def invoke(self, inputs, **kwargs):
        try:
            return {"成功": True, **assess(Route.model_validate(inputs))}
        except ValidationError as exc:
            err = exc.errors(include_input=False)[0]
            field = ".".join(map(str, err["loc"])) or "路线"
            return {
                "成功": False,
                "错误": f"请检查 {field} 的取值、单位、字段名称及重复项。",
            }

    async def stream(self, inputs, **kwargs):
        yield await self.invoke(inputs, **kwargs)
