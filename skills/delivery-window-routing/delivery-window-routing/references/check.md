# 一条已排路线的逐站时窗回算

每站四数依次为行驶、最早开始、最晚开始、服务分钟。返回到达、等待、离开、迟到。

在本技能目录运行：

```sh
python3 scripts/check.py examples/case-a.json
python3 scripts/check.py examples/case-b.json
```

输入为 UTF-8 JSON，字段名和取值示例见[案例 A](../examples/case-a.json)与[案例 B](../examples/case-b.json)。完整字段约束见[输入格式](input.schema.json)。输出为 JSON，输入无效时返回非零状态并说明错误。只有在输入材料已核实时，实际值才可用作业务证据。

本例输出 A 为 `[[500, 10, 520, 0], [535, 0, 535, 5]]`；输出 B 为 `[[5, 0, 7, 0]]`。
