# 主题壁纸 2.2.8 验证记录

2026-12-08，使用 Agentic Hub 当前公开版本、仓内源码和归档 ZIP 核对。同一资产的公开记录见[市场页面](https://agentichub.openjiuwen.com/assets/0127865c4c154715926bd2cb699225da?version=2.2.8)。

| 验证项 | 结果 |
| --- | --- |
| 版本与宿主 | 市场类型为 `system-plugin`。原生 `manifest.json` 声明 `package_type: extension`、`package.id: workswarm-theme`、`package.domain: gateway` 和 `package.version: 2.2.8` |
| 公共载荷与重建 | 市场包内的 75 个运行时文件、官方下载文件、仓内运行时源码和从四套主题源重建的标准包，在相对路径和文件内容上完全一致 |
| 市场图标 | 包外层 `icon.png` 与官方目录图标逐字节一致，包内 `assets/avatar.png` 另按其官方内容核验 |
| 开发测试 | 运行 `python -m pytest -q -p no:cacheprovider`，124 项全部通过。覆盖设置和背景事件、开场、主题导入和覆盖、备份及恢复、宿主兼容性与偏好存储 |
| 安装与卸载 | 同一端到端用例分别使用源码构建的原生包和从归档市场 ZIP 取出的原生内容。在真实 `GatewayRuntime` 通过 `GatewayPackageManager` 安装并查到 2.2.8，背景产生 `MediaSurface`，成功导入样例主题；卸载后确认安装清单为空且插件数据目录已删除 |
| 市场打包 | 通过官方 CLI 的 `validate` 并使用 `pack` 生成归档 ZIP。仓库 JavaScript 预检扫描 15 个文件，命中已知签名 0 个 |

## 验证环境

Python 3.11，pytest 9.0.3，pytest-asyncio 1.3.0，openjiuwen 0.1.21。使用 [agent-gateway c39374d9](https://github.com/openJiuwen-ai/agent-gateway/commit/c39374d98eb52562710d5910cc8959987a388498)、[jiuwenswarm 102c9e09](https://github.com/openJiuwen-ai/jiuwenswarm/commit/102c9e0930043d404feae16ce945974f5b607410) 和 [SkillHub CLI a74bed0b](https://github.com/openJiuwen-ai/skillhub/commit/a74bed0b35f9e00fa7f87737702b122b36b17dd5)。Gateway 测试由自动化客户端触发宿主事件。

| 文件 | SHA-256 |
| --- | --- |
| 官方下载的原生 ZIP | `fdab9ffe3115ff7a343e75d8d2aff0b2fb27972d3af01b89108dced25a3eb414` |
| 官方市场目录 Logo | `d5c9d7230ec29a37d5b7f9241d14156ebf482daf026a2c0fe775b0f7d51bde96` |
| 仓内市场上传 ZIP | `b78e67733c32cba990845f25f4d5f148ed9fc79a831ae00ee9dacd80107efd21` |

[逐文件校验记录](release/2.2.8/artifact.json)
