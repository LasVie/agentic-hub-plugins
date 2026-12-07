# WorkSwarm 主题壁纸 V2 插件设计

| 项 | 内容 |
| --- | --- |
| 建档日期 | 2026-11-05 |
| 负责人 | Song Haoran |
| 状态 | 已实现；单元与 Gateway 运行时测试、Chromium 联调通过（见第 7 节）；未在真实 Gateway 与桌面打包版中验证 |
| 最近修订 | 2026-11-25：2.2.2 兼容 Gateway 分仓前的 0.2.9.beta3，另出 beta3 安装包（见第 12 节）；宿主能力的合入状态、对合入后宿主的兼容检查与测试配置（见第 11 节）。2026-11-23：2.2.1 浏览器标签改用主题的 PNG 图标（见第 10 节）；2.2.0 主题带 Logo 与主页欢迎语（品牌名高亮色），设置页增加“主页欢迎语”（见第 9 节）；2.1.0 改名“主题壁纸”，并入主页吉祥物（四套内置主题各带一只 3D 吉祥物），外观改用部件写法并声明 `application.appearance`，宿主改为 develop 上的 agent-gateway（见第 8 节）。2026-11-11：对外首发版本号定为 2.0.0（Hub 系统插件首发），内容与内部 2.0.7 相同；此前的 2.0.0–2.0.7 都是内部迭代号，dist 里旧的 2.0.0 包改名为 `workswarm-theme-2.0.0-internal-2026-11-06.zip` 保留。市场图标换成深蓝底上叠放的壁纸，源文件 `tools/storefront/avatar.svg`，由无头 Chromium 渲染；内部 2.0.7 暂时去掉首页吉祥物：已发布的宿主 `releases/0.2.9.beta3`（194d10b99）没有合入 EXTV2-GW-15，`ops.appearance.apply` 遇到 `mascot` 字段会报“unknown appearance fields”，切换到蜂巢协同时整次外观提交失败。插件不再提交 `mascot`，主题卡片去掉“吉祥物”标签；主题包里的 `appearance.mascot` 仍按 2.0.5 的规则校验，但暂不生效。蜂巢协同主题（1.0.4，套件同步修改）去掉吉祥物声明，两张素材移到 `tools/mascot/hive/`（市场图标由它生成），安装包因此小 1.6 MB。宿主合入 GW-15 后恢复；2.0.6 按宿主《系统插件包开发指南》（`jiuwenswarm/extensions_v2/docs/designs/system-plugin-package-guide.md`，2026-11-10 修订）补齐市场信息：`display` 增加标签、图标、用法说明与事件列表，包内增加 `README.md` / `README_EN.md`、`assets/avatar.png`（3D 小蜜蜂）与 `assets/preview.png`（4 套内置主题），由 `tools/storefront/` 生成，构建时检查大小与格式；2026-11-10：2.0.5 主题可带首页吉祥物（`appearance.mascot`，宿主 S_08 第 2.3 节、EXTV2-GW-15），蜂巢协同附 3D 小蜜蜂，素材由 `tools/mascot/` 用主题自己的引擎渲染；2026-11-07：2.0.4 导入主题的素材地址附加内容版本，同 ID 同版本覆盖导入后背景加载新内容（宿主 S_07 不变量 6：地址即内容身份）；2.0.3 主题卡片每行 4 列等宽铺满、研究员代号改为与其他设置相同的行样式、背景暗化与模糊只重绘背景；2.0.2 按宿主 S_18 声明设置（`application.settings` 的菜单、分类与配置项，配置项为 application 范围、实例键 `main`），删除 `manifest.yaml`；2026-11-06：显示名改为“主题背景”；设置页在设置导航中单独成项（宿主 F_13 D-08），备份文件名随之改为“WorkSwarm 主题背景备份.zip” |
| 包 | `workswarm-theme` 2.2.8（当前市场版本，2026-12-08 核实；上一发布版本为 2.2.7，对外首发为 2.0.0；另有 0.2.9.beta3 安装包，见第 12 节），显示名“主题壁纸”（2026-11-23 由“主题背景”改名，2026-11-06 由“主题外观”改名），`package.domain: gateway`；只带 `manifest.json`（`releases/0.2.9.beta3` 9780a04 之后的宿主读取，显示名取 `display.name`）。2.0.1 同时带过 `manifest.yaml` 给旧宿主，2.0.2 的设置声明旧宿主不认识，因此不再提供 |
| 依赖的宿主能力 | 2.1.0 起：agent-gateway 的外观部件叠加与主页品牌（EXTV2-GW-16，openJiuwen-ai/agent-gateway#435，合入提交 `c39374d9`）与 jiuwenswarm 前端配套（openJiuwen-ai/jiuwenswarm#12700，待合入），见第 11 节。2.0.x：PR openJiuwen-ai/jiuwenswarm#10763（分支 `feat/gateway-application-surfaces-pr`）中的 EXTV2-GW-07～13 与 15（Gateway 文档 F_08～F_14，设置按 F_13 D-11 / AgentServer S_18）；2.0.1 及以前对应 fork `LasVie/jiuwenswarm_extension_V2` 的 `feat/application-surfaces` |
| V1 来源 | `wallpaper-engine/workswarm-theme-kit/`（主题引擎 1.3.2） |

## 1. 目标与范围

把 V1 主题引擎（应用插件 + 本机调试端口注入）重建为 Gateway Extension V2 包，在宿主正式提供的位置上工作：
应用背景（`application.background`）、启动开场（`application.splash`）、受控外观（`ops.appearance.apply`）、
设置导航中单独的“主题壁纸”一项（`application.settings` 的菜单，`location.after: "extensions"`，排在宿主的“扩展”之后；菜单下一个分类“主题与开场”，其中一个不带标题的配置项承载整页内容）。

范围：

- 内置 4 个主题：科研终端（`workswarm-theme-research-terminal`）、晨雾蓝图（`workswarm-theme-blueprint`）、
  流光极昼（`workswarm-theme-aurora`）、蜂巢协同（`workswarm-theme-hive`）。“蜂巢第一天”已由用户从正在使用的安装中移除，不内置。
- 继续接受 V1 主题格式（`theme_api: 1`）的 ZIP 与文件夹导入。
- 偏好、播放时机、开场预览、导出备份、从备份恢复、恢复默认。

非目标：V1 数据迁移（V1 尚未上线）；V1 安装器与桌面启动通道；主题样式表注入。

## 2. 包结构

