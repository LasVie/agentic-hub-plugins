---
name: cloud-cost-allocation
description: 将多家云账单按周期、币种和成本口径对齐，输出直接归属、共享分摊、未归属和勾稽差额。
version: 1.0.0
kind: swarm-skill
display_name: 多云账单成本归属复核团队
tags:
- FinOps
- 成本分摊
roles:
- id: billing
  kind: ai_agent
  purpose: 分别保留账单成本、有效成本与退款，标明含税口径；排除同一明细的重复导入。
  skills: []
  tools: []
- id: allocate
  kind: ai_agent
  purpose: 直接资源按有效期映射归属；共享池按约定权重分配并说明舍入调整，无标签且无规则的金额记未归属。
  skills: []
  tools: []
- id: reconcile
  kind: ai_agent
  purpose: 逐币种重算直接、共享、未归属之和与原账，追查信用额、调账和舍入；不同账期分表。
  skills: []
  tools:
  - python3
---

# 多云账单成本归属复核团队

将多家云账单按周期、币种和成本口径对齐，输出直接归属、共享分摊、未归属和勾稽差额。

## Workflow

0. 读取 [依赖](dependencies.yaml) 与[执行边界](bind.md)，确认材料覆盖的版本、时点和范围。读取用户提供的导出文件；不会连接计费账户或改变账单。
1. 主持者收集输入。账单明细、导出时间、账户与团队映射、共享池分摊键、折扣退款记录、结算币种和期间。
2. 依次将输入交给账单口径员和费用分摊员，两次交接都保留原始记录位置。详细操作见[协作流程](workflow.md)。
3. 总账复核员独立复查争议最大的一项，并执行[专项检查](references/check.md)。未给汇率不得合并跨币种总额；分摊键为零时将共享费用留待确认。
4. 用中文交付结果表，列明已覆盖对象、补证项和重测步骤。表中包含账期、账户、币种、成本口径、明细号、归属依据、金额、分摊后合计、差额。

## Roles

| 角色 | 本次职责 |
|---|---|
| [账单口径员](roles/billing.md) | 分别保留账单成本、有效成本与退款，标明含税口径；排除同一明细的重复导入。 |
| [费用分摊员](roles/allocate.md) | 直接资源按有效期映射归属；共享池按约定权重分配并说明舍入调整，无标签且无规则的金额记未归属。 |
| [总账复核员](roles/reconcile.md) | 逐币种重算直接、共享、未归属之和与原账，追查信用额、调账和舍入；不同账期分表。 |

主持者将对应角色文件中的 `Inline Persona for Teammate` 随同输入交给执行者，并把上一步的工作底稿原样传递。

## Files

- [工作流](workflow.md)和[协作边界](bind.md)记录交接条件、重试和待补证状态。
- [专项检查与输入说明](references/check.md)、[数据格式](references/input.schema.json)和[本地工具](scripts/check.py)用于复算「同币种归属对账差额」。
- [演练提示与预期结果](examples/walkthrough.md)包含正常与边界输入；[设计参考](references/source.md)记录公开参考资料。

## 使用示例

请用「多云账单成本归属复核团队」处理下面的材料。账单明细、导出时间、账户与团队映射、共享池分摊键、折扣退款记录、结算币种和期间。 请按对象列证据，优先指出影响结论的缺项，最后给我可以复验的结果。
