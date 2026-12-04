# 核对海报对两组发生率的表述

用于两组率差，按甲减乙，单位为百分点。配套 render.py 可生成可编辑 SVG。

在本技能目录运行：

```sh
python3 scripts/check.py examples/case-a.json
python3 scripts/check.py examples/case-b.json
```

输入为 UTF-8 JSON，字段名和取值示例见[案例 A](../examples/case-a.json)与[案例 B](../examples/case-b.json)。完整字段约束见[输入格式](input.schema.json)。输出为 JSON，输入无效时返回非零状态并说明错误。只有在输入材料已核实时，实际值才可用作业务证据。

本例输出 A 为 `"标注一致"`；输出 B 为 `"修订差值"`。

可编辑产物示例采用 `python3 scripts/render.py examples/render-input.json poster.svg`。A1 竖版两组百分比比较海报；标题、正文、图形、标注均为独立 SVG 元素。
