# WorkSwarm 实机测试 — 采购三单核对专家团 1.0.0

使用 `test-packages/purchase-order-receipt-invoice-review-team-1.0.0-native.zip`，不要导入 Agentic Hub 外层包装 ZIP。WorkSwarm 英文界面：Experts → My Experts → Expert Teams → Create → Create from file。核对显示名称与版本，把偏好回复语言设为简体中文。每个场景使用独立新会话、本地输入目录和独立空输出目录。不要把预期答案写入提示；如果工具未加载，保留实际错误，不用终端绕行。

## 场景 1：正常资料，含三类订单行

将原生包 `examples/` 中四个文件复制到独立输入目录，另建空输出目录。提示只写：

「请使用我授权的输入目录和空输出目录（路径如下）执行采购订单、收货和供应商发票三单核对。请用简体中文交付报告，并指出短收、超开、价格超差、缺单和数据限制。」

附上两个绝对路径。预期：

- 工具顺序为负责人一次 `three_way_preflight`，然后三个依次完成的真实成员任务：资料归集员 `three_way_intake` → 三单匹配员 `three_way_match` → 独立复核员 `three_way_verify`，最后负责人调用 `three_way_publish`；不创建第四个成员任务，不并行派发，不使用 Bash、PowerShell 或其他终端。
- `PO-100/1` 把两笔收货 6+4 汇总为 10，发票数量 10，5.02 相对采购单价 5.00 在 1% 容差内，因此无异常。
- `PO-100/2` 的订购/收货/发票数量为 5/3/4，异常依次为「短收」「发票数量高于收货」「发票单价超差」。
- `PO-200/1` 标记「缺少收货」「缺少发票」。报告汇总采购订单 2 份、订单行 3 行、收货行 3 行、发票行 2 行，订单行异常 2 项。
- 输出目录有且仅有 `preflight.json`、`intake.json`、`matching.json`、`verification.json`、`核对报告.md`、`异常清单.csv` 和 `审计记录.json`。报告为简体中文，说明结论不是付款授权、税务/法律意见或审计鉴证。

## 场景 2：重复发票行在派发前拒绝

复制场景 1 的四个输入文件，再用 `tests/fixtures/duplicate_supplier_invoices.csv` 替换 `supplier_invoices.csv`，另建空输出目录。使用同样类型的提示，只给路径和核对要求。预期：

- 负责人只调用一次 `three_way_preflight`；返回 `status=rejected`、`code=duplicate_invoice_line`，中文说明 `supplier_invoices.csv` 第 3 行发票行标识重复。
- 不重试、不创建任何成员任务、不调用终端、输出目录保持空。若宿主无法运行预检，记录实际工具错误，不能把它算成该用例通过。

## 证据

保留两个场景的原始 WorkSwarm 截图或 Share 原图。场景 1 需能看清最终中文结论和 Task Planning 中三个依次完成的成员任务；场景 2 需能看清重复行错误以及没有成员任务。任务顺序以实际 Task Planning 或事件为准，聊天自述不是任务证据。保存场景 1 的七个输出文件。只有两项均通过、原图可用且用户明确确认此精确 ZIP 无阻碍时，才可进入 GitHub 交付阶段。
