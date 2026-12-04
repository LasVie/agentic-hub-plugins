---
name: podcast-feed-preflight
description: 复核播客订阅源和音频分发，定位节目解析、单集身份、媒体下载及封面问题。
version: 1.0.0
kind: swarm-skill
display_name: 播客 RSS 发布前验收团队
tags:
- 播客
- RSS
roles:
- id: feed
  kind: ai_agent
  purpose: 解析 XML 和命名空间，核对节目元数据及各集稳定 GUID，区分节目改名和新单集身份。
  skills: []
  tools: []
- id: media
  kind: ai_agent
  purpose: 核查 enclosure 的 URL、长度与类型，并检查实际媒体响应、跳转、封面尺寸和常见客户端读取条件。
  skills: []
  tools: []
- id: syndicate
  kind: ai_agent
  purpose: 对照目标平台要求抽查首集、最新集和改版旧集；输出定位至字段或响应的修复单。
  skills: []
  tools:
  - python3
---

# 播客 RSS 发布前验收团队

复核播客订阅源和音频分发，定位节目解析、单集身份、媒体下载及封面问题。

## Workflow

0. 读取 [依赖](dependencies.yaml) 与[执行边界](bind.md)，确认材料覆盖的版本、时点和范围。静态项可离线解析；网络可达性需实时访问或用户提供的 HTTP 响应。
1. 主持者收集输入。RSS 源或 XML、单集清单、媒体与封面响应记录、目标目录平台与版本要求。
2. 依次将输入交给订阅源核验员和媒体走查员，两次交接都保留原始记录位置。详细操作见[协作流程](workflow.md)。
3. 分发复核员独立复查争议最大的一项，并执行[专项检查](references/check.md)。能在单一播放器打开不能证明可被目录收录；目录审查结果与本地预检分栏。
4. 用中文交付结果表，列明已覆盖对象、补证项和重测步骤。表中包含单集、GUID、enclosure、声明类型与长度、实际响应、封面、修复与复验。

## Roles

| 角色 | 本次职责 |
|---|---|
| [订阅源核验员](roles/feed.md) | 解析 XML 和命名空间，核对节目元数据及各集稳定 GUID，区分节目改名和新单集身份。 |
| [媒体走查员](roles/media.md) | 核查 enclosure 的 URL、长度与类型，并检查实际媒体响应、跳转、封面尺寸和常见客户端读取条件。 |
| [分发复核员](roles/syndicate.md) | 对照目标平台要求抽查首集、最新集和改版旧集；输出定位至字段或响应的修复单。 |

主持者将对应角色文件中的 `Inline Persona for Teammate` 随同输入交给执行者，并把上一步的工作底稿原样传递。

## Files

- [工作流](workflow.md)和[协作边界](bind.md)记录交接条件、重试和待补证状态。
- [专项检查与输入说明](references/check.md)、[数据格式](references/input.schema.json)和[本地工具](scripts/check.py)用于复算「找出订阅源中的重复单集 GUID」。
- [演练提示与预期结果](examples/walkthrough.md)包含正常与边界输入；[设计参考](references/source.md)记录公开参考资料。

## 使用示例

请用「播客 RSS 发布前验收团队」处理下面的材料。RSS 源或 XML、单集清单、媒体与封面响应记录、目标目录平台与版本要求。 请按对象列证据，优先指出影响结论的缺项，最后给我可以复验的结果。
