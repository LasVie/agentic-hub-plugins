# Google Workspace connectors 2.0.0 publication

Verified on 2026-12-02. The seven connectors below are publicly listed in Agentic Hub under LasVie. Each version-specific download was checked against the SHA-256 returned by the Hub artifact endpoint. Every native package member matched its counterpart in the 2.0.0 setup-guide upload ZIP.

| Connector | Slug | Published Hub version | Download SHA-256 |
| --- | --- | --- | --- |
| Gmail 邮件连接器 | `gmail-readonly` | [2.0.0](https://agentichub.openjiuwen.com/assets/6e0fe5ed0f704938bb9068004ef8df24?version=2.0.0) | `71320d3d47613f39f624733e8b9e2f16d6ecd214103e5c29412da824799345e7` |
| Google 文档连接器 | `google-docs` | [2.0.0](https://agentichub.openjiuwen.com/assets/d1920449c0f14b0689591bb63bcc309d?version=2.0.0) | `bac00dc6f8314fc55805120162f47e4ef40b58f9c6d8a5709bd4d7a4774b2ddf` |
| Google 表格连接器 | `google-sheets` | [2.0.0](https://agentichub.openjiuwen.com/assets/22fc7109dc974a7889c57b13161dd4a0?version=2.0.0) | `0d4a4b407dd2cc6950d591b1d1849de4408e0ddfd414716470e10e0984e7668a` |
| Google 幻灯片连接器 | `google-slides` | [2.0.0](https://agentichub.openjiuwen.com/assets/8147fe3401c74d5c9214294df92aaea3?version=2.0.0) | `79a59b93dcb19ba3f7a14a5379c5525217306e60c22907f4319ee72395c7753d` |
| Google 云端硬盘连接器 | `google-drive` | [2.0.0](https://agentichub.openjiuwen.com/assets/e6221f0e97e847e892a2a2ecc5da3119?version=2.0.0) | `505f7eacc448f806d4fdae5400cfbc46a8f04c62ca3e1168be6ed71e73728d12` |
| Google 日历连接器 | `google-calendar` | [2.0.0](https://agentichub.openjiuwen.com/assets/ebb31a58279e4d34917f7d40869f469e?version=2.0.0) | `f637b07409aee0d0611b96dcac43dffeed1119c2bc355fc2fb5eef7202ec2b16` |
| Google 联系人连接器 | `google-contacts` | [2.0.0](https://agentichub.openjiuwen.com/assets/5ef9e46757884465b6fa34c3d8d5e3a5?version=2.0.0) | `036fac7c2037bd203ad6bea5da9d0d26252f20b9c2647449bfe7fcb777028c50` |

## Package and verification

- The published package includes the local stdio MCP server, the setup guide for obtaining and importing a Google Desktop OAuth JSON, and the service's product icon.
- The connector startup adapts to Windows x64, Windows ARM64, Apple silicon and Intel macOS. It downloads and verifies the official Google Workspace CLI for the selected platform.
- Local verification of the same payload covered the setup, credential import and tool discovery through WorkSwarm 0.2.10's bundled Node on macOS using test doubles for Google responses. Local checks for the Windows platform branches used simulated platform interfaces.
- The Hub download is the official source for the published artifact. The uploaded outer ZIP and the native download have separate checksums.

[Google Workspace CLI platform and OAuth setup guide](https://developers.google.com/workspace/guides/workspace-cli)
