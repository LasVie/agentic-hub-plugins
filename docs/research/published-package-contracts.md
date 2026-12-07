# Published package verification, 2026-12-07

The review used 31 versioned public downloads across eight catalog types. For each ZIP we verified the complete file's SHA-256 against the public artifact metadata and inspected its members. The links below resolve to version-specific metadata. The official download URL it returns can expire. The publisher column distinguishes team deliveries from public examples. The audit did not execute downloaded package code, authenticate to a provider, or submit to Hub.

## Results that affect development

| Asset | Evidence and consequence |
| --- | --- |
| Connector | All 16 LasVie downloads in the 80-entry Connector catalog were version 2.0.0. Every downloaded native payload loaded with the pinned WorkSwarm manifest reader. Asana, Fathom and iCloud Mail use stdio and token schemas. The seven Google packages use stdio without host-managed credential declarations. Confluence Cloud, Dropbox, Intercom, Jira Cloud, Linear and Miro use CLI OAuth. A separate check of the repository upload wrappers exercises the Hub validator. An earlier repository version cannot attest to a 2.0.0 release. |
| App | All four downloaded wrappers passed the pinned Hub upload validator unchanged. Jump Jump is static. Living Island, ISS Explorer and MathBot include `scripts/app_server.py`. Only some include `app_config.json`. The samples belong to external publishers. |
| Skill and SwarmSkill | Both download with a native `SKILL.md`. Both cooperative examples use `kind: team-skill`; the validator also accepts `swarm-skill`. An upstream Skill frontmatter version and catalog release identifier can differ. |
| Agent Plugin and standalone Expert | The public Process Workbench 1.0.0 payload and both standalone Expert 1.0.0 payloads exactly match the path and SHA-256 map of their respective repository wrappers. Their native manifests identify a Plugin by `id` and an AgentTemplate by `name`. |
| Expert Team | The public groups have a native group manifest and bundled member templates. Group membership and actual cooperation require host tests. |
| System Plugin | WorkSwarm Theme 2.2.8 uses an extension manifest with nested package identity, version and domain, display metadata, extension declarations and UI resources. |

For all 23 sampled native agent-asset and system-plugin downloads (including the 16 Connectors), we also staged a temporary market wrapper around the exact downloaded file contents. All 23 validated with matching type, name and version. These reconstructed wrappers verify the format. Their archive hashes are distinct from the evidence for the original downloads.

