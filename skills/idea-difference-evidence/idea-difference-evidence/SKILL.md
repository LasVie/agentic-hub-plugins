---
name: idea-difference-evidence
description: 将创意拆成功能要素，检索不同命名下的近邻方案，形成带日期的证据对照与差异论证。
version: 1.0.0
kind: swarm-skill
display_name: 创意查新与差异论证团队
tags:
- 查新
- 证据检索
roles:
- id: scope
  kind: ai_agent
  purpose: 将功能写成可验证的输入、动作和输出，拆出必要条件、可选特性及可能同义词。
  skills: []
  tools: []
- id: search
  kind: ai_agent
  purpose: 用要素组合、同义词与逆向场景检索，登记检索式、日期、原始证据摘记及覆盖空白。
  skills: []
  tools: []
- id: challenge
  kind: ai_agent
  purpose: 对最相近方案逐特性标为已证实、明确不同或未知；给出可能推翻差异论证的最小新证据。
  skills: []
  tools:
  - python3
---

# 创意查新与差异论证团队

将创意拆成功能要素，检索不同命名下的近邻方案，形成带日期的证据对照与差异论证。

## Workflow

0. 读取 [依赖](dependencies.yaml) 与[执行边界](bind.md)，确认材料覆盖的版本、时点和范围。公开检索需网络；只给离线文献时结论限于该资料集。
1. 主持者收集输入。创意说明、目标用户、关键操作与约束、已知竞品、语言和可检索时间范围。
2. 依次将输入交给主张拆解员和近邻检索员，两次交接都保留原始记录位置。详细操作见[协作流程](workflow.md)。
3. 差异质询员独立复查争议最大的一项，并执行[专项检查](references/check.md)。未检索到不能推出全球首创；文献相似性记录不能替代专利或法律意见。
4. 用中文交付结果表，列明已覆盖对象、补证项和重测步骤。表中包含创意要素、候选、公开日期、证据定位、匹配程度、差异、待验证点。

## Roles

| 角色 | 本次职责 |
|---|---|
| [主张拆解员](roles/scope.md) | 将功能写成可验证的输入、动作和输出，拆出必要条件、可选特性及可能同义词。 |
| [近邻检索员](roles/search.md) | 用要素组合、同义词与逆向场景检索，登记检索式、日期、原始证据摘记及覆盖空白。 |
| [差异质询员](roles/challenge.md) | 对最相近方案逐特性标为已证实、明确不同或未知；给出可能推翻差异论证的最小新证据。 |

主持者将对应角色文件中的 `Inline Persona for Teammate` 随同输入交给执行者，并把上一步的工作底稿原样传递。

## Files

- [工作流](workflow.md)和[协作边界](bind.md)记录交接条件、重试和待补证状态。
- [专项检查与输入说明](references/check.md)、[数据格式](references/input.schema.json)和[本地工具](scripts/check.py)用于复算「单个近邻方案的主张要素覆盖」。
- [演练提示与预期结果](examples/walkthrough.md)包含正常与边界输入；[设计参考](references/source.md)记录公开参考资料。

## 使用示例

请用「创意查新与差异论证团队」处理下面的材料。创意说明、目标用户、关键操作与约束、已知竞品、语言和可检索时间范围。 请按对象列证据，优先指出影响结论的缺项，最后给我可以复验的结果。
