# PlayCanvas 高斯渲染组件

随包包含 PlayCanvas Engine 2.24.4 的 WebGL 2、高斯渲染、相机和 PLY 读取组件。原版完整引擎还包含骨骼动画、音频和脚本等工作室不用的功能。本工作室只编译了渲染实际高斯快照所需的依赖图，未修改任何选入的 PlayCanvas 源文件。依许可证保留 [LICENSE](LICENSE)。

- 上游仓库 `playcanvas/engine`，标签 `v2.24.4`，提交 `eac1b5db64e563c0d60cc756e2d1ab993d5d2769`。
- 发布文件 `https://registry.npmjs.org/playcanvas/-/playcanvas-2.24.4.tgz`。
- 上游发布文件 SHA-256 `a0d9bb8fe72987ffa611bf524162e7a7088f6f81e50ad6971303f736fad4d03a`。
- 构建工具 esbuild 0.27.0，仅用于构建，不随本工作室分发。
- 下面的入口放在发布文件解压后的 `package/build/playcanvas/`，命名为 `studio-renderer-entry.mjs`。

```js
export { AppBase } from './src/framework/app-base.js';
export { AppOptions } from './src/framework/app-options.js';
export { Asset } from './src/framework/asset/asset.js';
export { Entity } from './src/framework/entity.js';
export { CameraComponentSystem } from './src/framework/components/camera/system.js';
export { GSplatComponentSystem } from './src/framework/components/gsplat/system.js';
export { PlyParser } from './src/framework/parsers/ply.js';
export { WebglGraphicsDevice } from './src/platform/graphics/webgl/webgl-graphics-device.js';
export { Color } from './src/core/math/color.js';
export { Vec3 } from './src/core/math/vec3.js';
```

```shell
esbuild studio-renderer-entry.mjs --bundle --minify --format=esm --platform=browser --target=es2022 --legal-comments=none --outfile=renderer-core.mjs
```

运行时渲染器只读取同源工作区的快照。包内没有示例三维模型、远程脚本或模型权重。
