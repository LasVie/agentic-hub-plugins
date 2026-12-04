---
name: verified-file-volumes
description: 将大文件拆成指定字节上限的独立分卷，生成逐卷和整文件 SHA-256 清单，标出要重传的分卷并验证还原。
version: 1.0.0
display_name: 大文件分卷与校验重组
tags:
- 文件传输
- 完整性
---

# 大文件分卷与校验重组

将大文件拆成指定字节上限的独立分卷，生成逐卷和整文件 SHA-256 清单，标出要重传的分卷并验证还原。

## 使用时机

用户提出类似「这个文件超过单个附件限制，给我一套能单卷补传、收齐后可验证还原的分卷。」的请求时，使用本技能。先确认所需文件及目标位置。决定传输平台每个附件允许的最大字节数。拆分时关闭会改写源文件的应用，发送全部 part 文件和 manifest.json。

## 执行步骤

1. 确认输入范围，区分用户的真实文件与下方合成样例。让用户知道将生成的产物。
2. 从技能根目录运行 `scripts/run.py`，把示例路径换为实际路径。输出目录必须尚不存在且父目录可写；请保留原始输入。
3. 接收方先 verify，缺失或损坏时根据具体卷号请求重传。join 在新的输出目录重组并验证整文件摘要。
4. 向用户返回实际产物路径、检查结果与仍需处理的异常。如宿主未授权本地运行，说明需要使用的命令和缺少的证据。

## 可运行示例

```sh
python3 scripts/run.py split examples/sample.txt ./volumes-result --bytes 12
python3 scripts/run.py verify ./volumes-result
python3 scripts/run.py join ./volumes-result ./restored-result
```

预期产物：生成多份小卷和 manifest.json；verify 后 join 可还原与原文件逐字节一致的 sample.txt。

## 环境与范围

Python 3.10 或更高版本，脚本在本地运行。 分卷为原始字节而非压缩或加密格式。摘要可发现误传与损坏；若需要验证发送者身份，需通过可信渠道另核总摘要。
