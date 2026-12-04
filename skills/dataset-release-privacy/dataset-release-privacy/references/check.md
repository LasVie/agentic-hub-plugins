# 给定 k 阈值下的小组抑制成本

仅评估给定准标识的等价组，输入应为互斥、完整的组。

在本技能目录运行：

```sh
python3 scripts/check.py examples/case-a.json
python3 scripts/check.py examples/case-b.json
```

输入为 UTF-8 JSON，字段名和取值示例见[案例 A](../examples/case-a.json)与[案例 B](../examples/case-b.json)。完整字段约束见[输入格式](input.schema.json)。输出为 JSON，输入无效时返回非零状态并说明错误。只有在输入材料已核实时，实际值才可用作业务证据。

本例输出 A 为 `{"抑制人数": 2, "保留人数": 9}`；输出 B 为 `{"抑制人数": 0, "保留人数": 6}`。