```text
workswarm-theme-v2/
├── package/                    安装包内容（tools/build.py 打包为 dist/workswarm-theme-<版本>.zip）
│   ├── manifest.json
│   ├── README.md、README_EN.md 市场说明（功能、生效机制、优势）
│   ├── workswarm_theme/        Gateway 端 Python 代码
│   │   ├── extension.py        入口：注册 Handler
│   │   ├── schema.py、sanitize.py、archive.py   V1 校验器、内容检查与 ZIP 防护（移植）
│   │   ├── convert.py          V1 主题包 → V2 可发布目录（内置主题打包时与导入时共用）
│   │   ├── catalog.py          内置与导入主题的目录
│   │   ├── prefs.py            偏好与播放记录（ops.store）
│   │   ├── media.py            背景、开场与外观对象
│   │   ├── views.py            设置页渲染树
│   │   └── transfer.py         导入、导出备份与恢复
│   └── assets/
│       ├── themes/<id>/        内置主题（打包时已转换）
│       ├── engine/             兼容 SDK、科研终端播放页、纯色与渐变页的模板
│       ├── avatar.png          市场图标（512 × 512）
│       └── preview.png         市场预览图（1600 × 1000）
├── tools/build.py              转换内置主题并打包
├── tools/mascot/               渲染首页吉祥物素材（蜂巢协同的 3D 小蜜蜂：黑白两底逐帧渲染后求透明度；成品在 hive/，2.0.7 起不进安装包）
├── tools/storefront/           生成市场图标（avatar.svg：深蓝底上叠放的壁纸）与预览图（4 套内置主题拼图），都由无头 Chromium 渲染
├── tests/                      pytest（使用 fork 的虚拟环境与 Gateway 运行时；pytest.ini 指向相邻的 fork 检出）
├── README.md
└── docs/DESIGN.md
```

## 3. V1 → V2 对照

| V1 | V2 做法 |
| --- | --- |
| 背景 `image` / `video` / `html` | `MediaSurface` 同名类型；`poster` 原样，`reduced_motion_src` 在没有 `poster` 时作为 `poster` |
| 背景 `color` / `gradient` | 转换时在主题目录生成 `_workswarm/fill.html`（只画底色），以 `html` 类型显示 |
| `fit: fill`、百分比 `position`、`playback_rate`、底色 `color` | 就近映射：`fill` → `cover`；位置取最接近的 `center/top/bottom/left/right`；`playback_rate` 与底色忽略 |
| `blur` / `dim` / `opacity` | 同名属性；用户在设置页调整的暗化与模糊优先 |
| 外观 `accent` / `surface_opacity` / `tokens` | `ops.appearance.apply({accent, surface, surfaceOpacity, tokens})`；有背景时 `surface: translucent`；4 个主题用到的装饰变量都在 V2 白名单内，白名单外的变量丢弃 |
| 外观 `stylesheet` | 不支持，导入时提示已忽略（只有科研终端用到） |
| 外观 `mascot`（2.0.5 新增，V1 没有；2.0.7 暂停提交，2.1.0 起按部件提交） | 吉祥物部件 `{src, hoverSrc, hoverMs}`；`src` 与 `hover_src` 为主题包内图片，按素材地址交给宿主（导入的主题为数据素材地址），`hover_ms` 500～10000；宿主把首页欢迎区的小蜜蜂换成它，加载失败时回到内置吉祥物 |
| 外观 `logo`（2.2.0 新增，V1 没有） | 标识部件 `{logo}`，不带 `name`（品牌名始终为 WorkSwarm），宿主用它作侧栏 Logo 与浏览器标签图标；只接受 png、webp、svg、gif |
| 外观 `welcome`（2.2.0 新增，V1 没有） | 欢迎语部件 `{default, modes, highlight}`，字段与宿主相同（S_08 第 2.5 节）；用户在设置页填写的欢迎语以 `default` 提交并替换主题的 `default` 与 `modes`，`highlight` 保持主题的颜色 |
| 开场 `html` | `MediaSurface` `html`；页面引用的 V1 SDK 地址改写为主题目录内的兼容 SDK |
| 开场 `sequence`（科研终端渲染器） | 转换时生成 `_workswarm/lab-terminal.html` 与 `sequence.js`，渲染器与合成声景移植自 V1 运行时 |
| 开场 `video` | 没有外加声音时用 `MediaSurface` `video`（`audio.type: video` 时不静音）；有文件或合成声音时包一层播放页 |
| 开场声音 | 在沙箱页面里播放：文件声音用 `<audio>`，合成声景用 WebAudio；开关与音量经地址参数传入 |
| 播放时机 `session` / `daily` / `version` / `manual` | 插件在开场 `ui.ready` 中判断；`every_load` 按 `session`（V2 门控不在刷新时重播） |
| `max_duration_ms` / `min_duration_ms` | 插件声明 `maxDurationMs: 60000`；主题自己的上限由兼容 SDK 在页面中到时发送 `complete`；`min_duration_ms` 不再支持 |
| `skippable` / `skip_after_ms` / `exit: wipe` / `wait_for_host` | 插件声明 `skippable: true`，由宿主统一提示与关闭；其余不再支持 |
| `reduced_motion` | `skip` 不播放；`static` 以预览图静态显示；`shorten` 经参数让页面压缩时长 |
| 管理页“预览开场” | 设置页按钮调用 `ops.splash.preview()`（GW-13），预览所点的主题 |
| 管理页“允许跳过”、桌面启动通道 | 删除 |

## 4. 运行流程

### 4.1 背景与外观

浏览器挂载背景槽位时发送 `ui.ready`（平台帧，登录前也可用）。插件按当前主题渲染 `MediaSurface`，
并对该连接调用 `ops.appearance.apply`；没有主题时清除背景并撤销外观。
2.1.0 起外观按部件提交：本插件提供配色（`colors`）、标识（`identity`，2.2.0 起，只含 Logo）、欢迎语（`welcome`，2.2.0 起）
与主页吉祥物（`mascot`）四个部件，每次提交都列出全部四个，主题缺少的部件以 `None` 撤回（宿主保留未列出的部件）；
不提供品牌名。插件声明 `application.appearance`，宿主门控在每次打开页面时发送它的 `ui.ready`，
插件在回执前提交外观（不渲染背景），开场与主页因此一开始就是主题的配色、Logo、欢迎语与吉祥物。
宿主整次校验一次提交且不说明是哪个部件，拒绝时（例如导入主题的吉祥物超过 4 MiB、Logo 超过 1 MiB，或宿主还不认识欢迎语的
`highlightScope`、`highlight`）插件先逐个单独去掉整句着色、吉祥物、Logo、欢迎语重试，仍不行再按这个顺序累加去掉；
配色始终生效，日志记下被去掉的部分。设置变化后，插件在设置页所在的连接上重新渲染背景与外观；
其他窗口在下次加载时生效（V2 只允许插件对调用所在的连接渲染）。
2.2.3 起，设置页所在的连接若从未给本插件发过背景 `ui.ready`（插件是在页面打开之后才装上的），
插件把背景渲染到宿主背景槽位的默认实例（实例键为空，与宿主挂载背景时上报的相同），并记下这个实例，之后恢复原版界面时清除它。
2.2.4 起，打开“主题壁纸”设置页时（设置页的 `ui.ready`），这样的连接立即按当前主题渲染背景并提交外观，不必再点任何按钮；
已有背景实例的连接不重复渲染。2.2.2 及以前要重启应用后背景才出现（第 13、14 节）。
2.2.6 起插件还观察 `gateway.request`（只看不改，请求照常放行）：某个页面发来请求时，如果插件还没为它显示过背景，
就等 2 秒（`UNANNOUNCED_GRACE_S`）；正常打开的页面会在这段时间内发来背景 `ui.ready`，否则插件直接按当前主题渲染背景并提交外观。
这样插件刚装上或刚被启用时，已打开的页面不必进入设置页也会显示主题（第 16 节）。每个连接只等一次，连接断开即取消。

