---
name: disk-growth-diff
description: 记录同一目录在两个时点的逻辑文件大小，找出新增、移除、变大的文件，并解释空间净增来自哪些子目录。
version: 1.0.0
display_name: 磁盘空间增长对比
tags:
- 磁盘空间
- 快照对比
---

# 磁盘空间增长对比

记录同一目录在两个时点的逻辑文件大小，找出新增、移除、变大的文件，并解释空间净增来自哪些子目录。

## 使用时机

用户提出类似「哪几个文件导致这个目录比上次大了？给我逐项字节差，并把删除的也算进去。」的请求时，使用本技能。先确认所需文件及目标位置。在输入目录以外保存前后两份快照。扫描过程中最好暂停正在大量改写该目录的任务。

## 执行步骤

1. 确认输入范围，区分用户的真实文件与下方合成样例。让用户知道将生成的产物。
2. 从技能根目录运行 `scripts/run.py`，把示例路径换为实际路径。输出目录必须尚不存在且父目录可写；请保留原始输入。
3. 先看全目录净增字节，再看按文件变化。父目录的累计包含子目录，不能跨层相加。移动或改名表现为旧路径移除和新路径增加。
4. 向用户返回实际产物路径、检查结果与仍需处理的异常。如宿主未授权本地运行，说明需要使用的命令和缺少的证据。

## 可运行示例

```sh
python3 scripts/run.py diff examples/before.json examples/after.json ./growth-result
python3 scripts/run.py scan 要扫描的目录 ../snapshot-one
# 目录发生变化后使用另一个新输出目录再次扫描
python3 scripts/run.py scan 要扫描的目录 ../snapshot-two
python3 scripts/run.py diff ../snapshot-one/snapshot.json ../snapshot-two/snapshot.json ./actual-growth
```

预期产物：growth.json 中目录净增 5 字节，分别来自增长、新增和已移除的路径。

## 环境与范围

Python 3.10 或更高版本，脚本在本地运行。 计算路径下的逻辑大小，硬链接按各路径分别计数，跳过符号链接和特殊文件。读不到文件时停止扫描；不删除文件。
