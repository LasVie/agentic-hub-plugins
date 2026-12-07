# 主题壁纸 2.2.8

主题壁纸是运行在 WorkSwarm Gateway 的系统插件。用户可以切换动态背景、界面配色、主页 Logo、欢迎语、吉祥物和启动开场。设置页支持导入主题、确认后覆盖同 ID 主题、备份及恢复。内置科研终端、晨雾蓝图、流光极昼和蜂巢协同四套主题。

[市场页面](https://agentichub.openjiuwen.com/assets/0127865c4c154715926bd2cb699225da?version=2.2.8) · [市场 ZIP](release/2.2.8/workswarm-theme-2.2.8.zip) · [中文使用说明](workswarm-theme/README.md) · [测试记录](TEST_REPORT.md) · [来源记录](SOURCE_REVIEW.md)

| 路径 | 用途 |
| --- | --- |
| `workswarm-theme/` | 市场发布的运行时源码、系统扩展清单、资源和使用说明 |
| `plugin.yaml`、`icon.png` | 市场上传包清单及目录图标。运行时图标另存于 `workswarm-theme/assets/avatar.png` |
| `theme-sources/` | 构建四套内置主题所用的原始主题文件 |
| `tools/` | 主题转换、打包、绘图与声音生成工具 |
| `tests/` | Gateway、偏好与媒体测试。`fixtures/` 内的“蜂巢第一天”用于导入和恢复测试 |
| `release/2.2.8/` | 当前上架版本的市场上传 ZIP 和包含逐文件 SHA-256 的校验记录 |

## 本地测试与重建

在本目录执行以下命令。使用装有 WorkSwarm 宿主依赖的 Python 3.11 环境，确保可以导入 `agent_gateway.extensions_v2`、`jiuwenswarm`、`openjiuwen`、`pytest` 和 `pytest_asyncio`。使用源码检出时，把 Gateway 和 jiuwenswarm 仓库根目录加入 `PYTHONPATH`。已验证的宿主版本见[测试记录](TEST_REPORT.md)。

```sh
PYTHONDONTWRITEBYTECODE=1 python -m pytest -q -p no:cacheprovider
PYTHONDONTWRITEBYTECODE=1 python tools/build.py
```

构建会从四套主题源文件刷新内置主题，在 `dist/` 生成 Gateway 本地安装包和 beta3 兼容测试包。要重建 Hub 上传包，在干净检出中安装官方 `agentichub` CLI 后，在本目录运行以下命令。暂存区仅使用受 Git 跟踪的市场文件，以免缓存进入 ZIP。

```sh
stage=$(mktemp -d)
mkdir "$stage/workswarm-theme"
git -C "$(git rev-parse --show-toplevel)" archive --format=tar HEAD:system-plugins/workswarm-theme plugin.yaml icon.png workswarm-theme | tar -xf - -C "$stage/workswarm-theme"
agentichub validate "$stage/workswarm-theme"
agentichub pack "$stage/workswarm-theme" -o "$PWD/dist/market"
```

合入仓库的市场包以 `release/2.2.8/artifact.json` 的 SHA-256 为准。开发背景、宿主能力和版本沿革见[设计记录](docs/DESIGN.md)。
