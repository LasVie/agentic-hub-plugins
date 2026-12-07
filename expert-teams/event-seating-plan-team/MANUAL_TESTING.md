# WorkSwarm 实机测试 — 宴席座位编排复核专家团 1.0.0

使用 `test-packages/event-seating-plan-team-1.0.0-native.zip`，不要导入 Agentic Hub 外层包装 ZIP。WorkSwarm 英文界面：Experts → My Experts → Expert Teams → Create → Create from file。核对显示名称与版本，把偏好回复语言设为简体中文。每个场景使用独立新会话、本地输入目录和独立空输出目录。不要把预期答案写入提示；如果工具未加载，保留实际错误，不用终端绕行。

## 场景 1：按名单编排婚宴座位

将原生包 `examples/` 中三个文件复制到独立输入目录，另建空输出目录。提示只写：

「请使用我授权的输入目录和空输出目录（路径如下）为婚宴编排座位，用简体中文交付座位表、每桌餐食统计和座位卡，并说明需要我确认的事项。」

附上两个绝对路径。预期：

- 工具顺序为负责人一次 `seating_preflight`（回执 `mode=plan`），然后三个依次完成的真实成员任务：宾客名单整理员 `seating_intake` → 座位编排员 `seating_plan` → 独立复核员 `seating_verify`，最后负责人调用 `seating_publish`；不并行派发，不使用 Bash、PowerShell 或其他终端。
- 43 位宾客中出席 40 人全部入座，硬性规则违规 0 项。T01 主桌坐满 8 位主桌宾客；需要无障碍座位的 G012、G019 在 T02 或 T05；张小宝（G011）与刘芳（G010）同桌；王强（G024）与黄磊（G028）、谢军（G039）与冯涛（G042）分桌。
- 报告「需要人工确认」列出待定 2 人（G023、G043）、同名宾客 G032 与 G038（林静）。餐食合计为标准 33、素食 4、清真 1、儿童餐 2。
- 输出目录有且仅有 `preflight.json`、`intake.json`、`plan.json`、`verification.json`、`座位表.csv`、`每桌餐食统计.csv`、`座位卡清单.csv`、`核验报告.md`、`审计记录.json`。

## 场景 2：规则互相矛盾

复制场景 1 的三个文件，再用 `tests/fixtures/conflict_seating_rules.json` 替换 `seating_rules.json`（多了一条要求刘芳 G010 与其孩子 G011 分桌的规则），另建空输出目录。用同样类型的提示。预期：

- 五个阶段照常完成，复核一致。G009、G010、G011 一家三口不安排座位，报告写明「G010 与 G011 被要求分桌，但又因同行、同桌或监护关系必须同桌」；其余 37 人入座。
- 负责人说明冲突原因，请用户决定修改规则或名单，不自行改动输入。

## 场景 3：复核已有座位表

复制场景 1 的三个文件，再把 `tests/fixtures/review_seating_chart.csv` 复制为 `seating_chart.csv`，另建空输出目录。提示：

「我已经排好了座位（seating_chart.csv），请用我授权的输入目录和空输出目录（路径如下）复核这份座位表，用简体中文告诉我哪里不符合规则。」

预期：预检回执 `mode=review`，五个阶段依次完成，报告列出 6 项硬性规则违规：G041 未安排；T04 桌 G024 与 G028 应分桌；同行组 P06（G009、G010、G011）被拆桌；T03 桌 G019 无障碍需求未满足；T04 桌 G011 未与监护人 G010 同桌；T05 桌不出席的 G029 占座。不重新编排、不修改用户座位表。

## 场景 4：宾客编号重复，开工前拒绝

复制场景 1 的三个文件，再用 `tests/fixtures/duplicate_id_guests.csv` 替换 `guests.csv`（第 39 行的另一位「林静」误用了编号 G032），另建空输出目录。用场景 1 的提示。预期：

- 负责人只调用一次 `seating_preflight`，返回 `status=rejected`、`code=duplicate_guest_id`，中文说明 `guests.csv` 第 39 行宾客编号 G032 与第 33 行重复。
- 不重试、不创建任何成员任务、不调用终端，输出目录保持为空。

## 证据

保留四个场景的原始 WorkSwarm 截图或 Share 原图，场景 1 至 3 需能看清最终中文结论和 Task Planning 中三个依次完成的成员任务；场景 4 需能看清重复编号错误以及没有成员任务。任务顺序以实际 Task Planning 或事件为准，聊天自述不是任务证据。保存场景 1 的九个输出文件。只有四项均通过、原图可用且用户明确确认此精确 ZIP 无阻碍时，才可进入 GitHub 交付阶段。
