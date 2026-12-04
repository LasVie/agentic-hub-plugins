"""按特征、测量方向和标称值分析 FDM 试件尺寸偏差。所有长度单位为毫米。"""

from collections import defaultdict
from math import fsum
from typing import Annotated, Literal

from openjiuwen.core.foundation.tool import Tool, ToolCard
from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator


class Model(BaseModel):
    model_config = ConfigDict(
        extra="forbid", allow_inf_nan=False, str_strip_whitespace=True
    )


Positive = Annotated[float, Field(gt=0, le=100000, strict=True)]
LengthList = Annotated[list[Positive], Field(min_length=1, max_length=60)]
Label = Annotated[str, Field(min_length=1, max_length=180)]
Feature = Literal["外形", "孔径", "槽宽"]
Axis = Literal["X", "Y", "Z", "XY直径"]


class Observation(Model):
    feature: Feature
    axis: Axis = Field(description="卡尺的实际测量方向；XY直径用于未分轴的孔径")
    nominal_mm: Positive
    readings_mm: LengthList = Field(
        description="同一条件下重新定位卡尺取得的重复读数，单位毫米"
    )
    tolerance_mm: Positive | None = Field(
        None, description="图纸的对称正负公差，单位毫米；没有给出时留空"
    )
    previous_mm: LengthList | None = Field(
        None, description="可选，上轮同标称同测点的重复读数"
    )

    @model_validator(mode="after")
    def diameter_direction(self):
        if self.axis == "XY直径" and self.feature != "孔径":
            raise ValueError("只有孔径可选 XY直径")
        return self


class Case(Model):
    setup: Label = Field(
        description="一台打印机、同一材料与切片配置的标识；不同条件分次调用"
    )
    resolution_mm: Positive = Field(
        description="卡尺分辨力，单位毫米。未给出时先追问，勿猜测"
    )
    observations: list[Observation] = Field(min_length=1, max_length=120)
    changed_variable: Label | None = Field(
        None, description="相对上一轮唯一改变的设置；无上一轮时留空"
    )
    matched_conditions: bool = Field(
        False,
        strict=True,
        description="用户确认其余材料、设备、测点及测试条件均保持一致",
    )

    @model_validator(mode="after")
    def unique_conditions(self):
        keys = [(r.feature, r.axis, r.nominal_mm) for r in self.observations]
        if len(keys) != len(set(keys)):
            raise ValueError("请将相同特征、轴和标称值的同条件重复读数合为一行")
        return self


def mean(values):
    return fsum(values) / len(values)


def summarize(row, resolution):
    values = row.readings_mm
    center = mean(values)
    span = max(values) - min(values)
    # 覆盖离均值最远的观测值。此带宽用于保守筛查，不是计量学置信区间。
    guard = max(resolution, max(abs(v - center) for v in values))
    bias = center - row.nominal_mm
    tol = row.tolerance_mm
    if tol is None:
        quality = "缺少公差"
    elif any(abs(v - row.nominal_mm) - resolution > tol + 1e-9 for v in values):
        quality = "存在明确超差读数"
    elif all(abs(v - row.nominal_mm) + resolution <= tol + 1e-9 for v in values):
        quality = "读数及分辨力余量均在公差内"
    else:
        quality = "接近公差边界，需复测"
    details = {
        "标称毫米": row.nominal_mm,
        "读数次数": len(values),
        "均值毫米": round(center, 5),
        "偏差毫米": round(bias, 5),
        "偏差百分比": round(100 * bias / row.nominal_mm, 4),
        "极差毫米": round(span, 5),
        "筛查带宽毫米": round(guard, 5),
        "公差核对": quality,
    }
    return details, (bias - guard, bias + guard)


def intersect(intervals):
    lo = max(v[0] for v in intervals)
    hi = min(v[1] for v in intervals)
    return (lo, hi) if lo <= hi + 1e-10 else None


