# Standalone Expert development and delivery

Read [AGENTS.md](../AGENTS.md) and [Shared Packaging](../docs/PACKAGING.md). A standalone Expert installs one reusable AgentTemplate with a persona, a bounded responsibility and the capabilities needed to produce its deliverable. For a group of collaborating members, follow the [Expert Team guide](../expert-teams/README.md).

Develop in `experts/<slug>/`. Use wrapper `runtime.type: agent-template` and place `manifest.json` in the inner `<slug>/`. Set `package_type: agent_template`, `name: <slug>`, `version` equal to the wrapper and a meaningful `description`. Include localized display metadata, a Chinese README and a real Markdown persona under the declared `persona.dir`. Keep each declared Skill, Tool, Rail or other supported capability at the path used by this expert. Use a reference from the same host version when adding optional features. Keep review records outside the payload and commit the canonical ZIP and hash record under `release/<version>/`.

Load the template in the target WorkSwarm, start a new conversation with that expert, exercise its declared capabilities, and verify a representative Chinese result, a missing-input case and the expert's scope limits. Capture the actual result and current-version evidence. A standalone template has no group roster or mandatory group Leader.

Both archived team-owned examples have the same inner file paths and hashes as their public 1.0.0 downloads. [Verified examples](../docs/research/published-package-contracts.md) · [Hub validator for AgentTemplate and AgentGroup](https://github.com/openJiuwen-ai/skillhub/blob/a74bed0b35f9e00fa7f87737702b122b36b17dd5/marketplace/plugins_market/validation/types/agent_asset.py)
