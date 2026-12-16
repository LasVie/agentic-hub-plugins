# Maintaining LumaLop 1.0.0

## From input to export

Open a portrait in the WorkSwarm project, add one to four references and assign their lighting, color, skin or makeup contribution. The import is retained in a document-local asset library. The browser collects luminance, color, clipping and local texture measurements. The local Mac service returns Apple Vision landmarks and a person matte. The assistant builds permissible operations and supplies their supporting measurements to a project-bound WorkSwarm App role. The response selects an operation, which is validated, correlated to the current edit revision and rendered on the image. The user can adjust, accept, ignore or undo it. Export rerenders the chosen state from the initial resolution, shows its encoded preview and requests a local download.

Initial native registration and a local role-selected exposure edit preceded completion of the editor. Early testing also exposed enough disk space for one quantized diffusion stack plus a compact neural reference generator. Comparison of real photographs exposed excess skin lightening in a strong silver style, which motivated default original-face protection. Layout checks exposed clipped mobile controls. Export checks led to true source-pixel inspection on Retina, explicit reference inclusion and a save notice which distinguishes a browser download request from a verified OS write.

## File ownership

| Files inside lumalop/ | Responsibility |
| --- | --- |
| light-table.js, light-table.css | Inline full-resolution reference comparison, measured role candidates, adaptive contact sheet placement and the studio surround. |
| inspector.css, category-tools.js, tools-ui.js | Five category contact sheets, adjustable reference board, document history and the opt-in RGB parade. |
| photographic-notes.js, photographic-notes.css | Source-coordinate Vision landmarks, measured region and reference samples, projection onto the current preview, and grounded regional proposals. The photographic render and export own no annotation drawing. |
| tone-proof.js, tone-proof.css | Localized tonal sampling, non-destructive candidate trials, and the associated assistant controls. |
| atelier.css, atelier-motion.js | Responsive studio layout and persistent composer, original idle and processing animation, keyboard and pointer panel sizing, and paired crops sampled from the two displayed canvases. |
| insights.js, insights.css | Measured reference contributions and grid lighting, three rendered creative alternatives, seven role-assisted tools and framed crop proposals. |
| quality-review.js, insights.js, scripts/harnessless.py | Compare the original, previous state or a named version at common geometry. Render suggested refinements, measure regional luminance, chroma and gradients locally, then ask the registered role to select an action and a measured inspection region. The user owns every commit. |
| conversation.js | Document-local transcript and paginated presentation, constraint inheritance, follow-up and question classification, and attachment to the editor’s request lifecycle. Only a bounded set of recent turns enters a role request. |
| index.html, studio.css, icons.js, assets/ | Chinese responsive workspace, original artwork, sample photographs, animating mascot and reduced-motion components. |
| document.js, studio.js | Decode and retain images, versioned document, project validation, geometry, mask sampling/brushes, before/after preview and source-resolution rendering. |
| engine.js, vision/native.py | Color and image-space operations; WebGL2 plus CPU fallback; Apple framework landmarks, eyes/lips/contours and person segmentation. |
| assistant.js, app-ai-roles.json, scripts/harnessless.py | Local observation, option generation, locked controls, request lifecycle and real WorkSwarm project role. |
| tools-ui.js | Manual controls, reference board, generation, history, saved look, project save/reopen, encoded image export. |
| generative/ | Verified compact model, quick inference helper, explicit local FLUX installation and local generation lifecycle. |
| scripts/app_server.py | Host readiness/shutdown, static resources, local-only role, analysis and generator requests. |

A split preview and final export share rawRender and the same masked editing operations. Raster synthesis creates a new asset; on return it records a sibling if another revision is active. Position-changing operations act in a shared source-coordinate frame. A portrait geometry setting of zero leaves coordinate mapping unchanged. Photo, named-version and history payloads stay in user-controlled local files or IndexedDB; reference photos can be removed from every stored version at save time. Saving a reusable look is a separate explicit action. The WorkSwarm route receives bounded measurements, region/parameter evidence and the user's text. Pixel inputs go to the local renderer, Vision and generation workers.

## Installing on a fresh Apple Silicon Mac

Use macOS 26 or newer for both generators, native arm64 CPython 3.13 with `venv` and `pip`, and an App-capable WorkSwarm desktop. The server uses Python's standard library and bundled WebSocket client. Vision and CoreVideo come from macOS. The two image engines and the project’s language model are separate local processes. Allow at least 7 GB of free storage for these components and extra space for projects. Download them before working offline. No personal photographs are needed for installation or verification.

### Image generation

Run these commands as the same macOS user who launches WorkSwarm. Use the inner directory containing `index.html` from the verified release or its matching checkout.

