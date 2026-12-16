# AI Gaussian Splatting Studio v1.0.0 verification

- **App** AI 高斯重建工作室 / AI Gaussian Splatting Studio · `gaussian-splatting-studio`
- **Tested ZIP SHA-256** `fdf5afcdbb3f087e4f77b9e43450ba8d945e87c6371a4085653d0d3c5acb31a0`
- **Environment** WorkSwarm 0.2.10 on an Apple Silicon Mac with macOS 26.5.1.
- **User test** Cai Zhenze confirmed on December 16, 2026 (Asia/Singapore) that this exact version passed in the installed native WorkSwarm window, including the full-window opening. The confirmation in the delivery conversation covered task `AH-20261210-gaussian-splatting-studio`. No blocking issues were reported.

## Original desktop evidence

The user supplied 11 original PNG screenshots. They capture the native full-window opening, the reconstructed scene, spatial annotations and source-photo matches, sparse points, Gaussian point positions, and two checkpoints at the same camera pose. The reconstructed scene shows 21 of 25 aligned cameras, 0.324 px reprojection error, 15,000 optimization steps and 79,142 Gaussians. Several captures show the local assistant's unavailable state while saved commentary and evidence remain visible. Live-role results are documented below.

The reconstruction uses the [Buddha Dataset v1.0](https://zenodo.org/records/1203283) by Simone Gasparini, Fabien Castan and Yann Lanthony under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The test renamed the inputs, applied blur and JPEG encoding to one exercise image, and produced a derived 3D reconstruction and resized thumbnails. The dataset and screenshots are outside the ZIP.

## Exact package checks

- The official Agentic Hub App CLI, pinned upload validator, repository release checker, and archive integrity checks passed. All 59 inner files match the reviewed source byte for byte. App metadata identifies version `1.0.0` and publisher Cai Zhenze. The only PNGs in the archive are the App and listing icons.
- All 98 Python and 45 JavaScript checks passed. The package preflight scanned 21 JavaScript files and found zero known dynamic-code signatures. The repository package-contract check also passed locally.
- A new, isolated runtime installed the authenticated official PyCOLMAP 4.2.1, Brush CLI 0.3.0, NumPy 2.5.5, and Pillow 13.0.0 artifacts. The installer verified their byte counts and SHA-256 values, validated the Brush code signature, and installed the wheels with package-index access disabled. The new environment imported the pinned packages successfully. PlayCanvas 2.24.4 and its MIT notices are included. For runtime constraints and optional local model setup, see the [installation guide](gaussian-splatting-studio/README.md) and [source review](SOURCE_REVIEW.md).
- Native WorkSwarm launched the exact installed App from **Apps → My Apps**. The native host exposed both split and expanded panel controls and kept the App running. Its registered runtime served the matching App entry and restored the completed result, 33 snapshots and the local assistant history. The pre-launch comparison verified all 421 protected project files, all 78 exported PLY hashes and the 31-row archive. The user confirmed the native full-window presentation and supplied original screenshots showing the App canvas. Previously recorded App Role Sessions cover live model behavior.

## Functional evidence retained from previous v1.0.0 builds

The immediately previous test ZIP was `caa4a740e91083e86409288143b2fcaefac6015be1e8534a4b09fd4fdec648dd`. The current ZIP changes the runtime installer display name and two installation guides. The WorkSwarm entry point, viewer, model integration, and reconstruction classes are byte-identical to that ZIP.

- PyCOLMAP solved 67 of 67 licensed Buddha images without supplied poses. Brush published real finite intermediate Gaussians and exports. A separate licensed 30-photo bridge scene exercised viewport rotation, source matching and spatial inspection. Live checks observed CPU, unified-memory and render traces while saved reconstruction statistics stayed fixed. GPU utilization was unavailable on the tested runtime.
- Active Brush training was observed to reach 1,200 steps and 15,900 Gaussians, with automatic WorkSwarm Harnessless commentary. Separate native-role tests exercised progress commentary, evidence-linked object questions and missing-view diagnosis with an explicitly configured local model. The local assistant selected supported observations using the App Role Sessions API. Saved questions, replies and links reloaded in chronological order.
- Short horizontal and vertical drags, standard views, saved orientation, recorded sparse points and camera coverage, real Gaussian checkpoint replay, checkpoint comparison, cancellation and PLY export passed previous tests. Ambiguous frontal directions prompt for manual confirmation. Resuming a saved alignment starts a fresh optimizer.
- The immediately previous ZIP covered the complete App content at 1200 × 750, 1728 × 1050 and 390 × 750 in the registered WorkSwarm instance through its local browser preview. The opening returned to the saved scene in 5.21 seconds. Skip, Escape, replay, reduced-motion entry and replay focus passed. The preview evidence established App content geometry. The native desktop presentation is checked separately.

Photographic inputs, reconstructed models, screenshots, recordings, and native test outputs are retained in local verification records. The distribution includes original visual assets, licensed rendering code and notices, source and documentation, and the canonical App ZIP. No model weights, photographic datasets or local test project content are needed to install it.
