# 分开汇总新增水体、未观测及其他覆盖

输入为去重资产点叠加后的互斥标签。

在本技能目录运行：

```sh
python3 scripts/check.py examples/case-a.json
python3 scripts/check.py examples/case-b.json
```

输入为 UTF-8 JSON，字段名和取值示例见[案例 A](../examples/case-a.json)与[案例 B](../examples/case-b.json)。完整字段约束见[输入格式](input.schema.json)。输出为 JSON，输入无效时返回非零状态并说明错误。只有在输入材料已核实时，实际值才可用作业务证据。

本例输出 A 为 `{"新增水体": 2, "未观测": 1, "已观测干区": 0, "永久水体": 1}`；输出 B 为 `{"新增水体": 0, "未观测": 1, "已观测干区": 1, "永久水体": 0}`。
