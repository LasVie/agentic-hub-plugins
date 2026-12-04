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


def schedule(teams, courts):
    ring = [*teams, None] if len(teams) % 2 else list(teams)
    matches, byes = [], []
    for round_no in range(1, len(ring)):
        slot = 0
        for i in range(len(ring) // 2):
            a, b = ring[i], ring[-1-i]
            if a is None or b is None:
                byes.append({"round": round_no, "team": b if a is None else a})
                continue
            batch, index = divmod(slot, len(courts))
            matches.append({"round": round_no, "wave": batch + 1, "court": courts[index], "team_a": a, "team_b": b})
            slot += 1
        # 首队固定，末队移至第二位。
        ring = [ring[0], ring[-1], *ring[1:-1]]
    return {"matches": matches, "byes": byes}


class StageTool(Tool):
    def __init__(self) -> None:
        fields = {
            "teams_json": {"type": "string", "description": "含 2 至 8 个不同队名的内联 JSON 数组字符串。"},
            "courts_json": {"type": "string", "description": "含 1 至 4 个不同场地名的内联 JSON 数组字符串。"},
        }
        super().__init__(ToolCard(
            id="rr_plan", name="rr_plan", description="根据原始名单生成按轮次、波次及场地排列的单循环赛程草案。",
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
            return {"status": "accepted", "message": "赛程草案待独立核验。", "schedule": schedule(teams, courts)}
        except ValueError as error:
            return {"status": "rejected", "message": str(error)}