### 4.2 开场

开场 `ui.ready` 带 `launch_id`、`first_visit`、`reduced_motion`、`preview`：

1. `preview` 为 true：播放设置页中最近一次点了“预览开场”的主题（没有时用当前主题），不看开关与播放时机。
2. 自动启动时，选择“关闭动态效果”、开场关闭、当前主题没有开场或播放时机不满足，均返回 `skipped`。默认“开启动态”遵循系统偏好，系统减少动画时按主题声明执行缩短、静态或跳过。旧版和备份中的 `system`、`reduced` 分别对应“开启动态”和“关闭动态效果”。
3. 播放：渲染开场的 `MediaSurface`，页面地址带上研究员代号、主题信息、声音参数、主题上限与减少动态方式。
4. `ui.closed` 原因为 `complete` 或 `skip` 时记入播放记录（`daily` 记日期、`version` 记版本）；预览不记。

### 4.3 设置页

“主题与开场”下的每个主题只显示一张卡片。卡片提供使用、预览开场、展开与删除按钮。点击“展开”显示来源、版本、ID 与安装位置，再点“收起”折叠详情。主题区支持 ZIP 与文件夹导入，无法加载的文件夹在主题列表中显示错误。后续各组依次为主页欢迎语、开场、背景与面板、设置备份。

删除前在同一卡片确认，可取消。删除当前主题会清除当前选择并恢复原版外观。官方主题的资源随插件分发，在 `assets/themes/<id>`。删除时将其 ID 记入偏好 `removed_builtin_themes`，从主题库与开场候选中移除，升级继续沿用。可点击“恢复已删除的官方主题”恢复到列表，再自行选择使用。导入同 ID 的官方主题修改版时需确认，确认后只读的官方原版仍随安装包保留。删除修改版后，可从“恢复已删除的官方主题”找回原版。自定义主题的删除会移除数据目录 `public/themes/<id>` 及其版本。设置备份保存官方主题的移除记录；恢复缺少该字段的旧备份时沿用本机记录。

主题卡片每行 4 列、等宽铺满设置区（四个内置主题正好一行，导入的主题依次换行），末行不足 4 张时用空列补齐，卡片宽度与上一行一致；2.0.2 及以前固定 240 px 宽，设置区较宽时右侧留出大片空白。所有设置行的标题都在左侧、控件在右侧，研究员代号也一样（2.0.2 及以前用表单项自带的标签，字体与其他行不同）。滑块放在 240 px 宽的容器里（滑块本身没有宽度）。
主题包导入在导入控件下方反馈，删除结果出现在原卡片所在行附近，备份操作在备份按钮下方反馈。成功提示显示约 5 秒后恢复该处的使用说明。失败或部分恢复的详情可手动关闭，再次操作或重新进入设置页也会清除。导入、恢复和导出期间显示进度。两个结果区分别渲染，提示到期只更新结果区，输入框、滑块和操作按钮仍使用原有的页面版本。其他设置操作沿用页首提示。
研究员代号最多 24 个字符（按字符计，中文、字母各算 1 个），2.2.4 起输入框像欢迎语一样显示已用字数（如 3 / 24）。

页面版本：宿主只接受携带当前页面版本的操作，浏览器不合并事件。因此：

- 拖动滑块时每一步都是一次 `ui.change`，插件只保存设置并更新背景或外观，不重新渲染设置页，否则拖动中的后续步骤会因版本过期被拒绝；背景暗化与模糊只重绘背景，不重新提交外观（外观只取决于面板不透明度）。拖动时背景页面不重新加载依赖宿主对 `application.background` 实例跨帧保持挂载（宿主 S_07，2026-11-07）；此前宿主每帧整树重建，每一步都重新加载背景页面，动态背景会抽动；
- 导入、恢复与导出先渲染“处理中”的页面，再启动后台任务，任务结束时渲染最终页面。两次渲染的顺序因此固定；
  若 Handler 在任务结束之后再渲染一次，紧接着的点击会带着已过期的版本被拒绝（Chromium 联调中复现过，已有回归测试）。

### 4.4 导入、导出与恢复

导入：`FileImport` 完成后，Handler 先把 `.uploads/<凭据>` 改名移到 `incoming/`（宿主在 Handler 返回后删除上传目录，链路时限 5 秒），
再在后台解压（ZIP）、校验、转换并发布到数据目录 `public/themes/<id>/<version>/`，完成后重新渲染设置页并给出结果。
首次导入新 ID 直接安装。同 ID 的 ZIP、文件夹或备份先列出本机版本和导入版本（同版本也需确认）。确认前只在临时目录校验；取消或断开连接会清理临时文件。确认时重新核对本机副本，其他窗口已替换时需重新确认。正式覆盖使用插件数据目录，官方原包保留。设置备份会包含已导入的官方主题修改版。

导出备份：把偏好与导入的主题打成 ZIP（`backup.json` 的 `format` 为 `workswarm-theme-backup`，版本 1），写到数据目录
`exports/backup.zip` 后调用 `ops.ui.download`，建议文件名为“WorkSwarm 主题壁纸设置备份.zip”。收到 `offered` 时提示已发起下载，默认目录为“下载”，自选目录以用户选择为准。插件只收到下载请求的送达结果。
恢复：从 `FileImport` 读入备份 ZIP，校验 `backup.json` 后逐个导入归档中的主题包并恢复偏好。使用实际恢复后的主题名称或原版界面生成结果，有成功导入的包时显示数量，失败的包单列原因。

## 5. 数据

| 位置 | 内容 |
| --- | --- |
| `ops.store` 键 `prefs` | 当前主题与各项偏好 |
| `ops.store` 键 `played` | `daily` 最近播放日期、`version` 各主题最近播放版本 |
| 数据目录 `public/themes/<id>/<version>/` | 已转换的导入主题（经 `asset_url(..., source="data")` 访问） |
| 数据目录 `incoming/`、`exports/` | 处理中的导入与导出文件，处理后删除 |

生命周期同 Gateway 包存储：重载与升级保留，卸载删除。

## 6. 兼容 SDK（主题页面）

页面仍以 `WorkSwarmThemeSDK.onStart / onVisibility / ready / complete / context / reducedMotion` 编写，
只是脚本地址改为主题目录内的 `_workswarm/theme-sdk.js`。SDK 负责：

- 读取 `location.hash` 中的宿主令牌，按媒体容器协议发送 `ready`、`heartbeat`（每秒）、`complete`、`error`；
- 把宿主的 `start` / `context` 转为 V1 的 `ctx`（`role`、`operator`、`operator_code`、`locale`、`theme`、`engine`、
  `reduced_motion`、`visible`、`host_ready`、`started_at`）；插件经地址查询参数提供宿主不知道的字段；
