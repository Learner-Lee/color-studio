# AI Color Grading Studio

**AI 驱动、纯前端本地 GPU 执行的专业照片与视频调色平台（Mobile First · Local First · Privacy First）**

> **核心思想**：多模态 AI（Gemini / ChatGPT / Claude 等）负责理解画面、审美分析与调色决策；用户设备本地 **WebGPU / WebGL 2.0 双浮点 GPU 引擎** 负责照片与视频的真实、高精度、非破坏性渲染与本地导出。无内置假样片、原始照片与视频永不上传至应用服务器。

线上地址：**`https://web.alenli.cn/about/color-studio/`**（挂载于博客 `/about` 入口下，独立 PWA 作用域）

---

## 核心特性（Phase 1–4 + LUMA Stage L1 全部实现）

### 1. 开放统一协议、零 Key 手动闭环与可选 BYOK 自动化（CGP v2.0.0）
- **Color Grading Protocol (CGP v2.0.0)**：版本化开放 JSON 协议（`capability_profile: "luma-v4-optical"`），100% 零告警向后兼容 CGP v1.0 / v1.1 / v1.2，统一覆盖照片/视频调色参数、相机 Log/HDR 输入转换（`input_profile`）及 LUMA 电影级光学影调（`tone.{filmic_shoulder, shadow_toe, local_contrast}`、`details.{bloom, anti_oversharpen, color_denoise}`）。
- **零 Key 外部手动模式（默认）**：一键复制 Prompt + 本地导出轻量化分析图 / 视频关键帧 Contact Sheet，切去 Gemini / ChatGPT / Claude 粘贴 JSON 即可本地 GPU 渲染，**未主动启用 BYOK 时永远 0 外网请求**。
- **可选 BYOK（自带 API Key）AI 自动化（Phase 4）**：
  - **多模型纯前端直连**：原生支持 **Google Gemini**（`x-goog-api-key` 请求头）、**OpenAI / 兼容接口**（可自定义 Base URL 与 Model ID）及 **Anthropic Claude**（`anthropic-dangerous-direct-browser-access: true` + 诚实 CORS 指引），绝不内置开发者 Key，无任何业务后端。
  - **本地加密密钥库与发送前隐私闸门**：API Key 默认仅存于内存会话，可选基于 **Web Crypto API（PBKDF2-SHA256 + AES-256-GCM）** 本地加密持久化并支持一键清空（绝不写入项目/配方 JSON 或 URL Hash）；每次发起 BYOK 请求前强制弹出审查确认窗口，明示目标服务商域名、Prompt 与所有经 Canvas 重编码剥离 EXIF/GPS 的 ≤1280px 压缩分析图/参考图/前后对比图，原图与原视频永不外传，支持 `AbortController` 随时取消。
  - **四大自动化工作流与自动画质质检**：支持一键自动智能推荐、自然语言指定风格、参考图自动色彩匹配、多轮对话式连续迭代微调（每轮可一键应用/撤销），并在返回后结合实时直方图自动检测过曝、死黑、过饱和、肤色偏色与反相曲线，提供「一键本地软修正」与「AI 自动纠偏重生成」。
- **9 款内置纯参数风格预设**：不内置任何示例样片，直接将专业参数套用于用户导入的照片或视频；**再次点击当前已激活的预设、AI 推荐方案或 LUT 即可一键恢复原片**。
- **两阶段容错安全解析 & `#cgp=...` 无后端配方分享**：直接粘贴带 Markdown 代码块与说明文字的 AI 回复；绝不 `eval`；自动修复尾逗号/注释/别名并安全 Clamp。

### 2. 双后端专业 GPU 调色引擎（WebGPU 渐进增强 + WebGL 2.0）
- **WebGPU（WGSL）+ WebGL 2.0（GLSL ES 3.00）**：统一 `RenderBackend` 接口，自动探测硬件 WebGPU 并过滤软件回退，支持手动切换与无缝回退；视频播放采用 `texSubImage2D` / `copyExternalImageToTexture` 原地零分配帧更新。
- **相机 Log / HDR 输入色彩转换（IDT）**：内置精确数学反演与 D65 色域矩阵，支持 **Rec.709、Apple Log、Sony S-Log3 (S-Gamut3.Cine)、Canon C-Log3 (Cinema Gamut)、DJI D-Log M**，以及 **HLG (BT.2100) / PQ (HDR10)** 的诚实 SDR Tone Mapping。
- **真端到端 Display P3 广色域与 OKLab 保色相压缩（LUMA Stage L1）**：解码前先嗅探原始 ICC，支持 `{ colorSpace: 'display-p3' }` 画布解码与 WebGL2/WebGPU 广色域纹理直传；跨色域输出采用 CSS Color 4 标准 8 步 OKLab 色度二分软色域压缩（色相漂移 `< 0.1°`）；支持 **Adobe RGB (1998) / Display P3 / sRGB** 实时软打样与超色域警告。
- **电影级光学影调与去手机数码味（LUMA Stage L1）**：
  - **Filmic Shoulder**（高光肩部柔顺滚降 + 自然退饱和，Monk 10 级肤色浮点色相零漂移）、**Shadow Toe**（重塑 Smart HDR 发灰暗部扎实黑位）、**Local Contrast**（宽半径立体光影层次）；
  - **多 Pass 光学空间滤镜**：独立亮部可分离 **Optical Bloom**（含 `96px` Halo 分块零接缝导出）、边缘感知 **Anti-Oversharpen**（客观降低手机数码锐化白边光晕）、色度独立 **Color Denoise**、保边双边降噪、暗通道去雾、清晰度、纹理、USM 锐化、暗角与尺度无关胶片颗粒。
