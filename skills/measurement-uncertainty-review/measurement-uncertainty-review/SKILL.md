---
name: measurement-uncertainty-review
description: 把观测值、校准信息和测量模型形成不确定度预算，核对单位、相关性及结果表达。
version: 1.0.0
kind: swarm-skill
display_name: 实验测量不确定度复核团队
tags:
- 计量
- 不确定度
roles:
- id: budget
  kind: ai_agent
  purpose: 区分样本标准差、均值标准误与证书给出的扩展不确定度；转换为同口径标准分量。
  skills: []
  tools: []
- id: propagate
  kind: ai_agent
  purpose: 写明灵敏系数，按模型传播方差与协方差；对于未知相关性给出替代情景。
  skills: []
  tools: []
- id: metrology
  kind: ai_agent
  purpose: 检查量纲、重复计入、有效位和覆盖因子；记录不能支持的置信解释及补测项。
  skills: []
  tools:
  - python3
---

# 实验测量不确定度复核团队

把观测值、校准信息和测量模型形成不确定度预算，核对单位、相关性及结果表达。

## Workflow

0. 读取 [依赖](dependencies.yaml) 与[执行边界](bind.md)，确认材料覆盖的版本、时点和范围。简单线性模型可直接计算；复杂非线性模型须提供数值计算环境或传播结果。
1. 主持者收集输入。被测量与模型、输入值、单位、重复测量或证书、分布与覆盖信息、相关性和预期输出单位。
2. 依次将输入交给分量建账员和传播计算员，两次交接都保留原始记录位置。详细操作见[协作流程](workflow.md)。
3. 计量复核员独立复查争议最大的一项，并执行[专项检查](references/check.md)。独立性与覆盖因子都须有依据；没有分布与自由度依据时不给精确置信概率。
4. 用中文交付结果表，列明已覆盖对象、补证项和重测步骤。表中包含分量、来源、单位、标准不确定度、灵敏系数、相关性、合成与扩展不确定度。

## Roles

| 角色 | 本次职责 |
|---|---|
| [分量建账员](roles/budget.md) | 区分样本标准差、均值标准误与证书给出的扩展不确定度；转换为同口径标准分量。 |
| [传播计算员](roles/propagate.md) | 写明灵敏系数，按模型传播方差与协方差；对于未知相关性给出替代情景。 |
| [计量复核员](roles/metrology.md) | 检查量纲、重复计入、有效位和覆盖因子；记录不能支持的置信解释及补测项。 |

主持者将对应角色文件中的 `Inline Persona for Teammate` 随同输入交给执行者，并把上一步的工作底稿原样传递。

## Files

- [工作流](workflow.md)和[协作边界](bind.md)记录交接条件、重试和待补证状态。
- [专项检查与输入说明](references/check.md)、[数据格式](references/input.schema.json)和[本地工具](scripts/check.py)用于复算「两个线性分量与相关系数的合成」。
- [演练提示与预期结果](examples/walkthrough.md)包含正常与边界输入；[设计参考](references/source.md)记录公开参考资料。

## 使用示例

请用「实验测量不确定度复核团队」处理下面的材料。被测量与模型、输入值、单位、重复测量或证书、分布与覆盖信息、相关性和预期输出单位。 请按对象列证据，优先指出影响结论的缺项，最后给我可以复验的结果。
