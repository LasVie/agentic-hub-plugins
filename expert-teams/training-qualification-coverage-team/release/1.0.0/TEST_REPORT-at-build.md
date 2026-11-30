# Training Qualification Coverage Review Team — test report

Task `AH-20261127-training-qualification-coverage-team`; candidate Not Applicable; asset `repo:agent-group:training-qualification-coverage-team`. Display name: 岗位培训资质核验专家团 1.0.0. Checks below were run on Windows on 2026-11-27.

## Verified local results

- The first end-to-end test failed on the unchanged worktree (missing runtime script) before implementation. After implementation and guard coverage, `python -B -m unittest discover -s expert-teams/training-qualification-coverage-team/tests -v` passed all 11 tests from source and from the exact extracted native ZIP (`TRAINING_PAYLOAD` set to that extraction).
- Checks included inclusive end/start dates, overlapping renewals counted once, every unsupported-record category, empty shifts, a BOM/header-only roster, duplicate and unknown assignments, reversed and invalid dates, missing stage handoff, changed inputs, incorrect coverage, changed verification and preservation of existing output. Chinese CLI help and a Chinese error were observed.
- The prepared positive case ran `validate`, `qualify`, `coverage`, `verify`, and `publish` in scratch: two of three shifts had shortages, and the three handoffs plus `核验报告.md` were produced. The prepared bad roster failed validation with exit code 2 and `roster.csv 第 8 行：同一班次的人员编号重复。`; the output remained empty. Both actual user-test output directories were left empty.
- Official Agentic Hub CLI 0.0.1 at commit `c8ee4ef44be0453470114aa5a19f4e1017462907`: `validate <stage>` and `pack <stage> --output <dir>` passed. `build_packages.py --verify` checks both exact archives against every native source byte, name, entry type and layout. Payload includes only group/member manifests, original Chinese instructions and Skill, synthetic CSVs, and the standard-library Python script. No third-party runtime materials or reusable license notices are present or required.
- Repository `tools/asset_release.py preflight` passed for the native directory and each ZIP, with zero JavaScript files. The public `register_group.py` content validator from the documented WorkSwarm commit `9843516a165bd9a6ad9c37f394fac90be128e551` passed on the extracted native ZIP. This last check does not exercise the loader or app.
- Native ZIP SHA-256: `07e87c744c052ef29f5c934d913de6d231c95bdc637a0cea453a8408cfe22da2`. Hub wrapper ZIP SHA-256: `48dda21a36c47bbd5882c79aeb8fe3fe351cf79f727d048f85cfca011482d2af`.

## WorkSwarm integration pending

The standalone PyPI `openjiuwen` 0.1.20 SDK installed successfully, but its distribution does not include `openjiuwen.agent_teams.experts` and the documented loader import failed. The installed WorkSwarm creator uses `jiuwenswarm.agents.swarm.agent_group` instead, in the bundled backend. No SDK or WorkSwarm loader pass is claimed.

Test the exact native ZIP in the installed WorkSwarm using both synthetic cases in `MANUAL_TESTING.md`. WorkSwarm import, successful member handoffs/sequencing, stop after invalid input, and localized UI/replies have not been demonstrated for this package. The CLI failure case tests only local execution, not host task handling or post-dispatch cancellation. No human test confirmation or screenshots exist yet. Keep the work local in Integration Testing; no delivery PR or Hub operation is authorized.
