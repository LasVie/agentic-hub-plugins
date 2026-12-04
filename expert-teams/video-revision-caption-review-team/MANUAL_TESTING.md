# 用户手工测试 · 视频改版字幕核验专家团 1.0.0

> 包存放更新（2026-12-04）：本仓保留[正式交付包](release/)。下文原生安装／测试 ZIP 及专用清单的路径和哈希属于历史记录或本地生成物，不再提供仓内下载。测试时从所选版本正式包提取原生载荷；若宿主要求 ZIP，在本地生成并逐文件核验一致性，记录本地新 ZIP 的实际哈希，不可沿用旧哈希。功能测试及截图要求继续执行。

使用 [中文原生 ZIP（历史）](https://github.com/LasVie/agentic-hub-plugins/blob/f1a66c2f8f7c7e734f563124f3a8c4bd832e97b3/expert-teams/video-revision-caption-review-team/test-packages/video-revision-caption-review-team-1.0.0-native.zip)。SHA-256 为 `840382bb741fdf026fc5d8b664d26f75510629aab466c37720a491b7fbdc44b2`。

1. 在兼容 WorkSwarm 中打开 **专家 → 我的专家 → 专家团 → 创建 → 上传文件创建**，选择这个原生 ZIP，确认显示名和版本。
2. 找到安装目录，或将 ZIP 解压到以 `video-revision-caption-review-team` 命名的文件夹。选里面直接含有 `manifest.json`、`agents` 和 `examples` 的目录。另选可写的工作父目录。需有 Python 3.10 或以上与既有的本地文件和命令工具。
3. 以专家团模式开启新对话，选择你已获授权的模型，把实际目录填入下面的提示。阶段目录应彼此不同。本轮全新运行可以先建立工作父目录。

## 可复制提示

```text
请使用视频改版字幕核验专家团 1.0.0。
实际包目录为 <实际包目录>，工作父目录为 <可写测试目录>。
我授权只读随包 examples 中的 approved.srt、revised.srt 和 edits.json。这是虚构案例。
每阶段使用不同的新目录，保留源文件和已有结果。
请主理人实际分派字幕时间轴分析员与独立字幕核验员。分析员运行 propose；
核验员先只接收 approved.srt 和 edits.json，运行 baseline 并交回真实基线。
基线封存以后，才把 revised.srt 与分析方案交给同一核验员，运行 verify。
主理人根据实际回执运行 deliver，给出 review.md、cue-review.csv、audit.json 的实际路径。
请说明被删除的旧字幕、可核对的时间修正、跨切点和改录区间需怎样播放确认。
```

## 预期结果

- 已确认版 7 条，改版 5 条。旧 #1 和 #4 对应删除内容，旧 #3 跨越中间切点。
- 旧 #5 与改版 #3 的文字一致，建议将改版时间 **00:00:02,700–00:00:03,700** 修正为 **00:00:02,500–00:00:03,500**。
- 00:00:04,000–00:00:05,000 是改版的改录区间，需播放核对。核验回执显示 `matched`，字幕轨状态为 `review_required`，三个报告文件可打开。
- 如要同时检查可重导入字幕，把 `revised.srt` 和 `edits.json` 分别换成 `intro-only.srt` 和 `intro-only-edits.json`，用另一组新目录重跑。此时额外生成 `reviewed.srt`。新 #1 的开始和结束分别为 **00:00:00,000** 与 **00:00:01,500**，正文保持原样。

完成后，请在本对话明确确认同一 ZIP 的测试结果，并附上能看清版本、成员交接、核验和最终产物的原始截图。
