---
name: photo-retention-review
description: 把完全相同、视觉近似和必须分别保留的照片分组，生成逐张可人工勾选的留存建议。
version: 1.0.0
kind: swarm-skill
display_name: 相似照片留存复核团队
tags:
- 照片管理
- 重复检测
roles:
- id: matcher
  kind: ai_agent
  purpose: 相同字节以 SHA-256 分组；感知指纹仅生成候选对，再比对画面。禁止把 A 近似 B、B 近似 C 直接推为整组完全相同。
  skills: []
  tools: []
- id: archive
  kind: ai_agent
  purpose: 比较原图/压缩图、RAW 与 JPEG、Live Photo 配对、EXIF、侧车和编辑版本；登记必须保留的互补内容。
  skills: []
  tools: []
- id: reviewer
  kind: ai_agent
  purpose: 生成分组对照页或表，逐张解释建议，互补内容与有争议的连拍默认保留。交付建议清单，不改动文件。
  skills: []
  tools:
  - python3
---

# 相似照片留存复核团队

把完全相同、视觉近似和必须分别保留的照片分组，生成逐张可人工勾选的留存建议。

## Workflow

0. 读取 [依赖](dependencies.yaml) 与[执行边界](bind.md)，确认材料覆盖的版本、时点和范围。可用本地哈希、EXIF 和缩略图工具；读不到原文件时只审阅已提供的清单，不上传照片或删除文件。
1. 主持者收集输入。提供只读照片清单、大小、SHA-256、时间、分辨率、格式和关联文件；视觉近似需缩略图或感知指纹证据。
2. 依次将输入交给图像分组员和元数据保管员，两次交接都保留原始记录位置。详细操作见[协作流程](workflow.md)。
3. 留存复核员独立复查争议最大的一项，并执行[专项检查](references/check.md)。只有完整哈希相同才能称为字节重复；画面很像不代表原始质量或侧车相同，缩略图不可用时不要做目视判定。
4. 用中文交付结果表，列明已覆盖对象、补证项和重测步骤。表中包含组号、文件、哈希、像素/格式、关联文件、相同依据、留存理由、人工选择。

## Roles

| 角色 | 本次职责 |
|---|---|
| [图像分组员](roles/matcher.md) | 相同字节以 SHA-256 分组；感知指纹仅生成候选对，再比对画面。禁止把 A 近似 B、B 近似 C 直接推为整组完全相同。 |
| [元数据保管员](roles/archive.md) | 比较原图/压缩图、RAW 与 JPEG、Live Photo 配对、EXIF、侧车和编辑版本；登记必须保留的互补内容。 |
| [留存复核员](roles/reviewer.md) | 生成分组对照页或表，逐张解释建议，互补内容与有争议的连拍默认保留。交付建议清单，不改动文件。 |

主持者将对应角色文件中的 `Inline Persona for Teammate` 随同输入交给执行者，并把上一步的工作底稿原样传递。

## Files

- [工作流](workflow.md)和[协作边界](bind.md)记录交接条件、重试和待补证状态。
- [专项检查与输入说明](references/check.md)、[数据格式](references/input.schema.json)和[本地工具](scripts/check.py)用于复算「逐字节副本与近似版本分流」。
- [演练提示与预期结果](examples/walkthrough.md)包含正常与边界输入；[设计参考](references/source.md)记录公开参考资料。

## 使用示例

请用「相似照片留存复核团队」处理下面的材料。提供只读照片清单、大小、SHA-256、时间、分辨率、格式和关联文件；视觉近似需缩略图或感知指纹证据。 请按对象列证据，优先指出影响结论的缺项，最后给我可以复验的结果。
