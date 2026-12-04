# 待装位号与贴装表核对

物料清单仅输入本工序的贴装件；手插件与机械件单独核查。

在本技能目录运行：

```sh
python3 scripts/check.py examples/case-a.json
python3 scripts/check.py examples/case-b.json
```

输入为 UTF-8 JSON，字段名和取值示例见[案例 A](../examples/case-a.json)与[案例 B](../examples/case-b.json)。完整字段约束见[输入格式](input.schema.json)。输出为 JSON，输入无效时返回非零状态并说明错误。只有在输入材料已核实时，实际值才可用作业务证据。

本例输出 A 为 `{"缺失": ["R1"], "意外列入": []}`；输出 B 为 `{"缺失": [], "意外列入": ["R2"]}`。
