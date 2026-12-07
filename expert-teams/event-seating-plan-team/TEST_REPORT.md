# Test report — 宴席座位编排复核专家团 1.0.2

Build date: 2026-12-07 (Asia/Singapore). Task `AH-20261207-event-seating-plan-team`; owner Nguyen Trung Dung. Version 1.0.2 replaces 1.0.0 and 1.0.1 after the desktop findings below. Status: desktop-tested and confirmed by the user for this exact package (see the last section).

## Functional and security verification

The source payload passed all 47 tests with system Python 3.11 (the SDK loader test skipped there). With OpenJiuwen SDK 0.1.20 and the pinned public WorkSwarm group loader at `D:/jiuwen_repos/jiuwenswarm/jiuwenswarm/agents/swarm/agent_group.py` (repository ref `0d04699caaf62f72ec47bc70a0f5737dc9a3aeab`), the same 47 tests passed with `SEATING_PAYLOAD` pointing to the exact extracted native ZIP, with no test skipped. Tests verified:

- all four roles and five role-scoped tools load through their own member wrappers and through the WorkSwarm loader with the expected scopes; the five stages run in-process with subprocess and shell calls disabled;
- preflight writes a canonical `preflight.json` binding the resolved local Windows directories, the input hashes and the mode (`plan` or `review`); out-of-order stages, changed inputs, existing handoffs and non-empty output directories fail closed;
- the example wedding (43 guests, 40 attending, 5 tables) seats every attending guest with zero hard-rule violations: the head table holds exactly the 8 head-table guests, accessible-seat guests sit at accessible tables, the child sits with the guardian, the keep-together trio shares a table, both keep-apart pairs are separated, `待定` and `不出席` guests are not seated, regular tables differ by at most 2 guests, and no used table exceeds the `max_empty_seats` limit;
- planning is deterministic (identical plan and seating chart bytes on repeated runs); a 120-guest, 12-table banquet with plus-ones, accessibility needs, keep-together and keep-apart rules is fully seated well within the 30-second test limit;
- contradictory rules (a keep-apart pair inside one party), an absent guardian and a missing head table leave the affected unit unseated with a Chinese reason; a capacity shortage reports the nearest table and concrete blockers;
- review mode lists exactly the six seeded violations in the review fixture (unseated guest, keep-apart breach, split party, inaccessible table, child away from guardian, declined guest occupying a seat), and also reports overfull and head-table misuse and an empty chart;
- the verifier is a separate scan-based implementation: it rebuilds seating units by breadth-first search, recomputes every violation, confirms that each unplaced unit truly has no eligible table and that every claimed unit conflict is real, and computes per-table seat and meal counts. Altered assignments, hidden violations, a seatable guest left out, a false conflict claim, merged units and reformatted handoffs are all rejected;
- input validation names the file and line for duplicate guest/table IDs, wrong headers, invalid IDs, choices and capacities, unknown guardians, unknown or duplicate chart entries, rule-file errors (duplicate JSON keys, missing keys, unknown guests, wrong pair sizes, wrong types, duplicate meals), blank, multi-line, overlong or extra fields, invalid encoding, missing files and row limits; a UTF-8 byte-order mark is accepted;
- deliverables are Simplified Chinese; formula-like spreadsheet text is neutralised; the audit record's input, handoff and output hashes match the actual files; existing deliverables block publication and a failed publish leaves no partial bundle;
- the bundled `examples/` folder, any other folder inside the installed package and any path under a WorkSwarm `.agent_teams` workspace are refused (`reserved_directory`), through the engine and through the member tools;
- the leader workflow requires the three receipt lines in every member task and a visible closing reply; every member persona requires reporting missing directories to `team-leader` instead of asking the user, searching, using bundled examples or a terminal;
- a content rejection writes `preflight_rejected.json` and locks the output directory for every stage, even with a different input directory; directory problems write nothing; tool descriptions carry the `build_team`-first, stop-on-failure and no-hand-written-files rules; a passing preflight returns the three task lines with the real paths; failure messages end with a stop instruction; member receipts state the real counts;
- relative, extra, traversal and UNC arguments, overlapping directories, non-local drives and non-Windows hosts are refused without writing files.

