# 业务中断演练与复工核验专家团 1.0.0 手工测试

> 包存放更新（2026-12-04）：本仓保留[正式交付包](release/)。下文原生安装／测试 ZIP 及专用清单的路径和哈希属于历史记录或本地生成物，不再提供仓内下载。测试时从所选版本正式包提取原生载荷；若宿主要求 ZIP，在本地生成并逐文件核验一致性，记录本地新 ZIP 的实际哈希，不可沿用旧哈希。功能测试及截图要求继续执行。

任务 `AH-20261120-business-interruption-rehearsal-team`。

## 安装、模型和工作目录

1. 打开 [隔离测试实例](http://127.0.0.1:6707/)，从 **专家 → 我的专家 → 专家团** 打开本团，确认 1.0.0 以及主理人、依赖分析员、离线作业设计员、复工切换规划员、情景演练员和独立复盘核验员。使用兼容桌面版验证导入时，走 **专家管理 → 我的专家 → 专家团 → 创建 → 上传文件创建**，选择原生 ZIP。包装 ZIP 供最终交付。隔离实例已通过宿主本地导入功能安装精确原生 ZIP。浏览器可打开上传对话框，但其选择按钮未返回文件；桌面上传仍可另行检查。
2. 选择你有权使用的模型。隔离实例的 `rehearsal-scripted-fixture` 只用于本地工程接线测试。也可以把原生 ZIP 导入已配置授权模型的兼容 WorkSwarm。需要 Python 3.10 或以上及 WorkSwarm 现有任务、文件和命令工具。
3. 使用一个可写父目录，隔离实例可以使用 `/Users/IDLE_And_R/.codex/worktrees/0e7b/agentic-hub-plugins/expert-teams/business-interruption-rehearsal-team/.local/manual-user`。提供案例绝对路径时，从实际原生组包目录定位 `examples/repair-shop.json`。在本仓库中，源文件路径为组包子目录下的 `business-interruption-rehearsal-team/examples/repair-shop.json`。各阶段只指定未创建的输出子目录，让脚本自行创建并保护已有证据。不得用真实客户资料、连接生产系统或发送通知。

| 测试包 | SHA-256 |
| --- | --- |
| [原生测试 ZIP（历史）](https://github.com/LasVie/agentic-hub-plugins/blob/f1a66c2f8f7c7e734f563124f3a8c4bd832e97b3/expert-teams/business-interruption-rehearsal-team/test-packages/business-interruption-rehearsal-team-1.0.0-native.zip) | `62d93cb9658846ccc90363cf8a5bc8a0783328b1fad8679bbaa7ffe7ab3fe56e` |
| [包装 ZIP](release/1.0.0/business-interruption-rehearsal-team-1.0.0-agent-group.zip) | `edaeadf4a6ca35b21b9bea9a39685e09581758fb1208a3a73796d848e8b6b1b6` |

## 运行样例

点击 **使用**，在新的专家团会话中发送：

> 请使用业务中断演练与复工核验专家团 1.0.0，检查随包 examples/repair-shop.json。我明确授权以虚构门店案例为本次演练约定。工作父目录为「填入已存在的绝对路径」，各阶段建立不同的新子目录。实际分派依赖分析员、离线作业设计员、复工切换规划员、情景演练员和独立复盘核验员，每人运行自己的阶段命令并保留回执。独立核验员先只用原始案例生成基线，再接收计划和轨迹做复盘。请交付 playbook.md、scenario-trace.jsonl、actions.csv 和 audit.json，说明两种情景中复工门槛、超限待办及逐项去向。证据缺失或不一致时请说明并停下。

## 预期结果

- 普通情景的写入于第 25 分钟恢复，第 30 分钟完成快照核验和模拟批准。三个流程分别在第 **30、35、40** 分钟开放，早于第 60 分钟目标。六份工单均有唯一去向。job-b 和 job-d 先进入待办，之后各补录一次。job-c 的同版已在快照，无需补录。job-f 到达时已开放。
- 只读情景始终没有可写事件，即使快照已核、责任人批准，也不能复工或补录。三份工单保持待办。独立复盘与轨迹一致，同时该情景的目标未满足。
- 确认中文手册、轨迹、CSV 和审计都可读，审计记录覆盖 **9** 个工作项和六份交接文件摘要。任务或成员面板应显示五名成员的实际分派、工具结果与交接，核验员先生成基线、再接收轨迹。
- 可复制样例并把 job-c 的快照版本由 2 改为 1，用新会话和目录验证“版本冲突，保留待确认”。缺失负责人时应要求澄清。若要核验篡改保护，可用本任务的功能测试重复或移动一条轨迹事件，预期报告不一致并拒绝最终交付。

完成后，请确认精确原生 ZIP 的手工测试是否通过并提供原始截图，建议覆盖版本、真实成员活动、基线早于复盘及两种情景的结果。
