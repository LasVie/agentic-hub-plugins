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


def distinct_keys(pairs):
    obj = dict(pairs)
    if len(pairs) != len(obj):
        raise ValueError("赛表含重复字段。")
    return obj


def decode_schedule(raw):
    if not isinstance(raw, str) or len(raw) > 131072:
        raise ValueError("赛表须为内联 JSON 对象字符串。")
    try:
        draft = json.loads(raw, object_pairs_hook=distinct_keys)
    except (ValueError, RecursionError):
        raise ValueError("赛表 JSON 无效或含重复字段。") from None
    if not isinstance(draft, dict) or set(draft) != {"matches", "byes"}:
        raise ValueError("赛表只应包含 matches 比赛数组和 byes 轮空数组。")
    for key, fields in (("matches", {"round", "wave", "court", "team_a", "team_b"}), ("byes", {"round", "team"})):
        if not isinstance(draft[key], list):
            raise ValueError(f"赛表的 {key} 必须是数组。")
        if any(not isinstance(row, dict) or set(row) != fields for row in draft[key]):
            raise ValueError(f"赛表的 {key} 记录字段不完整或含多余字段。")
    return draft


def verify(teams, courts, draft):
    matches, byes = draft["matches"], draft["byes"]
    rounds = len(teams) - 1 + len(teams) % 2
    # 直接从报名队伍枚举，不从草案推断参赛方，也不依赖比赛排列顺序。
    expected = {frozenset((a, b)) for i, a in enumerate(teams) for b in teams[:i]}
    seen = set()
    for match in matches:
        a, b = match["team_a"], match["team_b"]
        if a not in teams or b not in teams:
            raise ValueError("比赛出现队伍名单外的参赛方。")
        if a == b:
            raise ValueError(f"{a} 不能与自己对阵。")
        pair = frozenset((a, b))
        if pair in seen:
            raise ValueError(f"对阵重复：{a}、{b}。")
        seen.add(pair)
    if seen != expected:
        raise ValueError(f"赛表缺少 {len(expected - seen)} 组对阵。")
    present = {r: set() for r in range(1, rounds + 1)}
    occupied = set()
    for match in matches:
        r, wave, court = match['round'], match['wave'], match['court']
        if type(r) is not int or r not in present:
            raise ValueError("比赛轮次须为范围内的整数。")
        if type(wave) is not int or not 1 <= wave <= len(teams) // 2:
            raise ValueError("比赛波次须为范围内的正整数。")
        if court not in courts:
            raise ValueError("赛表使用了名单外的场地。")
        if (r, wave, court) in occupied:
            raise ValueError(f"第 {r} 轮第 {wave} 波场地重复占用：{court}。")
        occupied.add((r, wave, court))
        pair = {match['team_a'], match['team_b']}
        if present[r] & pair:
            raise ValueError(f"第 {r} 轮有队伍重复参赛。")
        present[r].update(pair)
    expected_byes = set()
    for r, players in present.items():
        absent = set(teams) - players
        if len(absent) != len(teams) % 2:
            raise ValueError(f"第 {r} 轮参赛或轮空队数不符。")
        expected_byes.update((r, team) for team in absent)
        waves = {w for rnd, w, _ in occupied if rnd == r}
        if waves != set(range(1, len(waves) + 1)):
            raise ValueError(f"第 {r} 轮波次不连续。")
    actual_byes = set()
    for row in byes:
        r, team = row['round'], row['team']
        if type(r) is not int or r not in present or team not in teams:
            raise ValueError("轮空轮次或队伍无效。")
        actual_byes.add((r, team))
    if len(actual_byes) != len(byes) or actual_byes != expected_byes:
        raise ValueError("轮空记录含重复、遗漏或与实际对阵不符。")
    summary = {"team_count": len(teams), "court_count": len(courts), "round_count": rounds,
               "match_count": len(matches), "bye_count": len(byes)}
    lines = ["轮次、波次从 1 开始；同一轮按波次先后进行。", "", "| 轮次 | 波次 | 场地 | 队伍甲 | 队伍乙 |", "|---|---|---|---|---|"]
    for m in sorted(matches, key=lambda x: (x['round'], x['wave'], courts.index(x['court']))):
        lines.append(f"| {m['round']} | {m['wave']} | `{m['court']}` | `{m['team_a']}` | `{m['team_b']}` |")
    lines.extend(["", "轮空：" + ("；".join(f"第 {r} 轮 `{t}`" for r, t in sorted(actual_byes)) or "无轮空"),
                  f"独立核验通过：{len(teams)} 队、{rounds} 轮、{len(matches)} 场。对阵覆盖、轮空和场地占用均已核对。"])
    return {"status": "accepted", "message": "赛程核验通过。", "summary": summary, "report": "\n".join(lines)}


class StageTool(Tool):
    def __init__(self) -> None:
        fields = {
            "teams_json": {"type": "string", "description": "含 2 至 8 个不同队名的内联 JSON 数组字符串。"},
            "courts_json": {"type": "string", "description": "含 1 至 4 个不同场地名的内联 JSON 数组字符串。"},
            "schedule_json": {"type": "string", "description": "待核验的内联 JSON 对象字符串，包含 matches 比赛数组和 byes 轮空数组。"},
        }
        super().__init__(ToolCard(
            id="rr_verify", name="rr_verify", description="收到草案后，从原始队伍和场地名单独立核对每组对阵、轮次、轮空及占场情况。",
            input_params={"type": "object", "properties": fields, "required": list(fields), "additionalProperties": False},
        ))

    async def stream(self, inputs, **kwargs):
        yield await self.invoke(inputs, **kwargs)

    async def invoke(self, inputs, **kwargs):
        try:
            if not isinstance(inputs, dict) or set(inputs) != {"teams_json", "courts_json", "schedule_json"}:
                raise ValueError("缺少必填参数或含有不支持的字段。")
            teams = roster(inputs["teams_json"], "队伍", 2, 8)
            courts = roster(inputs["courts_json"], "场地", 1, 4)
            draft = decode_schedule(inputs["schedule_json"])
            return verify(teams, courts, draft)
        except ValueError as error:
            return {"status": "rejected", "message": str(error)}
