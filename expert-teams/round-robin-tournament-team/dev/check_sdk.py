"""离线 SDK 冒烟测试。参数：从本次原生 ZIP 解出的同名目录。无需用户账号。"""
import asyncio
import json
from itertools import product
from pathlib import Path
import sys
from types import SimpleNamespace

from openjiuwen.agent_teams.experts.agent_group import load_agent_group_package_bundle
from openjiuwen.harness.manifest.meta_elements import _build_tool_from_file


async def main(root):
    bundle = load_agent_group_package_bundle(root)
    names = {'leader': 'rr_preflight', 'planner': 'rr_plan', 'reviewer': 'rr_verify'}
    assert set(bundle.templates) == set(names)
    tools = {}
    for role, name in names.items():
        (spec,) = bundle.templates[role].tools
        member = root / 'agents' / role
        assert spec.type == 'harness.tool.file' and Path(spec.params['file_path']).is_relative_to(member)
        tool = _build_tool_from_file(spec.params, SimpleNamespace(extras={'source_root': str(member)}))
        assert tool.card.name == name
        tools[role] = tool
    enc = lambda obj: json.dumps(obj, ensure_ascii=False)
    teams = ['青竹队', '白帆队', '星火队', '山茶队', '海棠队', '甲_队', '甲队', '晨风队']
    courts = ['榕树球场', '体育馆', '东场', '西场']
    checked = 0
    for n, c in product(range(2, 9), range(1, 5)):
        data = {'teams_json': enc(teams[:n]), 'courts_json': enc(courts[:c])}
        assert (await tools['leader'].invoke(data))['status'] == 'accepted'
        plan = await tools['planner'].invoke(data)
        assert plan['status'] == 'accepted'
        reviewed = await tools['reviewer'].invoke({**data, 'schedule_json': enc(plan['schedule'])})
        assert reviewed['status'] == 'accepted' and reviewed['summary']['match_count'] == n * (n-1) // 2
        checked += 1
    invalid = await tools['leader'].invoke({'teams_json': enc(['桂花队', '溪石队', '桂花队', '梧桐队']), 'courts_json': enc(['南馆', '北馆'])})
    assert invalid['status'] == 'rejected' and '桂花队' in invalid['message']
    print(json.dumps({'roles': names, 'verified_schedules': checked, 'duplicate_case': invalid}, ensure_ascii=False))


if __name__ == '__main__':
    asyncio.run(main(Path(sys.argv[1]).resolve(strict=True)))
