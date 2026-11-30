# WorkSwarm user test completion

## Current confirmation — v1.0.5

- Task: `AH-20261127-training-qualification-coverage-team`; Candidate: Not Applicable (independent development).
- Asset: 岗位培训资质核验专家团 (Training Qualification Coverage Review Team), `repo:agent-group:training-qualification-coverage-team`, v1.0.5.
- Confirmation: Nguyen Trung Dung responded “confirm” to the explicit question “Can you confirm that WorkSwarm testing of v1.0.5 is complete and there are no remaining blockers?” in the current conversation. Recorded on 2026-11-30 at 10:05 (Asia/Singapore).
- Known blocking issues: none for the two agreed v1.0.5 WorkSwarm cases.
- Native test ZIP SHA-256: `dcd54690a198dd310ba7174806171666284bc6e17dd693e08e4c39612d90e6ff`.
- Official Hub wrapper ZIP SHA-256: `f36fdb15165bc5b97dd14088954575a9d6adb58be0068ca6da4acb28f779dbed`. Its inner payload matches the tested native ZIP byte for byte; the wrapper itself was not imported into WorkSwarm.
- Evidence: `evidence/1.0.5/index.json` indexes both original WorkSwarm Share exports. Scoped WorkSwarm runtime events verify the positive task sequence, five native stage calls, zero shell use, and the negative case's single preflight with zero task events. All 21 installed files match the exact v1.0.5 native ZIP byte for byte.
- Confirmation report: `RPT-20261130-training-qualification-coverage-team-v105-confirmation`. This is user test completion, not Project Lead acceptance or Agentic Hub publication.

## Historical confirmation — v1.0.2

- Task: `AH-20261127-training-qualification-coverage-team`; Candidate: Not Applicable (independent development).
- Asset: 岗位培训资质核验专家团 (Training Qualification Coverage Review Team), `repo:agent-group:training-qualification-coverage-team`, v1.0.2.
- Confirmation: Nguyen Trung Dung responded “confirm” to the explicit question “Can you confirm that WorkSwarm testing of v1.0.2 is complete and there are no remaining blockers?” in the current conversation. Recorded on 2026-11-27 at 16:27 (Asia/Singapore).
- Known blocking issues: none for the two agreed v1.0.2 WorkSwarm cases. The initial negative run did not locate the installed validator; the fresh repeat on the unchanged package exercised the real negative path and passed.
- Native test ZIP SHA-256: `b4ecdda3f6f20866346bb893d7c597644f6852b28cda34cd40fcf0178da9db74`.
- Official Hub wrapper ZIP SHA-256: `6135bca3f004f35aff1d0feac6b407f7899166d2d41dcfd935c5e21b5b5af275`. Its inner payload matches the tested native ZIP byte for byte; the wrapper itself was not imported into WorkSwarm.
- Evidence: `evidence/1.0.2/index.json` indexes both original WorkSwarm screenshots; `TEST_REPORT.md` records actual sequencing, results and limitations.
- Confirmation report: `RPT-20261127-training-qualification-coverage-team-confirmation`. This historical confirmation was superseded by payload changes and does not apply to v1.0.5.
