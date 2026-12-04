---
name: cobol-migration-parity
description: 将旧程序的字段与批处理规则映射到新系统，通过金样本和金额对账定位迁移偏差。
version: 1.0.0
kind: swarm-skill
display_name: 遗留 COBOL 业务迁移验收团队
tags:
- COBOL
- 迁移
roles:
- id: mapping
  kind: ai_agent
  purpose: 区分显示数、压缩十进制、隐含小数和重定义视图；按字节偏移、符号和编码登记对应字段。
  skills: []
  tools: []
- id: runner
  kind: ai_agent
  purpose: 按同一输入与批次运行或读取旧新快照，保留排序键、金额、错误记录与批次控制总数。
  skills: []
  tools: []
- id: ledger
  kind: ai_agent
  purpose: 从批次差额反查第一笔字段分歧，补负数、临界舍入、闰日或哨兵值案例，给出回归门槛。
  skills: []
  tools:
  - python3
---

# 遗留 COBOL 业务迁移验收团队

将旧程序的字段与批处理规则映射到新系统，通过金样本和金额对账定位迁移偏差。

## Workflow

0. 读取 [依赖](dependencies.yaml) 与[执行边界](bind.md)，确认材料覆盖的版本、时点和范围。实际双轨运行依赖已有受控环境；仅有导出快照时做离线对账。
1. 主持者收集输入。copybook、编码、字段布局、运行参数、脱敏旧新输出、舍入和日期规则，以及业务基准。
2. 依次将输入交给字段还原员和双轨对照员，两次交接都保留原始记录位置。详细操作见[协作流程](workflow.md)。
3. 业务核账员独立复查争议最大的一项，并执行[专项检查](references/check.md)。缺少旧系统或金样本时只能给映射审查；总额相等仍须查逐笔抵消差异。
4. 用中文交付结果表，列明已覆盖对象、补证项和重测步骤。表中包含批次、业务键、字段与偏移、旧值、新值、差额、首个偏差规则、回归证据。

## Roles

| 角色 | 本次职责 |
|---|---|
| [字段还原员](roles/mapping.md) | 区分显示数、压缩十进制、隐含小数和重定义视图；按字节偏移、符号和编码登记对应字段。 |
| [双轨对照员](roles/runner.md) | 按同一输入与批次运行或读取旧新快照，保留排序键、金额、错误记录与批次控制总数。 |
| [业务核账员](roles/ledger.md) | 从批次差额反查第一笔字段分歧，补负数、临界舍入、闰日或哨兵值案例，给出回归门槛。 |

主持者将对应角色文件中的 `Inline Persona for Teammate` 随同输入交给执行者，并把上一步的工作底稿原样传递。

## Files

- [工作流](workflow.md)和[协作边界](bind.md)记录交接条件、重试和待补证状态。
- [专项检查与输入说明](references/check.md)、[数据格式](references/input.schema.json)和[本地工具](scripts/check.py)用于复算「按稳定业务键检测金额偏差」。
- [演练提示与预期结果](examples/walkthrough.md)包含正常与边界输入；[设计参考](references/source.md)记录公开参考资料。

## 使用示例

请用「遗留 COBOL 业务迁移验收团队」处理下面的材料。copybook、编码、字段布局、运行参数、脱敏旧新输出、舍入和日期规则，以及业务基准。 请按对象列证据，优先指出影响结论的缺项，最后给我可以复验的结果。
