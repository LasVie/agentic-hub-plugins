---
name: model-promotion-review
description: 对比候选模型与基线的质量、分组回归和资源代价，生成可审阅的晋级或暂缓意见。
version: 1.0.0
kind: swarm-skill
display_name: 微调模型候选版本晋级复核团队
tags:
- 模型评测
- 版本晋级
roles:
- id: protocol
  kind: ai_agent
  purpose: 冻结协议和样本键，检查训练评测重叠、指标方向和采样设置；无法配对的样本单列。
  skills: []
  tools: []
- id: evaluate
  kind: ai_agent
  purpose: 在相同样本上算整体与子集指标，列失败例、样本量、测量窗口与资源差异。
  skills: []
  tools: []
- id: decision
  kind: ai_agent
  purpose: 依次检验硬门槛、核心子组回归和成本预算，记录门槛触发项及重新评测所需证据。
  skills: []
  tools:
  - python3
---

# 微调模型候选版本晋级复核团队

对比候选模型与基线的质量、分组回归和资源代价，生成可审阅的晋级或暂缓意见。

## Workflow

0. 读取 [依赖](dependencies.yaml) 与[执行边界](bind.md)，确认材料覆盖的版本、时点和范围。可用已有评测导出；实际生成模型响应需相应权限和推理环境，技能不切换生产模型。
1. 主持者收集输入。锁定评测集与版本、基线及候选输出、指标方向、允许退化幅度、必过子集与延迟预算。
2. 依次将输入交给评测协议员和分组评测员，两次交接都保留原始记录位置。详细操作见[协作流程](workflow.md)。
3. 晋级复核员独立复查争议最大的一项，并执行[专项检查](references/check.md)。整体提升不得抵消明定的关键子组硬门槛；数据量不足时标为不确定。
4. 用中文交付结果表，列明已覆盖对象、补证项和重测步骤。表中包含候选、基线、评测版本、子组、指标与方向、差值、门槛、结论。

## Roles

| 角色 | 本次职责 |
|---|---|
| [评测协议员](roles/protocol.md) | 冻结协议和样本键，检查训练评测重叠、指标方向和采样设置；无法配对的样本单列。 |
| [分组评测员](roles/evaluate.md) | 在相同样本上算整体与子集指标，列失败例、样本量、测量窗口与资源差异。 |
| [晋级复核员](roles/decision.md) | 依次检验硬门槛、核心子组回归和成本预算，记录门槛触发项及重新评测所需证据。 |

主持者将对应角色文件中的 `Inline Persona for Teammate` 随同输入交给执行者，并把上一步的工作底稿原样传递。

## Files

- [工作流](workflow.md)和[协作边界](bind.md)记录交接条件、重试和待补证状态。
- [专项检查与输入说明](references/check.md)、[数据格式](references/input.schema.json)和[本地工具](scripts/check.py)用于复算「关键子组准确率回归门槛」。
- [演练提示与预期结果](examples/walkthrough.md)包含正常与边界输入；[设计参考](references/source.md)记录公开参考资料。

## 使用示例

请用「微调模型候选版本晋级复核团队」处理下面的材料。锁定评测集与版本、基线及候选输出、指标方向、允许退化幅度、必过子集与延迟预算。 请按对象列证据，优先指出影响结论的缺项，最后给我可以复验的结果。
