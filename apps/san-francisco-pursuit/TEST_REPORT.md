# 旧金山追缉 · San Francisco Pursuit v1.0.0

Cai Zhenze · `AH-20261210-rustbay-pursuit` · renaming and release audit, 2026-12-16 (Singapore). **Manual WorkSwarm desktop testing passed.**

[Wrapped ZIP](release/1.0.0/san-francisco-pursuit-1.0.0.zip) · 258,683 bytes · SHA-256 `53b5aa51c62189795b9cbbbe661e1d2cce819cf40f86cf8ef818164240baa7ad`

The approved visual direction is an original, game-scale San Francisco in top-down pixel art. The earlier geographic survey and isometric build are historical references. This revision changes the package identity and adds checkpoint and opening-preference safeguards. It retains the existing city, simulation, cast and score.

## Exact archive checks

| Area | Verified result |
| --- | --- |
| Packaging | OpenJiuwen Agentic Hub CLI 0.0.1 validated and packed a clean staging directory. The archive passed CRC, path, size, unique-name, relative import, UTF-8 and byte checks against all 34 native files plus plugin.yaml and the wrapper PNG. The 256 × 256 icon matches the in-game icon and registered icon. |
| Upload checks | The pinned SkillHub App validator accepted the release directory. Both the directory and archive JavaScript scans passed. The repository structural checker reported 81 source assets and 131 release ZIPs. These pre-submission checks cover the tested archive. Hub publication and GitHub CI are tracked separately. |
| Identity and localization | Both directory names use `san-francisco-pursuit`. The name, description, version and icon match the registered App. The wrapper requires a project and declares only AI. Checked the Chinese instructions, prompts, menu, map, action list and welcome broadcast. The old opening preference is a read-only migration source. |
| Extracted functionality | 75 Node tests passed on Node 24 and 18 Python tests passed on Python 3.13. Tests ran against the extracted native tree. Local HTTP tests covered the save, lifecycle and speech routes. Simulated Gateway frames covered consent, model selection, mismatched replies, expiry and retry. Live results are listed separately below. |
| World and play | Automated coverage includes street and bridge clearance, neighborhood activity, 26 operable vehicle classes, flight, armored vehicles, ground handling, skid marks, mission rewards, combat, unlimited reserve, breakable collisions and repair, powered gear, walker controls, encounters, NPC engagement and pursuit. All incoming star levels reached six on entry to the restricted area. |
| Presentation and audio | The opening tests cover the 3.25-second flyover, skip, reduced motion and prior preference. Mixer and voice tests cover priority, stereo distance, cancellation, freshness, stable profiles, contextual pacing and neural fallback. These checks cannot establish subjective voice quality. |

## Installed WorkSwarm 0.2.10 on Apple Silicon

- Verified one local card and its original Code project. Backed up the local installation, compared the old receipt, updated seven changed native files at the registered path and checked all 34 files against the new receipt. No duplicate card, project change or host patch was needed. The host launched the App with Python 3.11.18.
- Tested the launcher through Apps → My Apps. Both initial launch and relaunch served the 28 browser files with the correct hashes and module content types. Stopping only this game released the original port. The checkpoint remained byte-identical after the update, browser checks and restart. The old and new simulations restored the same progression from a copy. An invalid or newer save cannot be silently replaced.
- Used the running App's own endpoints with scenes created in memory by the extracted game, with the previously approved local model enforced by WorkSwarm session selection. Seven distinct matching Gateway turns passed validation and were applied through the game. The welcome director reported on the district. A free-text civilian, a guard and a shopkeeper marked locations. A police officer paused, a contact marked a challenge and dispatch changed the search area. AI off returned a local result without a speech ticket. No gameplay state from these scenes was written to the player save.
- All seven accepted turns produced non-silent 24 kHz neural WAVs. The local test model took 270–673 ms per reply and the speech requests took 1.174–6.206 s. A clean Python 3.12.14 virtual environment with freshly installed Sherpa ONNX and core 2.0.4 wheels generated 77,791 non-silent samples in 2.388 seconds using the separately installed Kokoro v1.1-zh INT8 model. A fresh stream of the 147,052,523-byte publisher archive matched the documented SHA-256. The installed weights, presets, token list, two lexicons, three pronunciation rule files and license each matched their corresponding archive member. This reused the installed model directory. The optional engine and model remain external. See [source review](SOURCE_REVIEW.md).
- A separate browser connected to the installed App's loopback server rendered the opening and restored the saved armor and health. Movement changed the nearby interaction prompt. M, Esc and J opened or closed the intended overlays. The opted-in welcome displayed “WorkSwarm · 本机神经语音”. System audio capture during browser play was non-silent. Local mode on relaunch restored the same gear with no browser console warnings or errors during the startup and map check.
- **Earlier automation limitation.** My Apps showed Running and the correct game title but the captured embedded pane was blank, including after Open / restore, expansion and an App-only restart. The native automation window subsequently became unavailable. Other Apps were left running. Browser play and system audio do not prove embedded keyboard delivery, speaker output or human voice quality.

## Manual desktop acceptance

On 2026-12-16, Cai Zhenze explicitly confirmed in the delivery conversation that the renamed Chinese v1.0.0 above passed manual testing in the actual WorkSwarm desktop App. No blocking issues remain. The confirmation identifies the build. All 11 original PNGs (3456 × 2234) show the renamed WorkSwarm window.

- Screens 1–3 show the welcome broadcast, pursuit and dispatch updates.
- Screens 4–5 show a café conversation, the WorkSwarm voice indicator and a new map marker.
- Screens 6–8 show both shop tabs and the city map.
- Screens 9–11 show vehicle play in the restricted district during a six-star pursuit.

These captures establish that the desktop game rendered during manual testing. They do not measure speaker output or voice quality. The originals are reserved for the PR evidence and are excluded from the ZIP.

## Evidence boundary

The prior local voice edition measured a 16.7 ms p95 frame interval over the last 600 samples of an isolated 44.534-second replay. The voice and audio modules are unchanged. Previous tests also observed occasional echoed wording and rejected repetitive idle broadcasts on the small local model. That replay, historical screenshots and voice comparisons remain private. They do not certify desktop acceptance for the renamed archive.

[Retest instructions](MANUAL_TESTING.md) · [Build procedure](DEVELOPMENT.md) · [Archive receipt](release/1.0.0/artifact.json). The prior ZIP, private installation, datasets, saved state, developer environments and recordings are excluded.