- 开场：按参数播放声音并淡入淡出，到达主题上限时发送 `complete`。

## 7. 验证

### 7.1 自动测试

在 `workswarm-theme-v2/` 下运行（fork 的虚拟环境，pytest.ini 把相邻的 fork 检出与 `package/` 加入路径）：

```text
../.venv-v2/bin/python -m pytest -q
```

2026-11-05 结果：41 passed。覆盖：

- `tests/test_prefs.py`：偏好归一、各设置项的取值范围、四种播放时机、开场关闭时仍可预览、减少动态的三种方式。
- `tests/test_media.py`：内置主题资源与从 V1 源重新转换的结果逐文件一致；目录顺序；每个内置主题的背景与开场树通过
  Gateway 的 `validate_root`，外观通过 `validate_appearance`；设置页（含提示与处理中状态）通过 `validate_root`；颜色与位置换算。
- `tests/test_extension.py`：把 `package/` 复制为 `install/workswarm-theme/<版本>` 后用 `load_gateway_package` 装入真实的
  `GatewayRuntime`，以浏览器帧驱动：背景与外观、切换与恢复原版、启动开场与播放记录、预览不记录、减少动态、滑块不重渲染设置页、
  研究员代号校验、ZIP 与文件夹导入（含坏包与占用内置 ID）、导出后恢复的往返、恢复时拒绝非备份文件、断开连接清理状态，
  以及导出完成后立即点击仍被接受（在修复前的代码上该用例失败：两次渲染都带完成提示）。
  另有一例用 `tools/build.py` 在临时目录打包，经 `GatewayPackageManager.install` 安装、挂载背景与导入主题后卸载，
  确认包数据目录（含导入的主题）随卸载删除。

V1 校验器自身的用例未移植；校验器代码与 V1 相同，经内置主题、蜂巢第一天与坏包用例间接覆盖。

### 7.2 浏览器联调

环境：`.tools/v2-harness/theme_serve.py`（端口 6192）把 `dist/workswarm-theme-2.0.0.zip` 解压到临时安装目录，
由 `load_gateway_packages` 发现并发布；页面 `theme.jsx` 组装与 `WebUIAppRoot` 相同的宿主（开场门控、背景、外观）和真实的设置页，
启动规则使用 `resolveLaunch`。驱动脚本 `theme-cdp.mjs`，浏览器 HeadlessChrome 157.0.8103.38，结果与截图在 `.tools/v2-harness/theme-shots/`。

2026-11-05 结果（ZIP SHA256 `8a21997c78ba037de291c8ba629bd38bceeda8b6351b7cffa583eba87d21c15c`）：

- 新标签页播放科研终端开场（研究终端序列与合成声音参数），结束后记入播放记录；背景为分子晶格动态背景，外观为半透明面板。
- 切换到蜂巢协同（动态背景）与晨雾蓝图（静态背景，“预览开场”不可用）。
- 预览流光极昼的开场，结束后不写播放记录。
- 键盘调整面板不透明度到 54 与背景暗化到 25，外观与暗化层随之更新，设置页未重渲染。
- 导入蜂巢第一天 ZIP 后使用：背景来自数据目录（`.data` 素材地址），开场带文件声音。
- 导出备份得到“WorkSwarm 主题外观备份.zip”（约 1.3 MB）；恢复默认、删除导入主题后从该文件恢复，偏好与主题均回来；
  上传与处理目录无残留。
- 同一标签页刷新不再播放开场；控制台无错误。
- 560 px 宽时插件页面两列排布；页面整体仍有 24 px 横向溢出，来自宿主设置页布局（GW-12 记录过），不在插件页面内。

联调中发现并修复：卡片封面撑满宽度导致整页过长；滑块没有宽度；导出完成后的点击偶发被拒（见第 4.3 节）。

### 7.3 真实环境联调（交接文档 4.3 A 档，2026-11-06）

环境：fork `feat/application-surfaces` 的 Gateway、AgentServer、`app_web` 与前端构建产物，在隔离实例
`wallpaper-engine/.tools/v2-instance/`（独立数据目录与家目录、`/tmp` 下的 worker 套接字、端口 20092 / 21000 / 21001 / 7173）中运行；
插件经仓库的 `extension install` 安装（ZIP SHA256 `4c56bcb2c26e64a117a06e80ddcb12bc240d2369fd8d7df976126093b4b44531`）；
驱动脚本 `tier-a.mjs`，HeadlessChrome 157。

- 首次打开：开场提示返回 `candidates: true`，科研终端开场播放并结束，背景与半透明面板生效。
- 设置导航为“……已归档的任务、扩展、主题背景、实验功能”；“扩展”的开场提供者显示“主题背景”；主题背景页正常。
- 切换主题、预览开场、经 `app_web` 导入蜂巢第一天（上传 204）并使用、导出“WorkSwarm 主题背景备份.zip”、刷新不重播开场。
- 同时安装登录示例：登录前开场（蜂巢第一天，素材来自数据目录）与背景正常显示，注册登录后主界面保持背景，设置中的主题背景页可用。
- 关闭页面后宿主的断线清理无错误；控制台没有插件相关错误。

联调中在宿主发现并修复两处缺陷（fork ec7d338ce）：断线钩子从未执行；同版本卸载重装时运行旧的子模块（重装后导出文件名仍是旧名，由此发现）。
另有一处曾怀疑的“使用导入主题后背景不切换”，查明是驱动脚本把动态背景自带的封面图当成了新背景，插件与宿主行为正确。

Electron 开发模式（4.3 B 档，同日）：fork 的 Electron 外壳（Electron 43.5.1）以独立的应用名、配置目录、家目录、数据目录与 worker
套接字运行（`wallpaper-engine/.tools/v2-electron/`，驱动 `tier-b.mjs`）。冷启动约 0.34 秒导航、2.3 秒开始播放开场、10 秒左右进入主界面，
播放前工作界面始终被覆盖；同一窗口刷新不重播，重新启动按新的启动标识重播；无用户操作时科研终端的 WebAudio 声景与蜂巢协同的
`<audio>` 开场音乐都能自动播放。主界面透过半透明面板显示主题背景。

### 7.4 未验证与已知情况

- 未安装到正在使用的 WorkSwarm；真实 Gateway、WebChannel 与 Electron 开发模式已验证（第 7.3 节）；打包版与 Windows 由打包团队验证。
- 声音：Electron 中确认了无手势自动播放（AudioContext 为 running、`<audio>` 播放成功）；没有人工听感验证。
- 多窗口：设置变化只更新操作所在的连接，其他窗口在下次加载时生效（第 4.1 节）。
- 测试结束时宿主 `GatewayRuntime.shutdown()` 每次记录 5 条 “failed to unregister … ops.build handlers cannot change after build”
  警告：即使不发布任何包也会出现，来自宿主卸载已冻结的 `ops.build` BUILTIN Handler，与插件无关，未在本项处理。