The upload validator was [SkillHub a74bed0](https://github.com/openJiuwen-ai/skillhub/tree/a74bed0b35f9e00fa7f87737702b122b36b17dd5/marketplace/plugins_market/validation). The static Connector loader was [WorkSwarm 6ce732d](https://github.com/openJiuwen-ai/jiuwenswarm/blob/6ce732dfc5602b206b5dc237281e7acb7e8859ba/jiuwenswarm/common/mcp_package_manifest.py).

## Repository replay

At [repository revision 1c1e3be](https://github.com/LasVie/agentic-hub-plugins/tree/1c1e3be5cb732cb1c28dc82f40ec5cca42785817), 201 of 210 delivery directories passed the new ZIP, payload hash, identity and upload checks. For Connector archives that passed, the host also parsed the extracted manifest. The nine historical exceptions are recorded below. New or changed deliveries are checked against the pinned contract. Preserve tested historical bytes and report a repair as a new version where required.

| Historical release | Replay result |
| --- | --- |
| `connectors/google-calendar/release/1.1.0` | An additional ZIP sits beside the allowed outer files in the upload archive. Hub rejects the wrapper. The separately downloaded public 2.0.0 native package passed the host manifest loader. |
| `expert-teams/grant-proposal-team/release/0.1.1` | The historical directory contains both a native ZIP and a market ZIP with separate records. The one-delivery-ZIP check rejects the directory. |
| `expert-teams/pc-build-team/release/0.2.1` | Approved native-only release. A fresh wrapped upload requires a market descriptor. |
| `api-mock-lab` 1.0.3, `geojson-simplification-lab` 1.0.1, `molecule-structure-lab` 1.0.1, `postgres-local-lab` 1.0.3, `visual-web-studio` 1.0.4, `web3d-asset-lab` 1.0.4 | Current Hub static checks reject dynamic JavaScript in bundled dependencies. A replacement build requires fresh functional tests. |

This replay describes compatibility with the pinned software. Use the official catalog to determine publication status and the development tracker to record acceptance.

## Public samples

| Type | Package and official version record | Publisher | Download SHA-256 |
| --- | --- | --- | --- |
| agent-group | [grant-proposal-team 1.0.0](https://agentichub.openjiuwen.com/api/v1/artifacts/a61d20fbee154a58ad83c5abab71040c?version=1.0.0) | LasVie | `e59642b7e9326fb4c60f72ec30aae984e3ac97aed65b6836108012f70c94feb0` |
| agent-group | [robot-route-review-team 1.0.1](https://agentichub.openjiuwen.com/api/v1/artifacts/3d344559fe424b95ac5c7ec404d1240d?version=1.0.1) | LasVie | `95be312ce9a712db612929c8b1b82f28fd5c740ef444db2119710d69ba97d2d1` |
| agent-mcp | [asana 2.0.0](https://agentichub.openjiuwen.com/api/v1/artifacts/a3f03dd58c804a228e9012305aca9dab?version=2.0.0) | LasVie | `17bfdecfde6309a227b7d3cca5a84f63aad21741e0208083f19fa021d4c7f5dd` |
| agent-mcp | [confluence-cloud 2.0.0](https://agentichub.openjiuwen.com/api/v1/artifacts/75dfb2ec593c4acb943997feebf35f79?version=2.0.0) | LasVie | `76fac68d2d8193df73282ed6f3aefef4b340cb33ffc61463f341b92cf71db272` |
| agent-mcp | [dropbox 2.0.0](https://agentichub.openjiuwen.com/api/v1/artifacts/c59528d0c60242c38b94cf01f237f4e7?version=2.0.0) | LasVie | `0318bb4ec75fa53fa17f07cc0ed0456353a807bced68fa94629b01806057df4b` |
| agent-mcp | [fathom 2.0.0](https://agentichub.openjiuwen.com/api/v1/artifacts/2c7e9329f6a04a00bf8f5995c8241edb?version=2.0.0) | LasVie | `d0f48737edaa317df55cab8a13331e693a9a565baa2c4948a9a8e4dd122b0719` |
| agent-mcp | [gmail-readonly 2.0.0](https://agentichub.openjiuwen.com/api/v1/artifacts/6e0fe5ed0f704938bb9068004ef8df24?version=2.0.0) | LasVie | `71320d3d47613f39f624733e8b9e2f16d6ecd214103e5c29412da824799345e7` |
| agent-mcp | [google-calendar 2.0.0](https://agentichub.openjiuwen.com/api/v1/artifacts/ebb31a58279e4d34917f7d40869f469e?version=2.0.0) | LasVie | `f637b07409aee0d0611b96dcac43dffeed1119c2bc355fc2fb5eef7202ec2b16` |
| agent-mcp | [google-contacts 2.0.0](https://agentichub.openjiuwen.com/api/v1/artifacts/5ef9e46757884465b6fa34c3d8d5e3a5?version=2.0.0) | LasVie | `036fac7c2037bd203ad6bea5da9d0d26252f20b9c2647449bfe7fcb777028c50` |
| agent-mcp | [google-docs 2.0.0](https://agentichub.openjiuwen.com/api/v1/artifacts/d1920449c0f14b0689591bb63bcc309d?version=2.0.0) | LasVie | `bac00dc6f8314fc55805120162f47e4ef40b58f9c6d8a5709bd4d7a4774b2ddf` |
| agent-mcp | [google-drive 2.0.0](https://agentichub.openjiuwen.com/api/v1/artifacts/e6221f0e97e847e892a2a2ecc5da3119?version=2.0.0) | LasVie | `505f7eacc448f806d4fdae5400cfbc46a8f04c62ca3e1168be6ed71e73728d12` |
| agent-mcp | [google-sheets 2.0.0](https://agentichub.openjiuwen.com/api/v1/artifacts/22fc7109dc974a7889c57b13161dd4a0?version=2.0.0) | LasVie | `0d4a4b407dd2cc6950d591b1d1849de4408e0ddfd414716470e10e0984e7668a` |
| agent-mcp | [google-slides 2.0.0](https://agentichub.openjiuwen.com/api/v1/artifacts/8147fe3401c74d5c9214294df92aaea3?version=2.0.0) | LasVie | `79a59b93dcb19ba3f7a14a5379c5525217306e60c22907f4319ee72395c7753d` |
| agent-mcp | [icloud-mail 2.0.0](https://agentichub.openjiuwen.com/api/v1/artifacts/3241e6ae6904404780b39ff7a75d15b7?version=2.0.0) | LasVie | `78d405a22472b1cf31267d6dade337d52134e42caab9a6ec548a8fffc93a8c49` |
| agent-mcp | [intercom 2.0.0](https://agentichub.openjiuwen.com/api/v1/artifacts/a5253ccf22c44785b4837dd54db76e11?version=2.0.0) | LasVie | `a73851332b2047717f97b6e4c5d8ee9bb921956157c40d2b44c1912bb931eb98` |
| agent-mcp | [jira-cloud 2.0.0](https://agentichub.openjiuwen.com/api/v1/artifacts/bbd78853ec0b4114856c4503da016592?version=2.0.0) | LasVie | `ce2455e85c1cfc2e4ef1ed16451062c76192ec23ff067d3636f56643b62825a6` |
| agent-mcp | [linear 2.0.0](https://agentichub.openjiuwen.com/api/v1/artifacts/c4130e0911a64d30b4b25243379663a2?version=2.0.0) | LasVie | `494082461ad7060f3eb10515801171115d8ded3045ad5a76ae6c332773271727` |
| agent-mcp | [miro 2.0.0](https://agentichub.openjiuwen.com/api/v1/artifacts/93f1db3dc9764257849c110ed8d58600?version=2.0.0) | LasVie | `af9dde75b071457cf9f40d7a9f173f9bd76fc0f1d6b5dcd2ba0c384fdfe9e939` |
| agent-plugin | [deckaura-tarot 1.0.0](https://agentichub.openjiuwen.com/api/v1/artifacts/05dd49819545462cb5df7c2f8f73b610?version=1.0.0) | LasVie | `b79d872307a6ae130a10707d730b33a49548ca1ac02a0bfb21a49996e6486850` |
| agent-plugin | [process-workbench 1.0.0](https://agentichub.openjiuwen.com/api/v1/artifacts/1750742f01fc44c18e1e90ae27de2673?version=1.0.0) | LasVie | `6a28b6701559ea7cf4009f59b296fc08924d38afe672ddd71e7b65679e9b2a5a` |
| agent-template | [fdm-dimension-calibration 1.0.0](https://agentichub.openjiuwen.com/api/v1/artifacts/cca99f5668b243f781feb59c57a9cb84?version=1.0.0) | LasVie | `0681e7d0d9938a5a5563bfd5dff55c7003c421eff79b533c5b85454336197aa8` |
| agent-template | [furniture-delivery-fit-advisor 1.0.0](https://agentichub.openjiuwen.com/api/v1/artifacts/bf2bd4255bc84151812d44cb97232ded?version=1.0.0) | LasVie | `ba6ee664a10a76a176fc328de2f6c4da04bb0de8dff2417c91fdca1fb48cb94c` |
| app | [iss-explorer 1.0.2](https://agentichub.openjiuwen.com/api/v1/artifacts/fd3e4155acf845bf960f7be1bf233048?version=1.0.2) | kdgmpw | `5d8a52f78db965f458552ea1db8d0e9e0862ced9c41517041add9123a17f7d49` |
| app | [jump-jump 1.1.3](https://agentichub.openjiuwen.com/api/v1/artifacts/0bba57f109de4db1be91c766f71a0787?version=1.1.3) | xinyu-jiuwen | `e3041581a36745d5daf45d1ef89aa4432f62a08eca4149f2e6f604c7c4bca92b` |
| app | [living-island 1.0.2](https://agentichub.openjiuwen.com/api/v1/artifacts/c6eb6a0320314e2aac82955bb01872ca?version=1.0.2) | kdgmpw | `bc6ecadd3bd87fafdbdc261f2585e1f18c1af64525042c15da9f013eb31ce080` |
| app | [mathbot 1.0.0](https://agentichub.openjiuwen.com/api/v1/artifacts/e0b6008f66da44adb28e22c9eaeb80a3?version=1.0.0) | chenchunzhou | `2baf7f9ca33afaede9589f0fab0af1af21de0a23df69b5a9deb5ef3a49a6b780` |
| skill | [ppt-generator e7bda4f](https://agentichub.openjiuwen.com/api/v1/artifacts/251d979c802c45b49fe9c559ff56c12a?version=e7bda4f) | 1kyrieirving | `cc93812291ddb6af2e1f4173d9d137bb668523b2339cc73b9b8a4e11cdd4736b` |
| skill | [swarmskill-creator 2.0.0](https://agentichub.openjiuwen.com/api/v1/artifacts/7bd2d81927844612ab06bbe347e5bcfe?version=2.0.0) | deyang | `539ac96299f588a2772e6d7d261194f4577cb5eda00d51f4945e5d0ed68252c1` |
| swarmskill | [employment-rights-team 1.0.0](https://agentichub.openjiuwen.com/api/v1/artifacts/c0f2e4ba2d7d4cb2b6050de03b92db5b?version=1.0.0) | Feng-Wang | `f0b7d06a39d3df9da09073780c68c59966291b9abbcbec5fbb61330bd36dc967` |
| swarmskill | [primary-school-tutoring-team 1.0.0](https://agentichub.openjiuwen.com/api/v1/artifacts/d3cb3265e9894701b0b15b67228d4d2d?version=1.0.0) | shiruifeng1116 | `136619520bc56bb502701b932a1faa5d022e85bb840f90c1fdedce4d627f333b` |
| system-plugin | [workswarm-theme 2.2.8](https://agentichub.openjiuwen.com/api/v1/artifacts/0127865c4c154715926bd2cb699225da?version=2.2.8) | LasVie | `fdab9ffe3115ff7a343e75d8d2aff0b2fb27972d3af01b89108dced25a3eb414` |
