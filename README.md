# AI Color Grading Studio

**AI 驱动、纯前端本地 GPU 执行的专业照片与视频调色平台（Mobile First · Local First · Privacy First）**

> **核心思想**：多模态 AI（Gemini / ChatGPT / Claude 等）负责理解画面、审美分析与调色决策；用户设备本地 **WebGPU / WebGL 2.0 双浮点 GPU 引擎** 负责照片与视频的真实、高精度、非破坏性渲染与本地导出。无内置假样片、原始照片与视频永不上传至应用服务器。

线上地址：**`https://web.alenli.cn/about/color-studio/`**（挂载于博客 `/about` 入口下，独立 PWA 作用域）

---

## 核心特性（Phase 1–3 已完整实现）

### 1. 开放统一协议与外部 AI 闭环（CGP v1.2.0）
- **Color Grading Protocol (CGP v1.2.0)**：版本化开放 JSON 协议（`capability_profile: "phase3-photo-video-v3"`），完全向后兼容 CGP v1.0 / v1.1，统一覆盖照片与视频调色参数及相机 Log/HDR 输入转换（`input_profile`）。
- **4 种 AI 调色模式 + 视频关键帧闭环**：
  - **AI 智能推荐（默认）**：自动分析场景、主体、曝光、光线、色彩、白平衡、肤色、动态范围与问题，生成 3–5 套自适应差异化方案。
  - **用户指定风格 / 参考图调色 / AI 二次优化**：支持自然语言风格、参考图色彩迁移以及基于当前稀疏 JSON 与「Before | After 前后对比拼图」的迭代微调。
  - **视频多帧 Contact Sheet 与跨镜头一致性**：本地均匀（4/6 帧）或手动抽取视频关键帧并一键生成带时间戳标号的 Contact Sheet 拼图，配合视频专用 Prompt 兼顾全片色彩连贯性与跨镜头一致性。
- **9 款内置纯参数风格预设**：不内置任何示例样片，直接将专业参数套用于用户导入的照片或视频；**再次点击当前已激活的预设、AI 推荐方案或 LUT 即可一键恢复原片**。
- **两阶段容错安全解析 & `#cgp=...` 无后端配方分享**：直接粘贴带 Markdown 代码块与说明文字的 AI 回复；绝不 `eval`；自动修复尾逗号/注释/别名并安全 Clamp。

### 2. 双后端专业 GPU 调色引擎（WebGPU 渐进增强 + WebGL 2.0）
- **WebGPU（WGSL）+ WebGL 2.0（GLSL ES 3.00）**：统一 `RenderBackend` 接口，自动探测硬件 WebGPU 并过滤软件回退，支持手动切换与无缝回退；视频播放采用 `texSubImage2D` / `copyExternalImageToTexture` 原地零分配帧更新。
- **相机 Log / HDR 输入色彩转换（IDT）**：内置精确数学反演与 D65 色域矩阵，支持 **Rec.709、Apple Log、Sony S-Log3 (S-Gamut3.Cine)、Canon C-Log3 (Cinema Gamut)、DJI D-Log M**，以及 **HLG (BT.2100) / PQ (HDR10)** 的诚实 SDR Tone Mapping。
- **完整专业照片与视频调色工具链**：
  - 线性光基础光影（曝光、对比度、高光、阴影、白/黑场、鲜明度、褪色）；
  - OKLab 感知色彩（色温、色调、白平衡吸管、肤色保护自然饱和度、饱和度）；
  - **Adobe RGB (1998) / Display P3 / sRGB** 输入色域识别与覆盖、实时 **目标色域软打样（Soft Proofing）** + **洋红斜纹超色域警告**；
  - 8 色平滑余弦窗 HSL 混合器、Fritsch-Carlson 单调三次样条 RGB/单通道曲线、4 分区专业色轮、`.cube` 3D LUT 四面体插值（附 4 款内置原创 LUT）；
  - **多 Pass 空间卷积滤镜**：保边双边降噪（Bilateral Denoise）、暗通道去雾（Dehaze）、双尺度高斯频段分离清晰度（Clarity）& 纹理（Texture）、亮度反锐化（USM）、暗角、尺度无关胶片颗粒；
  - 非破坏旋转/翻转/±45° 防黑边拉直/画幅裁剪、实时 RGB/亮度直方图、溢出斑马纹、长按原片、分屏对比、AI 方案 A/B 互比、Undo/Redo 历史。

