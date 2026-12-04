---
name: document-accessibility-delivery
description: 对同一内容的源文件和导出件复查阅读顺序、语义结构和替代文本，交付定位到页或对象的修复清单。
version: 1.0.0
kind: swarm-skill
display_name: 跨格式文档无障碍交付审查团队
tags:
- 无障碍
- 文档交付
roles:
- id: structure
  kind: ai_agent
  purpose: 核查标题层级、表头、链接名称和图片用途；标出由样式冒充语义或以图片承载关键信息的位置。
  skills: []
  tools: []
- id: export
  kind: ai_agent
  purpose: 在目标格式核查标签与阅读顺序、表头关联、表单可达性，按一条用户阅读路径记录卡点。
  skills: []
  tools: []
- id: acceptance
  kind: ai_agent
  purpose: 对齐源对象与目标页，区分应改源、应改导出选项或应修目标文件的问题；复走受影响路径。
  skills: []
  tools:
  - python3
---

# 跨格式文档无障碍交付审查团队

对同一内容的源文件和导出件复查阅读顺序、语义结构和替代文本，交付定位到页或对象的修复清单。

## Workflow

0. 读取 [依赖](dependencies.yaml) 与[执行边界](bind.md)，确认材料覆盖的版本、时点和范围。可从标签树和记录开始；实际读屏或 PDF 标签编辑需用户环境提供相应工具。
1. 主持者收集输入。源文件及 PDF 等导出件、对象或标签树导出、交付阅读方式；尽可能附键盘或读屏走查记录。
2. 依次将输入交给源文件审查员和导出走查员，两次交接都保留原始记录位置。详细操作见[协作流程](workflow.md)。
3. 交付复核员独立复查争议最大的一项，并执行[专项检查](references/check.md)。自动检查通过不能覆盖阅读顺序等人工项目；未实际读屏时须列为待走查。
4. 用中文交付结果表，列明已覆盖对象、补证项和重测步骤。表中包含文档版本、源对象、导出位置、障碍、影响、修复位置、复验动作。

## Roles

| 角色 | 本次职责 |
|---|---|
| [源文件审查员](roles/structure.md) | 核查标题层级、表头、链接名称和图片用途；标出由样式冒充语义或以图片承载关键信息的位置。 |
| [导出走查员](roles/export.md) | 在目标格式核查标签与阅读顺序、表头关联、表单可达性，按一条用户阅读路径记录卡点。 |
| [交付复核员](roles/acceptance.md) | 对齐源对象与目标页，区分应改源、应改导出选项或应修目标文件的问题；复走受影响路径。 |

主持者将对应角色文件中的 `Inline Persona for Teammate` 随同输入交给执行者，并把上一步的工作底稿原样传递。

## Files

- [工作流](workflow.md)和[协作边界](bind.md)记录交接条件、重试和待补证状态。
- [专项检查与输入说明](references/check.md)、[数据格式](references/input.schema.json)和[本地工具](scripts/check.py)用于复算「导出件阅读顺序的首个偏差」。
- [演练提示与预期结果](examples/walkthrough.md)包含正常与边界输入；[设计参考](references/source.md)记录公开参考资料。

## 使用示例

请用「跨格式文档无障碍交付审查团队」处理下面的材料。源文件及 PDF 等导出件、对象或标签树导出、交付阅读方式；尽可能附键盘或读屏走查记录。 请按对象列证据，优先指出影响结论的缺项，最后给我可以复验的结果。
