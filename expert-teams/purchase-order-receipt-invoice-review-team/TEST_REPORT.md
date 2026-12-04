# Test report — 采购三单核对专家团 1.0.0

Build date: 2026-12-01 (Asia/Singapore). Task `AH-20261130-purchase-order-receipt-invoice-review-team`; owner Nguyen Trung Dung. Desktop testing of the exact 1.0.0 package was confirmed complete on 2026-12-04. This confirmation is not Project Lead acceptance.

## Functional and security verification

The source payload passed all 35 tests with OpenJiuwen SDK 0.1.20 and the pinned public WorkSwarm group loader at `D:/jiuwen_repos/jiuwenswarm/jiuwenswarm/agents/swarm/agent_group.py` (reviewed repository ref `0d04699caaf62f72ec47bc70a0f5737dc9a3aeab`). The same 35 tests passed with `THREE_WAY_PAYLOAD` pointing to the exact extracted native ZIP. Tests verified:

- all four roles and five role-scoped tools load with the expected scopes; stages run in-process with subprocess and shell calls disabled;
- preflight writes a canonical `preflight.json` binding the resolved local Windows directories and exact four-file hashes; direct intake, changed inputs, changed directories and missing prior handoffs fail closed;
- input bytes are opened once per stage and the same snapshot is parsed and hashed; source changes after preflight are rejected;
- split receipts and split invoices aggregate under exact `(po_number, po_line_number)` pairs; the exception CSV preserves those two identifiers in separate columns;
- independent verification uses a separate scan-based implementation rather than calling the matcher; canonical but altered matching evidence is rejected;
- exact Decimal quantity/price tolerances, 500-row and 10^12 bounds, strict `YYYY-MM-DD`, uppercase currency codes, duplicate JSON keys, malformed/control-character data and formula-like spreadsheet values are handled as specified;
- price is not compared across different currencies; currency conflicts remain visible without an unsupported FX conclusion;
- canonical handoff bytes and duplicate-key rejection protect raw evidence; reformatted or changed handoffs fail; final audit hashes come from the exact verified byte snapshots even if a handoff path changes during publication;
- JSON handoffs are atomically installed, and the three final deliverables are staged and rollback-protected; injected write failures leave no authoritative-looking partial bundle;
- missing input, duplicate invoice identity, verifier disagreement, non-Windows hosts, relative/extra arguments, overlapping directories, mapped network drives and resolved non-local paths fail without unsafe continuation.

The positive synthetic case produced the expected results: `PO-100/1` matched after receipts 6+4; `PO-100/2` reported short receipt, invoice quantity above receipt and invoice price over tolerance; `PO-200/1` reported missing receipt and invoice. The report counted 2 purchase orders, 3 PO lines, 3 receipt lines, 2 invoice lines and 2 exceptional PO lines. The duplicate fixture rejected `INV-1/1` at `supplier_invoices.csv:3` without output.

Independent pre-commit review initially identified sequencing, independent-verification, atomic-write, source-snapshot, publish-audit TOCTOU, cross-currency, identifier, checkout-EOL and clean-test defects. Each blocking finding was corrected before this build. A synthetic Windows checkout with `core.autocrlf=true` passed the clean source suite, and all 22 checked-out payload files matched the working source byte-for-byte. Asset-local `.gitattributes` fixes payload LF bytes; `.gitignore` excludes runtime logs and `.local` test state.

## Package and loader verification

Official Agentic Hub CLI 0.0.1 (reference `c8ee4ef44be0453470114aa5a19f4e1017462907`) validated the clean staging directory and packed the wrapper. The package builder compared all 22 native payload files against source and wrapper bytes and checked paths, symlinks, archive sizes/ratios, declared roles, tools and Skills.

The exact extracted native payload passed:

- public WorkSwarm group loader and role/tool resolution;
- pinned Agent Core `load_agent_group_package_bundle` at `5a35c39f0163a4e6190800df53ad7e24848756eb` with roles `leader`, `intake`, `matcher`, `verifier`;
- the installed WorkSwarm creator `register_group.py --validate-only`, run with a compatible OpenJiuwen SDK/public WorkSwarm loader environment: `RESULT: PASS (4 agents)`.

The creator validation does not replace importing and running the package in the installed WorkSwarm desktop UI. Repository dynamic-JavaScript preflight passed for source, exact native ZIP and exact wrapper ZIP: zero JavaScript files and zero known dynamic-execution signatures.

- Native WorkSwarm ZIP: `test-packages/purchase-order-receipt-invoice-review-team-1.0.0-native.zip`
  - SHA-256: `0930f454709b850400da76d3d09b087a789a84f31f566f320779d5525b668bc3`
- Agentic Hub wrapper ZIP: `release/1.0.0/purchase-order-receipt-invoice-review-team-1.0.0-agent-group.zip`
  - SHA-256: `414686b7b8c0bf7b7f4b2f7bc5bbe4ec591a2b10747556dea664c368c9642705`

The native ZIP is the WorkSwarm tester package. The wrapper ZIP is not the desktop-import package.

## WorkSwarm desktop evidence and user confirmation

The installed team matched all 22 files in the tested native ZIP byte for byte. The two original WorkSwarm Share PNGs were matched to their respective desktop sessions and the fixtures in `MANUAL_TESTING.md`.

- Case 1 (`jiuwenswarm-share-20261204-141341.png`): the Leader ran preflight; intake, matching and independent verification each completed before the next task was created. The Leader published after verification. There was no terminal call. The Chinese results identified the two exceptional PO lines; all seven expected files were present, and the input, handoff and output hashes in the audit record matched the actual files.
- Case 2 (`jiuwenswarm-share-20261204-141345.png`): a single Leader preflight rejected the duplicate invoice identity at `supplier_invoices.csv:3` with `duplicate_invoice_line`. The Chinese reply identified the duplicate; there was no retry, member task, terminal call or output file.

User test confirmation: In the current conversation, Nguyen Trung Dung replied “confirm” when asked whether testing of version 1.0.0 was complete with no blocking issues. Recorded 2026-12-04 14:17 UTC+08:00. Task `AH-20261130-purchase-order-receipt-invoice-review-team`; tested native ZIP SHA-256 `0930f454709b850400da76d3d09b087a789a84f31f566f320779d5525b668bc3`; corresponding wrapper SHA-256 `414686b7b8c0bf7b7f4b2f7bc5bbe4ec591a2b10747556dea664c368c9642705`. Known blocking test issues: none. Both original screenshots were received; no further screenshots or reruns are needed for this package.
