---
name: parallel-exam-assembly
description: 从标定题库组装内容、分值和难度对齐的两份试卷，给出约束违反与候补题。
version: 1.0.0
kind: swarm-skill
display_name: 同难度 A/B 卷组装与复核团队
tags:
- 组卷
- 教育测评
roles:
- id: blueprint
  kind: ai_agent
  purpose: 将知识点配额、总分、锚题与禁用组合转成逐卷规则；先核实题库容量足够。
  skills: []
  tools: []
- id: assembler
  kind: ai_agent
  purpose: 在每个蓝图单元内按难度与分值配对，再分配 A/B；优先处理题量紧张或互斥多的单元。
  skills: []
  tools: []
- id: balance
  kind: ai_agent
  purpose: 回算每卷覆盖、总分和按约定权重的难度；列锚题以外的交叉泄题及候补方案。
  skills: []
  tools:
  - python3
---

# 同难度 A/B 卷组装与复核团队

从标定题库组装内容、分值和难度对齐的两份试卷，给出约束违反与候补题。

## Workflow

0. 读取 [依赖](dependencies.yaml) 与[执行边界](bind.md)，确认材料覆盖的版本、时点和范围。小题库可手工配对；正式等值依赖测量设计与试测数据。
1. 主持者收集输入。题目 ID、知识点、题型、分值、难度口径、共用材料与互斥组，另附蓝图、重复许可和难度容差。
2. 依次将输入交给蓝图编制员和平行卷组装员，两次交接都保留原始记录位置。详细操作见[协作流程](workflow.md)。
3. 等值复核员独立复查争议最大的一项，并执行[专项检查](references/check.md)。题库难度指标必须可比较；匹配历史统计不能直接称为经过实测等值。
4. 用中文交付结果表，列明已覆盖对象、补证项和重测步骤。表中包含蓝图单元、A卷题号、B卷题号、分值、难度差、互斥或泄题、替补。

## Roles

| 角色 | 本次职责 |
|---|---|
| [蓝图编制员](roles/blueprint.md) | 将知识点配额、总分、锚题与禁用组合转成逐卷规则；先核实题库容量足够。 |
| [平行卷组装员](roles/assembler.md) | 在每个蓝图单元内按难度与分值配对，再分配 A/B；优先处理题量紧张或互斥多的单元。 |
| [等值复核员](roles/balance.md) | 回算每卷覆盖、总分和按约定权重的难度；列锚题以外的交叉泄题及候补方案。 |

主持者将对应角色文件中的 `Inline Persona for Teammate` 随同输入交给执行者，并把上一步的工作底稿原样传递。

## Files

- [工作流](workflow.md)和[协作边界](bind.md)记录交接条件、重试和待补证状态。
- [专项检查与输入说明](references/check.md)、[数据格式](references/input.schema.json)和[本地工具](scripts/check.py)用于复算「两卷等分题均值与必考知识点覆盖」。
- [演练提示与预期结果](examples/walkthrough.md)包含正常与边界输入；[设计参考](references/source.md)记录公开参考资料。

## 使用示例

请用「同难度 A/B 卷组装与复核团队」处理下面的材料。题目 ID、知识点、题型、分值、难度口径、共用材料与互斥组，另附蓝图、重复许可和难度容差。 请按对象列证据，优先指出影响结论的缺项，最后给我可以复验的结果。
