---
name: math-animation-storyboard
description: 把概念拆成可演示的关键帧与旁白，交付可编辑动画脚本，并检验图形与公式在边界点的一致性。
version: 1.0.0
kind: swarm-skill
display_name: 数学概念动画讲解制作团队
tags:
- 数学动画
- 教学
roles:
- id: pedagogy
  kind: ai_agent
  purpose: 明确学生最终能回答的问题，挑一个能暴露误解的反例；写出旁白对应的数学断言。
  skills: []
  tools: []
- id: animate
  kind: ai_agent
  purpose: 为每个断言设计起止图形、坐标范围和变化量；输出分镜时间轴与可执行脚本，保持对象身份连续。
  skills: []
  tools: []
- id: mathcheck
  kind: ai_agent
  purpose: 在普通值与边界值代入公式，对照实际帧或脚本状态；检查越界、除零和动画暗示的错误结论。
  skills: []
  tools:
  - python3
---

# 数学概念动画讲解制作团队

把概念拆成可演示的关键帧与旁白，交付可编辑动画脚本，并检验图形与公式在边界点的一致性。

## Workflow

0. 读取 [依赖](dependencies.yaml) 与[执行边界](bind.md)，确认材料覆盖的版本、时点和范围。可用宿主生成 SVG 动画源码；指定 Manim 视频需另装相应版本与动画渲染依赖。
1. 主持者收集输入。概念、学习者基础、目标时长、使用的符号约定、例题、要展示的边界或反例。
2. 依次将输入交给教学设计员和动画编排员，两次交接都保留原始记录位置。详细操作见[协作流程](workflow.md)。
3. 数学复核员独立复查争议最大的一项，并执行[专项检查](references/check.md)。渲染器不可用时交可编辑脚本与待渲染项；不得把符号未定义位置画成普通取值。
4. 用中文交付结果表，列明已覆盖对象、补证项和重测步骤。表中包含时码、断言、对象与坐标、变化规则、旁白、边界测试、渲染状态。

## Roles

| 角色 | 本次职责 |
|---|---|
| [教学设计员](roles/pedagogy.md) | 明确学生最终能回答的问题，挑一个能暴露误解的反例；写出旁白对应的数学断言。 |
| [动画编排员](roles/animate.md) | 为每个断言设计起止图形、坐标范围和变化量；输出分镜时间轴与可执行脚本，保持对象身份连续。 |
| [数学复核员](roles/mathcheck.md) | 在普通值与边界值代入公式，对照实际帧或脚本状态；检查越界、除零和动画暗示的错误结论。 |

主持者将对应角色文件中的 `Inline Persona for Teammate` 随同输入交给执行者，并把上一步的工作底稿原样传递。

## Files

- [工作流](workflow.md)和[协作边界](bind.md)记录交接条件、重试和待补证状态。
- [专项检查与输入说明](references/check.md)、[数据格式](references/input.schema.json)和[本地工具](scripts/check.py)用于复算「平方函数的割线数值对照」。
- [演练提示与预期结果](examples/walkthrough.md)包含正常与边界输入；[设计参考](references/source.md)记录公开参考资料。

可编辑产物示例采用 `python3 scripts/render.py examples/render-input.json lesson.svg`。二次函数割线趋近切线的示范。可调整系数、切点、步长和每帧停留时长；用支持 SVG 动画的浏览器打开。

## 使用示例

请用「数学概念动画讲解制作团队」处理下面的材料。概念、学习者基础、目标时长、使用的符号约定、例题、要展示的边界或反例。 请按对象列证据，优先指出影响结论的缺项，最后给我可以复验的结果。
