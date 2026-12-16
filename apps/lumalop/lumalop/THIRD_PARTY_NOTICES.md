# 第三方材料与署名

绒光修图的工作台、编辑器、数据结构、搭档接口、兔子插画和图标为本项目制作。示例照片来自以下摄影师，用于演示打开照片、局部调整和参考配色。人物和摄影师均未为本应用代言。

| 本地资源 | 摄影者与原作 |
| --- | --- |
| assets/flower-portrait.jpg | RDNE Stock project，[持粉花的人像](https://www.pexels.com/photo/a-woman-with-short-hair-holding-pink-flower-while-looking-at-the-camera-8183927/) |
| assets/afternoon.jpg | Eddie O.，[午后咖啡](https://www.pexels.com/photo/aesthetic-coffee-scene-with-afternoon-sunlight-30373229/) |
| assets/blue-hour.jpg | eberhard grossgasteiger，[黎明湖面](https://www.pexels.com/photo/serene-mountain-lake-reflection-at-dawn-29609552/) |

照片依据 [Pexels License](https://www.pexels.com/license/) 使用，原摄影者保留相关权利。图片以适合示例的 JPEG 尺寸提供。请注意许可对素材转售、暗示认可、商标使用及人物呈现的限制。

## 神经风格生成

Google Magenta Arbitrary Image Stylization v1 的 [Prediction](https://www.kaggle.com/models/google/arbitrary-image-stylization-v1/tfLite/256-fp16-prediction/1) 和 [Transfer](https://www.kaggle.com/models/google/arbitrary-image-stylization-v1/tfLite/256-fp16-transfer/1) 为 Google 发布的 LiteRT 256 FP16 第 1 版权重。两份原始文件只更改了文件名，分别为 `generative/prediction.tflite` 和 `generative/transfer.tflite`。详见 [Apache License 2.0 全文](licenses/magenta/LICENSE) 和 [本机生成说明](generative/使用说明.md)。

## 本机通信

[websocket-client 1.8.0](https://github.com/websocket-client/websocket-client/tree/v1.8.0) 原始文件声明 Copyright 2024 engn33r。随包提供的 `scripts/vendor/websocket/*.py` 共 13 个模块，保留原始文件、版权头和[完整 Apache License 2.0](licenses/websocket-client/LICENSE)。未改动代码。

以上两项的上游分发物均未附单独的 NOTICE。Apple Vision、WorkSwarm、可选推理程序及专用本机语言模型由运行环境提供。安装生成依赖会访问上游发布站点。图片编辑及推理在本机运行。
