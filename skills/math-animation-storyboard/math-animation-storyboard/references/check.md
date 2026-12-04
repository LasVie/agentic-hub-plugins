# 平方函数的割线数值对照

示范函数 f(x)=x²。其他概念依工作流另编分镜，配套渲染脚本生成本例动画。

在本技能目录运行：

```sh
python3 scripts/check.py examples/case-a.json
python3 scripts/check.py examples/case-b.json
```

输入为 UTF-8 JSON，字段名和取值示例见[案例 A](../examples/case-a.json)与[案例 B](../examples/case-b.json)。完整字段约束见[输入格式](input.schema.json)。输出为 JSON，输入无效时返回非零状态并说明错误。只有在输入材料已核实时，实际值才可用作业务证据。

本例输出 A 为 `2.1`；输出 B 为 `"差商未定义"`。

可编辑产物示例采用 `python3 scripts/render.py examples/render-input.json lesson.svg`。二次函数割线趋近切线的示范。可调整系数、切点、步长和每帧停留时长；用支持 SVG 动画的浏览器打开。
