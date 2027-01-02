# 浏览器、格式与色彩管理兼容性说明

本项目坚持 **Progressive Enhancement & 诚实披露能力边界**：所有宣称支持的能力均基于真实解码、GPU 渲染与导出实现，不对未实装格式做虚假宣传。

---

## 1. 浏览器与设备兼容矩阵（Phase 1–4 + LUMA Stage L1）

| 平台 / 浏览器 | GPU 调色引擎 | 照片 / RAW 解码路径 | 本地视频播放与导出路径 | 广色域与高位深导出 | 离线 PWA |
| --- | --- | --- | --- | --- | --- |
| **iPhone Safari (iOS 16.4+)** | WebGL 2.0 (Metal 加速)；新版自动启用 WebGPU | HEIC 原生解码 + **真 Display P3 画布解码/上传**；>12MP (24/48MP) 自动启用按需内存保护；RAW/ProRAW 按需启动单线程 **LibRaw WASM** Worker | H.264 / HEVC 原生播放；优先 **WebCodecs + 纯 JS MP4 封装（无损音轨）**，旧系统回退 MediaRecorder | 端到端 Display P3 + OKLab 8 步保色相软色域压缩；照片支持 16-bit PNG & ICC；视频支持 Log/HDR→SDR | 支持添加至主屏幕独立运行 |
| **iPadOS / macOS Safari** | WebGL 2.0 / WebGPU (Apple Metal) | HEIC 原生 + 真 Display P3 画布解码；RAW 走 LibRaw WASM Worker | H.264 / HEVC 原生播放 + WebCodecs MP4 无损音轨导出 | 支持端到端 P3 / Adobe RGB 软打样与 16-bit PNG | 支持 |
| **Android Chrome (113+)** | **WebGPU** 硬件优先，自动回退 WebGL 2.0 | HEIC 懒加载 `libheif` WASM；支持 Display P3 画布（广色域屏）；RAW 走 LibRaw WASM Worker | H.264 播放 + WebCodecs H.264 MP4 导出（无 COOP/COEP 依赖） | 支持 P3 画布、OKLab 软色域压缩、软打样与 16-bit PNG | 支持安装 PWA |
| **桌面 Chrome / Edge (113+)** | **WebGPU** 硬件优先（自动过滤软件回退），自动回退 WebGL 2.0 | HEIC 懒加载 `libheif` WASM；支持 Display P3 画布解码/上传；RAW 走 LibRaw WASM Worker | H.264（及硬件支持时的 HEVC）播放 + WebCodecs 逐帧 MP4 导出 + 无损 AAC/Opus 音轨 | 支持端到端 P3 / Adobe RGB 软打样、超色域警告与 16-bit PNG | 支持安装 PWA |
| **桌面 Firefox** | WebGL 2.0（WebGPU 启用后自动生效） | HEIC 懒加载 `libheif` WASM；RAW 走 LibRaw WASM Worker | H.264 / WebM 播放；WebCodecs 不可用时自动切换至 MediaRecorder 降级录制 | Canvas 2D P3 受限时自动回退 sRGB 并在诊断面板诚实标注；照片支持 16-bit PNG 与源 ICC | 基础离线缓存 |

> **说明**：自动化测试已覆盖 Chromium 桌面与移动触控视口（iPhone 14 Pro 尺寸），并在真实 Apple Silicon Metal-3 硬件上验证了 WebGPU vs WebGL 2.0 单 Pass、含全部 LUMA L1 光学参数的多 Pass、Display P3→sRGB OKLab 软色域压缩及全部 7 种 Log/HDR IDT 的像素一致性；真机 iPhone Safari 与 Android Chrome 的 48MP ProRAW 及 4K 60fps 长时间视频导出建议结合线上 HTTPS 地址实机验收。

---

## 2. 图片与视频格式真实支持范围

### Phase 1–3 已真实实现
- **标准与高效图片导入**：`JPEG / JPG`、`PNG`、`WebP`、`HEIC / HEIF`（Safari 原生优先，其他浏览器按需懒加载 `libheif-js` WASM）。
- **相机 RAW / Apple ProRAW 导入（真实传感器解码）**：
  - 支持 `.dng`（含 Apple ProRAW）、`.arw`、`.cr2` / `.cr3`、`.nef` / `.nrw`、`.raf`、`.rw2`、`.orf`、`.pef`、`.srw`。
  - 通过单线程 `libraw-wasm-nothread`（LibRaw 0.22.1，**无需 `SharedArrayBuffer` / COOP-COEP 响应头**）在独立 Web Worker 中执行真实 AHD 去马赛克，**绝不使用内嵌 JPEG 缩略图冒充处理**；移动端内存受限时自动切换真实传感器半尺寸解码并如实提示。
