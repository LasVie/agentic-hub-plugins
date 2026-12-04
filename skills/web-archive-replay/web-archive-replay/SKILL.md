---
name: web-archive-replay
description: 比对网页原始捕获和归档回放，定位子资源缺失、错误重定向及交互状态偏差。
version: 1.0.0
kind: swarm-skill
display_name: 网页归档回放验收团队
tags:
- 网页归档
- 回放
roles:
- id: capture
  kind: ai_agent
  purpose: 按种子记录抓取状态、重定向终点和关键依赖；区分滚动或交互后才请求的资源。
  skills: []
  tools: []
- id: replay
  kind: ai_agent
  purpose: 将回放限制在归档内容，逐条执行导航、展开或媒体加载，定位首次失败 URL 和资源类别。
  skills: []
  tools: []
- id: compare
  kind: ai_agent
  purpose: 对照同视口与同状态的原始截图及日志，确认是采集遗漏、回放重写问题还是实时内容差异。
  skills: []
  tools:
  - python3
---

# 网页归档回放验收团队

比对网页原始捕获和归档回放，定位子资源缺失、错误重定向及交互状态偏差。

## Workflow

0. 读取 [依赖](dependencies.yaml) 与[执行边界](bind.md)，确认材料覆盖的版本、时点和范围。实时回放需可用回放器与合法取得的归档；只有日志时按日志范围报告。
1. 主持者收集输入。原始 URL、抓取时刻、WARC/WACZ 或回放实例、种子清单、代表页面的截图与网络日志。
2. 依次将输入交给捕获核对员和回放走查员，两次交接都保留原始记录位置。详细操作见[协作流程](workflow.md)。
3. 差异复核员独立复查争议最大的一项，并执行[专项检查](references/check.md)。主页面返回 200 不能代替关键依赖成功；借用实时网络的回放必须显式标出。
4. 用中文交付结果表，列明已覆盖对象、补证项和重测步骤。表中包含种子、动作、原始结果、回放结果、资源、问题归因、重抓建议。

## Roles

| 角色 | 本次职责 |
|---|---|
| [捕获核对员](roles/capture.md) | 按种子记录抓取状态、重定向终点和关键依赖；区分滚动或交互后才请求的资源。 |
| [回放走查员](roles/replay.md) | 将回放限制在归档内容，逐条执行导航、展开或媒体加载，定位首次失败 URL 和资源类别。 |
| [差异复核员](roles/compare.md) | 对照同视口与同状态的原始截图及日志，确认是采集遗漏、回放重写问题还是实时内容差异。 |

主持者将对应角色文件中的 `Inline Persona for Teammate` 随同输入交给执行者，并把上一步的工作底稿原样传递。

## Files

- [工作流](workflow.md)和[协作边界](bind.md)记录交接条件、重试和待补证状态。
- [专项检查与输入说明](references/check.md)、[数据格式](references/input.schema.json)和[本地工具](scripts/check.py)用于复算「关键资源离线回放缺口」。
- [演练提示与预期结果](examples/walkthrough.md)包含正常与边界输入；[设计参考](references/source.md)记录公开参考资料。

## 使用示例

请用「网页归档回放验收团队」处理下面的材料。原始 URL、抓取时刻、WARC/WACZ 或回放实例、种子清单、代表页面的截图与网络日志。 请按对象列证据，优先指出影响结论的缺项，最后给我可以复验的结果。
