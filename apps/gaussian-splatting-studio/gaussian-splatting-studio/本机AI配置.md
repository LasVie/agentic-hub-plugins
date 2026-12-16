# 本机重建诊断

工作室通过 WorkSwarm 的应用角色界面解读配准、训练、硬件和完成阶段的测量。角色在符合当前证据的候选解释中选择值得优先报告的观察。工作台将选中的观察与实际数值一起显示，并链接到相机、快照、照片、设置或导出。当缺少视点时，也可请求针对性的补拍诊断。照片、文件名、图像元数据、目录和模型文件留在本机。

对象导览也使用同一专用本机角色。视觉识别由本机完成，角色接收有限的类别、可观察特征、照片标识和视角测量。提问仅传给该本机角色。工作室限制问题长度、近期请求频率和保留记录。短时间内请求较多时，可以继续操作视口，额度会随时间恢复。通用背景采用经核对的摘要和原始资料链接。对象身份不明时，导览说明当前证据能支持什么。

## 使用已配置的本机助手

如果此前准备的服务仍在运行，直接打开 WorkSwarm 的「应用 → 我的应用 → AI 高斯重建工作室」。助手默认在可用的阶段节点自动检查，长训练期间可按间隔检查新增实测校样。每轮请求有时间间隔和数量上限。助手面板可暂停自动检查。需要补拍诊断时，可在配准检查点点击「让助手解读」。模型无需设为 WorkSwarm 默认模型。

## 首次配置本机模型

1. 准备 [llama.cpp b12977 macOS arm64](https://github.com/ggml-org/llama.cpp/releases/tag/b12977) 和 [Qwen2.5-0.5B-Instruct Q4_K_M](https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/blob/df5bf01389a39c743ab467d734bf501681e041c5/qwen2.5-0.5b-instruct-q4_k_m.gguf)。这两项是独立的本机工具和模型，本应用 ZIP 不附带它们。模型授权为 Apache 2.0，llama.cpp 为 MIT。下载只用于获取公开软件和权重。
2. 核对模型 SHA-256 为 `74a4da8c9fdbcd15bd1f6d01d621410d31c6fc00986f5eb687824e7b93d7a9db`。macOS arm64 推理工具压缩包 SHA-256 为 `3eca6041c3a4e1a42c56136c34b88c55f5dc52028b8947f3e688548de1d7b1c9`。把下列路径换成已解包的工具和模型路径，在终端运行并保留该窗口。

```sh
./llama-server --offline --no-ui --no-webui-mcp-proxy \
  --cors-origins localhost --no-cors-credentials \
  --host 127.0.0.1 --port 24187 --alias gaussian-studio-local-qwen25 \
  --model ./qwen2.5-0.5b-instruct-q4_k_m.gguf --ctx-size 8192 --parallel 1
```

3. 在 WorkSwarm 的模型设置中新增一个 OpenAI 兼容模型。别名填写 `Gaussian Studio Local`，模型名填写 `gaussian-studio-local-qwen25`，API 地址填写 `http://127.0.0.1:24187/v1`。如果表单必须填写密钥，可填仅用于连接本机服务的占位符 `local-only`。保留原默认模型，关闭额外的供应商适配和模型扩展。
4. 从应用所绑定的 WorkSwarm 项目打开项目目录。在解压后的工作室目录运行下列命令，并替换参数中的项目路径。若桌面 WebChannel 使用其他本机端口，请填写实际地址。该命令只写当前项目的 `.gaussian-splatting-studio/ai-route.json`，避免工作室请求发到其他会话的模型。

```sh
"/Applications/WorkSwarm.app/Contents/Resources/backend/workswarm" \
  "$PWD/scripts/link_local_ai.py" \
  --project-dir "你的 WorkSwarm 项目目录" \
  --gateway ws://127.0.0.1:19000/ws \
  --api-base http://127.0.0.1:24187/v1 \
  --model-name gaussian-studio-local-qwen25
```

5. 回到工作室，在实际配准检查点请求诊断。检查建议引用的证据与当前模型和照片列表一致。关闭工作室会结束其诊断会话。要停止本机推理，可在运行 `llama-server` 的终端按 `Control-C`。

小模型有时会返回无法验证的格式。工作室只发布经核验的解读，并保留原始测量、相机标记和重建检查点，可重新请求补拍诊断或自行决定下一步。模型服务未启动、地址不匹配或应用无法连接当前项目时，工作室会提示诊断不可用，重建和手动判断仍可使用。