- **48MP / 24MP 高像素按需内存保护**：超过 `12MP` 的照片在编辑阶段自动释放全分辨率画布、导出时按需重解码分块渲染并即时销毁，避免 iPhone 高像素素材触发 Safari 内存溢出。
- **完整专业照片与视频调色工具链**：
  - 线性光基础光影（曝光、对比度、高光、阴影、白/黑场、鲜明度、褪色）与 OKLab 肤色保护自然饱和度、白平衡吸管；
  - 8 色平滑余弦窗 HSL 混合器、Fritsch-Carlson 单调三次样条 RGB/单通道曲线、4 分区专业色轮、`.cube` 3D LUT 四面体插值（附 4 款内置原创 LUT）；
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
│   │   ├── ai/                  # Phase 4 BYOK 多模型适配器、PBKDF2+AES-GCM 加密密钥库、脱敏负载构建与画质自动质检/软修正
│   │   ├── cgp/                 # CGP v1.2 类型、默认值、Zod 容错解析器、9 款纯参数预设、URL Hash 编解码
│   │   ├── color/               # sRGB/P3/Adobe RGB/OKLab/相机 Log&HDR IDT 数学、样条、LUT、ICC+EXIF、16-bit PNG
│   │   ├── engine/              # RenderBackend、WebGL2 + WebGPU(WGSL)、TiledExporter、VideoExporter、直方图、缩略图队列
│   │   ├── media/               # 照片/HEIC/LibRaw WASM Worker 解码、视频能力探测、mp4box 解析、视频解码与关键帧拼图
│   │   ├── prompt/              # 4 模式照片与视频 Contact Sheet AI Prompt 引擎 & JSON Schema 生成器
│   │   ├── quality/             # LUMA 客观画质评测基准（溢出/Monk 肤色稳定度/OKLab 广色域色相/Halo/Banding/PSNR）
│   │   └── storage/             # IndexedDB 草稿/项目/预设持久化、零依赖 STORE ZIP 打包器
│   ├── store/                   # Zustand 状态管理（照片/视频/批量/软打样/Log IDT/BYOK 对话与质检/Undo-Redo）
│   └── ui/                      # 响应式组件、照片+视频统一 GPU 视口、9 大面板、隐私审查闸门与工作流弹窗
├── tests/
│   ├── unit/                    # CGP v2.0、色彩科学（含 Adobe RGB/16-bit PNG/7 种 Log IDT）、LUMA 光学基准、BYOK/加密库/质检、元数据/ZIP/视频/Prompt 单测
│   ├── integration/             # IndexedDB、Undo/Redo、预设二次点击复原、Log IDT、批量同步与 BYOK 会话/密钥库/对话撤销集成测试
│   └── e2e/                     # Playwright 真实浏览器 GPU、多 Pass 分块、LibRaw DNG、批量 ZIP、MP4 播放导出、BYOK 隐私闸门与质检 E2E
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

