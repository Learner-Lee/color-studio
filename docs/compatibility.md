# 浏览器、格式与色彩管理兼容性说明

本项目坚持 **Progressive Enhancement & 诚实披露能力边界**：所有宣称支持的能力均基于真实解码、GPU 渲染与导出实现，不对未实装格式做虚假宣传。

---

## 1. 浏览器与设备兼容矩阵（Phase 2）

| 平台 / 浏览器 | GPU 调色引擎 | HEIC / RAW 解码路径 | 广色域与高位深导出 | 相册 / 批量导出方式 | 离线 PWA |
| --- | --- | --- | --- | --- | --- |
| **iPhone Safari (iOS 16+)** | WebGL 2.0 (Metal 加速)；iOS 26+ 支持 WebGPU 自动启用 | HEIC 原生硬件解码；RAW/ProRAW 按需启动单线程 **LibRaw 0.22.1 WASM** Web Worker | 预览支持 P3 & 软打样；支持 16-bit PNG 与源 ICC 保留 | 单张优先系统分享入相册；批量自动本地打包 `.zip` | 支持「添加至主屏幕」独立运行 |
| **iPadOS / macOS Safari** | WebGL 2.0 / WebGPU (Apple Metal) | HEIC 原生硬件解码；RAW 走 LibRaw WASM Worker | 支持 P3 / Adobe RGB 软打样与 16-bit PNG | 系统分享面板 / 文件下载 / 批量 ZIP | 支持 |
| **Android Chrome (113+)** | **WebGPU** 硬件优先，自动回退 WebGL 2.0 | HEIC 懒加载 `libheif` WASM；RAW 走 LibRaw WASM Worker | 支持 P3 画布、软打样与 16-bit PNG | 系统分享 / 下载 / 批量 ZIP | 支持安装 PWA |
| **桌面 Chrome / Edge (113+)** | **WebGPU** 硬件优先（自动过滤软件回退），自动回退 WebGL 2.0 | HEIC 懒加载 `libheif` WASM；RAW 走 LibRaw WASM Worker | 支持 P3 / Adobe RGB 软打样、超色域警告与 16-bit PNG | 直接下载 / 批量 ZIP | 支持安装 PWA |
| **桌面 Firefox** | WebGL 2.0（WebGPU 启用后自动生效） | HEIC 懒加载 `libheif` WASM；RAW 走 LibRaw WASM Worker | 预览回退 sRGB；导出仍支持 16-bit PNG 与源 ICC | 直接下载 / 批量 ZIP | 基础离线缓存 |

> **说明**：自动化测试已覆盖 Chromium 桌面与移动触控视口（iPhone 14 Pro 尺寸），并在真实 Apple Silicon Metal-3 硬件上通过了 WebGPU vs WebGL 2.0 像素一致性验证；真机 iPhone Safari 与 Android Chrome 的超大像素（48MP ProRAW）内存压力测试建议结合线上 HTTPS 地址实机验证。

---

## 2. 图片与视频格式真实支持范围

### Phase 1 & Phase 2 已真实实现
- **标准与高效图片导入**：`JPEG / JPG`、`PNG`、`WebP`、`HEIC / HEIF`（Safari 原生优先，其他浏览器动态懒加载 `libheif-js` WASM）。
- **相机 RAW / Apple ProRAW 导入（Phase 2 真实传感器解码）**：
  - 支持 `.dng`（含 Apple ProRAW）、`.arw`（Sony）、`.cr2` / `.cr3`（Canon）、`.nef` / `.nrw`（Nikon）、`.raf`（Fujifilm）、`.rw2`（Panasonic）、`.orf`、`.pef`、`.srw`。
  - 通过单线程 `libraw-wasm-nothread`（LibRaw 0.22.1，**无需 `SharedArrayBuffer` / COOP-COEP 响应头**）在独立 Web Worker 中调用 `raw.open()` + `raw.imageData()` 执行真实 AHD 去马赛克与相机色彩矩阵还原，**绝不使用内嵌 JPEG 缩略图冒充处理**。
  - **诚实限制说明**：
    1. 个别最新机型专有高效率压缩格式（如部分 Nikon HE/HE* 压缩 NEF 或新型无损压缩变体）若当前 LibRaw 0.22.1 编译配置无法解压，引擎会明确报错并建议转为标准 DNG，绝不悄悄回退到缩略图。
    2. 移动端内存受限设备打开 48MP–61MP 超大 RAW 若触发 WASM 堆分配上限，会自动重试真实传感器 **半尺寸（`halfSize: true`）** 去马赛克解码并在信息徽章中如实告知。
- **图片与批量导出**：
  - 原分辨率及多档缩放 `JPEG`（60–100% 质量）、无损 `8-bit / 16-bit PNG`（48-bit 真 16-bit/通道 RGB PNG）、`WebP`。
  - 可选输出色彩空间（保持原图 / `sRGB` / `Display P3` / `Adobe RGB`）、保留原始 ICC Profile、保留拍摄 EXIF、一键擦除 GPS 地理位置。
  - 批量模式支持多张照片一键同步 CGP 调色方案、逐张解码+分块渲染+即时释放显存/内存，并支持纯前端零依赖 **STORE ZIP 打包**或逐张下载及中途取消。
- **3D LUT 与协议**：标准 Adobe `.cube` 3D LUT（2³–65³，四面体插值）、CGP v1.1.0（含 Clarity/Texture/Dehaze/Denoise）、URL Hash (`#cgp=...`) 无后端配方分享。

### 明确边界与后续阶段规划（不伪造支持）
- **浏览器 10-bit/12-bit 硬件显示与 HDR Gain Map 输出**：
  - 受限于当前浏览器 Canvas API，标准 2D/WebGL/WebGPU 屏幕显示仍以 8-bit/通道为主（Display P3 广色域在支持的设备上生效），但 16-bit PNG 导出直接由 GPU `RGBA32F` 浮点直出编码，保留完整的 16-bit 色彩过渡精度。
  - iPhone HDR 照片（含 Gain Map / ISO 21496-1）会被主动检出并在顶部明确标注 `HDR 增益图 · SDR 管线`，绝不覆盖原始文件。
- **视频调色（Phase 3 规划）**：
  - MP4 / MOV（H.264 / HEVC / ProRes）、Apple Log / Sony S-Log / Canon C-Log / DJI D-Log、关键帧抽取与 WebCodecs 逐帧重编码 + 音轨保留规划于 Phase 3。

---

## 3. 移动端性能与内存保护机制

1. **双分辨率管线**：交互编辑使用自适应代理纹理（移动端上限 1600px，桌面端 2400px），高像素照片自动限缩代理边长保障 60fps；导出时独立建立分块渲染管线以原始分辨率输出。
2. **自适应 Halo Overlap 分块防 OOM**：导出按 1024×1024（移动端）或 2048×2048（桌面端）分块，开启空间卷积滤镜时自动扩展 64px 重叠区渲染，渲染完立即释放 GPU 显存，并支持随时取消。
3. **RAW Worker 与批量队列内存回收**：每次 RAW 解码完毕后立即调用 `worker.terminate()` 释放 Emscripten WASM 堆；批量导出采用严格串行管线，每张照片渲染完毕即调用 `releaseDecodedMedia` 释放原图 Canvas，防止多张大图同时驻留撑爆手机内存。
4. **iOS Safari 杀后台保护 & WebGL 上下文恢复**：导入原图与编辑状态 450ms 自动防抖持久化至 IndexedDB，同时监听 `webglcontextlost` / `webglcontextrestored` 与 WebGPU `device.lost` 自动恢复。