def group_review(rows, resolution, controlled):
    rows = sorted(rows, key=lambda r: r.nominal_mm)
    evidence = []
    bands = []
    for row in rows:
        detail, band = summarize(row, resolution)
        if row.previous_mm:
            previous = mean(row.previous_mm) - row.nominal_mm
            current = mean(row.readings_mm) - row.nominal_mm
            detail["前后对照"] = {
                "上轮均值偏差毫米": round(previous, 5),
                "本轮均值偏差毫米": round(current, 5),
                "绝对均值误差减少毫米": round(abs(previous) - abs(current), 5),
                "条件": "已记录单变量对照" if controlled else "条件未确认，仅并列读数",
            }
        evidence.append(detail)
        bands.append(band)
    feature, axis = rows[0].feature, rows[0].axis
    absolute = intersect(bands)
    relative = intersect(
        [(lo / r.nominal_mm, hi / r.nominal_mm) for r, (lo, hi) in zip(rows, bands)]
    )
    if any(len(row.readings_mm) < 2 for row in rows):
        result = "缺少重复读数"
        experiment = "保持切片设置不变，同一测点重新定位卡尺，补到至少两次独立读数。"
    elif len(rows) < 2:
        result = "缺少第二种标称尺寸"
        experiment = (
            "在同一材料、方向和配置下增加一个不同标称尺寸的同类试件，分别重复测量。"
        )
    elif all(lo <= 1e-10 and hi >= -1e-10 for lo, hi in bands):
        result = "现有分辨力与重复性下未分辨出偏差"
        experiment = (
            "保持打印参数不变，在更贴近实际装配公差的试件上复测，记录同测点的重复性。"
        )
    elif absolute and relative:
        result = "固定偏差和比例偏差均可解释"
        experiment = "保持切片与材料不变，拉开同一方向的试件尺寸跨度，再用一个独立尺寸区分两种解释。"
    elif absolute:
        result = "与固定尺寸偏差相符"
        experiment = (
            "保持其余设置不变，先用另一标称孔径试件验证固定偏差。验证后只改变切片器的孔径补偿，按同一组孔复测。"
            if feature == "孔径"
            else "在相同方向补打一种不同标称尺寸的同类试件，保持其余参数不变，检查毫米误差是否近似恒定。"
        )
    elif relative:
        result = "与比例偏差相符"
        experiment = "保持同一材料、方向与轮廓设置，用一个新标称尺寸检验百分比是否稳定；验证后再单独试验该方向的缩放设置。"
    else:
        result = "单一固定或比例偏差均不足以解释"
        experiment = "固定切片参数，复查测点、卡尺零点和轴向，并用同一试件复印一份，分开记录测量波动和试件间差异。"
    if any(
        r.tolerance_mm is not None
        and max(r.readings_mm) - min(r.readings_mm) > 2 * r.tolerance_mm + 1e-9
        for r in rows
    ):
        result = "重复读数跨度超过公差全宽，先复测"
        experiment = "保持打印设置不变，在同一试件同一位置重新定位测量；若读数稳定，再用第二个同批试件比较。"
    return {
        "特征": feature,
        "方向": axis,
        "判断": result,
        "各标称读数": evidence,
        "共同固定偏差范围毫米": None
        if absolute is None
        else [round(v, 5) for v in absolute],
        "共同相对偏差范围百分比": None
        if relative is None
        else [round(100 * v, 5) for v in relative],
        "下轮单变量实验": experiment,
        "复验指标": "对照各标称的绝对误差、重复极差和图纸公差；增加一个未用来判断趋势的尺寸。",
    }


def assess(case):
    groups = defaultdict(list)
    for row in case.observations:
        groups[(row.feature, row.axis)].append(row)
    controlled = bool(case.matched_conditions and case.changed_variable)
    return {
        "配置": case.setup,
        "卡尺分辨力毫米": case.resolution_mm,
        "上轮变更": case.changed_variable,
        "分组分析": [
            group_review(rows, case.resolution_mm, controlled)
            for rows in groups.values()
        ],
        "比较边界": "每种特征及轴向独立。范围为读数离散及分辨力构成的筛查带；结论只用于选择下一轮实验。",
    }


class PrintCalibrationTool(Tool):
    def __init__(self):
        super().__init__(
            ToolCard(
                id="analyze_print_dimensions",
                name="analyze_print_dimensions",
                description="按毫米复算 FDM 打印件重复测量，区分固定偏差、比例偏差、证据不足与公差异常，生成单变量复验设计。",
                input_params=Case.model_json_schema(),
            )
        )

    async def invoke(self, inputs, **kwargs):
        try:
            return {"成功": True, **assess(Case.model_validate(inputs))}
        except ValidationError as exc:
            err = exc.errors(include_input=False)[0]
            field = ".".join(map(str, err["loc"])) or "测量组"
            return {
                "成功": False,
                "错误": f"请检查 {field}。尺寸和分辨力应为正数，同配置同特征同轴同标称的读数须合并。",
            }

    async def stream(self, inputs, **kwargs):
        yield await self.invoke(inputs, **kwargs)
