# 第三方声明

## 随包提供

- **PlayCanvas Engine 2.24.4**。`vendor/playcanvas/renderer-core.mjs` 由 WebGL 2、高斯渲染、相机和 PLY 读取所需的引擎模块编译。纳入的上游源文件未修改。上游提交 `eac1b5db64e563c0d60cc756e2d1ab993d5d2769`。原始版权声明与 MIT 全文保存在 [PlayCanvas 授权](licenses/playcanvas/LICENSE)。[上游仓库](https://github.com/playcanvas/engine/tree/eac1b5db64e563c0d60cc756e2d1ab993d5d2769) · [构建记录](vendor/playcanvas/BUILD.md)

## 单独安装或配置

PyCOLMAP 4.2.1、Brush 0.3.0、NumPy 2.5.5、Pillow 13.0.0、WorkSwarm 和本机模型不包含在安装包内。另行安装时，以各上游制品提供的许可证与声明为准。测试照片及其重建结果也不包含在安装包内。

- 原创 `visual_probe.swift` 及其签名的 arm64 程序调用 macOS 提供的 Apple Vision、ImageIO 和 Foundation。系统框架和系统模型由 macOS 提供。[Apple Vision](https://developer.apple.com/documentation/vision)
- 可选的 OpenCV Python 4.13.0.92 安装文件包含 MIT 授权的封装、Apache 2.0 授权的 OpenCV 与单独许可的第三方组件。FFmpeg 的许可为 LGPL v2.1，其他组件见 wheel 内声明。YuNet 2023mar 权重采用 Shiqi Yu 的 MIT 许可。[OpenCV 安装文件许可](https://pypi.org/project/opencv-python-headless/4.13.0.92/#licensing) · [YuNet 许可](https://huggingface.co/opencv/opencv_zoo/blob/d4938dfc9d4ec5d098bfa33e98b3f3345a236586/models/face_detection_yunet/LICENSE)
- SmolVLM-256M-Instruct 和固定版本 GGUF 采用 Apache 2.0。推理工具 llama.cpp b12977 采用 MIT，并附有其发布物的第三方许可。权重、投影文件、推理工具及 OpenCV wheel 由用户按说明独立获取。[原模型](https://huggingface.co/HuggingFaceTB/SmolVLM-256M-Instruct) · [固定 GGUF](https://huggingface.co/ggml-org/SmolVLM-256M-Instruct-GGUF/tree/b9e4379657e1450d04d02eec8e345667265b0a00) · [llama.cpp b12977](https://github.com/ggml-org/llama.cpp/releases/tag/b12977)