- [CGP v2.0.0 协议规范、JSON Schema 与 AI Prompt](file:///Users/alen/project/AI_Color_Grading_Studio/docs/cgp-v1-spec.md)
- [核心色彩管线、LUMA 光学影调、Log/HDR IDT 与 GPU 调色算法文档](file:///Users/alen/project/AI_Color_Grading_Studio/docs/color-pipeline.md)
- [浏览器、照片/RAW/视频格式与兼容性说明](file:///Users/alen/project/AI_Color_Grading_Studio/docs/compatibility.md)
- [Phase 1–4 与 LUMA Stages L1–L4 总体架构与实施计划](file:///Users/alen/project/AI_Color_Grading_Studio/docs/implementation_plan.md)

---

## 自动化验收测试结果（Phase 1–4 + LUMA Stage L1 全量通过）

- **TypeScript 严格类型检查** (`npm run typecheck`): **0 errors**
- **Vitest 单元测试与集成测试** (`npm test`): **6 suites / 37 tests passed (100%)**
  - CGP v2.0 解析、Markdown 提取、容错修复、光学影调与 `input_profile` Log/HDR 别名校验、1.x 向后兼容与 URL Hash 配方编解码
  - sRGB / Linear / OKLab / Display P3 / Adobe RGB (1998) / **7 种相机 Log & HDR IDT（18% 中灰精确反演 + D65 行和为 1 矩阵）**、单调样条、`.cube` 3D LUT、防黑边拉直与 **16-bit PNG** 编码校验
  - **LUMA Stage L1 光学与画质评测单测**：CSS Color 4 8 步 OKLab 软色域压缩（Display P3 主色漂移 `< 0.1°`）、Filmic Shoulder 渐近压缩与 18% 中灰零偏移、Shadow Toe 暗部锚定、Monk MST-1..10 肤色稳定度、Halo 振铃能量、Banding 断层检出及 2.0 稀疏增量往返
  - **Phase 4 BYOK 核心测试**：Gemini / OpenAI 兼容 / Anthropic Claude 请求构造与错误分类（401/429/CORS/Abort）、PBKDF2+AES-GCM 加密密钥库加解密与防篡改、附件隐私剥离强校验、画质自动质检与确定性本地软修正
  - JPEG EXIF/ICC/GPS 擦除、PNG `iCCP`、RAW 与 MP4/MOV/WebM 容器/编码/Log 嗅探、STORE ZIP 打包、视频关键帧时间戳、照片与视频 Contact Sheet AI Prompt 与直方图统计
  - IndexedDB 持久化、Undo/Redo、预设二次点击复原、Log IDT 保持、批量队列同步与 BYOK 会话/加密库/多轮对话撤销集成测试
- **Playwright 真实 Chromium GPU / WASM / WebCodecs / BYOK / LUMA 端到端测试** (`npm run test:e2e`): **12 passed / 0 failed**
  - 默认参数恒等性：`maxAbsDiff === 0`（65,536 像素零色差）；9 分块多 Pass 与 **4 分块全光学（含 96px Optical Bloom Halo）** 导出均实现零拼缝一致性
  - **LUMA Stage L1 GPU 光学基准 E2E**：验证 Filmic Shoulder 高光滚降、Shadow Toe 重塑扁平暗部同时保持全部 10 级 Monk 肤色浮点色相漂移 `< 0.5°`、Optical Bloom 光学辉光扩散、Anti-Oversharpen 客观降低边缘光晕能量 `> 15%`、Color NR 消除高 ISO 色度杂色 `> 55%`
  - 真 16-bit PNG + Adobe RGB 导出回读、真实 **LibRaw 0.22.1 WASM** 64×64 RGGB Bayer DNG AHD 去马赛克解码
  - **Apple Silicon Metal-3 真实硬件 WebGPU 一致性验证**：恒等性、单 Pass、含全部 LUMA L1 光学参数的多 Pass 及全部 7 种 Log/HDR IDT 相对 WebGL 2.0 均为 **`0/255`**，Display P3→sRGB OKLab 软色域压缩误差 `mean = 0.028/255`，零控制台报错
  - **真实视频全流程 E2E（桌面 1440×900 + 移动 390×844）**：本地合成 H.264 + 音轨 MP4 → 实时 GPU 播放 → 7 种 Log/HDR IDT → 4 帧 Contact Sheet → WebCodecs 逐帧重编码与无损音轨保留
  - **Phase 4 BYOK 自动化与隐私红线 E2E（桌面 + 移动 390px）**：默认零 Key 模式依然 **0 外网请求**；Mock 拦截验证 Gemini / OpenAI 参考图匹配 / Claude 多轮对话与撤销；校验真实 Web Crypto AES-GCM 密文无明文 Key；验证发送前隐私闸门拦截所有未确认请求且外发 JPEG ≤1280px **完全剥离人工注入的假 GPS 字节**；验证高风险过曝/倒置曲线由 0 分自动质检并通过一键本地软修正恢复为 100 分通过

---

## 全部阶段状态

- Phase 1（核心照片调色平台）：✅ 已完成并上线
- Phase 2（进阶专业照片调色：LibRaw WASM / 多 Pass / WebGPU / 批量 / Adobe RGB & 16-bit PNG）：✅ 已完成并上线
- Phase 3（本地视频调色引擎：GPU 实时播放 / 7 种 Log&HDR IDT / 关键帧拼图 / WebCodecs 无损音轨导出）：✅ 已完成并上线
- Phase 4（可选 BYOK AI 自动化：多模型直连 / AES-GCM 密钥库 / 隐私审查闸门 / 对话微调 / 自动质检与修正）：✅ 已完成并上线
- LUMA Stage L1（真 Display P3 + OKLab 8 步软色域压缩 / Filmic Shoulder & Shadow Toe / Optical Bloom / Anti-Oversharpen / Color NR / 48MP 按需内存保护 / 客观画质基准）：✅ 已完成并上线
- LUMA Stage L2–L4（本地图像分析与纯本地自动直出 + 12 自适应原创风格 / 端侧人像语义分割肤色保护 / 极简直出双模式与个人审美学习）：🗓️ 规划就绪，按阶段推进
