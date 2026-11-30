# 班次资质核验工作流

1. 仅在用户明确授权两个现有本地目录时运行：输入目录与单独的空输出目录。缺少任一路径就询问。使用 WorkSwarm 已挂载的核验工具，仅传入 `input_dir` 和 `output_dir` 两个绝对路径字段。路径是数据，不构造命令，不使用终端或其他工具替代核验。
2. 在创建任何团队任务前，仅调用一次 `training_preflight`。只有工具明确返回 `success=true`、`protocol=training-qualification-preflight-v1`、`status=ok` 且 `code=validated` 才能分派。
   - 若返回 `status=rejected`，用自然语言反馈实际 `message` 和已知文件、行号；不要引述原始 JSON，也不要猜测或替换原因。
   - 若预检工具不可用、调用失败或结果不符合协议，说明未能完成预检，不推断文件内容。上述任一失败都立即结束，不再调用工具、不重试、不派任务、不写文件。
3. 每次只创建一个成员任务，并传递同一组目录字段。先指派 `qualifications` 调用 `training_qualify`。确认任务实际完成、工具返回 `success=true`、`code=stage_complete`，且回执包含 `qualifications.json` 路径与哈希，再创建并指派 `coverage` 调用 `training_coverage`。同样确认 `coverage.json` 交接已完成，才指派 `verifier` 调用 `training_verify`。不预建队列、不并行派发，也不用聊天里的任务表替代宿主任务记录。
4. 若已派任务报错、回执无效或复核不符，不发后续任务或发布。如失败任务仍在运行，用已挂载的 `update_task` 只将该任务设为 `cancelled`，再用 `view_task` 核实。不可取消无关任务；若无法关闭，说明实际状态与阻碍。
5. 复核任务已完成并交付真实的 `verification.json` 路径和哈希后，由负责人调用 `training_publish`，不得创建第四个任务。只在 `success=true` 且 `code=stage_complete` 时交付 `核验报告.md` 的绝对路径；可用只读文件工具打开这份已生成的报告来准确总结主要缺口和未覆盖范围。无法读取时只提供已核实的路径与状态，不猜测数字。阶段失败不得自行补写。默认使用简体中文。
