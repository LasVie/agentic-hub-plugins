# 对照口头指代与画面出现时点

画面出现晚于指代时偏移为正；两轨采用同一录像的时间零点。

在本技能目录运行：

```sh
python3 scripts/check.py examples/case-a.json
python3 scripts/check.py examples/case-b.json
```

输入为 UTF-8 JSON，字段名和取值示例见[案例 A](../examples/case-a.json)与[案例 B](../examples/case-b.json)。完整字段约束见[输入格式](input.schema.json)。输出为 JSON，输入无效时返回非零状态并说明错误。只有在输入材料已核实时，实际值才可用作业务证据。

本例输出 A 为 `{"偏移秒": 7, "超出容差": true}`；输出 B 为 `{"偏移秒": -1, "超出容差": false}`。
