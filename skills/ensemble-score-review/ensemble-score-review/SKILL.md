---
name: ensemble-score-review
description: 将给定旋律和和声分配给指定乐器，交付分谱或可编辑谱面，并核查移调、音域与小节时值。
version: 1.0.0
kind: swarm-skill
display_name: 多声部配器与乐谱复核团队
tags:
- 乐谱
- 配器
roles:
- id: arrange
  kind: ai_agent
  purpose: 确定主旋律、和声与低音职能，标明实际音高、乐句换气和休止；保留小节号。
  skills: []
  tools: []
- id: notation
  kind: ai_agent
  purpose: 将实际音高转换成各乐器记谱音，保持连音、时值与弱起；可输出 MusicXML 供软件编辑。
  skills: []
  tools: []
- id: scorecheck
  kind: ai_agent
  purpose: 逐小节累加时值并换算回实际音高，与总谱比对，标注超音域、移调错位及修正。
  skills: []
  tools:
  - python3
---

# 多声部配器与乐谱复核团队

将给定旋律和和声分配给指定乐器，交付分谱或可编辑谱面，并核查移调、音域与小节时值。

## Workflow

0. 读取 [依赖](dependencies.yaml) 与[执行边界](bind.md)，确认材料覆盖的版本、时点和范围。可直接编写 MusicXML；回放、排版与打印需乐谱编辑器。
1. 主持者收集输入。旋律、拍号、调号、速度、和声或风格、乐器名单、各乐器移调与演奏音域限制。
2. 依次将输入交给配器编写员和分谱制谱员，两次交接都保留原始记录位置。详细操作见[协作流程](workflow.md)。
3. 总谱复核员独立复查争议最大的一项，并执行[专项检查](references/check.md)。音域需按乐器与演奏水平设定；未经播放器或乐手检查的结果注明为谱面检查。
4. 用中文交付结果表，列明已覆盖对象、补证项和重测步骤。表中包含小节、声部、实际音高、记谱音、拍数、音域或移调问题、修订。

## Roles

| 角色 | 本次职责 |
|---|---|
| [配器编写员](roles/arrange.md) | 确定主旋律、和声与低音职能，标明实际音高、乐句换气和休止；保留小节号。 |
| [分谱制谱员](roles/notation.md) | 将实际音高转换成各乐器记谱音，保持连音、时值与弱起；可输出 MusicXML 供软件编辑。 |
| [总谱复核员](roles/scorecheck.md) | 逐小节累加时值并换算回实际音高，与总谱比对，标注超音域、移调错位及修正。 |

主持者将对应角色文件中的 `Inline Persona for Teammate` 随同输入交给执行者，并把上一步的工作底稿原样传递。

## Files

- [工作流](workflow.md)和[协作边界](bind.md)记录交接条件、重试和待补证状态。
- [专项检查与输入说明](references/check.md)、[数据格式](references/input.schema.json)和[本地工具](scripts/check.py)用于复算「检查正常小节的时值总和」。
- [演练提示与预期结果](examples/walkthrough.md)包含正常与边界输入；[设计参考](references/source.md)记录公开参考资料。

可编辑产物示例采用 `python3 scripts/render.py examples/render-input.json ensemble.musicxml`。从给定实音 MIDI 编为 C、降 B 或 F 调声部；时值以全音符的分数表示。示例为两个声部，不含弱起或鼓谱。

## 使用示例

请用「多声部配器与乐谱复核团队」处理下面的材料。旋律、拍号、调号、速度、和声或风格、乐器名单、各乐器移调与演奏音域限制。 请按对象列证据，优先指出影响结论的缺项，最后给我可以复验的结果。
