# 本机生成引擎与复核记录

两条路径都在本机运行。快速引擎由神经网络重新合成像素，按输入照片和参考图编码确定结果。精细引擎使用指令、照片参考和种子进行扩散。二者的真实可用状态独立显示。工作区把生成结果保存为可调整强度的版本，可以继续叠加手动编辑并恢复生成前的照片。Harnessless 与生成端职责分开，AI 给出的图像调整采用实际像素渲染。

## 快速引擎

- Google Magenta Arbitrary Image Stylization v1 FP16，LiteRT Prediction / Transfer 第 1 版。100 维参考风格特征可按图片权重组合。共 5,130,436 字节，打包的是原始模型文件，未做修改。本机适配器把不同长宽比的内容图等比缩放并做对称扩边，再裁去扩边。参考图中心取样。生成强度同时控制风格特征和输出融合。随机种子和自由文字不会被误算成该模型的输入。
- 在独立的 Apple Silicon 环境下新装了原生 CPython 3.13.5 所需的 LiteRT 2.4.1、Pillow 13.0.0 和 NumPy 2.5.5。安装器见 [install_quick.py](lumalop/generative/install_quick.py)。保持同一张花影人像和两张示例参考不变，将权重从 80/20 调为 20/80，输出的每通道平均绝对差约为 15.05 / 255，说明权重会影响画面。
- 所有模型的许可证与代码分开核验。Kaggle 上 Google 发布的两份权重均使用 Apache-2.0，应用含有完整许可和中文说明。无训练图像、个人照片、下载凭证和本机引擎二进制进入 ZIP。[Prediction v1](https://www.kaggle.com/models/google/arbitrary-image-stylization-v1/tfLite/256-fp16-prediction/1) · [Transfer v1](https://www.kaggle.com/models/google/arbitrary-image-stylization-v1/tfLite/256-fp16-transfer/1) · [官方方法与导出说明](https://github.com/magenta/magenta/blob/c15687ebd1c1cc12658cd468c737d3c24c02b918/magenta/models/arbitrary_image_stylization/README.md) · [LiteRT 2.4.1](https://pypi.org/project/ai-edge-litert/2.4.1/)

| 模型文件 | 字节 | SHA-256 |
| --- | ---: | --- |
| prediction.tflite | 4708350 | df9578b4141ef1d826f33b5f8e6e8e31bdbbb507b4e1f7ccbd2547ac1299da42 |
| transfer.tflite | 422086 | 53b5243ed5aa33e408db7976c8a8e51a90a0f7708fd122a31428cd00fbdf6aa6 |

## 精细扩散模型选择

FLUX.2 Klein 4B 提供开放指令和多参考图的潜空间编辑。MFLUX 适用于 Apple MLX，但本机缺少环境及其专用模型。上游 64 GB M4 Pro 的四步 1024² 生成测量约 27 秒，不能代替本机照片编辑实测。选择独立的 `stable-diffusion.cpp` Metal 后端作本机验证，避免重复下载高精度 PyTorch 模型。4 位主模型 2.46 GB，Qwen3-4B 4 位编码器 2.38 GB，VAE 336 MB，官方 macOS ARM64 运行时压缩包约 48 MB，总计约 5.22 GB。安装路径专属于本 App，具有断点续传与 SHA-256 验证。无清理其他项目的步骤。磁盘状态、实际推理结果与失败会分别记录。

主模型与文字编码器的官方卡/转换版均标为 Apache-2.0。兼容 VAE 的来源版本同样声明 Apache-2.0。应用包装内不分发上述大文件、外置运行时或训练数据。运行时使用上游发布的原始程序。完整下载源、固定版本、大小及哈希见 [安装器](lumalop/generative/install_engine.py)。[官方 4B 许可](https://huggingface.co/black-forest-labs/FLUX.2-klein-4B/blob/e7b7dc27f91deacad38e78976d1f2b499d76a294/LICENSE.md) · [GGUF 4B](https://huggingface.co/leejet/FLUX.2-klein-4B-GGUF/tree/3b1f5a9dc3abb32238b053aeb3d823c30afdacbd) · [Qwen3-4B](https://huggingface.co/unsloth/Qwen3-4B-GGUF/tree/22c9fc8a8c7700b76a1789366280a6a5a1ad1120) · [分离 VAE](https://huggingface.co/Comfy-Org/flux2-klein-4B/tree/5b3abca5c0dc1ecd4eaf3340868d09063fc1c965) · [Metal 运行时发布](https://github.com/leejet/stable-diffusion.cpp/releases/tag/master-1221-9e2415c) · [MFLUX 固定版本测量](https://github.com/mflux-community/mflux/blob/v.0.24.0/src/mflux/models/flux2/README.md#small-text-encoder)

Apple Silicon Mac 26.5.1 已对完整运行时压缩包重新计算 SHA-256，并完成 `sd-cli --version`、`sd-cli --help` 启动检查，两次均返回 0。程序报告提交 `9e2415c`。Mach-O ARM64 构建所需最低系统为 26.0。

已查阅下载包内的五份许可文件。`stable-diffusion.cpp.txt` 为 Leejet 的 MIT 许可，`ggml.txt` 为 ggml 作者的 MIT 许可，`boringssl.txt` 含完整 Apache 许可及组件声明，`libwebm.txt` 和 `libwebp.txt` 含 Google 的再分发条款。安装器完整展开官方压缩包，原许可与编译好的文件保存在同一目录。[运行时发行归档](https://github.com/leejet/stable-diffusion.cpp/releases/tag/master-1221-9e2415c)

官方 Klein 4B 使用说明同时列出了本次采用的 GGUF 主模型、Qwen3-4B 编码器和 VAE。发布方的图像编辑示例采用参考图、Euler、CFG 1 与 4 步。应用还提供原片条件和强度调节。

两条后端的控制范围有区别。轻量网络按归一化的用户权重混合潜在风格编码。FLUX 将零权重参考排除，将有效参考图作为真正的条件输入，并用文字百分比表达各图的相对风格侧重。不能据此承诺精确的像素混合百分比。

## 安装与成片复核

2026 年 12 月 16 日在独立目录重新安装 Metal 推理程序。使用通过完整 SHA-256 校验的三个本机模型文件副本，并核对上游文件、大小和分段下载响应。此次没有重复下载全部模型。使用随包示例人像和两张参考照片，本机生成了 384 × 256 像素的图层。观测到 3 步采样，用时 19.467 秒。时间取决于机器、图像和采样强度。

强度较高时，原始生成层可能改变发丝、表情和背景细节，肤色也会受环境光影响。默认保护人物，放大检查手部与面部的遮挡边界。必要时补画保护区、降低强度或放弃这一版。保留高分辨率的原始照片不代表低分辨率生成层会还原所有细节。

在本目录运行 `python3 -B tests/gen_quality.py --engine fast` 复测参考权重。运行 `python3 -B tests/gen_flux_directions.py` 比较冷光和暖光，或加 `--multi-reference` 检查四张参考图。测试使用示例图，实际渲染结果只保存在本机。详见[功能报告](TEST_REPORT.md)和[环境说明](DEVELOPMENT.md)。
