# 浏览器、格式与色彩管理兼容性说明

本项目坚持 **Progressive Enhancement & 诚实披露能力边界**：所有宣称支持的能力均基于真实解码、GPU 渲染与导出实现，不对未实装格式做虚假宣传。

---

## 1. 浏览器与设备兼容矩阵（Phase 1）

| 平台 / 浏览器 | GPU 调色引擎 | HEIC 解码路径 | Display P3 预览/导出 | 相册/文件导出方式 | 离线 PWA |
| --- | --- | --- | --- | --- | --- |
| **iPhone Safari (iOS 16+)** | WebGL 2.0 (Metal 加速) | 原生硬件解码（零 WASM 下载） | 预览支持 P3；JPEG/PNG 导出保留源 ICC | 优先系统分享面板 (`navigator.share`) 直接「存储图像」进相册，辅以下载 | 支持「添加至主屏幕」独立运行 |
| **iPadOS / macOS Safari** | WebGL 2.0 | 原生硬件解码 | 支持 P3 预览与源 ICC 保留 | 系统分享面板 / 文件下载 | 支持 |
| **Android Chrome (110+)** | WebGL 2.0 | 自动懒加载 `libheif` WASM (~2MB) | 支持 P3 画布与源 ICC 保留 | 系统分享 / 下载至本地相册目录 | 支持安装 PWA |
| **桌面 Chrome / Edge** | WebGL 2.0 | 自动懒加载 `libheif` WASM | 支持 P3 画布与源 ICC 保留 | 直接文件下载 | 支持安装 PWA |
| **桌面 Firefox** | WebGL 2.0 | 自动懒加载 `libheif` WASM | 回退 sRGB 预览；导出仍保留源 ICC | 直接文件下载 | 基础离线缓存 |

> **说明**：自动化测试已覆盖 Chromium 桌面与移动触控视口（iPhone 14 Pro 尺寸）；真机 iPhone Safari 与 Android Chrome 的实机手势及超高分辨率内存压力测试建议通过局域网 `npm run dev` 或部署后的 HTTPS 静态地址在真机上完成最终验收。

---

## 2. 图片与视频格式真实支持范围

### Phase 1 已真实实现
- **图片导入**：`JPEG / JPG`、`PNG`、`WebP`、`HEIC / HEIF`（Safari 原生优先，其他浏览器动态加载 `libheif-js/wasm-bundle`）。
- **图片导出**：原始分辨率及多档缩放 `JPEG`（可调质量 60–100%）、无损 `PNG`、`WebP`；支持保留原始 ICC Profile、保留拍摄 EXIF、一键清除 GPS 位置信息。
- **3D LUT**：标准 Adobe `.cube` 3D LUT（2³–65³，四面体插值），附带 4 款原创内置 `.cube` LUT。
- **协议与配方**：CGP v1.0 JSON 导入/导出、URL Hash (`#cgp=...`) 无后端配方分享。

### 明确降级与后续阶段规划（不伪造支持）
- **相机 RAW / Apple ProRAW**（`.dng`, `.arw`, `.cr2`, `.cr3`, `.nef`, `.raf`, `.rw2`）：
  - Phase 1 导入时会明确识别文件类型并提示用户「将在 Phase 2 通过 LibRaw WASM 提供真实 RAW 解码，当前不会使用内嵌 JPEG 预览图冒充处理」。
- **iPhone HDR 照片（含 Gain Map / ISO 21496-1）**：
  - Phase 1 主动检测文件头与 XMP/ISOBMFF 中的 Gain Map 标记，在视口顶部明确显示 `HDR 增益图 · SDR 管线` 提示徽章，告知用户当前在 SDR 浮点管线处理且原始文件不被覆盖。
- **多 Pass 空间卷积滤镜**（清晰度 Clarity / 纹理 Texture / 去雾 Dehaze / 双边降噪 Denoise）：
  - 规划于 Phase 2；若外部 AI 返回的 JSON 中包含这些字段，CGP 解析器会安全忽略并向用户展示提示，不会崩溃或产生错误参数。
- **视频调色**（MP4 / MOV / H.264 / HEVC / Apple Log / S-Log / C-Log / D-Log）：
  - 规划于 Phase 3，优先采用 `WebCodecs + 纯 JS 封装器` 并以单线程 `FFmpeg.wasm` 降级，避免对 `SharedArrayBuffer` / COOP-COEP 的强依赖。

---

## 3. 移动端性能与内存保护机制

1. **双分辨率管线**：交互编辑使用自适应代理纹理（移动端上限 1600px，桌面端 2400px），高像素照片（>= 16MP）自动限缩代理边长保障 60fps；导出时独立建立分块渲染管线以原始分辨率输出。
2. **分块防 OOM**：导出按 1024×1024（移动端）或 2048×2048（桌面端）分块，渲染完立即调用 `dispose()` 释放 WebGL 上下文与纹理显存，并支持中途取消。
3. **iOS Safari 杀后台保护**：用户导入原图与编辑状态会在 450ms 防抖后自动持久化到本机 IndexedDB；从 Gemini / ChatGPT App 返回 Safari 即使标签页被系统重启，也会自动恢复原图与当前调色进度。
4. **WebGL 上下文丢失自动恢复**：完整监听 `webglcontextlost` / `webglcontextrestored`，在移动端休眠或切后台后自动重建着色器、曲线纹理、3D LUT 与源图像纹理。
