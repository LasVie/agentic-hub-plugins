# App development and delivery

Read [AGENTS.md](../AGENTS.md) for the development and acceptance workflow and [Shared Packaging](../docs/PACKAGING.md) for the release record and CI. Choose App for a user-facing application that WorkSwarm launches and stops from its application market. Define the interaction and the useful result a user can reproduce in the installed app.

## Development document

Every new App delivery must include `apps/<slug>/DEVELOPMENT.md` in the same PR as its editable source. Update this document when changing an existing App so it describes the version being delivered. Keep it beside `asset.json`, outside the runtime payload and release ZIP. The Chinese README inside the App is for end users.

Write for the maintainer who will make the next change. Use the App's actual file paths, commands and examples.

- **How the App was developed.** Describe the user workflow and acceptance criteria, the implementation steps from the initial design to the tested result, and why consequential choices were made. Record problems encountered during development and how they were resolved.
- **How it works.** Identify the entry point and the files responsible for the main workflow. Trace one representative interaction from user input to its visible result. Where applicable, explain the server or AI integration, permissions, stored data and dependencies on the WorkSwarm host.
- **How to reproduce the delivery.** Give the prerequisites, commands and working directories for local setup, build, testing and packaging. Explain how to exercise the main workflow in WorkSwarm and what success looks like. Link to `TEST_REPORT.md` for the version-specific results and to `SOURCE_REVIEW.md` for source and licensing details.
- **What to watch when maintaining it.** Identify the parts most likely to break when edited, which regression checks to repeat, and known limitations. For known failures, give the symptom, likely cause and fix. Document any compatibility or data migration steps when an upgrade needs them.

## Repository and upload ZIP

Develop in `apps/<slug>/`. Keep the native web application in its same-name subdirectory. Commit the tested Hub ZIP and `artifact.json` in `apps/<slug>/release/<version>/`. New work includes the shared development and provenance records. Stage this layout before packing:

```text
<slug>/plugin.yaml
<slug>/icon.png                        # optional marketplace artwork
<slug>/<slug>/index.html               # required UTF-8 browser entry
<slug>/<slug>/assets/app-icon.png      # local icon referenced by the host entry
<slug>/<slug>/README.md                # Chinese usage and requirements
<slug>/<slug>/scripts/app_server.py    # only for a server-backed app
```

Use the following wrapper fields with the actual values for the release. Declare `ai` only when needed. Hub defaults omitted App options to false and an empty permission list.

```yaml
name: schedule-board
display_name: 排期看板
description: 在交互看板上调整排期并导出结果
version: "1.0.0"
runtime:
  type: app
metadata:
  author: example-team   # replace with the actual publisher
  app:
    requires_project: true
    permissions: []
```

Use a root `index.html` inside the payload. Include a Chinese page title, application-name, description, application-version and a local PNG favicon in the HTML head as required by the host builder. Match the HTML version to the wrapper. Bundle built web assets at the paths the page actually loads. The upload requires no agent `manifest.json`. `app_config.json` is application-specific. For runtime AI roles, provide `app-ai-roles.json` next to `index.html` and declare `ai`. Keep machine-local configuration, user data, secrets and generated launcher scripts out of the distribution. A static app needs no Python server. A custom server uses the host-assigned address and port and implements the host's readiness and shutdown interfaces.

## Test the installed app

Use the App-capable official CLI to validate and pack the clean staging directory. Inspect the final ZIP and exercise the Chinese app through the target WorkSwarm application launcher. Record the host version, project binding where required, launch, primary interaction, visible result or export, and stop/relaunch. Check relative resource URLs and the browser console. For a server-backed app, verify readiness and release of the port on stop. For AI, test both the authorized action and unavailable or denied access. Test the promised persistence and recovery behavior. Record the exact package hash and collect the usual test evidence. The developer publishes to Hub and verifies the public version before opening the delivery PR for Project Lead approval.

The static Jump Jump release and the server-backed Living Island release were both accepted by the pinned Hub upload validator. [Verified samples](../docs/research/published-package-contracts.md) · [Hub App validator](https://github.com/openJiuwen-ai/skillhub/blob/a74bed0b35f9e00fa7f87737702b122b36b17dd5/marketplace/plugins_market/validation/types/app_asset.py) · [WorkSwarm App builder](https://github.com/openJiuwen-ai/jiuwenswarm/blob/6ce732dfc5602b206b5dc237281e7acb7e8859ba/jiuwenswarm/resources/agent/workspace/skills/workswarm-builtin/references/capabilities/workswarm-app-builder/SKILL.md)