```sh
cd apps/lumalop/lumalop
python3 -B generative/install_quick.py --install
python3 -B generative/install_quick.py --verify
python3 -B generative/install_engine.py --install
python3 -B -S -c 'from generative.engine import generator_status; print(generator_status())'
```

Expect both `fastAvailable` and `fluxAvailable` to be true. In 生成, try the included portrait with both reference photographs. Change the reference weights in quick mode, then give FLUX an editing instruction. Check the new layer, its opacity, undo and the export preview.

The quick installer creates a private virtual environment under `~/Library/Application Support/LumaLop/engines/magenta-v1`, installs wheels from PyPI and verifies both bundled Google networks. The [FLUX installer](lumalop/generative/install_engine.py) stores its pinned 5.22 GB download and extracted Metal runtime in the neighboring `klein4b-v1` directory. Rerun it to resume interrupted downloads. The download hosts must allow HTTPS byte ranges. Stop on a checksum failure and compare files against `FILES` before changing any local installation. See [the Chinese generation manual](lumalop/generative/使用说明.md) and [generation review](GENERATION_REVIEW.md).

### Local photography companion

If an authorized local OpenAI-compatible provider is already configured in WorkSwarm, select it in 工作台偏好 → 本机角色模型 → 使用此路由. Use a trusted local-only endpoint with a loopback address ending in `/v1`. A proxy forwarding requests to the cloud would break the privacy guarantee.

