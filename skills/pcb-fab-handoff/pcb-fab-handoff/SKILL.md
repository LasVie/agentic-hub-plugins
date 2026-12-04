---
name: pcb-fab-handoff
description: 核对电路板制造包的外形、层、钻孔、物料及贴片坐标的版本一致性，交付工厂可复核的缺件清单。
version: 1.0.0
kind: swarm-skill
display_name: 电路板投产资料会签团队
tags:
- PCB
- 制造交付
roles:
- id: fabricator
  kind: ai_agent
  purpose: 对照层叠与导出清单，确认外形、铜层、阻焊及钻孔映射；记录单位、原点、版本。
  skills: []
  tools: []
- id: assembly
  kind: ai_agent
  purpose: 按位号对应 BOM 与贴片表，排除已声明 DNP 件，检查面别、坐标单位、旋转约定。
  skills: []
  tools: []
- id: signoff
  kind: ai_agent
  purpose: 比对各文件版本、孔与焊盘套合记录和关键位号；按制板、装配两个阶段分别列阻断项。
  skills: []
  tools:
  - python3
---

# 电路板投产资料会签团队

核对电路板制造包的外形、层、钻孔、物料及贴片坐标的版本一致性，交付工厂可复核的缺件清单。

## Workflow

0. 读取 [依赖](dependencies.yaml) 与[执行边界](bind.md)，确认材料覆盖的版本、时点和范围。可用清单和查看器报告离线核查；几何与工艺间距检查需对应 EDA/CAM 工具。
1. 主持者收集输入。制造工单、板版本、Gerber/钻孔清单或查看器报告、BOM、贴装表及镜像和原点约定。
2. 依次将输入交给制板资料员和装配资料员，两次交接都保留原始记录位置。详细操作见[协作流程](workflow.md)。
3. 制造复核员独立复查争议最大的一项，并执行[专项检查](references/check.md)。没有 CAM 复核证据时只能判文档齐套；不能因此保证电气性能或实际可制造性。
4. 用中文交付结果表，列明已覆盖对象、补证项和重测步骤。表中包含板号、版本、工序、文件或位号、要求、实际、缺口、重导出项。

## Roles

| 角色 | 本次职责 |
|---|---|
| [制板资料员](roles/fabricator.md) | 对照层叠与导出清单，确认外形、铜层、阻焊及钻孔映射；记录单位、原点、版本。 |
| [装配资料员](roles/assembly.md) | 按位号对应 BOM 与贴片表，排除已声明 DNP 件，检查面别、坐标单位、旋转约定。 |
| [制造复核员](roles/signoff.md) | 比对各文件版本、孔与焊盘套合记录和关键位号；按制板、装配两个阶段分别列阻断项。 |

主持者将对应角色文件中的 `Inline Persona for Teammate` 随同输入交给执行者，并把上一步的工作底稿原样传递。

## Files

- [工作流](workflow.md)和[协作边界](bind.md)记录交接条件、重试和待补证状态。
- [专项检查与输入说明](references/check.md)、[数据格式](references/input.schema.json)和[本地工具](scripts/check.py)用于复算「待装位号与贴装表核对」。
- [演练提示与预期结果](examples/walkthrough.md)包含正常与边界输入；[设计参考](references/source.md)记录公开参考资料。

## 使用示例

请用「电路板投产资料会签团队」处理下面的材料。制造工单、板版本、Gerber/钻孔清单或查看器报告、BOM、贴装表及镜像和原点约定。 请按对象列证据，优先指出影响结论的缺项，最后给我可以复验的结果。
