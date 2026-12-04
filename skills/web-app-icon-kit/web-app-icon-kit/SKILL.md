---
name: web-app-icon-kit
description: 从一张主图生成多尺寸网站 favicon、Apple 触屏图标、普通及可遮罩 PWA 图标，并输出 Web Manifest 和 HTML 引用片段。
version: 1.0.0
display_name: 网站图标套件生成
tags:
- 网站图标
- PWA
---

# 网站图标套件生成

从一张主图生成多尺寸网站 favicon、Apple 触屏图标、普通及可遮罩 PWA 图标，并输出 Web Manifest 和 HTML 引用片段。

## 使用时机

用户提出类似「把我的应用主图做成一套可以直接接到网站里的图标，手机裁切时别切掉主体。」的请求时，使用本技能。先确认所需文件及目标位置。准备一张静态主图，优先提供高分辨率、主体边界清楚的透明 PNG，并给出应用名和背景色。

## 执行步骤

1. 确认输入范围，区分用户的真实文件与下方合成样例。让用户知道将生成的产物。
2. 从技能根目录运行 `scripts/run.py`，把示例路径换为实际路径。输出目录必须尚不存在且父目录可写；请保留原始输入。
3. 普通图标保留较大主体；maskable 版本将整张有效图像收进中央安全圆。把输出文件放在同一静态目录，按实际部署路径调整 head.html。
4. 向用户返回实际产物路径、检查结果与仍需处理的异常。如宿主未授权本地运行，说明需要使用的命令和缺少的证据。

## 可运行示例

```sh
python3 scripts/run.py examples/master.png ./icons-result --name 示例应用 --background '#18465c'
```

预期产物：生成包含四种尺寸的 ICO、触屏图标、三枚 PWA 图标和 site.webmanifest。

## 环境与范围

Python 3.10 或更高版本，脚本在本地运行。另需 Pillow（PIL）。 需要 Pillow。不会创建 Service Worker，也不会代为部署。小源图放大、高密度文字或自带平台边框可能影响实际显示。