## 8. 2.1.0：主题壁纸与主页吉祥物（2026-11-23）

- 背景：主页吉祥物原先作为单独的演示插件预览；产品决定并入本插件，插件改名“主题壁纸”（英文 Theme Wallpaper）。
- 吉祥物（经产品确认）：科研终端为分子小机器人，晨雾蓝图为折纸小鸟，流光极昼为极光小狐，蜂巢协同沿用 3D 绒毛小蜜蜂。
  前三只由 `tools/mascot/sdf.html`（单个片元着色器的光线步进渲染，软阴影、环境光遮蔽、工作室环境反射）逐帧渲染，
  `capture.mjs <chrome> <out> 50 8.2 sdf.html m=<terminal|blueprint|aurora>` 采集黑底与白底两份，`matte.py` 求出透明度，
  得到 400×400 的静止图 `idle.png` 与 2 秒循环的悬停动画（WebP）；主题声明 `hover_ms: 4000`（播放两遍）。
  素材放在主题套件 `workswarm-theme-kit/extensions/<主题>/mascot/`，由 `tools/build.py` 复制进包。
- 宿主：2.1.0 面向 jiuwenswarm develop，Gateway 在独立仓库 agent-gateway（`agent_gateway.extensions_v2`），需要外观部件叠加
  （EXTV2-GW-16）。`pytest.ini` 指向本地的 `agent-gateway-brand` 与 `jiuwenswarm-brand`（2026-11-25 起 Gateway 改为 `agent-gateway-merged`，见第 11 节）。2.0.x 的发布宿主不接受部件写法，
  2.1.0 不能装在它上面。
- 主题版本：科研终端 1.3.0、晨雾蓝图 1.1.0、流光极昼 1.1.0、蜂巢协同 1.1.0（各自增加 `appearance.mascot`）。

## 9. 2.2.0：主题 Logo 与主页欢迎语（2026-11-23）

- 背景：宿主的主页品牌位置（Gateway S_08，EXTV2-GW-16）除吉祥物外还有标识与欢迎语。产品确认（Gateway F_16 D-13）：
  品牌名保持 WorkSwarm，主题提供自己风格的 Logo 与欢迎语，欢迎语的样式只开放品牌名的高亮色（单色或双色渐变）；
  设置页增加“主页欢迎语”，用户可写自己的一句。
- 主题接口：`appearance` 增加 `logo`（主题包内 png、webp、svg、gif 图片）与 `welcome`（`default`、`modes`、`highlight`），
  校验与宿主一致：每种语言 1～64 个字符的单行文字（不含控制字符与行、段分隔符），模式只取 `work`、`code`、`design`，
  `highlight` 为 1～2 个 `#RRGGBB`（统一转为小写）。套件的 `THEME_API.md` 与 `schema/theme.schema.json` 同步更新；
  2.1.0 及以前的插件会以“含有未知字段”拒绝声明了这两个字段的主题包。
- Logo（经产品确认）：四套主题各一枚 28 × 28 圆角方形 SVG，WorkSwarm 标记以白色置于主题底纹之上（科研终端：青绿渐变加左上高光；
  晨雾蓝图：蓝色渐变加蓝图网格；流光极昼：紫、青、粉三色极光渐变；蜂巢协同：琥珀渐变加蜂巢纹），放在套件的 `brand/logo.svg`。
- 欢迎语（经产品确认，品牌名之后的后半句与高亮色）：

  | 主题 | 默认 | 代码模式 | 设计模式 | 高亮色 |
  | --- | --- | --- | --- | --- |
  | 科研终端 | 严谨推进每一项研究！ | 让每一行代码都可复现！ | 把每个想法验证到底！ | `#0d8f72` → `#17b893` |
  | 晨雾蓝图 | 把每个想法画成蓝图！ | 让每段代码结构清晰！ | 精准落笔每一处细节！ | `#1f5fa8` → `#4a90d9` |
  | 流光极昼 | 点亮每一个灵感时刻！ | 让代码如极光般流畅！ | 让每个设计流光溢彩！ | `#6a5ae0` → `#2aa8c9` |
  | 蜂巢协同 | 与蜂群一起高效协作！ | 像蜂群一样分工写代码！ | 群策群力打磨每个设计！ | `#c2650a` → `#e8a33d` |

  英文各有对应的一句（见各主题的 `theme.json`）。
- 主页欢迎语设置：偏好 `welcome_text`，默认空字符串表示使用主题的欢迎语；保存时去掉首尾空白，规则同上（最多 64 个字符、单行）。
  非空时以 `{"default": {"zh": 文字, "en": 文字}}` 提交（所有工作模式与语言都显示这一句），`highlight` 仍取主题的颜色；
  主题没有欢迎语时只提交这一句。使用原版界面时不提交任何部件，文字保留到再次选择主题。设置页的输入框以当前主题的默认欢迎语为占位文字，
  “恢复主题默认”在已填写时可用；“恢复默认设置”与从备份恢复一并处理这一项。
- 使用主题配色（产品试用后追加，Gateway F_16 D-13 修订）：偏好 `welcome_colored`，默认开启。开启且主题有高亮色时，自定义欢迎语
  随欢迎语部件提交 `highlightScope: "line"`，后半句与品牌名使用同样的颜色或渐变；关闭时只有品牌名使用主题颜色。主题自带的欢迎语
  始终只给品牌名着色。开关只在已填写自定义欢迎语且主题有高亮色时可用。设置页去掉了这一组的两行说明文字（产品要求）。
- 主题卡片标签：“界面配色”只看配色字段（`accent`、`surface_opacity`、`tokens`、`stylesheet`），另加“Logo”“欢迎语”“吉祥物”。
- 主题版本：科研终端 1.4.0、晨雾蓝图 1.2.0、流光极昼 1.2.0、蜂巢协同 1.2.0（各自增加 `appearance.logo` 与 `appearance.welcome`）。
  播放时机为“主题更新后”的用户升级后会再看到一次开场。
- 验证：`tests/` 82 项通过（2.1.0 为 57 项）。新增覆盖：Logo 与欢迎语映射为标识与欢迎语部件并通过宿主 `validate_appearance`；
  用户欢迎语替换主题欢迎语、保留高亮色；没有欢迎语的主题只提交用户的一句；四套内置主题的 Logo 不超过 1 MiB 且通过 SVG 安全检查、
  欢迎语通过宿主 `validate_welcome`、高亮色互不相同；14 种无效声明的报错；`welcome_text` 的取值规则；
  在真实 `GatewayRuntime` 中默认主题提交四个部件且 Logo 地址可取、切换主题更新 Logo 与高亮色、设置页保存与恢复欢迎语、
  无效欢迎语保留原值、原版界面下保存不提交；“使用主题配色”开关的可用状态与开、关时提交的欢迎语；
  宿主拒绝整句着色、吉祥物、Logo 或欢迎语时先逐个单独去掉、再累加去掉重试，配色照常提交。
