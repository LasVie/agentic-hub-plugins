# 跨时区例会时间核验专家团 1.0.0 手工测试

> 包存放更新（2026-12-04）：本仓保留[正式交付包](release/)。下文原生安装／测试 ZIP 及专用清单的路径和哈希属于历史记录或本地生成物，不再提供仓内下载。测试时从所选版本正式包提取原生载荷；若宿主要求 ZIP，在本地生成并逐文件核验一致性，记录本地新 ZIP 的实际哈希，不可沿用旧哈希。功能测试及截图要求继续执行。

任务 `AH-20261119-recurring-meeting-timezone-review-team`。

## 打开与安装

1. 打开 [隔离的 WorkSwarm](http://127.0.0.1:6675/)。在 **专家 → 我的专家 → 专家团** 中打开 **跨时区例会时间核验专家团**，确认版本 1.0.0。此实例已导入并安装以下原生 ZIP，安装后的 23 个文件与 ZIP 中的对应文件逐字节相同。
2. 若要测试桌面端上传，在支持本地文件选择的 WorkSwarm 中走 **专家管理 → 我的专家 → 专家团 → 创建 → 上传文件创建**，选择 `recurring-meeting-timezone-review-team-1.0.0-native.zip`。隔离浏览器已验证可以进入上传对话框，文件选择按钮未返回所选文件。也可直接使用已安装的隔离实例验证专家团。
3. 选择你有权使用的模型。隔离实例中的 `timezone-review-scripted-fixture` 是工程测试替身，不能处理手工测试请求。也可用已配置授权模型的兼容 WorkSwarm 导入同一原生 ZIP。需要 Python 3.10 或以上版本、可读的 IANA 时区数据，并允许专家团使用宿主原有的任务、文件和命令工具。

| 文件 | SHA-256 |
| --- | --- |
| [原生测试 ZIP（历史）](https://github.com/LasVie/agentic-hub-plugins/blob/f1a66c2f8f7c7e734f563124f3a8c4bd832e97b3/expert-teams/recurring-meeting-timezone-review-team/test-packages/recurring-meeting-timezone-review-team-1.0.0-native.zip) | `7fd40e9c9121331ddb268c77434fc522f59074b3fe1ac9ec9cced78bc4a951d9` |
| [同一载荷的市场包装 ZIP](https://github.com/LasVie/agentic-hub-plugins/blob/fd93cb4468328723ab91d2cdd7ed634a6792aaf5/expert-teams/recurring-meeting-timezone-review-team/release/1.0.0/recurring-meeting-timezone-review-team-1.0.0-agent-group.zip) | `b3439f95f0d6c6f19cb36015968ce737b70d624fe06b82bac1f4ef7701ee055a` |

## 首轮测试

在上述专家团详情中点 **使用**，在单独的会话发送以下请求。隔离实例可写的父目录是 `/Users/IDLE_And_R/.codex/worktrees/0e7b/agentic-hub-plugins/expert-teams/recurring-meeting-timezone-review-team/.local/manual-user`。其他实例使用其可读写的现有父目录。

> 请用跨时区例会时间核验专家团 1.0.0 检查随包 examples/clock-change.json。我授权把虚构样例作为明确的原始约定。工作父目录为「填入绝对路径」。请实际分派参会时段梳理员、跨时区例会计算员和独立时刻核验员，分别读取自己的技能并运行随包脚本。核验员先只读原始案例生成独立基线，再核对规划。请保留真实任务及交接记录，各阶段使用新文件和新目录。请交付中文 review.md、meetings.csv、audit.json，说明两个候选的各期结论，以及复算确认的范围。

- 纽约 09:00 应为 **2/4** 期全员可用。四期柏林当地开始时间依次为 **15:00、14:00、14:00、15:00**。3 月 8 日新加坡窗口已经结束，3 月 22 日柏林最后 10 分钟越界。
- 纽约 08:00 应为 **4/4** 期全员可用；3 月 22 日柏林应可参加完整会议。
- 检查三份有效交付物，所有中文可读，CSV 的各期时间和冲突分钟数与报告一致，审查文件包含原始输入、时区指纹和交接文件摘要。主持人应根据实际成员结果交付。团队任务应显示梳理员和计算员的交接，以及核验员先算基线、后核对规划。

## 边界复测与截图

在新会话使用 [春季缺失时刻样例](tests/fixtures/spring-gap.json) 的绝对路径和全新的工作子目录。首期纽约 2027-03-14 02:30 应标记为不存在并且没有选定 UTC 时刻。若将案例的首次日期改为 2027-11-07、候选时刻改为 01:30，首期纽约时间有 05:30 UTC 和 06:30 UTC 两个对应值，应标记为重复并等待用户决定。可删除某人的 IANA 时区或可用窗口做缺项复测，期望团队指出缺项并停止交付。

完成后请确认 1.0.0 对应原生 ZIP 的测试是否通过，并保留原始截图。建议包括专家团名称和版本、成员参与与独立核验的任务记录，以及逐周结论与输出文件。
