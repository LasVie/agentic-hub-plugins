# Develop and maintain San Francisco Pursuit

旧金山追缉 · San Francisco Pursuit is a fictional single-player arcade sandbox set in an authored, game-scale interpretation of San Francisco. The previous display name was 锈湾追缉 · Rustbay Pursuit. The repository, upload and runtime source use `san-francisco-pursuit`. See the in-place upgrade procedure below for existing local installs. Open it through WorkSwarm App Market so the launcher supplies its project, Gateway, status token, and local port. The release targets WorkSwarm desktop 0.2.10 on macOS arm64. The outer `plugin.yaml` declares `app` and the single `ai` permission. The repository release record is under `release/1.0.0/`.

## Execution and ownership

- `san-francisco-pursuit/index.html` starts the browser game and supplies the WorkSwarm display name and local PNG icon. Use `python3 art/draw_icon.py` from the App directory with Pillow to regenerate the matching wrapper and native icons. Its ES modules render the city and advance the game locally.
- `assets/city.mjs` authors the connected district network, shore, landmarks, blocks, building footprints, parks and sidewalks. One geometry source feeds the simulation, painter and maps. The previous survey data and tools stay in local evidence only.
- `assets/pixel-city.mjs` draws original low-resolution ground tiles, street approaches and cached building sprites. `assets/pixel-actors.mjs` renders the vehicle and character animations. `assets/paint.mjs` layers these with effects and snaps the world frame to the pixel grid. Pointer input inverts that same frame, while the HUD renders at normal browser resolution.
- `assets/vehicles.mjs` resolves ground movement into longitudinal and lateral components. Steering, brake force, grip and handbrake slide preserve momentum. The simulation records tire contact marks in world space, with a bounded list for rendering and a compact saved tail. Aircraft retain their separate flight models and do not produce ground tire pairs.
- `assets/weapons.mjs` declares the fictional arcade weapons and prices. The simulation owns purchases, unlimited reloads for owned weapons, projectile flight, damage attenuation and wanted effects. `assets/armory.mjs` renders the shop and previews, and `assets/combat-art.mjs` draws feedback from those actions. Reduced motion changes presentation.
- `assets/district-systems.mjs` owns breakable repairs, optional save extensions, powered gear, encounters and the director event queue. The simulation reuses the existing collision index for scenery. `assets/district-art.mjs` and `assets/gear-bay.mjs` render debris, armor, shields, creature attack cues and equipment previews. The walker uses the standard vehicle registration, boarding and simulation path.
- `assets/intro.mjs` renders the short first-open flyover through the same city renderer with a separate disposable game world. It does not mutate the player's save or start Harnessless interaction. Skip and reduced motion both lead directly to the normal menu.
- The simulation is authoritative for physics, NPC reactions, heat, room and street collision, game offers, progression, seat transitions, and persistence. Every proposed AI effect is also a current legal game action. A late HTTP response cannot dispatch an action from a previous encounter.
- `scripts/app_server.py` serves local assets and the narrowly scoped `/api/turn` and `/api/save` handlers. It verifies App lifecycle requests with the separate WorkSwarm status token and limits business requests to the App origin. App-owned save and role binding files are outside served asset paths.
- `scripts/harness.py` connects only to the host's injected loopback WebChannel. A shared street voice session serves successive NPCs, with separate native roles for police dispatch and the city director. WorkSwarm owns model inference. Turning AI off preserves local game decisions and prevents model requests.
- `assets/communications.mjs` presents verified response provenance, active reception, speech playback and portrait dialogue. The UI sends only one turn at a time and retains at most one intentional NPC choice while the director is busy. The director combines up to six events and supports three consent-gated rates with exploration prompts and authored idle cues. The automatic budget is 90 interactions before requiring confirmation to continue. All outcomes are checked against the live world before applying.
- `assets/audio.mjs` mixes the original adaptive patterns in `assets/score.mjs`, district ambience, distance-aware and material-dependent game effects, and local dialogue. `scripts/speech.py` issues bounded one-use tickets from validated WorkSwarm replies. It selects a fixed fictional actor and pacing from the validated game context. `voice_runtime.py` uses a bounded private pipe to a single `voice_worker.py` process with two CPU threads. The worker loads the pinned Kokoro model from a separate local voice directory and exits after 95 idle seconds. `X-Speech-Engine` records actual neural or system synthesis without affecting WorkSwarm provenance. NPC speech takes priority, and one latest same-channel line may wait. Music and effects duck only during playback. Existing audio settings and session-only model consent keep their save behavior.
- The signed express connects two authored public platforms. `simulation.mjs` verifies local platform reach, an unobstructed arrival, absence of wanted stars, and an outside-the-fort destination. Players still physically cross the original boundary to enter the base.

