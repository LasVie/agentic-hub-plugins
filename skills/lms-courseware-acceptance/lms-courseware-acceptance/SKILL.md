---
name: lms-courseware-acceptance
description: 对照课件清单和 LMS 运行记录，检验启动、学习进度、测验成绩及中断续学的一致性。
version: 1.0.0
kind: swarm-skill
display_name: 在线课件上 LMS 前验收团队
tags:
- 在线学习
- 课件
roles:
- id: manifest
  kind: ai_agent
  purpose: 对照组织、资源标识、入口相对路径和引用文件；记录 SCORM 版本以及成绩、完成字段的对应关系。
  skills: []
  tools: []
- id: learner
  kind: ai_agent
  purpose: 走首次启动、未完成退出、续学、答题和结束路径，逐次保存读写字段、提交状态及 LMS 显示值。
  skills: []
  tools: []
- id: reporter
  kind: ai_agent
  purpose: 将课件自行显示与 LMS 最终记录对照，区分完成与及格，定位状态丢失发生的首次调用。
  skills: []
  tools:
  - python3
---

# 在线课件上 LMS 前验收团队

对照课件清单和 LMS 运行记录，检验启动、学习进度、测验成绩及中断续学的一致性。

## Workflow

0. 读取 [依赖](dependencies.yaml) 与[执行边界](bind.md)，确认材料覆盖的版本、时点和范围。实际启动需兼容的 LMS 沙箱；可只提供脱敏运行日志做诊断。
1. 主持者收集输入。课件与 manifest、SCORM 版本、测试 LMS 或日志、完成与及格规则、允许尝试次数。
2. 依次将输入交给课件结构员和学员路径测试员，两次交接都保留原始记录位置。详细操作见[协作流程](workflow.md)。
3. 成绩复核员独立复查争议最大的一项，并执行[专项检查](references/check.md)。未在目标 LMS 运行时只可给静态检查或日志评估结论；单次首刷正常不足以证明续学。
4. 用中文交付结果表，列明已覆盖对象、补证项和重测步骤。表中包含课件版本、学员动作、运行时字段、写入结果、重新进入读值、预期、问题位置。

## Roles

| 角色 | 本次职责 |
|---|---|
| [课件结构员](roles/manifest.md) | 对照组织、资源标识、入口相对路径和引用文件；记录 SCORM 版本以及成绩、完成字段的对应关系。 |
| [学员路径测试员](roles/learner.md) | 走首次启动、未完成退出、续学、答题和结束路径，逐次保存读写字段、提交状态及 LMS 显示值。 |
| [成绩复核员](roles/reporter.md) | 将课件自行显示与 LMS 最终记录对照，区分完成与及格，定位状态丢失发生的首次调用。 |

主持者将对应角色文件中的 `Inline Persona for Teammate` 随同输入交给执行者，并把上一步的工作底稿原样传递。

## Files

- [工作流](workflow.md)和[协作边界](bind.md)记录交接条件、重试和待补证状态。
- [专项检查与输入说明](references/check.md)、[数据格式](references/input.schema.json)和[本地工具](scripts/check.py)用于复算「退出后重新启动的书签保持性」。
- [演练提示与预期结果](examples/walkthrough.md)包含正常与边界输入；[设计参考](references/source.md)记录公开参考资料。

## 使用示例

请用「在线课件上 LMS 前验收团队」处理下面的材料。课件与 manifest、SCORM 版本、测试 LMS 或日志、完成与及格规则、允许尝试次数。 请按对象列证据，优先指出影响结论的缺项，最后给我可以复验的结果。