- **视频导入、实时 GPU 预览与逐帧导出（Phase 3）**：
  - 支持本地导入 `.mp4`、`.mov`、`.m4v`、`.webm`（H.264 / HEVC / VP9 依据浏览器原生解码能力自动检测）。
  - 通过纯前端 `mp4box` 解析容器编码、帧率、分辨率、音轨与 ISO BMFF `colr`（CICP）色彩标签，自动识别 **HLG / PQ / Rec.709 / Apple Log / Sony S-Log3 / Canon C-Log3 / DJI D-Log M** 并挂载精确 GPU Log/HDR IDT。
  - **关键帧 AI 闭环**：本地均匀/手动抽取视频关键帧并拼接为 Contact Sheet JPEG，同步生成跨镜头色彩一致性 AI Prompt。
  - **本地视频导出**：优先采用 **WebCodecs `VideoEncoder` + `mp4box` 解复用 + `mp4-muxer` MP4 封装**，支持逐帧 GPU 调色、分辨率/帧率/码率调节、**零重编码无损保留原 AAC / Opus 音轨**、实时进度与随时取消；无需 `SharedArrayBuffer`，静态托管 100% 兼容。在不支持 WebCodecs 的浏览器上自动降级为 `MediaRecorder` 实时录制并透明提示。
- **图片与批量导出**：
  - 支持 `JPEG` / `8-bit & 真 16-bit 无损 PNG` / `WebP`、输出色彩空间选择、保留 ICC/EXIF 并一键清除 GPS 隐私；多图批量队列支持一键同步 CGP 方案与本地 STORE ZIP 打包导出。

### 明确边界与诚实限制（绝不伪造支持）
1. **Apple ProRes（`.mov` / `apcn`, `apch`, `ap4h`）**：大多数桌面与移动浏览器（含 Chrome/Firefox/Android）**不支持** ProRes 原生硬件解码，仅部分 macOS Safari 受限支持。引擎在导入时会通过 `mp4box` 主动检出 ProRes 并在解码失败时明确建议先转码为 H.264 / HEVC MP4。
2. **10-bit HDR（HLG / PQ）视频与 iPhone HDR Gain Map 照片输出**：受限于当前浏览器 WebGL/WebGPU 常规视频编码管线，预览与导出均在高精度浮点空间完成 **BT.2100 → Rec.709 SDR Tone Mapping** 并输出标准 8-bit H.264 MP4（原始 HDR 素材永不被覆盖）；照片支持真 16-bit PNG 无损导出。
3. **非 AAC / Opus 音轨（如部分相机录制的无压缩 LPCM / AC-3 音轨）**：MP4 零重编码直通仅支持 AAC（`mp4a`）与 Opus；若遇到其他音轨编码，导出面板与结果卡片会如实提示音轨限制。
4. **个别最新机型专有高效率 RAW 压缩（如部分 Nikon HE/HE* NEF）**：若当前 LibRaw 0.22.1 无法解压，将诚实报错并建议转为标准 DNG。
5. **Phase 4 可选 BYOK 浏览器直连与 CORS 边界**：
   - **默认零 Key 手动模式**：永远 0 外网请求、无任何跨域或密钥限制。
   - **Google Gemini**：官方 REST 接口原生支持浏览器 CORS 直连，API Key 通过 `x-goog-api-key` 请求头传递（不拼入 URL）。
   - **OpenAI / 兼容网关**：支持自定义 Base URL（如 OpenRouter、One-API、自建反代或本地 `http://127.0.0.1` Ollama）；若第三方网关未开放浏览器 CORS，需在网关配置 `Access-Control-Allow-Origin` 或改用手动模式。
   - **Anthropic Claude**：自动附带官方 `anthropic-dangerous-direct-browser-access: true` 请求头；若受网络或企业策略限制，可配置自建 HTTPS 反向代理 Base URL。
   - **Web Crypto 加密密钥库**：需要安全上下文（HTTPS 或 `localhost`）；在禁用 `localStorage` 的受限无痕模式中自动回退为仅内存会话模式并诚实提示。

---

## 3. 移动端性能与内存保护机制

1. **48MP / 24MP 照片按需内存保护（LUMA Stage L1）+ 零分配视频帧更新**：编辑超过 `12MP` 的高像素照片（如 iPhone 24MP/48MP HEIC/JPEG/ProRAW）时，解码完自适应代理纹理（移动端上限 1600px，桌面端 2400px）后立即释放原分辨率 Canvas 显存/内存，仅在单图或批量全分辨率导出期间按需重解码分块渲染并即时销毁；视频播放复用 GPU 纹理通过 `texSubImage2D` / `copyExternalImageToTexture` 原地更新帧数据，直方图在播放期间节流至 5Hz 保持流畅。
2. **WebCodecs 队列背压与即时帧释放**：视频逐帧导出严格限制 `decodeQueueSize` / `encodeQueueSize <= 6`，每编码完一帧立即调用 `VideoFrame.close()` 释放硬件显存；导出结束/取消后立即销毁编码器与 GPU 上下文。
3. **自适应 Halo Overlap 分块与批量内存回收**：照片导出按 1024/2048px 分块（空间滤镜扩展 `64px`、光学 Bloom 扩展 `96px` 重叠区）；RAW Worker 与批量队列均在每张完成后立即释放 WASM 堆与原图 Canvas。
4. **iOS Safari 杀后台保护 & GPU 上下文恢复**：照片原图与工程 450ms 防抖自动持久化至 IndexedDB，同时监听 `webglcontextlost` / `webglcontextrestored` 与 WebGPU `device.lost`。
