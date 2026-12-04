# 采购三单核对专家团

本专家团读取用户授权的本地采购订单、收货记录、供应商发票和核对规则，按明确的采购订单行引用汇总拆分收货与拆分发票，识别短收、超收、发票数量高于或低于收货、缺少收货或发票、SKU/币种不一致、发票单价超差及孤立单据。资料归集员、三单匹配员和独立复核员依次交接；负责人只在复核一致后交付中文报告、异常清单和审计记录。

## 安装

在 WorkSwarm 中打开「专家 → 我的专家 → 专家团 → 创建 → 从文件创建」，选择本资产的 `-native.zip`。不要导入 Agentic Hub 外层包装 ZIP。宿主必须能加载成员本地工具、创建真实成员任务并访问用户明确授权的本地目录。无需第三方 Python 包。

## 输入

把下列四个 UTF-8 文件放在同一输入目录，另建一个本地空输出目录。将两个目录的绝对路径交给负责人。本版本仅支持 Windows 本地磁盘；不使用 UNC 路径、网络共享或映射网络驱动器。路径中的中文和空格不需手动转义。

| 文件 | 严格表头或键 | 说明 |
|---|---|---|
| `purchase_orders.csv` | `po_number,po_line_number,supplier_id,sku,currency,ordered_quantity,unit_price,order_date` | 每行一个唯一采购订单行。 |
| `goods_receipts.csv` | `receipt_id,receipt_line,po_number,po_line_number,sku,received_quantity,receipt_date` | 可有多行明确引用同一采购订单行。 |
| `supplier_invoices.csv` | `invoice_number,invoice_line,po_number,po_line_number,sku,currency,invoiced_quantity,unit_price,invoice_date` | 可有多行明确引用同一采购订单行。 |
| `review_rules.json` | `review_date`, `quantity_tolerance`, `unit_price_tolerance_percent` | 三个值均写为字符串；日期为 `YYYY-MM-DD`，两项容差为非负十进制数。 |

所有关联均按 `po_number` 与 `po_line_number` 精确匹配，不做模糊匹配。币种必须是三个大写英文字母。数量和金额使用十进制精确计算，最多六位小数，绝对量级不超过 10^12；每个 CSV 最多 500 行、2 MB，单字段最多 128 字符且不得跨行。数据日期不得晚于核对日期。重复采购订单行、重复收货行、重复发票行、空字段、未知或乱序表头及非法数字会在预检阶段停止。输入和输出不得是符号链接、相同目录或互相包含。

## 使用与输出

可把包内 `examples/` 复制到单独输入目录，另建空输出目录。示例提示：

「请使用我授权的输入目录和空输出目录（请附两者的绝对路径）执行采购订单、收货和供应商发票三单核对。请用简体中文交付报告，并指出短收、超开、价格超差、缺单和孤立记录。」

固定顺序为：负责人预检 → 资料归集员 → 三单匹配员 → 独立复核员 → 负责人发布。预检成功先写入绑定目录和输入哈希的 `preflight.json`。正常输出共七份：`preflight.json`、`intake.json`、`matching.json`、`verification.json`、`核对报告.md`、`异常清单.csv` 和 `审计记录.json`。交接必须保持工具写入的规范字节和原始输入哈希；复核员用独立的扫描算法重算。若任一工具失败、交接缺失/变化或复核不一致，立即停止，不以终端或人工推算替代。三份最终交付文件采用暂存与失败回滚，不能留下可误认成完整交付的部分组合。

结果只反映给定本地资料和规则，不构成付款授权、ERP 记账、税务/法律意见或审计鉴证，不自动联系供应商或修改任何源系统。
