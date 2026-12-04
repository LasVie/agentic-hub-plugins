---
name: editable-conference-poster
description: 把论文中的研究问题、证据图和结论编排为可编辑会议海报，核对版面尺寸、来源与可编辑对象。
version: 1.0.0
kind: swarm-skill
display_name: 论文转可编辑会议海报团队
tags:
- 会议海报
- 科研传播
roles:
- id: story
  kind: ai_agent
  purpose: 从论文抽取问题、方法、主要结果和边界；每个数值与图表绑定页码、表号或图号。
  skills: []
  tools: []
- id: layout
  kind: ai_agent
  purpose: 按实际尺寸设计标题、证据主图和阅读顺序；优先使用可编辑文字和矢量对象，输出 SVG 或目标编辑文件。
  skills: []
  tools: []
- id: proof
  kind: ai_agent
  purpose: 复核图轴、单位、字号与原论文；打开或解析交付物抽查文字对象可编辑、页面尺寸正确、无裁切。
  skills: []
  tools:
  - python3
---

# 论文转可编辑会议海报团队

把论文中的研究问题、证据图和结论编排为可编辑会议海报，核对版面尺寸、来源与可编辑对象。

## Workflow

0. 读取 [依赖](dependencies.yaml) 与[执行边界](bind.md)，确认材料覆盖的版本、时点和范围。可用文本方式生成 SVG 并保留文字节点；指定 PPTX 或印刷打样时需相应编辑器或渲染器。
1. 主持者收集输入。论文及可用图表、会议尺寸与方向、必须保留的作者信息、允许复用的素材和期望输出格式。
2. 依次将输入交给论证编辑和海报排版员，两次交接都保留原始记录位置。详细操作见[协作流程](workflow.md)。
3. 交付校对员独立复查争议最大的一项，并执行[专项检查](references/check.md)。只给预览图时须补可编辑源；缺少素材授权时改用自绘图或留出有说明的占位。
4. 用中文交付结果表，列明已覆盖对象、补证项和重测步骤。表中包含海报章节、论文出处、版面位置、图文对象、可编辑状态、版面尺寸、待确认素材。

## Roles

| 角色 | 本次职责 |
|---|---|
| [论证编辑](roles/story.md) | 从论文抽取问题、方法、主要结果和边界；每个数值与图表绑定页码、表号或图号。 |
| [海报排版员](roles/layout.md) | 按实际尺寸设计标题、证据主图和阅读顺序；优先使用可编辑文字和矢量对象，输出 SVG 或目标编辑文件。 |
| [交付校对员](roles/proof.md) | 复核图轴、单位、字号与原论文；打开或解析交付物抽查文字对象可编辑、页面尺寸正确、无裁切。 |

主持者将对应角色文件中的 `Inline Persona for Teammate` 随同输入交给执行者，并把上一步的工作底稿原样传递。

## Files

- [工作流](workflow.md)和[协作边界](bind.md)记录交接条件、重试和待补证状态。
- [专项检查与输入说明](references/check.md)、[数据格式](references/input.schema.json)和[本地工具](scripts/check.py)用于复算「核对海报对两组发生率的表述」。
- [演练提示与预期结果](examples/walkthrough.md)包含正常与边界输入；[设计参考](references/source.md)记录公开参考资料。

可编辑产物示例采用 `python3 scripts/render.py examples/render-input.json poster.svg`。A1 竖版两组百分比比较海报；标题、正文、图形、标注均为独立 SVG 元素。

## 使用示例

请用「论文转可编辑会议海报团队」处理下面的材料。论文及可用图表、会议尺寸与方向、必须保留的作者信息、允许复用的素材和期望输出格式。 请按对象列证据，优先指出影响结论的缺项，最后给我可以复验的结果。
