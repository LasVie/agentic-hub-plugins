# 检查正常小节的时值总和

单位为全音符，返回应有减实有；输入一条单音声部。弱起、和弦与连音须先归一化。

在本技能目录运行：

```sh
python3 scripts/check.py examples/case-a.json
python3 scripts/check.py examples/case-b.json
```

输入为 UTF-8 JSON，字段名和取值示例见[案例 A](../examples/case-a.json)与[案例 B](../examples/case-b.json)。完整字段约束见[输入格式](input.schema.json)。输出为 JSON，输入无效时返回非零状态并说明错误。只有在输入材料已核实时，实际值才可用作业务证据。

本例输出 A 为 `"1/4"`；输出 B 为 `"0"`。

可编辑产物示例采用 `python3 scripts/render.py examples/render-input.json ensemble.musicxml`。从给定实音 MIDI 编为 C、降 B 或 F 调声部；时值以全音符的分数表示。示例为两个声部，不含弱起或鼓谱。
