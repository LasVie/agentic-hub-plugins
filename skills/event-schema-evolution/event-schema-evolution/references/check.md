# Avro 平坦记录中新增字段的默认值检查

仅定位新增字段缺少 reader 默认值。别名、类型、联合类型和默认值合法性另验；本结果不足以单独判兼容。

在本技能目录运行：

```sh
python3 scripts/check.py examples/case-a.json
python3 scripts/check.py examples/case-b.json
```

输入为 UTF-8 JSON，字段名和取值示例见[案例 A](../examples/case-a.json)与[案例 B](../examples/case-b.json)。完整字段约束见[输入格式](input.schema.json)。输出为 JSON，输入无效时返回非零状态并说明错误。只有在输入材料已核实时，实际值才可用作业务证据。

本例输出 A 为 `["region"]`；输出 B 为 `[]`。
