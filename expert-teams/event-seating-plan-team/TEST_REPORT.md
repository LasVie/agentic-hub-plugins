# Test report — 宴席座位编排复核专家团 1.0.0

Build date: 2026-12-07 (Asia/Singapore). Task `AH-20261207-event-seating-plan-team`; owner Nguyen Trung Dung. Status: built and self-tested; awaiting WorkSwarm desktop testing and explicit user confirmation of this exact package.

## Functional and security verification

The source payload passed all 38 tests with system Python 3.11 (the SDK loader test skipped there). With OpenJiuwen SDK 0.1.20 and the pinned public WorkSwarm group loader at `D:/jiuwen_repos/jiuwenswarm/jiuwenswarm/agents/swarm/agent_group.py` (repository ref `0d04699caaf62f72ec47bc70a0f5737dc9a3aeab`), the same 38 tests passed with `SEATING_PAYLOAD` pointing to the exact extracted native ZIP, with no test skipped. Tests verified:

- all four roles and five role-scoped tools load through their own member wrappers and through the WorkSwarm loader with the expected scopes; the five stages run in-process with subprocess and shell calls disabled;
- preflight writes a canonical `preflight.json` binding the resolved local Windows directories, the input hashes and the mode (`plan` or `review`); out-of-order stages, changed inputs, existing handoffs and non-empty output directories fail closed;
- the example wedding (43 guests, 40 attending, 5 tables) seats every attending guest with zero hard-rule violations: the head table holds exactly the 8 head-table guests, accessible-seat guests sit at accessible tables, the child sits with the guardian, the keep-together trio shares a table, both keep-apart pairs are separated, `待定` and `不出席` guests are not seated, and regular tables differ by at most 2 guests;
- planning is deterministic (identical plan and seating chart bytes on repeated runs); a 120-guest, 12-table banquet with plus-ones, accessibility needs, keep-together and keep-apart rules is fully seated well within the 30-second test limit;
- contradictory rules (a keep-apart pair inside one party), an absent guardian and a missing head table leave the affected unit unseated with a Chinese reason; a capacity shortage reports the nearest table and concrete blockers;
- review mode lists exactly the six seeded violations in the review fixture (unseated guest, keep-apart breach, split party, inaccessible table, child away from guardian, declined guest occupying a seat), and also reports overfull and head-table misuse and an empty chart;
- the verifier is a separate scan-based implementation: it rebuilds seating units by breadth-first search, recomputes every violation, confirms that each unplaced unit truly has no eligible table and that every claimed unit conflict is real, and computes per-table seat and meal counts. Altered assignments, hidden violations, a seatable guest left out, a false conflict claim, merged units and reformatted handoffs are all rejected;
- input validation names the file and line for duplicate guest/table IDs, wrong headers, invalid IDs, choices and capacities, unknown guardians, unknown or duplicate chart entries, rule-file errors (duplicate JSON keys, missing keys, unknown guests, wrong pair sizes, wrong types, duplicate meals), blank, multi-line, overlong or extra fields, invalid encoding, missing files and row limits; a UTF-8 byte-order mark is accepted;
- deliverables are Simplified Chinese; formula-like spreadsheet text is neutralised; the audit record's input, handoff and output hashes match the actual files; existing deliverables block publication and a failed publish leaves no partial bundle;
- relative, extra, traversal and UNC arguments, overlapping directories, non-local drives and non-Windows hosts are refused without writing files.

## Package and loader verification

Official Agentic Hub CLI 0.0.1 (reference `c8ee4ef44be0453470114aa5a19f4e1017462907`, installed from the pinned `cli/openjiuwen_agentichub` source) validated the clean staging directory and packed the wrapper. The package builder compared all 21 native payload files against the source and the wrapper bytes and checked paths, symlinks, archive sizes and ratios, declared roles, tools and the Skill.

The exact extracted native payload passed:

- the public WorkSwarm group loader and role/tool resolution (`NativeLoaderTests`), including a full five-stage run through the loaded tools;
- the installed WorkSwarm creator `register_group.py --validate-only`, run with OpenJiuwen SDK 0.1.20 and the public WorkSwarm source above: `RESULT: PASS (4 agents)`.

The creator validation does not replace importing and running the package in the installed WorkSwarm desktop UI. Repository dynamic-JavaScript preflight passed for the source payload, the exact native ZIP and the exact wrapper ZIP: zero JavaScript files and zero known dynamic-execution signatures.

- Native WorkSwarm ZIP: `test-packages/event-seating-plan-team-1.0.0-native.zip`
  - SHA-256: `28f77854271d303c198252303a574270ced7ff7d115423af5af9881a9d560783`
- Agentic Hub wrapper ZIP: `release/1.0.0/event-seating-plan-team-1.0.0-agent-group.zip`
  - SHA-256: `c45f9b208cacbeb2f11ed4759d8017417d523da1794abc75e48b1537c3d2ae7a`

The native ZIP is the WorkSwarm tester package. The wrapper ZIP is not the desktop-import package.

## WorkSwarm desktop evidence and user confirmation

Pending. The three scenarios in `MANUAL_TESTING.md` must be run in the installed WorkSwarm desktop app with this exact native ZIP, and the original screenshots collected, before the user's explicit test-completion confirmation can be recorded here.
