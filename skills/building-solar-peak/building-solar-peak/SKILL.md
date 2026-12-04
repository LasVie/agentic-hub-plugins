---
name: building-solar-peak
description: 把分时光伏出力与楼宇负荷对齐，比较自用、电网购电与移峰前后的最大需量。
version: 1.0.0
kind: swarm-skill
display_name: 楼宇光伏与峰荷用能推演团队
tags:
- 光伏
- 能源
roles:
- id: meter
  kind: ai_agent
  purpose: 区分瞬时 kW 与区间 kWh，将数据重采样至共同区间；缺测与实际零出力分列。
  skills: []
  tools: []
- id: scenario
  kind: ai_agent
  purpose: 按时间片计算光伏自用、余电与购电；仅在指定窗口挪动任务，并保持任务总电量。
  skills: []
  tools: []
- id: peak
  kind: ai_agent
  purpose: 检查全天能量平衡、原峰值与新峰值，找出原峰下降但另一个时段成新峰的情况。
  skills: []
  tools:
  - python3
---

# 楼宇光伏与峰荷用能推演团队

把分时光伏出力与楼宇负荷对齐，比较自用、电网购电与移峰前后的最大需量。

## Workflow

0. 读取 [依赖](dependencies.yaml) 与[执行边界](bind.md)，确认材料覆盖的版本、时点和范围。可用表格计算；不会控制逆变器或楼宇设备，需量计费结果取决于电表周期。
1. 主持者收集输入。同一站点带时区的负荷、光伏、采样间隔、缺测标记，另给可移负荷的功率、时段和持续时间。
2. 依次将输入交给计量核对员和情景推演员，两次交接都保留原始记录位置。详细操作见[协作流程](workflow.md)。
3. 峰荷复算员独立复查争议最大的一项，并执行[专项检查](references/check.md)。未给并网及电价合同只报告物理电量和功率；短间隔数据不足时不能代替计费需量测算。
4. 用中文交付结果表，列明已覆盖对象、补证项和重测步骤。表中包含时段、负荷、出力、自用、购电、余电、移峰量、峰值与时点。

## Roles

| 角色 | 本次职责 |
|---|---|
| [计量核对员](roles/meter.md) | 区分瞬时 kW 与区间 kWh，将数据重采样至共同区间；缺测与实际零出力分列。 |
| [情景推演员](roles/scenario.md) | 按时间片计算光伏自用、余电与购电；仅在指定窗口挪动任务，并保持任务总电量。 |
| [峰荷复算员](roles/peak.md) | 检查全天能量平衡、原峰值与新峰值，找出原峰下降但另一个时段成新峰的情况。 |

主持者将对应角色文件中的 `Inline Persona for Teammate` 随同输入交给执行者，并把上一步的工作底稿原样传递。

## Files

- [工作流](workflow.md)和[协作边界](bind.md)记录交接条件、重试和待补证状态。
- [专项检查与输入说明](references/check.md)、[数据格式](references/input.schema.json)和[本地工具](scripts/check.py)用于复算「逐时购电与最大购电功率」。
- [演练提示与预期结果](examples/walkthrough.md)包含正常与边界输入；[设计参考](references/source.md)记录公开参考资料。

## 使用示例

请用「楼宇光伏与峰荷用能推演团队」处理下面的材料。同一站点带时区的负荷、光伏、采样间隔、缺测标记，另给可移负荷的功率、时段和持续时间。 请按对象列证据，优先指出影响结论的缺项，最后给我可以复验的结果。