- 实例验证（2026-11-23，隔离的完整实例 `.tools/v2-instance-full`：jiuwenswarm-brand 39f9eaa 重新构建前端，
  agent-gateway-brand 1306de24）：流光极昼主题下侧栏 Logo 与浏览器标签图标为主题 Logo，主页显示“点亮每一个灵感时刻！”，
  品牌名为紫到青的渐变（宿主把 `#2aa8c9` 调整为 rgb(39, 155, 185) 以达到 3:1）；切到代码模式显示“让代码如极光般流畅！”；
  设置页保存“今天也要高效协作！”后主页随之更新，“恢复主题默认”后输入框清空、按钮置灰、主页回到主题欢迎语；四套主题的 Logo 地址均返回 200。
  第一次安装时实例仍在运行加入高亮色之前的 Gateway，宿主以 “welcome accepts default and modes” 拒绝整次提交，连配色也没有生效；
  降级重试因此加入欢迎语，配色不再受欢迎语影响。欢迎语输入框起初放在 320 px 的容器里，行内表单项按内容取宽，与按钮之间留出空隙，
  改为与研究员代号相同的写法。
- 实例复验（同日，jiuwenswarm-brand 3a85b2c 重新构建前端，agent-gateway-brand b2cf85d7）：“主页欢迎语”一组只剩输入框、两个按钮与
  “使用主题配色”开关；保存“今天也要高效协作！”后开关可用且默认开启，主页品牌名与后半句都是同一道紫到青的渐变；关闭后只有品牌名着色。

## 10. 2.2.1：浏览器标签与应用内 Logo（2026-11-23）

- 四套内置主题在 `brand/logo.svg` 同目录提供 32 × 32 PNG（`brand/favicon.png`，放在主题套件中，由 `tools/build.py` 复制进包）。
  插件通过现有 `identity.favicon` 发送 PNG，`identity.logo` 继续供窗口内使用。导入主题也可以在声明的 Logo 旁提供 `favicon.png`；
  没有该文件或超过 1 MiB（宿主上限）时不提交 `favicon`，宿主继续从 Logo 取得标签图标。套件的 `THEME_API.md` 与 `schema/theme.schema.json` 已写明这一约定。
- WebUI 侧栏、登录页与连接授权弹窗共用 Logo 加载和失败回退。登录页从已保存的外观读取标识，侧栏与授权弹窗跟随当前外观。
  macOS 和 Windows 桌面应用在渲染这些页面时使用同一套前端。
- 插件测试 85 项（新增导入主题无 PNG、有 PNG、PNG 超过 1 MiB 三种情况）、WebUI 测试 443 项通过，Vite 构建通过。
  ZIP 中四个 PNG 与从套件转换所得文件一致。
  Safari 隔离页首次加载可显示 PNG。旧标签动态替换链接、刷新同一地址或重新打开该地址后仍可能显示缓存的旧图标。
  真实桌面安装与 Windows 冷启动待验证。

## 11. 宿主合入状态与测试配置（2026-11-25）

- 合入状态：
  - Gateway 侧 EXTV2-GW-16 已合入：openJiuwen-ai/agent-gateway#435（GitCode !326），合入提交 `c39374d9`。
  - jiuwenswarm develop 在 `b30b86b` 中把 agent-gateway 固定提交升级到 `befc32e1`，其中包含 `c39374d9`。
  - 前端配套在 openJiuwen-ai/jiuwenswarm#12700（头 `2d8e9df`，基于 develop `74b66149`），尚未合入。
- 合入前 develop 上的现象：develop 的 Gateway 已发送新的外观快照帧，而 develop 的前端仍按旧帧解析。
  因此在 #12700 合入前，本插件的配色、Logo、标签图标、欢迎语与吉祥物在 develop 上都不显示，属于预期。
  背景、开场与设置页走 `ops.ui.render`，不受影响。
- 对合入后宿主的兼容检查（agent-gateway develop `f7bd195d`、jiuwenswarm develop `74b66149` 加 #12700）：插件代码无需修改。
  - 插件导入的宿主模块（`webui.models`、`webui.appearance`、`webui.call_context`）、用到的 Ops、清单校验、组件规则，
    以及 Gateway S_07～S_10，在 `c39374d9` 之后都没有变化。
  - 组合包（`dbee5182`）与应用形态 overlay（`4acd34c4`）不涉及本插件。
  - 开场关闭仍只上报 `{reason, revision}`（应用形态才带 `presentation_id`），“每天首次”的记录不受影响。
  - 插件数据在 `<数据根>/extension/gateway`，不在 `58b841db` 的 `profile/` 迁移范围内；插件只保存相对路径，每次启动经 `ops.data.root` 取根目录。
  - 前端组件（`74b66149`）的变化：
    - Select 默认宽 180 px，插件最长的选项为 5 个字，放得下；
    - Switch 与 Slider 每帧按服务端值重新同步，插件本来按已保存的偏好渲染，拖动滑块时不重绘设置页；
    - Form 每帧重新挂载，设置槽位本来就是整树重建；
    - Button 的 `variant` 默认值只在设置 `color` 时生效，插件不用 `color`；插件也不用 Tabs。
- 测试配置：
  - `pytest.ini` 的 Gateway 路径从 `../agent-gateway-brand`（功能分支 `0a114bbb`）改为 `../agent-gateway-merged`，
    即 agent-gateway 仓在 `c39374d9` 的工作树。本地 Python 环境装上 develop 所需的 openjiuwen（agent-core `31171fb`）后，再把它移到更新的 develop 提交。
  - 新增 `tests/conftest.py`：`58b841db` 起 `agent_gateway.common.paths` 在首次导入时就会把旧数据布局迁入 `profile/`，
    因此在导入宿主之前，把 `HOME`、`JIUWENSWARM_HOME` 与 `JIUWENSWARM_DATA_DIR` 指向临时目录，避免测试改动真实的 `~/.jiuwenswarm`。
  - `tests/` 85 项在 `c39374d9` 上通过，运行期间宿主解析到的数据根为临时目录。
  - 在 `befc32e1` 上未能运行：宿主需要 `openjiuwen.core.events.HostPackageInstallRequest`，本地环境的 openjiuwen 较旧。
- 待办：
  - 本地环境升级后，在 develop 加 #12700 上实际安装、卸载与升级一次。组合包改写了安装流程（`dbee5182`）。
  - #12700 合入后，清单 `details` 的“注意”写明所需的宿主版本；修改清单需要升到 2.2.2 并重新打包。

## 12. 2.2.2：兼容 Gateway 分仓前的 0.2.9.beta3（2026-11-25）

- 背景：群里反馈 2.2.1 装在分仓前的 WorkSwarm 上失败。复现为在正式标签 `v0.2.9.beta3`（`7a99d5970`）的 Gateway 运行时中安装 2.2.1，
  结果为 `EXTENSION_LOAD_FAILED`，原因是 `No module named 'agent_gateway'`。该版本的 Gateway 仍在仓内，模块为 `jiuwenswarm.gateway.extensions_v2`。
