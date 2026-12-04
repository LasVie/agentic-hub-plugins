# 同一构件统一单位后的轴向移动

仅计算同一坐标系内、已用稳定标识匹配的对象在单轴上的位移。

在本技能目录运行：

```sh
python3 scripts/check.py examples/case-a.json
python3 scripts/check.py examples/case-b.json
```

输入为 UTF-8 JSON，字段名和取值示例见[案例 A](../examples/case-a.json)与[案例 B](../examples/case-b.json)。完整字段约束见[输入格式](input.schema.json)。输出为 JSON，输入无效时返回非零状态并说明错误。只有在输入材料已核实时，实际值才可用作业务证据。

本例输出 A 为 `{"位移毫米": 20, "超差": true}`；输出 B 为 `{"位移毫米": 0, "超差": false}`。
