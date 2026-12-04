import json

from openjiuwen.core.foundation.tool import Tool, ToolCard


def roster(raw, kind, low, high):
    if not isinstance(raw, str) or len(raw) > 8192:
        raise ValueError(f"{kind}名单须为内联 JSON 数组字符串。")
    try:
        labels = json.loads(raw)
    except (ValueError, RecursionError):
        raise ValueError(f"{kind}名单不是有效的 JSON 数组。") from None
    if not isinstance(labels, list) or not low <= len(labels) <= high:
        raise ValueError(f"{kind}名单须含 {low} 至 {high} 个名称。")
    for label in labels:
        if (not isinstance(label, str) or not 1 <= len(label) <= 64 or label != label.strip()
                or not label.isprintable() or any(c in '/\\:|`$<>;&' for c in label)):
            raise ValueError(f"{kind}名称须为 1 至 64 字的单行短文本；勿使用首尾空白、路径或命令符号。")
    seen = set()
    for label in labels:
        if label in seen:
            raise ValueError(f"{kind}名称重复：{label}。请确认名单。")
        seen.add(label)
    return labels


class StageTool(Tool):
    def __init__(self) -> None:
        fields = {
            "teams_json": {"type": "string", "description": "含 2 至 8 个不同队名的内联 JSON 数组字符串。"},
            "courts_json": {"type": "string", "description": "含 1 至 4 个不同场地名的内联 JSON 数组字符串。"},
        }
        super().__init__(ToolCard(
            id="rr_preflight", name="rr_preflight", description="收到参赛队伍和场地名单时，先预检数量、名称及重复项。",
            input_params={"type": "object", "properties": fields, "required": list(fields), "additionalProperties": False},
        ))

    async def stream(self, inputs, **kwargs):
        yield await self.invoke(inputs, **kwargs)

    async def invoke(self, inputs, **kwargs):
        try:
            if not isinstance(inputs, dict) or set(inputs) != {"teams_json", "courts_json"}:
                raise ValueError("缺少必填参数或含有不支持的字段。")
            teams = roster(inputs["teams_json"], "队伍", 2, 8)
            courts = roster(inputs["courts_json"], "场地", 1, 4)
            return {"status": "accepted", "publishable": False, "teams": teams, "courts": courts,
                    "message": "仅名单有效，尚无赛程。下一步使用宿主 build_team 准备成员，立即以 create_task 给 planner 派发 handoff。编排任务完成后再给 reviewer 派复核任务。只有 reviewer 的 rr_verify 回执中的 report 才能交付；无法派发就停止，不自行排赛。",
                    "handoff": {"owner": "planner", "tool": "rr_plan", "inputs": dict(inputs)}}
        except ValueError as error:
            return {"status": "rejected", "message": str(error)}