- 各宿主的情况：

| 宿主 | Gateway 扩展运行时 | 2.2.2 |
| --- | --- | --- |
| 0.2.9.beta3（`v0.2.9.beta3`，分仓前） | `jiuwenswarm.gateway.extensions_v2`，EXTV2-GW-07～13，外观只接受 `accent`、`surface`、`surfaceOpacity`、`tokens` | 背景、开场、界面配色与设置页可用；不显示 Logo、欢迎语与吉祥物 |
| 0.2.9 正式版（`v0.2.9`） | 依赖 `openjiuwen-agent-gateway` 0.1.0（agent-gateway `V0.1.0`，`9ba942ac`），其中没有 `extensions_v2` | 没有 Gateway 扩展运行时，任何版本都不能运行 |
| `releases/0.2.10` 与 develop | agent-gateway 含 GW-16（`f6004783`） | 全部功能；主页品牌位置还需要前端 openJiuwen-ai/jiuwenswarm#12700 |

- 方案：
  - 新增 `workswarm_theme/host.py`，插件只经它使用宿主模块。先导入 `agent_gateway.extensions_v2`；
    只有缺少的模块正是 `agent_gateway` 或 `agent_gateway.extensions_v2` 时，才改用 `jiuwenswarm.gateway.extensions_v2`；
    其他导入错误原样抛出，避免把 Gateway 安装损坏误报为宿主过旧。
  - `host.LAYERED_APPEARANCE` 以外观模块是否定义 `PARTS` 判断宿主是否支持外观部件：GW-16 的宿主有，beta3 与 GW-16 之前的 agent-gateway 都没有。
  - 宿主不支持外观部件时：
    - `ops.appearance.apply` 只提交配色部件的内容。这个内容本来就是旧宿主接受的平铺配色字段，撤回时提交 `None`；
    - 不再取 Logo 与吉祥物的素材地址；
    - 设置页不显示“主页欢迎语”，主题卡片不显示“Logo”“欢迎语”“吉祥物”标签。
  - 外观在背景挂载时提交，与 2.0.x 相同；beta3 不会向 `application.appearance` 发送 `ui.ready`。
  - 构建产出两个安装包：标准包 `workswarm-theme-2.2.2.zip`，以及 `workswarm-theme-2.2.2-beta3.zip`。
    beta3 包由 `tools/hosts/beta3.json` 改写清单：去掉 `application.appearance` 声明，市场说明、标签与 `ui.ready` 说明只写 beta3 上可用的功能。
    其余文件与标准包逐字节相同。`SHA256SUMS.txt` 同时列出两个包。
  - 标准包的说明与两份 README 也写明了 beta3 上的差别。
- 更正：此前判断标准包会因清单声明 `application.appearance` 在 beta3 上加载失败，这一判断不成立。
  beta3 的 `validate_package` 只在包带有 `client`（请求绑定）时，才检查槽位是否受支持；本插件没有 `client`，未知槽位只是不会被挂载。
  因此标准包装在 beta3 上同样可用，beta3 包只在市场说明上更准确。
- 验证：
  - 单元测试 `tests/` 90 项通过（新增 5 项），宿主为 agent-gateway `c39374d9`：
    - 构建得到的两个包只有 `manifest.json` 不同；
    - 宿主不支持外观部件时，只提交配色，设置页不出现品牌相关内容；
    - 兼容层在缺少 `agent_gateway` 时改用旧模块，其他缺失模块原样报错。
  - 在 `v0.2.9.beta3` 的真实 Gateway 运行时中（`.venv-v2-release`，临时 HOME），两个包各通过 19 项检查，共 38 项：
    - 经包管理安装，背景渲染与素材返回 200；
    - 以单一配色对象提交外观，设置页渲染且没有品牌内容；
    - 切换主题后重新提交配色并重绘背景，开关与面板不透明度生效；
    - 开场播放与关闭，预览开场，导出备份；
    - 恢复原版界面时撤回配色，卸载成功。
  - 检查脚本不随包发布。
- 未验证：
  - 0.2.9.beta3 的桌面打包版与浏览器中的实际显示。只验证了 Gateway 运行时与发给浏览器的帧。
  - beta3 包未上传 Hub；Hub 上的 2.0.0 仍是对外版本。

## 13. 2.2.3：WorkSwarm 0.2.10 测试包上的两个问题（2026-11-26，已发布）

测试包为 WorkSwarm 0.2.10 桌面版（macOS DMG，2026-11-25 构建），其中 agent-gateway 为 `6b98a79d`（`release/0.1.1`）。
与本插件有关的 Gateway 代码（`webui/bridge.py`、`core_handlers/render_core.py`、`schema.py`）与该提交逐字相同；
相对测试所用的 `c39374d9`，`bridge.py` 只改了应用形态（`application.presentation`）。
发布的 2.2.3 对应提交 `c920ec7`（2026-11-26 第一次构建的 `workswarm-theme-2.2.3.zip`，SHA-256 以 `8cf28e9b` 开头）：只含下面两项修复。
此后以 2.2.3 为版本号本地重打过两次（加研究员代号字数显示、加打开设置页即显示），均未发布，这些改动属于 2.2.4（第 14 节）。

- 设置页的结果提示不消失：在“主题壁纸”里操作后（例如“已恢复原版界面”），切到别的页面再回来，提示仍在。
  原因是提示按连接保存，只在下一次操作时清除，而宿主重新挂载设置页时发送的 `ui.ready` 会照原样再渲染一次。
  2.2.3 在设置页 `ui.ready` 时清除提示；导入、恢复或导出进行中时保留“正在……”提示。
- 刚装完插件时“使用”不显示背景，重启应用后正常：宿主的背景槽位在页面打开时挂载并发送一次 `ui.ready`，
  当时还没有这个插件；此后插件只给发过背景 `ui.ready` 的连接渲染背景，所以配色生效而背景不出现。
  宿主本应在 Gateway 装好成员后补发：Gateway 广播 `extensions.v2.installed`（`runtime.py` 的 `sync_container_members`），
  前端随即按包补发 `ui.ready`（`onPackagesChanged`）。日志确认（2026-11-26，用户本机）：AgentServer 装完自己的部分就推送
  `extensions.v2.installed`，前端补发的 `ui.ready` 到达时 Gateway 还没加载该包，被转给了 AgentServer；几毫秒后 Gateway 加载完并广播
  自己的通知，前端对同一包的通知做 1 秒去重（`PACKAGE_NOTICE_DEDUPE_MS`，`b30b86b86`），这次通知被丢弃，
  启动时挂载的背景与外观门控因此不再发 `ui.ready`。命令行安装报 `STATE_MISMATCH` 也是同一时序：AgentServer 报成功时 Gateway 还没加载。
  2.2.3 不再依赖这条补发：连接上没有背景实例而当前有主题时，“使用”或改设置把背景渲染到宿主背景槽位的默认实例（实例键为空），
  并提交外观。Gateway 渲染应用槽位不要求先收到 `ui.ready`，前端背景宿主没有指定实例键，接受任意实例键的帧。