### 3. 本地视频调色导出、真实 RAW 解码与批量处理
- **本地视频实时调色与逐帧导出（Phase 3）**：
  - 支持本地导入 **MP4 / MOV / WebM（H.264 / HEVC）**，实时 GPU 渲染播放、逐帧步进、进度拖拽与静音控制，通过 `mp4box` 自动解析容器编码、`colr` 色彩标签与音轨信息。
  - 优先采用 **WebCodecs `VideoEncoder` + `mp4box` 解复用 + `mp4-muxer` MP4 封装** 实现逐帧 GPU 重编码（支持分辨率/帧率/码率控制、**零重编码无损保留原 AAC/Opus 音轨**、实时进度与取消，**无需 `SharedArrayBuffer` / COOP-COEP**）；不支持 WebCodecs 的浏览器自动降级至 `MediaRecorder` 并诚实提示。
- **LibRaw 0.22.1 WASM 真实相机 RAW / Apple ProRAW 解码**：独立按需 Web Worker 解码 `.dng`、`.arw`、`.cr2` / `.cr3`、`.nef`、`.raf`、`.rw2` 等真实传感器数据（AHD 去马赛克，绝不冒用内嵌 JPEG 预览图）。
- **多图批量处理 & 高质量照片导出**：支持一次多选/追加多张照片、底部胶片切换条、一键同步 CGP 方案与本地零依赖 **STORE ZIP 打包导出**；单图支持 `JPEG` / `8-bit & 真 16-bit 无损 PNG` / `WebP`、自适应 Halo Overlap 分块导出、保留 ICC/EXIF 与一键清除 GPS 隐私。
- **移动端优先与离线 PWA**：iPhone Safari 安全区适配、IndexedDB 草稿防丢恢复、移动端优先系统分享入相册、纯前端零上传离线运行。

---

## 项目目录结构

```text
AI_Color_Grading_Studio/
├── docs/
│   ├── implementation_plan.md   # Phase 1–4 完整架构与实施计划
│   ├── cgp-v1-spec.md           # CGP v1.2.0 协议规范、JSON Schema、Prompt 与示例
│   ├── color-pipeline.md        # 色彩空间、Log/HDR IDT、10 阶段+多 Pass 管线文档
│   └── compatibility.md         # 浏览器、照片/RAW/视频格式与能力边界说明
├── public/
│   ├── cover.svg                # 博客 /about 入口卡片封面
│   ├── icons/                   # PWA 图标与 Apple Touch Icon
│   └── luts/                    # 4 款内置原创 .cube 3D LUT（无内置假样片）
├── src/
│   ├── core/
│   │   ├── cgp/                 # CGP v1.2 类型、默认值、Zod 容错解析器、9 款纯参数预设、URL Hash 编解码
│   │   ├── color/               # sRGB/P3/Adobe RGB/OKLab/相机 Log&HDR IDT 数学、样条、LUT、ICC+EXIF、16-bit PNG
│   │   ├── engine/              # RenderBackend、WebGL2 + WebGPU(WGSL)、TiledExporter、VideoExporter、直方图、缩略图队列
│   │   ├── media/               # 照片/HEIC/LibRaw WASM Worker 解码、视频能力探测、mp4box 解析、视频解码与关键帧拼图
│   │   ├── prompt/              # 4 模式照片与视频 Contact Sheet AI Prompt 引擎 & JSON Schema 生成器
│   │   └── storage/             # IndexedDB 草稿/项目/预设持久化、零依赖 STORE ZIP 打包器
│   ├── store/                   # Zustand 状态管理（照片/视频/批量/软打样/Log IDT/后端切换/Undo-Redo）
│   └── ui/                      # 响应式组件、照片+视频统一 GPU 视口、9 大面板与 5 大工作流弹窗
├── tests/
│   ├── unit/                    # CGP v1.2、色彩科学（含 Adobe RGB/16-bit PNG/7 种 Log IDT）、元数据/ZIP/视频/Prompt 单测
│   ├── integration/             # IndexedDB、Undo/Redo、预设二次点击复原、Log IDT 与批量同步集成测试
│   └── e2e/                     # Playwright 真实浏览器 GPU、多 Pass 分块、LibRaw DNG、批量 ZIP、真实 MP4 播放/导出与隐私 E2E
└── deploy/                      # 博客 Nginx 子路径一键发布 + Cloudflare Pages / Vercel / GitHub Pages 配置
```