To reproduce the tested provider from the repository root, use a new dedicated directory. These commands check the [llama.cpp b12977 release](https://github.com/ggml-org/llama.cpp/releases/tag/b12977) and [official Qwen2.5 0.5B Instruct Q4_K_M](https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/tree/df5bf01389a39c743ab467d734bf501681e041c5) before launching. Keep the archive's libraries and licenses together. On a subsequent launch run only the last command with the same directory.

```sh
runtime="$HOME/Library/Application Support/LumaLop/role-runtime"
(
  set -eu
  umask 077
  mkdir -p "$(dirname "$runtime")"
  mkdir "$runtime"
  cd "$runtime"
  qwen=https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/resolve/df5bf01389a39c743ab467d734bf501681e041c5
  curl -fL --retry 3 -o llama.tar.gz https://github.com/ggml-org/llama.cpp/releases/download/b12977/llama-b12977-bin-macos-arm64.tar.gz
  echo '3eca6041c3a4e1a42c56136c34b88c55f5dc52028b8947f3e688548de1d7b1c9  llama.tar.gz' | shasum -a 256 -c -
  tar -xzf llama.tar.gz
  echo '4f93ed7028b726f0df2db407d81621d939c7afff92625abd48ae1bba8f74bed6  llama-b12977/llama-server' | shasum -a 256 -c -
  curl -fL --retry 3 -o Qwen-LICENSE "$qwen/LICENSE"
  curl -fL --retry 3 -o qwen25.gguf "$qwen/qwen2.5-0.5b-instruct-q4_k_m.gguf"
  echo '74a4da8c9fdbcd15bd1f6d01d621410d31c6fc00986f5eb687824e7b93d7a9db  qwen25.gguf' | shasum -a 256 -c -
) && python3 -B apps/lumalop/tools/start_local_role.py "$runtime"
```

The helper reserves `http://127.0.0.1:24261/v1` for `lumalop-local`. Check the process owner before reusing a listener. Leave another service untouched on a port conflict. Follow [native registration](NATIVE_VERIFICATION.md) to bind the dedicated project, local model and AI permission with the official builder. For an existing Hub installation, configure the local provider in WorkSwarm with the same endpoint and model name, alias `LumaLop Local`, then select it in the App. Confirm that a Chinese instruction produces an editable preview via the registered project role. A provider responding to a direct HTTP request only establishes provider availability.

### Component checks on 16 December 2026

On macOS 26.5.1 arm64, a fresh home directory and an extracted 1.0.0 package were used with CPython 3.13.5. Vision found one face and a person mask in the included flower portrait. A new virtual environment without system packages or cached wheels installed LiteRT 2.4.1, Pillow 13.0.0 and NumPy 2.5.5. `pip check` passed. Reversing the two sample references' weights from 80/20 to 20/80 changed the quick output. The freshly downloaded Metal release processed a two-reference instruction in 19.467 seconds with three observed diffusion steps at 384 × 256. A freshly downloaded llama.cpp provider on an isolated loopback port returned valid choices for the App's bounded cool and warm prompts. The intent filter excluded opposite directions before inference. A separate unconstrained temperature prompt selected the wrong direction, so retain the guard and user review.

Disk space precluded a second full model download. Four model files were supplied as independent APFS clones, rehashed in full and matched against the pinned public metadata. Remote 4 MiB range checks matched local bytes for each FLUX component. A 64 KiB range matched the role weight. These checks cover a clean user environment on the test Mac, with the installed desktop checked separately. No external model weights or native inference executables belong in the ZIP.

The [FLUX.2 Klein 4B conversion](https://huggingface.co/leejet/FLUX.2-klein-4B-GGUF/tree/3b1f5a9dc3abb32238b053aeb3d823c30afdacbd), [Qwen3-4B conversion](https://huggingface.co/unsloth/Qwen3-4B-GGUF/tree/22c9fc8a8c7700b76a1789366280a6a5a1ad1120) and [Comfy-Org VAE](https://huggingface.co/Comfy-Org/flux2-klein-4B/tree/5b3abca5c0dc1ecd4eaf3340868d09063fc1c965) identify Apache-2.0. The declared parent models have matching terms in the [Klein 4B](https://huggingface.co/black-forest-labs/FLUX.2-klein-4B/blob/e7b7dc27f91deacad38e78976d1f2b499d76a294/LICENSE.md), [Klein Base 4B](https://huggingface.co/black-forest-labs/FLUX.2-klein-base-4B/blob/a3b4f4849157f664bdbc776fd7453c2783562f4d/LICENSE.md) and [Qwen3-4B](https://huggingface.co/Qwen/Qwen3-4B/blob/1cfa9a7208912126459214e8b04321603b3df60c/LICENSE) licenses. The [role model](https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/blob/df5bf01389a39c743ab467d734bf501681e041c5/LICENSE) also uses Apache-2.0. Both [stable-diffusion.cpp](https://github.com/leejet/stable-diffusion.cpp/blob/master-1221-9e2415c/LICENSE) and [llama.cpp](https://github.com/ggml-org/llama.cpp/blob/b12977/LICENSE) use MIT. Retain their third-party notices when installing locally. See [source and licensing review](SOURCE_REVIEW.md) for components included in the release.

## Tests and packaging

From the repository root, use a separate test environment, Node.js 24 and Chrome. Use the pinned SkillHub checkout's [CLI prerequisites](https://github.com/openJiuwen-ai/skillhub/blob/a74bed0b35f9e00fa7f87737702b122b36b17dd5/cli/openjiuwen_agentichub/pyproject.toml) with Python 3.11.4 or newer. Install `requirements-dev.txt`, `requests>=2.28`, `pydantic>=2` and `numpy>=1.26,<3` there. The generation tests require Pillow and NumPy in the test interpreter as well as the independent quick worker environment. Use new evidence and output directories to preserve earlier results.

```sh
python3 -B apps/lumalop/tests/test_role_contract.py
python3 -B apps/lumalop/tests/gen_contract.py
python3 -B apps/lumalop/tests/engine-check.py
node apps/lumalop/tests/engine-workspace.mjs
python3 -B apps/lumalop/tests/gen_quality.py --engine fast
python3 -B apps/lumalop/tests/gen_flux_directions.py
python3 -B apps/lumalop/tools/package.py --hub-source /path/to/pinned/skillhub --output /path/to/new/package-directory
PYTHONPATH=/path/to/pinned/skillhub/marketplace python3 -B tools/check_hub_release.py apps/lumalop/release/1.0.0
```

The full editor workflow uses WorkSwarm’s installed Playwright package and a separate Chrome profile. Point PLAYWRIGHT_PACKAGE, CHROME_BIN, PYTHON and LUMALOP_PAYLOAD to compatible installations or an extracted candidate when needed.

The App packer requires skillhub commit a74bed0b35f9e00fa7f87737702b122b36b17dd5. It stages only runtime files, invokes the official CLI validate/pack and the marketplace upload validator locally, checks archive members and the two icons against source, and records the ZIP, payload, source review and functional report digests. LumaLop refuses to replace an existing ZIP at the destination. After packaging, verify the installed tree against those same bytes and exercise the registered App; see [TEST_REPORT.md](TEST_REPORT.md).

## Changes that need care

- New controls require matching server bounds and locks, project validation, CPU/GPU operations, generated-layer composition and export tests. Check source pixel invariance inside protection and after undo.
- A reply may arrive after brush-up, project replacement or a second generation. Check document ID and revision before changing the visible edit. Keep the intermediate render and natural-language caption tied to the same operation.
- Reopening saved state must not require old reference IDs when the user omitted their photos. Generated whole-person protection owns a shared saved matte. Face-only protection keeps its own geometry. Both survive reopening before fresh Vision analysis finishes.
- If the role is missing, verify the dedicated project, loopback model, installed builder registration, and AI permission. A local standalone server supports independent renderer checks but cannot establish a genuine native role.
- For a new generator, re-evaluate the origin and license of every model/encoder/VAE, installer validation, runtime and peak Mac storage. Rerun real image/reference ablations and a protected-face test. Leave other projects' caches alone.
