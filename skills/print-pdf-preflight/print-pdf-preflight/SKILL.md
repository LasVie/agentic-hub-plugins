---
name: print-pdf-preflight
description: 对照印厂工单复查页面框、出血、颜色、图像和字体，生成逐页问题及交厂条件。
version: 1.0.0
kind: swarm-skill
display_name: 印刷 PDF 交厂预检团队
tags:
- 印刷
- PDF
roles:
- id: job
  kind: ai_agent
  purpose: 将成品尺寸、页序、出血、专色、叠印、ICC 与质量阈值逐项转为带单位的检项，保留供应商例外。
  skills: []
  tools: []
- id: preflight
  kind: ai_agent
  purpose: 按页对比 TrimBox 与 BleedBox 四边，检查字体嵌入、有效分辨率和意外 RGB 或专色对象。
  skills: []
  tools: []
- id: release
  kind: ai_agent
  purpose: 区分硬性退件、印厂确认项与警告；为退件指定源对象、修复位置及需重跑的配置。
  skills: []
  tools:
  - python3
---

# 印刷 PDF 交厂预检团队

对照印厂工单复查页面框、出血、颜色、图像和字体，生成逐页问题及交厂条件。

## Workflow

0. 读取 [依赖](dependencies.yaml) 与[执行边界](bind.md)，确认材料覆盖的版本、时点和范围。实际读取 PDF 对象和颜色需预检软件或导出的报告；不会自动向印厂投产。
1. 主持者收集输入。印厂规格或工单、PDF 或预检报告、实际成品尺寸、出血要求、色彩意图和分辨率阈值。
2. 依次将输入交给工单核对员和印前检查员，两次交接都保留原始记录位置。详细操作见[协作流程](workflow.md)。
3. 交厂复核员独立复查争议最大的一项，并执行[专项检查](references/check.md)。缺工单时列出实测值和待确认项；普通屏幕预览无法代替预检或分色打样。
4. 用中文交付结果表，列明已覆盖对象、补证项和重测步骤。表中包含页码、对象、工单要求、实测值、单位、等级、返修及复验。

## Roles

| 角色 | 本次职责 |
|---|---|
| [工单核对员](roles/job.md) | 将成品尺寸、页序、出血、专色、叠印、ICC 与质量阈值逐项转为带单位的检项，保留供应商例外。 |
| [印前检查员](roles/preflight.md) | 按页对比 TrimBox 与 BleedBox 四边，检查字体嵌入、有效分辨率和意外 RGB 或专色对象。 |
| [交厂复核员](roles/release.md) | 区分硬性退件、印厂确认项与警告；为退件指定源对象、修复位置及需重跑的配置。 |

主持者将对应角色文件中的 `Inline Persona for Teammate` 随同输入交给执行者，并把上一步的工作底稿原样传递。

## Files

- [工作流](workflow.md)和[协作边界](bind.md)记录交接条件、重试和待补证状态。
- [专项检查与输入说明](references/check.md)、[数据格式](references/input.schema.json)和[本地工具](scripts/check.py)用于复算「四边出血缺口」。
- [演练提示与预期结果](examples/walkthrough.md)包含正常与边界输入；[设计参考](references/source.md)记录公开参考资料。

## 使用示例

请用「印刷 PDF 交厂预检团队」处理下面的材料。印厂规格或工单、PDF 或预检报告、实际成品尺寸、出血要求、色彩意图和分辨率阈值。 请按对象列证据，优先指出影响结论的缺项，最后给我可以复验的结果。
