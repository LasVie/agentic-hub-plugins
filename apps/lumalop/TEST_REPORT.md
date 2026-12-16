# 绒光修图 · LumaLop v1.0.0 — functional verification

Cai Zhenze · Task `AH-20261211-lumalop` · App `lumalop` · Simplified Chinese · 2026-12-16

The [current ZIP](release/1.0.0/lumalop-1.0.0.zip) is 5,196,784 bytes. Its SHA-256 is `9e1a6a82f27b70b4cbcaba48398c73ecf7e2cd2312e2db889ff3eb5134ec4531`. The [receipt](release/1.0.0/artifact.json) records all 55 native files and their SHA-256 hashes.

**Manual testing.** On 2026-12-16 Cai Zhenze confirmed that the corrected v1.0.0 ZIP identified above passed manual testing in WorkSwarm with no remaining blockers. Two original WorkSwarm screenshots are suitable for review. They show the opening animation and the bundled flower example with reference controls, a proposed adjustment and the preview. See the [manual checks](MANUAL_TESTING.md) and [WorkSwarm installation record](NATIVE_VERIFICATION.md). Private photographs, derivatives, projects, recordings and local identifiers stay outside delivery.

The earlier confirmation and screenshot waiver applied to ZIP `4fb71f1fa8318d7517afe213e18b75c765f633df47f8b190c929104e54c012a4`. The corrected ZIP has its own confirmation and original evidence.

## Current ZIP checks on 2026-12-16

The development environment used macOS 26.5.1, Apple M4 Pro, 48 GB unified memory and WorkSwarm 0.2.10. See [installation and tests](DEVELOPMENT.md) and [source review](SOURCE_REVIEW.md). The [packaging helper](tools/package.py) uses official CLI 0.0.1 at [SkillHub revision a74bed0](https://github.com/openJiuwen-ai/skillhub/blob/a74bed0b35f9e00fa7f87737702b122b36b17dd5/cli/openjiuwen_agentichub/pyproject.toml). It runs `python -m openjiuwen_agentichub.main validate <stage>` followed by `python -m openjiuwen_agentichub.main pack <stage> --output <destination>`.

- All 57 members passed the ZIP integrity test. Both outer files and 50 native files were unchanged in place. The two Apache-2.0 texts relocated unchanged to `licenses/magenta/LICENSE` and `licenses/websocket-client/LICENSE` in the native directory. Only the Chinese README, third-party notices and generation guide changed contents. All seven relative links in these documents resolved in the extraction.
- All 55 extracted files matched both the receipt and editable source. Dynamic JavaScript preflight scanned 14 files on each of the native directory and ZIP and found zero known signatures.
- All 8 generator contract tests and 10 role contract tests passed against the extraction. They cover invalid inputs, busy or unavailable generation, cancellation, protected settings and review region validation.
- The extracted editor passed the Apple Vision, WebGL2 and CPU checks in `tests/engine-check.py`. Neither rendering path changed sampled pixels in the protected area or outside the local retouch area. On 158 lip samples, the option to keep texture lowered mean absolute luminance error from 29.57 to 0.44 levels on the test image.
- Private-output checks rejected repository paths including a symlink alias, created a separate owner-only directory, and refused to overwrite prior output.
- The [desktop verification record](NATIVE_VERIFICATION.md) covers the current installed package, stop and relaunch, all 27 served assets, local access failures, reference controls and two separate decisions from the live project role.

## Verified workflows carried forward

The following checks were run on the previously confirmed ZIP. Its registered WorkSwarm service matched all 55 installed files and the 27 static resources tested. The editor, backend, models, examples, icons and wrapper in the current ZIP match that build byte for byte.

| Surface | Observations |
| --- | --- |
| Registered WorkSwarm service, 2026-12-11 | The project-bound `portrait_companion` role returned two distinct decisions after a face-fill adjustment to 100. It proposed 50 and selected the cheeks for review. Their sampled luminance moved from 196.2 to 201.4. The proposal remained optional. Dismissal preserved 100. A separate request adjusted only under-eye fill by +18. Three Chinese instructions verified that preserving warm cheeks, hair or room lighting did not trigger global warming. |
| Unified editor, 2026-12-11 | An isolated Chromium client of that service exercised the photo toolbar, inline reference roles, reordering, replacement, removal, weights, previews, optional enlargement and all five editing categories at 390, 960 and 1440 CSS pixels. With both proof panes open at 1280 × 760 the feed retained 76.7 CSS pixels. The composer stayed accessible. Registered-service checks establish interaction with the real project role. The native window is a separate surface. |
| Extracted editor, 2026-12-16 | All 22 checks in `tests/engine-workspace.mjs` passed in isolated Chrome, using the shipped server, Apple Vision and local image generation. They included twelve photographic fixtures, six looks, multiple faces, reference swaps, crop and zoom, comparison, brush protection, versions, interrupted saves, invalid inputs, reduced motion and keyboard navigation. The unavailable assistant returned HTTP 503 and retry left the edit intact. |
| File fidelity and timing, 2026-12-16 | The oriented JPEG and full-size PNG checks had zero maximum channel error. The test GPS metadata was absent from JPEG output. Display P3 conversion matched the expected sRGB sample. The 1600-pixel preview measured 18 ms at p95. A 4000 × 3000 render and JPEG encode took 6.869 s cold and 1.086–1.130 s warm on this machine. |
| Local generators, 2026-12-16 | Three bundled photos each produced three distinct Magenta outputs. Exchanging 90/10 and 10/90 reference weights changed the portrait by a mean 18.715 levels per RGB channel out of 255. Reopening a generated sibling before fresh Vision analysis preserved all 9,115 sampled face pixels. Importing another photo during generation attached no stale layer. |
| Local FLUX.2 Klein 4B Q4, 2026-12-16 | The two-reference flower portrait run recorded three denoising steps. On the 512-pixel comparison, 58,174 fully masked subject pixels and 1,018 painted pixels stayed identical to source. All 109,578 distant pixels changed and matched the generated layer. At the hand edge 45 of 984 samples changed, with a maximum channel difference of 13. Check boundaries at full size and refine the mask where necessary. |

## Reused checks and interpretation

Seven portraits with separate references were reviewed privately on the editing build that preceded the final conversation-height correction. A file comparison found only `tone-proof.css` changed among 57 members. A replay on the manually confirmed ZIP produced four byte-identical PNGs for one case. An older editable project and a current project with the seven new portrait controls each reproduced their original full-resolution PNG after reopening.

The assistant selects among rendered alternatives and measured regions. Texture and lighting indicators help compare edits. They do not establish aesthetic preference or identify every artifact. Whole-person protection depends on the Vision mask. Strong background transformations can leave the previous color on fine edges. The generated layer has a maximum long edge of 512 pixels even when the final image retains the full original dimensions.

The [fixture credits](tests/fixtures/SOURCES.md) cover developer test inputs. The ZIP contains only the [credited demonstration photographs and runtime materials](lumalop/THIRD_PARTY_NOTICES.md). Test outputs and host-specific receipts are retained locally.
