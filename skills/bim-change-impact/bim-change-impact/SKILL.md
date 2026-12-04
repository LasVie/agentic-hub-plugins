---
name: bim-change-impact
description: 对比两版 IFC 模型或导出清单，将对象变化关联到楼层、空间、出图和待核工程量。
version: 1.0.0
kind: swarm-skill
display_name: 建筑模型变更影响核查团队
tags:
- BIM
- 工程协同
roles:
- id: align
  kind: ai_agent
  purpose: 检查项目单位、基点和楼层映射；优先按稳定 GlobalId 对齐，对重建对象留交叉匹配证据。
  skills: []
  tools: []
- id: delta
  kind: ai_agent
  purpose: 区分新增、删除、几何移动和属性改动，用约定容差过滤抖动并单列关联不明的对象。
  skills: []
  tools: []
- id: impact
  kind: ai_agent
  purpose: 把具体构件链接到空间、图纸和数量，解释上下游核查项；图元移动不能自动断言结构安全性。
  skills: []
  tools:
  - python3
---

# 建筑模型变更影响核查团队

对比两版 IFC 模型或导出清单，将对象变化关联到楼层、空间、出图和待核工程量。

## Workflow

0. 读取 [依赖](dependencies.yaml) 与[执行边界](bind.md)，确认材料覆盖的版本、时点和范围。真实几何提取需 IFC 工具或模型导出；仅表格时只核有证据的属性与坐标。
1. 主持者收集输入。新旧模型及单位、坐标与标高约定、对象属性导出、专业范围、图纸或工程量关联表。
2. 依次将输入交给模型配准员和构件差异员，两次交接都保留原始记录位置。详细操作见[协作流程](workflow.md)。
3. 影响复核员独立复查争议最大的一项，并执行[专项检查](references/check.md)。单位或坐标系不一致时先阻断几何比较；无稳定关联时避免将重建误判为拆除。
4. 用中文交付结果表，列明已覆盖对象、补证项和重测步骤。表中包含构件、版本、楼层、匹配依据、变化量、容差、影响范围、关联图纸。

## Roles

| 角色 | 本次职责 |
|---|---|
| [模型配准员](roles/align.md) | 检查项目单位、基点和楼层映射；优先按稳定 GlobalId 对齐，对重建对象留交叉匹配证据。 |
| [构件差异员](roles/delta.md) | 区分新增、删除、几何移动和属性改动，用约定容差过滤抖动并单列关联不明的对象。 |
| [影响复核员](roles/impact.md) | 把具体构件链接到空间、图纸和数量，解释上下游核查项；图元移动不能自动断言结构安全性。 |

主持者将对应角色文件中的 `Inline Persona for Teammate` 随同输入交给执行者，并把上一步的工作底稿原样传递。

## Files

- [工作流](workflow.md)和[协作边界](bind.md)记录交接条件、重试和待补证状态。
- [专项检查与输入说明](references/check.md)、[数据格式](references/input.schema.json)和[本地工具](scripts/check.py)用于复算「同一构件统一单位后的轴向移动」。
- [演练提示与预期结果](examples/walkthrough.md)包含正常与边界输入；[设计参考](references/source.md)记录公开参考资料。

## 使用示例

请用「建筑模型变更影响核查团队」处理下面的材料。新旧模型及单位、坐标与标高约定、对象属性导出、专业范围、图纸或工程量关联表。 请按对象列证据，优先指出影响结论的缺项，最后给我可以复验的结果。