## Package and loader verification

Official Agentic Hub CLI 0.0.1 (reference `c8ee4ef44be0453470114aa5a19f4e1017462907`, installed from the pinned `cli/openjiuwen_agentichub` source) validated the clean staging directory and packed the wrapper. The package builder compared all 21 native payload files against the source and the wrapper bytes and checked paths, symlinks, archive sizes and ratios, declared roles, tools and the Skill.

The exact extracted native payload passed:

- the public WorkSwarm group loader and role/tool resolution (`NativeLoaderTests`), including a full five-stage run through the loaded tools;
- the installed WorkSwarm creator `register_group.py --validate-only`, run with OpenJiuwen SDK 0.1.20 and the public WorkSwarm source above: `RESULT: PASS (4 agents)`.

The creator validation does not replace importing and running the package in the installed WorkSwarm desktop UI. Repository dynamic-JavaScript preflight passed for the source payload, the exact native ZIP and the exact wrapper ZIP: zero JavaScript files and zero known dynamic-execution signatures.

- Native WorkSwarm ZIP: `test-packages/event-seating-plan-team-1.0.2-native.zip`
  - SHA-256: `3a9b5fe7a79d297045a96cbbf024f2cc7f33df6d49ec98d04774e5f648acbb05`
- Agentic Hub wrapper ZIP: `release/1.0.2/event-seating-plan-team-1.0.2-agent-group.zip`
  - SHA-256: `c555fc26e0ab75f69f20dccb1b8d9f045c9949c035290bee1b156fc31c7b5839`

The native ZIP is the WorkSwarm tester package. The wrapper ZIP is not the desktop-import package.

## WorkSwarm desktop testing of 1.0.0 (2026-12-07) and resulting fixes

The user ran the four `MANUAL_TESTING.md` scenarios with the 1.0.0 native ZIP (SHA-256 `28f77854271d303c198252303a574270ced7ff7d115423af5af9881a9d560783`) in the WorkSwarm desktop app, with model `nvidia/nemotron-3.5-super-vl:free`, and supplied four original Share screenshots.

- Scenario 1 (plan): passed. 40 of 40 seated, 0 violations, three member tasks in order, five-stage chain and nine output files. The report carried an avoidable note that T05 had 4 empty seats against a limit of 3. Fixed in 1.0.1 by the balancing pass.
- Scenario 2 (rule conflict): **failed, did not stop on its own** (12m48s). The trace and the task file show that the leader created `intake-1` without any directory paths. The intake member asked `@user` for the path in group chat while the leader waited. After two stale-task reminders, the member ran `seating.py preflight` through PowerShell on the installed package's bundled `examples/` folder, writing into the WorkSwarm team workspace. It then ran `seating_intake` on that sample data and completed the task. The leader stopped (`cooperative_stop`) without a reply to the user, and the user's output folder held only `preflight.json`. Fixed in 1.0.1 by the mandatory task header, the member escalation rules, the `reserved_directory` guard and the visible-closing rule.
- Scenario 3 (review): passed. `mode=review`, exactly the six seeded violations, independent verification consistent, report published.
- Scenario 4 (duplicate ID): passed. A single preflight rejection naming `guests.csv` lines 39 and 33, no member tasks, empty output folder.

## WorkSwarm desktop testing of 1.0.1 (2026-12-07) and resulting fixes

The user ran the four scenarios in parallel with the 1.0.1 native ZIP (SHA-256 `86ba4fcdaf4e76e0e6506aa6e676e345fac0bceca65bbd4816e48c7d5911c83c`), with model `nvidia/nemotron-3.5-super-vl:free`, and supplied four original Share screenshots.

