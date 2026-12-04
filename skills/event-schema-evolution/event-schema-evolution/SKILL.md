---
name: event-schema-evolution
description: 按实际序列化格式、读写版本和兼容方向执行升级预检，输出读写矩阵和可回退的发布顺序。
version: 1.0.0
kind: swarm-skill
display_name: 事件模式升级兼容性裁决团队
tags:
- 事件流
- 模式兼容
roles:
- id: contract
  kind: ai_agent
  purpose: 锁定格式及注册范围，逐字段记录增删、别名、默认值、类型及枚举变更；记录已部署消费者。
  skills: []
  tools: []
- id: matrix
  kind: ai_agent
  purpose: 用旧写新读、新写旧读两方向分别验证，保留序列化样本、reader 结果及错误路径。启用传递策略时补齐历史版本。
  skills: []
  tools: []
- id: rollout
  kind: ai_agent
  purpose: 用矩阵解释可先升级哪一端，列阻断字段、迁移步骤和回退前提；格式不明时退回契约环节。
  skills: []
  tools:
  - python3
---

# 事件模式升级兼容性裁决团队

按实际序列化格式、读写版本和兼容方向执行升级预检，输出读写矩阵和可回退的发布顺序。

## Workflow

0. 读取 [依赖](dependencies.yaml) 与[执行边界](bind.md)，确认材料覆盖的版本、时点和范围。可依据提供的模式和解码记录进行审查；实际兼容 API 或序列化验证需对应工具。
1. 主持者收集输入。旧新两版 schema、序列化格式、历史版本范围、兼容策略、生产者和消费者版本及代表性事件。
2. 依次将输入交给契约提取员和读写验证员，两次交接都保留原始记录位置。详细操作见[协作流程](workflow.md)。
3. 升级复核员独立复查争议最大的一项，并执行[专项检查](references/check.md)。用样本解码成功仅证明该样本；声明兼容依赖对应格式的规则与覆盖的历史版本。
4. 用中文交付结果表，列明已覆盖对象、补证项和重测步骤。表中包含格式、writer、reader、字段路径、兼容方向、规则、样本结果、发布次序。

## Roles

| 角色 | 本次职责 |
|---|---|
| [契约提取员](roles/contract.md) | 锁定格式及注册范围，逐字段记录增删、别名、默认值、类型及枚举变更；记录已部署消费者。 |
| [读写验证员](roles/matrix.md) | 用旧写新读、新写旧读两方向分别验证，保留序列化样本、reader 结果及错误路径。启用传递策略时补齐历史版本。 |
| [升级复核员](roles/rollout.md) | 用矩阵解释可先升级哪一端，列阻断字段、迁移步骤和回退前提；格式不明时退回契约环节。 |

主持者将对应角色文件中的 `Inline Persona for Teammate` 随同输入交给执行者，并把上一步的工作底稿原样传递。

## Files

- [工作流](workflow.md)和[协作边界](bind.md)记录交接条件、重试和待补证状态。
- [专项检查与输入说明](references/check.md)、[数据格式](references/input.schema.json)和[本地工具](scripts/check.py)用于复算「Avro 平坦记录中新增字段的默认值检查」。
- [演练提示与预期结果](examples/walkthrough.md)包含正常与边界输入；[设计参考](references/source.md)记录公开参考资料。

## 使用示例

请用「事件模式升级兼容性裁决团队」处理下面的材料。旧新两版 schema、序列化格式、历史版本范围、兼容策略、生产者和消费者版本及代表性事件。 请按对象列证据，优先指出影响结论的缺项，最后给我可以复验的结果。
