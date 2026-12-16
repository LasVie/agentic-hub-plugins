# 绒光修图 · LumaLop 1.0.0 in WorkSwarm

## Installed App checks · 16 December 2026

WorkSwarm 0.2.10 on Apple Silicon reported one existing 绒光修图 · LumaLop v1.0.0 registration bound to its dedicated Code project. The initial launch used Apps → My Apps. With the supplied demo open, macOS accessibility exposed the 1500 × 1000 editor in split and expanded modes, the four photographic callouts, the assistant preview and the persistent 编辑指令 input. Selecting 湖畔蓝调 switched the selected reference from 光线 to 色彩 and exposed the 70% weight. The App reported completion of its WorkSwarm analysis.

The package correction relocated two license texts and updated three Chinese documents. All UI, executable and image bytes are identical. The registered directory, source and all 55 files extracted from ZIP SHA-256 `9e1a6a82f27b70b4cbcaba48398c73ecf7e2cd2312e2db889ff3eb5134ec4531` matched. The native registry reported `portrait_studio` / `portrait_companion`. All 27 static resources served by the App matched the ZIP. Only the host log and its two launch scripts were additional installed files. The dedicated instance stopped, its listener closed, then a different instance of the same App started successfully and passed the same integrity checks.

The macOS window capture could show an empty area below the App title despite an accessible loaded editor. If this occurs, use Open / restore from My Apps or reload the App preview. Native accessibility inspection and separate rendering checks are distinguished here. No host files were patched.

An isolated Chromium profile on the registered service verified the inline reference workspace, layout at 390, 960 and 1440 pixels, categories and composition. The live `registered-quality.mjs` test passed before and after relaunch with the example portrait. The WorkSwarm role returned separate choices for the edit and review area. Inspection covered the original versus a named version, a weaker alternative, skipping a proposal, restored conversation state, under-eye adjustment and three region-constrained color instructions. No page errors were recorded. The separate seven-case boundary test returned the expected results for absent authorization, missing measurements, invalid photo type, cross-origin editing, invalid model, unknown cancellation and runtime readiness. These checks do not rely on a mock model. Session receipts, projects and browser outputs are local only.

## Prepare a local role

Follow [the verified installation commands](DEVELOPMENT.md#local-photography-companion). Keep the provider bound to loopback and use only an authorized, fully local model. The [Chinese setup guide](lumalop/README.md) also covers an existing Hub installation. The following registration procedure is only for developer testing.

## Register with the supported builder

Prerequisites are a running App-capable WorkSwarm desktop, its actual local WebChannel address, Python 3.9+ and Node.js on PATH. The maintainer uses the installed WorkSwarm built-in App Builder's `scripts/publish.mjs` for local My Apps registration. On this Mac the builder SHA-256 was `d52598c719c36f3c476d9c5716f8138b2480bff1fa7261472940688009cdcf38`. The application is loaded from its native `index.html`, with `app-ai-roles.json` and `scripts/app_server.py` alongside its assets. The commands below use example loopback endpoints. Use the actual WebChannel address on another installation.

```sh
builder="/Applications/WorkSwarm.app/Contents/Resources/backend/_internal/jiuwenswarm/resources/agent/workspace/skills/workswarm-builtin/references/capabilities/workswarm-app-builder/scripts/publish.mjs"
state=".research/lumalop"
gateway="ws://127.0.0.1:19000/ws"
model="http://127.0.0.1:24261/v1"
lumalop_native() {
  python3 apps/lumalop/tools/desktop_verify.py "$1" --builder "$builder" \
    --gateway "$gateway" --model-url "$model" --runtime-home "$state"
}
lumalop_native prepare
lumalop_native register
lumalop_native start
lumalop_native status
```

`prepare` verifies the local model's advertised identity, creates or reuses the exact dedicated Code project and checks that pre-existing models, model groups and the previous active selection are preserved. `register` supplies the current project session, native entry, version and local registration confirmation to the builder, then reads the My Apps row and role groups back from WorkSwarm. `start` uses the returned App ID and obtains the live native instance. The builder and this App use the host-supported lifecycle, including token-protected readiness and graceful shutdown. This procedure opens no Hub submission.

The App creates temporary `app_role` sessions in its active project, explicitly selects the authorized loopback model for `chat.send`, and accepts a final answer only when its session ID, request ID and option are valid. The model sees submitted image measurements, reference roles and user intent. The editor renders the selected numerical change and retains editable image state. The bridge keeps a recovery journal and verifies session ownership before cleanup. [Local bridge](lumalop/scripts/harnessless.py) · [Builder maintenance helper](tools/desktop_verify.py)