---

## 本地启动、测试与构建命令

```bash
# 1. 安装依赖
npm install

# 2. 启动本地开发服务器（--host 支持同局域网手机真机扫码/IP 访问调试）
npm run dev

# 3. 运行类型检查 + 单元/集成测试 + 生产构建（一键验证）
npm run verify

# 4. 单独运行单元测试与集成测试 (Vitest)
npm test

# 5. 运行真实浏览器 GPU / WASM / WebCodecs 视频端到端测试 (Playwright)
npx playwright install chromium
npm run test:e2e

# 6. 构建自有博客子路径版本并发布上线
npm run build:blog
bash deploy/blog-server/deploy.sh
```

---

## 相关技术文档

- [CGP v1.2.0 协议规范、JSON Schema 与 AI Prompt](file:///Users/alen/project/AI_Color_Grading_Studio/docs/cgp-v1-spec.md)
- [核心色彩管线、Log/HDR IDT 与 GPU 调色算法文档](file:///Users/alen/project/AI_Color_Grading_Studio/docs/color-pipeline.md)
- [浏览器、照片/RAW/视频格式与兼容性说明](file:///Users/alen/project/AI_Color_Grading_Studio/docs/compatibility.md)
- [Phase 1–4 总体架构与实施计划](file:///Users/alen/project/AI_Color_Grading_Studio/docs/implementation_plan.md)

---

## 自动化验收测试结果（Phase 1–3）

- **TypeScript 严格类型检查** (`npm run typecheck`): **0 errors**
- **Vitest 单元测试与集成测试** (`npm test`): **4 suites / 27 tests passed (100%)**
  - CGP v1.2 解析、Markdown 提取、容错修复、空间滤镜与 `input_profile` Log/HDR 别名校验、URL Hash 配方编解码
  - sRGB / Linear / OKLab / Display P3 / Adobe RGB (1998) / **7 种相机 Log & HDR IDT（18% 中灰精确反演 + D65 行和为 1 矩阵）**、单调样条、`.cube` 3D LUT、防黑边拉直与 **16-bit PNG** 编码校验
  - JPEG EXIF/ICC/GPS 擦除、PNG `iCCP`、RAW 与 MP4/MOV/WebM 容器/编码/Log 嗅探、STORE ZIP 打包、视频关键帧时间戳、照片与视频 Contact Sheet AI Prompt 与直方图统计
  - IndexedDB 持久化、Undo/Redo、预设二次点击复原、Log IDT 保持与批量队列同步集成测试
- **Playwright 真实 Chromium GPU / WASM / WebCodecs 端到端测试** (`npm run test:e2e`): **9 passed / 0 failed**
  - 默认参数恒等性：`maxAbsDiff === 0`（65,536 像素零色差）
  - 9 分块多 Pass 空间滤镜导出（Clarity/Texture/Dehaze/Denoise/Sharpness）vs 单 Pass 预览：`meanDiff < 0.5/255`，接缝 `<= 2/255`
  - 真 16-bit PNG + Adobe RGB 导出回读、真实 **LibRaw 0.22.1 WASM** 64×64 RGGB Bayer DNG AHD 去马赛克解码与损坏 RAW 诚实拒绝对照
  - **Apple Silicon Metal-3 真实硬件 WebGPU 一致性验证**：恒等性 `mean=0 / max=0`、单 Pass `mean=0 / max=0`、多 Pass 空间滤镜 `mean=0.0004/255`、**全部 7 种 Log/HDR IDT 误差均为 `0/255`**，零验证错误
  - **真实视频全流程 E2E（桌面 1440×900 + 移动 390×844）**：浏览器本地合成真实 H.264 + 音轨 MP4 → 导入实时 GPU 播放与进度控制 → 7 种 Log/HDR GPU IDT 与 CPU 数学误差 `<= 2/255` → 4 帧关键帧抽取 & Contact Sheet 拼图 → **WebCodecs 逐帧调色导出 MP4（验证无损音轨保留与导出帧黑白调色像素生效）** → 零横向溢出 & **零外发/零上传隐私审计**

---

## 后续路线图

- **Phase 4（可选 BYOK AI 自动化）**：支持用户自带 API Key（Gemini / ChatGPT / Claude），在明示隐私边界的前提下实现一键 AI 调色、参考图自动匹配与对话式连续微调。
