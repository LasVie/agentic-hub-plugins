---
name: pdf-signature-verification
description: 复核签名字节范围、签后修订、证书链和验证时间，分别说明完整性、身份信任与时间证据。
version: 1.0.0
kind: swarm-skill
display_name: 电子签章 PDF 技术验证团队
tags:
- 电子签名
- PDF
roles:
- id: integrity
  kind: ai_agent
  purpose: 按每个签名定位所覆盖的修订、字节范围及摘要验证结果；追查签后增量更新是否在允许范围。
  skills: []
  tools: []
- id: trust
  kind: ai_agent
  purpose: 按验证时点审查证书链、信任锚、吊销状态及可信时间戳；把离线或缺证与明确无效分开。
  skills: []
  tools: []
- id: report
  kind: ai_agent
  purpose: 为每一签名单独合并结论，列出未覆盖页面和无法验证的维度；保留工具、策略与验证时刻。
  skills: []
  tools:
  - python3
---

# 电子签章 PDF 技术验证团队

复核签名字节范围、签后修订、证书链和验证时间，分别说明完整性、身份信任与时间证据。

## Workflow

0. 读取 [依赖](dependencies.yaml) 与[执行边界](bind.md)，确认材料覆盖的版本、时点和范围。实际验签依赖本地可信 PDF 验证器或现成报告；不会向外部服务发送文件。
1. 主持者收集输入。PDF 或签名验证器的结构化报告、验证时刻、信任列表、签后变更、吊销及时间戳材料。
2. 依次将输入交给完整性核对员和信任链核对员，两次交接都保留原始记录位置。详细操作见[协作流程](workflow.md)。
3. 证据复核员独立复查争议最大的一项，并执行[专项检查](references/check.md)。仅有签章外观不能推出有密码学签名；无法确定吊销状态时保留未确定，不给法律效力意见。
4. 用中文交付结果表，列明已覆盖对象、补证项和重测步骤。表中包含签名、修订、字节范围、摘要、签后变更、证书链、吊销、时间戳、结论。

## Roles

| 角色 | 本次职责 |
|---|---|
| [完整性核对员](roles/integrity.md) | 按每个签名定位所覆盖的修订、字节范围及摘要验证结果；追查签后增量更新是否在允许范围。 |
| [信任链核对员](roles/trust.md) | 按验证时点审查证书链、信任锚、吊销状态及可信时间戳；把离线或缺证与明确无效分开。 |
| [证据复核员](roles/report.md) | 为每一签名单独合并结论，列出未覆盖页面和无法验证的维度；保留工具、策略与验证时刻。 |

主持者将对应角色文件中的 `Inline Persona for Teammate` 随同输入交给执行者，并把上一步的工作底稿原样传递。

## Files

- [工作流](workflow.md)和[协作边界](bind.md)记录交接条件、重试和待补证状态。
- [专项检查与输入说明](references/check.md)、[数据格式](references/input.schema.json)和[本地工具](scripts/check.py)用于复算「从现成验签报告区分失败与证据不全」。
- [演练提示与预期结果](examples/walkthrough.md)包含正常与边界输入；[设计参考](references/source.md)记录公开参考资料。

## 使用示例

请用「电子签章 PDF 技术验证团队」处理下面的材料。PDF 或签名验证器的结构化报告、验证时刻、信任列表、签后变更、吊销及时间戳材料。 请按对象列证据，优先指出影响结论的缺项，最后给我可以复验的结果。
