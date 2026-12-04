---
name: mail-delivery-diagnosis
description: 从收件端认证结果、退信和发信批次区分身份验证、地址、策略与暂时投递问题。
version: 1.0.0
kind: swarm-skill
display_name: 邮件投递故障会诊团队
tags:
- 电子邮件
- 投递诊断
roles:
- id: identity
  kind: ai_agent
  purpose: 从可信收件边界取结果，分别记录 From、信封域与 DKIM d=。按实际严格或宽松对齐策略核验 SPF/DKIM，避免仅凭本地域 DNS 断言远端通过。
  skills: []
  tools: []
- id: delivery
  kind: ai_agent
  purpose: 按收件域、时段和状态码分组，区分永久无效地址、临时限流和内容策略；同一信件的多次重试合并计数。
  skills: []
  tools: []
- id: retest
  kind: ai_agent
  purpose: 用相同发送路径的新邮件头复核修改。将服务端接收、认证通过、进入收件箱作为三个独立观测值。
  skills: []
  tools:
  - python3
---

# 邮件投递故障会诊团队

从收件端认证结果、退信和发信批次区分身份验证、地址、策略与暂时投递问题。

## Workflow

0. 读取 [依赖](dependencies.yaml) 与[执行边界](bind.md)，确认材料覆盖的版本、时点和范围。可分析离线邮件头；查询 DNS 或发测试邮件需具备对应工具和用户授权，报告中掩去地址本地部分。
1. 主持者收集输入。提供一封脱敏原始邮件头、收件服务端 Authentication-Results、SMTP 增强状态码、时间和发件域；可另附 DNS 记录或测试邮件。
2. 依次将输入交给认证核验员和退信分析员，两次交接都保留原始记录位置。详细操作见[协作流程](workflow.md)。
3. 投递复测员独立复查争议最大的一项，并执行[专项检查](references/check.md)。DMARC 要求至少一路认证通过且对齐。缺少可信收件头或回执时记录证据缺口，不能以未退信推定进箱。
4. 用中文交付结果表，列明已覆盖对象、补证项和重测步骤。表中包含消息样本、收件域、认证通路、对齐结果、SMTP 状态、可能原因、复测结果。

## Roles

| 角色 | 本次职责 |
|---|---|
| [认证核验员](roles/identity.md) | 从可信收件边界取结果，分别记录 From、信封域与 DKIM d=。按实际严格或宽松对齐策略核验 SPF/DKIM，避免仅凭本地域 DNS 断言远端通过。 |
| [退信分析员](roles/delivery.md) | 按收件域、时段和状态码分组，区分永久无效地址、临时限流和内容策略；同一信件的多次重试合并计数。 |
| [投递复测员](roles/retest.md) | 用相同发送路径的新邮件头复核修改。将服务端接收、认证通过、进入收件箱作为三个独立观测值。 |

主持者将对应角色文件中的 `Inline Persona for Teammate` 随同输入交给执行者，并把上一步的工作底稿原样传递。

## Files

- [工作流](workflow.md)和[协作边界](bind.md)记录交接条件、重试和待补证状态。
- [专项检查与输入说明](references/check.md)、[数据格式](references/input.schema.json)和[本地工具](scripts/check.py)用于复算「对已知认证与对齐结果复算 DMARC」。
- [演练提示与预期结果](examples/walkthrough.md)包含正常与边界输入；[设计参考](references/source.md)记录公开参考资料。

## 使用示例

请用「邮件投递故障会诊团队」处理下面的材料。提供一封脱敏原始邮件头、收件服务端 Authentication-Results、SMTP 增强状态码、时间和发件域；可另附 DNS 记录或测试邮件。 请按对象列证据，优先指出影响结论的缺项，最后给我可以复验的结果。
