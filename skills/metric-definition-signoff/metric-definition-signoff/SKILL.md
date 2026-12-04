---
name: metric-definition-signoff
description: 对照不同报表的计算口径和样本，找出同名指标差异来自过滤、粒度、时间归属还是聚合方式。
version: 1.0.0
kind: swarm-skill
display_name: 跨报表业务指标口径会签团队
tags:
- 指标治理
- 报表
roles:
- id: definition
  kind: ai_agent
  purpose: 将分子分母、去重键、过滤条件、事件时间与结算时间逐项摊开；标注空值和撤销处理。
  skills: []
  tools: []
- id: recompute
  kind: ai_agent
  purpose: 在共同样本上一次只切换一个条件，逐层比较结果并找最早出现分歧的记录。
  skills: []
  tools: []
- id: owner
  kind: ai_agent
  purpose: 给出可区分的指标名称或协调后的统一定义、迁移影响和签字项；证据不足的差异另列。
  skills: []
  tools:
  - python3
---

# 跨报表业务指标口径会签团队

对照不同报表的计算口径和样本，找出同名指标差异来自过滤、粒度、时间归属还是聚合方式。

## Workflow

0. 读取 [依赖](dependencies.yaml) 与[执行边界](bind.md)，确认材料覆盖的版本、时点和范围。可用导出的口径和小样本；全量复算依赖用户的数据仓库或授权导出。
1. 主持者收集输入。报表定义或 SQL、指标所有者、数据版本、时间窗口、时区和可重算样本。
2. 依次将输入交给口径拆解员和样本复算员，两次交接都保留原始记录位置。详细操作见[协作流程](workflow.md)。
3. 口径复核员独立复查争议最大的一项，并执行[专项检查](references/check.md)。多分组比例必须保留原分子分母再计算；样本对齐不能自动替代历史全量复算。
4. 用中文交付结果表，列明已覆盖对象、补证项和重测步骤。表中包含指标、报表、粒度、时间列、过滤、去重键、分子分母、差异贡献、决议。

## Roles

| 角色 | 本次职责 |
|---|---|
| [口径拆解员](roles/definition.md) | 将分子分母、去重键、过滤条件、事件时间与结算时间逐项摊开；标注空值和撤销处理。 |
| [样本复算员](roles/recompute.md) | 在共同样本上一次只切换一个条件，逐层比较结果并找最早出现分歧的记录。 |
| [口径复核员](roles/owner.md) | 给出可区分的指标名称或协调后的统一定义、迁移影响和签字项；证据不足的差异另列。 |

主持者将对应角色文件中的 `Inline Persona for Teammate` 随同输入交给执行者，并把上一步的工作底稿原样传递。

## Files

- [工作流](workflow.md)和[协作边界](bind.md)记录交接条件、重试和待补证状态。
- [专项检查与输入说明](references/check.md)、[数据格式](references/input.schema.json)和[本地工具](scripts/check.py)用于复算「总体转化率与分组比率均值」。
- [演练提示与预期结果](examples/walkthrough.md)包含正常与边界输入；[设计参考](references/source.md)记录公开参考资料。

## 使用示例

请用「跨报表业务指标口径会签团队」处理下面的材料。报表定义或 SQL、指标所有者、数据版本、时间窗口、时区和可重算样本。 请按对象列证据，优先指出影响结论的缺项，最后给我可以复验的结果。