For example, interacting with a guard snapshots the current character, district, wanted level, and eligible game actions. The server checks the snapshot structure, sends a native `app_role` turn, and accepts only the matching `chat.final` with one known choice and a short Chinese line. The browser checks the encounter again before applying the action. If permission is denied, native output is unavailable, or a reply is malformed, the deterministic branch remains available. Existing movement, health, and pursuit use the same simulation tick throughout.

## Development decisions and diagnosis

The city started as an arcade simulation. An intermediate survey build tried to match street geometry directly. Readability and navigable space took priority in the approved top-down pixel edition. Shortcuts, road markings, landmark silhouettes and vehicle clearance now share the authored geometry. Physical reactions stay in the simulation while asynchronous role decisions and local speech use separate queues. This prevents a slow line of dialogue from delaying input or applying to the wrong encounter.

The rename preserved the old development install while changing the upload identity. During the migration review, a failed initial checkpoint read could leave a new world eligible to overwrite the original. The client now blocks saving in that state and the server refuses to replace an unreadable or unsupported checkpoint. See [verification results](TEST_REPORT.md) and [source and license review](SOURCE_REVIEW.md).

The desktop card can show Running with an empty embedded panel. Check the game card and version, use Open / restore, then try stopping and restarting only this game. Confirm that the launcher still serves the exact entry and modules. If a browser can render those files but the native pane still stays blank, keep desktop acceptance open. Do not reset host data, edit another project, or register a second card. The cause of the earlier blank capture remains unconfirmed. For v1.0.0, subsequent manual testing passed in the desktop App and the user supplied 11 screenshots. See [desktop acceptance](TEST_REPORT.md#manual-desktop-acceptance).

## Reproduce changes

1. From the repository root run `python3 -m unittest discover -s apps/san-francisco-pursuit/tests -p 'test_*.py' -v`. The HTTP case binds an ephemeral local port. The Gateway fixture covers real App request handling with frames supplied by a fixture.
2. Run `node --test apps/san-francisco-pursuit/tests/*.test.mjs` with Node 24. Check manual scenarios from `MANUAL_TESTING.md` after any change to movement, state, AI choices or browser controls.
3. Stage only `plugin.yaml`, `icon.png`, and the inner runtime folder. Exclude mutable `data/`, caches, evidence, and local configuration. Use the official CLI at the revision in `SOURCE_REVIEW.md` to validate and pack the staging directory. Run repository JS preflight and `python tools/check_hub_release.py apps/san-francisco-pursuit/release/1.0.0` with the pinned SkillHub validator on `PYTHONPATH`. Verify the ZIP and all extracted payload digests against `artifact.json`.
4. Register the exact verified inner payload using the installed WorkSwarm App Builder and a dedicated Code-project session. Launch using Apps → My Apps. Confirm the displayed version, AI role cards, saves, and graceful stop/reopen. No host repository code belongs in the package.

If a supervised live test requires an exact provider binding, an operator may write `data/approved-model.json` with a verified `modelId` for that installed App instance. The server asks WorkSwarm to apply and read back the session selection before sending any turn. The App package omits this file. Default use follows the user's WorkSwarm project configuration and requires an explicit in-game AI opt-in. File paths and the ZIP checksum are recorded in the release artifact. The observed validation is recorded in `TEST_REPORT.md`.

The runtime save still uses schema version 1. Map revision 5 validates prior locations, repositions the player at the garage if a location is unsafe, and preserves progression, ammunition, inventory, cash and settings. Only old skid marks that still fit a connected drivable strip and clear the new geometry may restore. New marks use the original bounds and capped persistence. Earlier visual editions and test recordings remain local.

## Maintenance checks

- Keep vehicle profile IDs and the save format stable. Verify landing and dismount rules for each flight class as well as parked entry for every ground class.
- When editing a junction or shoreline, check the shared navigation and collision geometry, then drive through two intersections. Verify that braking marks stay on the ground as the camera moves and that a save/reload restores the recent marks.
- Changes to the role protocol must preserve request/session correlation, one active turn, valid event revisions, and local fallback. Test two different NPC roles on the shared session and a dispatch decision on its own binding.
- Keep the local business API loopback-only. Do not add generic proxy methods, external asset loads, or write paths supplied by the browser. Test the locked-down origin, lifecycle, and atomic checkpoint behavior again if launcher integration changes.
- If an approved model is unavailable or WorkSwarm rejects the role, preserve playable local responses and report the actual host result. An isolated protocol fixture alone does not establish live execution.
- The inner Chinese README records the pinned optional voice install. Model weights, presets and wheels are never packaged. Verify both the ready-voice and absent-voice branches, a late/canceled speech request, and shutdown after a worker starts. Rerun the same-line recordings after changing casting, pacing or the director mix.

## Local identity and upgrades

The packed entry is `san-francisco-pursuit-1.0.0/san-francisco-pursuit/index.html`. WorkSwarm 0.2.10 associates an existing *local* card with its owner and resolved HTML entry. Changing the entry path would create another card. The original development installation therefore retains its private `rustbay-pursuit` directory under ignored `test-packages/`. That path is independent of the distribution slug. Its pinned Code project, model selection and registration stay where WorkSwarm created them. A Hub install has a separate identity. Do not register a second local copy or assume Hub imports another installation's progress.

For an existing local update, stop only this App, confirm shutdown, and back up the previous runtime and private data outside the distributable tree. Verify its previous payload against the corresponding receipt. Compare the incoming native file list to that receipt. Resolve any unexpected paths before touching the installation. Update the verified payload at the same entry, preserving permissions, host launcher files and the private data directory. Verify every new payload hash, the saved file, the same single card and project before restarting. If the update fails, keep the App stopped and restore the previous verified runtime at the same path. Never overwrite newer progress during a rollback.

- `data/save-v1.json` remains schema 1. Failed initial reads disable writes for the session. A damaged or unknown-version checkpoint must be preserved before recovery. The server also checks the previous file before replacing it.
- The intro reads the previous `rustbay-opening-1.0-pixel` sentinel only if the current key is absent. It writes the new preference when possible and leaves the old value intact. This preference is origin-specific. A changed port can replay the opening without affecting progress.
- The three session-group IDs, the optional voice directory and the original tracker Task ID stay stable. Never ship local role bindings, access tokens, model selections, session records, logs or save files.

## Packaging commands

Use a clean scratch directory and the official CLI 0.0.1 at the revision in the source review. From the repository root, with the CLI installed and the pinned validator on PYTHONPATH, the release procedure is

```sh
slug=san-francisco-pursuit
app=apps/$slug
mkdir -p "$app/test-packages"
stage=$(mktemp -d "$app/test-packages/stage.XXXXXXXX")
mkdir "$stage/$slug" "$stage/out"
cp "$app/plugin.yaml" "$app/icon.png" "$stage/$slug/"
cp -R "$app/$slug" "$stage/$slug/"
python tools/asset_release.py preflight "$stage/$slug/$slug"
agentichub validate "$stage/$slug"
agentichub pack "$stage/$slug" -o "$stage/out"
```

Create the ignored `test-packages/` directory before staging on a fresh checkout. Copy only clean source files. Confirm the staged inventory excludes local files generated by testing. Compare the archive members and bytes to the staged and reviewed source, extract to an empty folder and run the tests against that extraction. Record the ZIP, native file, icon, test report and source review hashes in the adjacent release receipt. Run the exact-archive preflight and directory check before handing off. Any new package requires testing of its own bytes.