- 验证：`tests/` 92 项通过，宿主为 agent-gateway `c39374d9`；新增的刚装完显示背景与提示清除两项用例在 2.2.2 的代码上都失败。
- 实测（2026-11-26，用户本机 0.2.10 桌面版，即发布的这次构建）：应用开着时卸载 2.2.2、装 2.2.3，装完背景与外观都没有出现（复现），
  进“主题壁纸”点“使用”后背景立即出现，切到“常规”再回来提示已清除。

## 14. 2.2.4：打开设置页即显示主题、研究员代号字数、能力介绍去掉标题记号（2026-11-27，已发布）

- 研究员代号输入框像欢迎语一样显示已用字数（上限仍为 24 个字符，提成常量 `MAX_OPERATOR_CHARS`，报错文字也用它）。
- 2.2.3 里，刚装完插件的页面要在“主题壁纸”里点“使用”或改一项设置，主题才出现；当前主题的“正在使用”按钮不能点，
  想用当前主题只能先换别的再换回来，或者重启。2.2.4 在设置页 `ui.ready` 时检查：这个连接还没有背景实例，就按当前主题渲染背景
  并提交外观。已有背景实例（正常启动时宿主发过背景 `ui.ready`）的连接不重复渲染；恢复原版界面时不渲染、也不发清除帧。
  背景渲染失败只记日志，设置页照常显示。
- 能力介绍（清单 `display.details`，beta3 改写文件同样）去掉“## 使用”“## 注意”等标题的 `## `：宿主按纯文本显示这段说明，
  记号会原样出现。插件包里的 `README.md`、`README_EN.md` 是 Markdown 文件，标题保留。
- 验证：`tests/` 94 项通过，宿主为 agent-gateway `c39374d9`：
  - 页面先打开、从未发过背景 `ui.ready` 时，打开设置页即在默认实例上渲染当前主题的背景并提交外观，再次打开不重复渲染（在 2.2.3 的代码上失败）；
  - 恢复原版界面时，没有显示过背景的页面不收到清除帧；有自己背景 `ui.ready` 的页面，打开设置页不重复渲染背景；
  - 研究员代号用例检查输入框带字数显示、上限 24；
  - 商店说明的测试检查清单与 beta3 改写文件的能力介绍中没有以 `#` 开头的行。
  - 两个安装包在 `v0.2.9.beta3` 的 Gateway 运行时中通过 38 项检查。
- 未验证：没有在 0.2.10 桌面版上实测 2.2.4。

## 15. 2.2.5：“动态效果”的选项改名为“静态优先”（2026-11-29）

2.2.5 定版为提交 `fca5dfb`，只含这一项改动；之后的改动都属于 2.2.6（第 16 节）。

- 测试反馈：“减少动态”字面上像是仍有动态、只是变少，建议改成“显示静态”。
- 这个选项并不让一切静止：有静态图的动态背景（极光、蜂巢、科研终端）改为静态图；开场按主题的 `boot.reduced_motion` 处理，
  极光与蜂巢不播放（`skip`），科研终端播放缩短版（`shorten`），晨雾蓝图本来就是静态背景、没有开场。直接叫“显示静态”不准确。
- 因此只改文案，行为不变：选项由“减少动态”改为“静态优先”（取值仍为 `reduced`，已保存的偏好不受影响），
  说明由“减少动态时动态背景显示静态图”改为“静态优先：动态背景显示静态图，开场按主题缩短或不播放”；插件 README 的对应句子同步修改。
- 验证：`tests/` 95 项通过（新增 1 项：选项名、说明文字，以及选择后保存为 `reduced`），宿主为 agent-gateway `c39374d9`。
- 同批反馈中不属于本插件的问题（设置页“部分插件设置无法显示”、版本切换弹窗透明、开关报 “package did not finish loading”、
  切换版本后回到 2.2.3、WebUI Playground 的调试面板）属于宿主模块或其他插件，不在本插件中处理。

## 16. 2.2.6：导入报错、主题包管理、设置备份与启用即显示（2026-11-29）

- 导入的主题包与内置主题 ID 相同时，原报错“内置主题已使用 ID …，导入的主题不能覆盖它”不好懂（测试截图）。改为
  “这个主题包的 ID（…）与内置主题“<名称>”相同，不能导入。如需导入修改版，请把主题包 theme.json 里的 id 改成新的名称后再导入”；
  为此保留 ID 由集合改为“ID → 内置主题名称”。导入设置备份时同样适用，提示前仍带文件夹名。
- 主题包管理（第 4.3 节）：导入、查看安装位置、删除放进同一组“主题包”。目录为每个无法加载的文件夹记下位置与来源（`catalog.Failure`）；
  每个主题有 `Theme.location`。删除改为两次点击，待确认状态按连接保存（`pending_deletes`），处理器只删除目录中存在且为导入来源的
  主题或文件夹，参数来自渲染树。无法加载的导入文件夹现在可以删除；此前只能显示原因。
- “备份与恢复”读起来像是备份壁纸。备份的内容其实是全部设置（当前主题、主页欢迎语、开场、背景与面板）和导入的主题包，不含内置主题。
  因此这一组改名为“设置备份”，按钮为“导出设置备份”“导入设置备份”“恢复默认设置”，说明写明包含什么；处理中、完成与出错的提示，
  以及下载的文件名（“WorkSwarm 主题壁纸设置备份.zip”）都改用“设置备份”。备份格式不变，旧备份照常可导入。
- 打开插件即显示当前主题：关闭再打开插件开关后，主题要等进入“主题壁纸”设置页才出现。原因与第 13 节相同：页面的背景位置只在挂载时
  发一次 `ui.ready`，插件被启用时这次通知早已过去，宿主的补发又被前端去重丢掉。插件改为观察 `gateway.request`（第 4.1 节）：
  页面发来请求（打开插件开关后扩展页本身就会发请求）2 秒内仍没有背景 `ui.ready`，就为这个页面显示当前主题。
  `gateway.request` 已列入清单的事件说明。测试中默认关闭这个观察，由专门的用例打开。
- 验证：`tests/` 100 项通过，宿主为 agent-gateway `c39374d9`。新增 5 项：
  - 主题包卡片列出四个内置主题的位置且没有删除按钮；导入的主题显示数据目录中的位置，删除先确认、可取消、点别的操作即作废，确认后目录删除；
  - 无法加载的导入文件夹可删除；
  - 只在页面的第一个请求时开始等待，等待后显示背景与外观，之后的请求不重复渲染；
  - 等待期间到达背景 `ui.ready` 时不重复渲染；
  - 连接在等待期间断开时不渲染。
  另外，导入占用内置 ID 的用例改为检查新报错全文，删除的两个旧用例改为两次点击，设置备份相关用例改用新文字。
- 未验证：没有在桌面版上看实际布局；0.2.9.beta3 冒烟未重跑（其临时环境已被清理），新卡片只用了 Card、Tag、Text、Button 等 beta3 已支持的组件与属性。