- Scenarios 1, 2 and 3: passed. Each leader called `build_team`, put the three receipt lines in every member task, ran intake → planner → verifier one at a time and published. Scenario 2 ended on its own after 3m55s with G009–G011 unseated and the conflict explained. The CSV and JSON outputs are byte-identical to the offline replay. One cosmetic issue: the scenario 1 planner summarised "29 条分配" instead of 40 seated. Fixed in 1.0.2 because member receipts now state the real counts.
- Scenario 4 (duplicate ID): **failed.** The leader never called `build_team`, so it never received the workflow. After the preflight rejection it de-duplicated the guest list into a new `input_fixed` folder and re-ran preflight on it. It then hand-wrote `intake.json`, `plan.json` and `verification.json`, which `seating_publish` correctly refused three times. Finally it hand-wrote Markdown deliverables (`座位表.md`, `每桌餐食统计.md`, `座位卡.md`, `核验报告.md`) and called them deliverable. Its hand-made plan also split party P06 (G009 at T03 apart from G010/G011). Fixed in 1.0.2 by the tool-level rules and guidance, the rejection record that locks the output directory, and the Skill and workflow bans.

## WorkSwarm desktop evidence and user confirmation (1.0.2)

The installed team matched all 21 files in the tested 1.0.2 native ZIP byte for byte. The user ran the four scenarios on 2026-12-07 (Asia/Singapore), each in its own session, with model `nvidia/nemotron-3.5-super-vl:free`. The four original WorkSwarm Share PNGs, in `evidence/1.0.2/`, were matched to their desktop sessions and traces. The scenario inputs were unchanged from the test kit, and no session called `bash`, `powershell` or `write_file`. In scenarios 1–3, `座位表.csv`, `每桌餐食统计.csv`, `座位卡清单.csv`, `plan.json` and `verification.json` are byte-identical to the offline replay of the same inputs.

- Scenario 1 (`jiuwenswarm-share-20261207-113615.png`): the Leader called `build_team`, then preflight. Each member task began with the three receipt lines; intake, planner and verifier each completed before the next task was created, and the Leader published. 40 of 40 attending guests were seated with 0 hard-rule violations and no empty-seat warning. The Chinese reply listed the two `待定` guests, the duplicate-name 林静 pair and the group splits, and the planner reported the real count of 40.
- Scenario 2 (`jiuwenswarm-share-20261207-113618.png`): the same sequence ended on its own after about 2.5 minutes. 37 were seated, and G009–G011 were left unseated with the conflict explained. The Leader asked the user to decide and did not change the inputs.
- Scenario 3 (`jiuwenswarm-share-20261207-113621.png`): review mode listed exactly the six seeded violations, and independent verification agreed. G041 was reported as unseated; the user's chart was not changed.
- Scenario 4 (`jiuwenswarm-share-20261207-113629.png`): after `build_team`, a single preflight rejected `guests.csv:39` (`duplicate_guest_id`, G032 duplicates line 33). The Chinese reply quoted the reason, stated that no member task or seating file was produced, and asked the user to fix the list and use a new empty output directory. The output directory holds only the tool's `preflight_rejected.json`; there was no retry, data edit or extra folder.
- Non-blocking host behaviour observed: one member tried to complete its task before claiming it (WorkSwarm refused, and it claimed first); members sometimes also messaged the user directly; one Leader sent redundant reminder messages.

User test confirmation: In the current conversation, Nguyen Trung Dung replied “confirm” when asked to confirm that testing of version 1.0.2 (all four scenarios) was complete with no blocking issues. Recorded 2026-12-07 11:38 UTC+08:00. Task `AH-20261207-event-seating-plan-team`; tested native ZIP SHA-256 `3a9b5fe7a79d297045a96cbbf024f2cc7f33df6d49ec98d04774e5f648acbb05`; corresponding wrapper SHA-256 `c555fc26e0ab75f69f20dccb1b8d9f045c9949c035290bee1b156fc31c7b5839`. Known blocking test issues: none. All four original screenshots were received; no further screenshots or reruns are needed for this package.
