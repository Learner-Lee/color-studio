# AI Color Grading Studio — 架构设计与实施计划

> **核心理念**：AI 负责理解画面、审美分析与调色决策；浏览器本地 GPU 引擎负责高精度、非破坏性渲染与导出。原始素材永不上传至应用服务器。

---

## 1. 产品定位与核心设计原则

- **Mobile First**：移动端优先，重点保障 iPhone Safari（安全区、手势防误触、内存回收恢复、相册保存）与 Android Chrome 体验，同时提供独立布局的桌面端专业工作台。
- **AI First & Model Agnostic**：以版本化开放协议 **Color Grading Protocol (CGP)** 连接任意多模态大模型（Gemini / ChatGPT / Claude 等），Phase 1 采用「外部 AI + 本地引擎」零 Key 分离架构，Phase 4 可扩展用户自带 Key（BYOK）自动化模式。
- **Local First & Privacy First**：纯前端静态架构，无业务后端与数据库，不接入默认追踪 SDK，原始照片与视频完全在本地处理。
- **Non-destructive & Professional Quality**：非破坏性编辑（调色与裁剪/旋转均以参数保存，原图永不被覆盖），线性光与感知色彩空间分离，浮点 GPU 渲染，预览与原分辨率导出色彩严格一致。
- **Progressive Enhancement & Honesty**：基于运行时能力检测自动选择最佳解码与渲染路径，对浏览器不支持的格式/特性给出透明提示与降级策略，绝不伪造支持。

---

## 2. 技术栈与运行时兼容策略

| 维度 | 选型与策略 | 说明 |
| --- | --- | --- |
| **前端框架** | React 19 + TypeScript 5 + Vite 6 + Tailwind CSS v4 | 严格类型安全、极速构建、原生静态托管友好 |
| **状态与校验** | Zustand（含 Undo/Redo 历史中间件）+ Zod | 渲染引擎完全独立于 React 组件树，避免 UI 重渲染阻塞 GPU |
| **GPU 渲染引擎** | 统一 `RenderBackend` 抽象；**Phase 1 主引擎 WebGL 2.0（`RGBA16F` 半浮点管线）**，Phase 2 叠加 **WebGPU** 渐进增强 | 保证 iOS Safari / Android / 桌面高兼容性；实现 `webglcontextlost` 自动重建；双后端共享统一数学规范并通过像素一致性回归测试 |
| **图片解码** | 原生 `createImageBitmap` + EXIF Orientation 统一规范化；HEIC 在 Safari 走原生硬件解码，其他浏览器**按需动态懒加载 `libheif` WASM** | 避免给 iPhone Safari 增加不必要的 WASM 体积和内存开销 |
| **RAW 解码（Phase 2）** | LibRaw WASM（Web Worker 后台执行） | 真实 RAW 传感器数据解码，绝不使用内嵌 JPEG 预览图替代最终处理 |
| **视频管线（Phase 3）** | 优先 **WebCodecs + 纯 JS 封装器（`mp4box.js` / `mp4-muxer`）**；单线程 `FFmpeg.wasm` 作为降级兼容 | 避免依赖 `SharedArrayBuffer` / COOP-COEP 头导致 GitHub Pages 部署失败 |
| **本地持久化** | IndexedDB / OPFS + PWA (`vite-plugin-pwa`) | 导入原图与工程实时草稿持久化，解决 iOS Safari 切去外部 AI 后被系统杀后台丢图的问题 |
| **元数据与导出** | 纯前端 EXIF/ICC/HDR Gain Map 解析 + 导出二进制 ICC Profile & 可选 EXIF（支持移除 GPS）写入 | 防止浏览器 `canvas.toBlob` 静默丢失 Display P3 ICC 或隐私位置泄露；移动端导出优先调用 `navigator.share({ files })` 直接存入系统相册 |
| **质量保障** | Vitest（单元 & 算法数学测试）+ Playwright（真实 WebGL 渲染、预览/导出像素一致性、移动端视口与离线 PWA 测试） | 自动守护「默认参数零色差」「预览=导出」「坏 JSON 安全容错」红线 |

---

## 3. 项目目录结构（引擎与 UI 严格解耦）

```text
AI_Color_Grading_Studio/
├── docs/
│   ├── implementation_plan.md     # 本实施计划
│   ├── cgp-v1-spec.md             # Color Grading Protocol v1.0 完整规范与 Schema
│   ├── color-pipeline.md          # 色彩空间、渲染管线顺序与核心调色算法数学文档
│   └── compatibility.md           # 浏览器、格式、色彩空间与性能兼容矩阵
├── public/
│   ├── icons/                     # PWA 图标与 Apple Touch Icon
│   ├── samples/                   # 内置 CC0 演示样片（无需 AI 即可秒级试用）
│   └── luts/                      # 原创内置 .cube 3D LUT 预设
├── src/
│   ├── core/
│   │   ├── cgp/                   # CGP v1.0 类型、Zod Schema、宽容清洗/修复解析器、默认值、URL Hash 配方编解码
│   │   ├── color/                 # sRGB/P3/Linear/OKLab/Log IDT 数学、单调三次样条、.cube LUT 解析、ICC/EXIF/GainMap 解析与注入
│   │   ├── engine/                # 无 UI 依赖的 GPU 调色引擎
│   │   │   ├── RenderBackend.ts   # 抽象渲染接口与能力检测
│   │   │   ├── webgl2/            # WebGL2 RGBA16F 渲染器、GLSL Shader、FBO 池、ContextLost 恢复
│   │   │   ├── webgpu/            # (Phase 2) WebGPU 渐进后端
│   │   │   ├── TiledExporter.ts   # 原分辨率分块导出（带 Halo Overlap 边距、进度与取消）
│   │   │   ├── HistogramEngine.ts # RGB / 亮度直方图与高光阴影溢出统计
│   │   │   └── ThumbnailQueue.ts  # AI 多方案推荐缩略图延迟并发渲染队列
│   │   ├── media/                 # 文件导入嗅探、EXIF 方向规范化、HEIC 渐进解码、AI 轻量分析图与前后对比拼图生成
│   │   ├── prompt/                # 与引擎 Capability Profile 绑定的多模式 AI Prompt 生成器
│   │   └── storage/               # IndexedDB 草稿自动恢复、本地项目、预设与编辑历史管理
│   ├── store/                     # Zustand 状态仓库（原图元数据、调色参数、非破坏几何变换、AI 方案、A/B 对比、Undo/Redo）
│   ├── ui/
│   │   ├── components/            # 专业滑杆（双击归零/精确输入）、曲线编辑器、色轮控件、直方图、溢出斑马纹、对比分屏
│   │   ├── viewport/              # Canvas 交互视口（双指缩放、拖拽、长按原图、A/B 方案互比、轻量裁剪/旋转覆盖层）
│   │   ├── panels/                # AI 推荐、光线、色彩、HSL、曲线、色轮、细节、LUT、裁剪/旋转面板
│   │   ├── modals/                # AI Prompt 引导与智能 JSON 导入抽屉、导出面板、项目管理、设置与能力诊断
│   │   └── layouts/               # Mobile First 底部工作台 + 桌面端专业三栏/双栏响应式布局
│   ├── App.tsx
│   └── main.tsx
├── tests/
│   ├── unit/                      # CGP 解析/容错、单调曲线、色彩数学、LUT 四面体插值、几何变换、EXIF/ICC 注入
│   ├── integration/               # 引擎默认恒等性、预览与分块导出色彩一致性、状态 Undo/Redo 与存储恢复
│   └── e2e/                       # Playwright 真实浏览器端到端（含移动端视口、离线 PWA、无外发原图校验）
├── deploy/                        # Cloudflare Pages (_headers)、Vercel (vercel.json)、GitHub Pages 配置示例
├── vite.config.ts
└── package.json
```

---

## 4. 统一 AI 调色协议：Color Grading Protocol (CGP v1.0)

### 4.1 协议设计原则
1. **稀疏增量输出（Sparse Delta Encoding）**：AI 仅输出非默认值字段，未出现字段一律由引擎自动补齐默认值。相比全量输出可减少约 70% Token，显著降低移动端外部 AI 截断与复制难度。
2. **能力对齐（Capability Lock）**：协议包含 `schema_version: "1.0.0"`、`pipeline_version: "1.0"` 与 `capability_profile`。Prompt 生成器严格只向 AI 暴露当前引擎 100% 实装的参数，**杜绝空转参数**。
3. **单一真相源与无冗余光线参数**：精简容易引起 AI 叠加冲突的重复项（如避免同时暴露 `Exposure / Brightness / Gamma` 和 `Blacks / Black Point`），采用大模型先验最准确的经典光影模型；白平衡吸管作为 UI 工具，取样灰点后自动换算并回写到 `temperature` 与 `tint`。
4. **安全容错导入（Two-Stage Parsing）**：严禁执行任意代码（无 `eval`）。先进行纯文本提取（剥离 Markdown 代码块、剔除前后解释文字、修复常见尾逗号与中文引号、常见别名映射），再执行 Zod 严格验证与越界安全 Clamp，并在 UI 中清晰向用户展示「校验通过 / 自动修正字段 / 忽略字段」。

### 4.2 参数体系定义（CGP v1.0）

| 模块 | 参数名 | 单位 / 范围 | 默认值 | 阶段 | 数学/行为说明 |
| --- | --- | --- | --- | --- | --- |
| **整体强度** | `master_strength` | `0 .. 100` (%) | `100` | P1 | 最终调色结果与原图在工作空间中的混合强度 |
| **基础光线 (`light`)** | `exposure_ev` | `-4.0 .. +4.0` (EV) | `0` | P1 | 线性空间乘以 `2^EV` |
| | `contrast` | `-100 .. +100` | `0` | P1 | 以中灰 `0.18`（或感知 `0.5`）为锚点的平滑 S 型对比度曲线 |
| | `highlights` | `-100 .. +100` | `0` | P1 | 高亮权重区间压缩/提亮，保护高光细节与色彩不剧烈偏移 |
| | `shadows` | `-100 .. +100` | `0` | P1 | 暗部权重区间提亮/压暗，防黑位死黑或泛灰 |
| | `whites` | `-100 .. +100` | `0` | P1 | 白场端点微调 |
| | `blacks` | `-100 .. +100` | `0` | P1 | 黑场端点微调 |
| | `brilliance` | `-100 .. +100` | `0` | P1 | 智能动态范围与中暗部清晰提亮/柔和压暗（P1 逐像素近似，P2 升级局部感知） |
| | `fade` | `0 .. 100` | `0` | P1 | 胶片黑位抬升（哑光黑点压缩） |
| **色彩 (`color`)** | `temperature` | `-100 .. +100` | `0` | P1 | 相对色温冷暖偏移（线性空间蓝-黄通道色适应平衡） |
| | `tint` | `-100 .. +100` | `0` | P1 | 相对色调绿-洋红偏移（与色温共同承接白平衡吸管） |
| | `vibrance` | `-100 .. +100` | `0` | P1 | OKLab 感知空间低饱和度优先增强 + 肤色色相保护权重 |
| | `saturation` | `-100 .. +100` | `0` | P1 | 全局色度/饱和度缩放 |
| **HSL 混合器 (`hsl`)** | 8 色带 (`red`, `orange`, `yellow`, `green`, `aqua`, `blue`, `purple`, `magenta`) × (`hue`, `saturation`, `lightness`) | `-100 .. +100` | `0` | P1 | 基于平滑余弦色相权重窗的独立调节，防色带断层与边缘伪影 |
| **曲线 (`curves`)** | `rgb`, `red`, `green`, `blue` | 控制点 `[[x,y], ...]`，`x,y ∈ [0,1]`，`x` 严格递增 | `[[0,0],[1,1]]` | P1 | Fritsch-Carlson 单调三次样条生成 256/1024 精度浮点 1D LUT，严防过冲色偏 |
| **专业色轮 (`color_wheels`)** | `shadows`, `midtones`, `highlights`, `global` × `{ hue, saturation, luminance }` + `blending`, `balance` | `hue: 0..360`, `sat: 0..100`, `lum: -100..+100`, `blending: 0..100`, `balance: -100..+100` | `0` / `blending: 50` | P1 | 平滑亮度分区 Lift/Gamma/Gain 色彩平衡模型 |
| **细节与质感 (`details`)** | `sharpness` | `0 .. 100` | `0` | P1 | 轻量化尺度自适应反锐化掩模（USM） |
| | `vignette` | `-100 .. +100` | `0` | P1 | 基于归一化画幅坐标的平滑椭圆暗角/亮角 |
| | `grain` / `grain_size` | `0 .. 100` | `0` / `35` | P1 | 分辨率无关的程序化有机胶片颗粒（预览与原图导出颗粒观感一致） |
| | `clarity`, `texture`, `dehaze`, `denoise` | `-100..100` / `0..100` | `0` | P2 | 多 Pass 空间卷积 / 局部对比度 / 暗通道去雾 / 保边双边降噪 |
| **3D LUT (`lut`)** | `id`, `name`, `strength`, `input_space` | `strength: 0..100` | `null` | P1 | 支持解析 `.cube` 文件与内置 LUT，使用四面体插值（Tetrahedral Interpolation） |
| **非破坏几何 (`transform`)** | `rotate_deg`, `straighten_deg`, `flip_h`, `flip_v`, `crop` | `0/90/180/270`, `-45..+45`, `crop ∈ [0,1]^4` | 恒等无裁剪 | P1 | 轻量非破坏旋转、翻转、拉直与画幅裁剪（本地工程维护，不强制要求 AI 生成） |

### 4.3 AI 方案与分析结构
- `analysis`：`scene`、`subject`、`lighting`、`exposure_assessment`、`dynamic_range`、`dominant_colors[]`、`skin_tone_present`、`issues[]`、`aesthetic_notes`
- `recommendations[]`（3–5 套）：`id`、`name`、`recommended`、`tags[]`、`reason`、`description`、`cautions[]`（需要注意的画面细节）、`intensity_default`、`adjustments`
- **URL Hash 配方分享**：可将单套稀疏 `adjustments` 压缩编码进 `#cgp=...`，纯前端无后端分享调色配方。

---

## 5. 色彩管理与 GPU 渲染管线顺序

为了严格保证 **「默认参数零色差」** 与 **「预览与原分辨率分块导出一致」**，管线执行顺序固定如下：

1. **输入解码与规范化（Input Decode & Metadata）**
   - 统一读取 EXIF Orientation 并将像素规范化为 Upright 方向（导出时剥离旧 Orientation 避免二次旋转）。
   - 解析文件头 ICC Profile、色深与 iPhone HDR Gain Map 标记：在 UI 顶部显示真实色彩状态徽章（如 `sRGB`、`Display P3`、`HDR 增益图（当前 SDR 管线，原图保留）`），绝不静默丢弃信息。
   - 若为相机 Log 素材（Phase 3），执行精确的 Input Device Transform（IDT）。
2. **线性工作空间（Linear Float16）**
   - `Input EOTF -> Linear RGB`
   - 曝光（`exposure_ev`）→ 白平衡色温/色调（CAT / Gain 平衡）→ 高光 / 阴影 / 白场 / 黑场 / 鲜明度分区色调映射。
3. **感知与创意调色（Perceptual / Working Space）**
   - 中灰锚点 Contrast → Fade 黑位抬升
   - OKLab 感知空间 Vibrance（肤色保护）与 Saturation
   - 8 色平滑余弦窗 HSL 色彩混合器
   - 4 组 Color Wheels（Shadows / Midtones / Highlights / Global）
   - 1D 浮点查表曲线（RGB 主曲线 → R/G/B 通道曲线，Fritsch-Carlson 单调三次样条）
   - 3D LUT（明确域 `[0,1]` 映射 + 四面体插值 + LUT 强度混合）
4. **细节、质感与整体强度**
   - 锐化（P1 轻量 USM；P2 多 Pass Clarity / Texture / Dehaze / Denoise）
   - 归一化画幅坐标暗角（Vignette）与尺度无关胶片颗粒（Grain）
   - 应用 `master_strength`（0–100%）与原图混合
5. **非破坏几何变换与输出编码（Transform & Output）**
   - 应用轻量旋转（90°）、水平/垂直翻转、自由拉直（±45° 自动内接防黑边）与裁剪框映射。
   - Soft Gamut Clipping 色域保护 → 目标输出 OETF（sRGB / Display P3）。
   - **代理预览 vs 分块导出**：
     - 实时交互使用动态代理分辨率纹理（如长边上限 1600–2048px，拖动滑杆时可平滑降载保障 60fps）。
     - 原始分辨率导出使用 `TiledExporter` 按 `1024×1024`（或按 GPU `MAX_TEXTURE_SIZE` 与可用内存自适应）分块渲染，空间滤镜自动注入 **Halo Overlap 重叠边距** 消除接缝，支持实时进度条、取消操作与显存即时释放。
     - 编码导出 JPEG/PNG/WebP 后，通过纯前端二进制写入器按用户勾选**注入 Display P3/sRGB ICC Profile、保留 EXIF 或剥离 GPS 隐私信息**。

---

## 6. 移动端与桌面端 UI/UX 设计要点

### 6.1 移动端（iPhone Safari 优先）
- **顶部工具栏**（适配 `env(safe-area-inset-top)`）：返回/项目、导入、色彩信息徽章、撤销、重做、导出。
- **中部视口（占屏幕主体面积）**：
  - 双指捏合缩放、单指拖动（`touch-action: none` 并阻止 Safari 默认 `gesturestart` 误缩放）。
  - 长按查看原图、滑动分屏对比（支持「原图 vs 当前」与 **「AI 方案 A vs 方案 B 互比」**）。
  - 可切换迷你直方图浮层与 **高光过曝（红）/ 暗部死黑（蓝）溢出斑马纹**。
  - 进入裁剪/旋转模式时显示三分线网格、拉直刻度尺与常用画幅快捷切换（自由 / 原比例 / 1:1 / 4:5 / 3:4 / 16:9 / 9:16）。
- **底部工作台**（适配 `env(safe-area-inset-bottom)`）：
  - 主导航 Tab：`AI 推荐` | `光线` | `色彩` | `HSL` | `曲线` | `色轮` | `细节` | `LUT` | `裁剪`。
  - `AI 推荐` 采用同一张原图真实渲染的横向滑动缩略图条（延迟队列渲染），支持查看 AI 诊断报告、注意事项 `cautions`、风格整体强度 0–100% 滑杆，以及 4 种 AI 工作流入口（智能推荐 / 指定风格 / 参考图 / 二次微调）。
  - 滑杆体验：大触控热区、双击归零、点击数值精确输入、拖动时半透明弱化非必要面板、仅在 `pointerup` 提交 Undo 快照。

### 6.2 桌面端响应式工作台
- 充分利用宽屏空间：左侧「AI 诊断 & 推荐方案/预设/项目列表」，中部大画幅预览与快捷工具条（对比模式、斑马纹、缩放、裁剪），右侧「实时直方图 + 专业分栏调色参数面板」，支持常用快捷键（`Ctrl/Cmd+Z` 撤销、`\` 对比原图、方向键微调）。

---

## 7. 分阶段实施路线与里程碑

### Phase 1：完整核心照片调色平台（可部署、可日常使用的完整版）
1. **M1.1 基础设施与部署配置**：Vite + React + TS + Tailwind + PWA 初始化，静态部署配置（Cloudflare Pages / Vercel / GitHub Pages），Vitest + Playwright 测试基建。
2. **M1.2 CGP v1.0 协议与 Prompt 引擎**：完整类型与 Zod Schema、两阶段宽容清洗与容错解析器、稀疏增量合并、URL Hash 配方编解码、4 类 AI Prompt（智能推荐 / 指定风格 / 参考图 / 二次优化）严格对齐引擎能力。
3. **M1.3 WebGL 2.0 专业 GPU 调色引擎**：`RenderBackend` 抽象、RGBA16F 浮点管线、基础光线、色彩（OKLab Vibrance + 肤色保护）、8 色 HSL、单调三次样条 RGB/单通道曲线、4 组色轮、`.cube` 3D LUT（含原创内置 LUT 与四面体插值）、轻量锐化/暗角/颗粒/褪色、Master Strength、`webglcontextlost` 恢复。
4. **M1.4 媒体解码、色彩信息与防丢持久化**：JPEG/PNG/WebP 原生解码、EXIF 方向规范化、Safari 原生 + `libheif` WASM 按需渐进 HEIC 解码、ICC/EXIF/Gain Map 解析徽章、内置样片与示例方案、IndexedDB 自动草稿保存与杀后台无缝恢复。
5. **M1.5 轻量非破坏裁剪 / 旋转 / 拉直**：90° 旋转、水平/垂直翻转、±45° 自由拉直、常见画幅比例裁剪，完整打通实时视口、前后对比、AI 缩略图与原分辨率导出。
6. **M1.6 专业辅助工具与交互视口**：RGB/亮度直方图、溢出斑马纹、双指缩放/拖拽、长按原图、滑动对比、AI 方案 A/B 互比、延迟缩略图渲染队列、Undo/Redo 历史与本地预设/项目保存。
7. **M1.7 AI 外部闭环辅助工具**：一键复制 Prompt、一键导出/分享轻量化 AI 分析图（1280px JPEG）、一键导出「前后对比拼图 + 当前精简 JSON + 迭代微调 Prompt」、一键粘贴解析剪贴板 JSON。
8. **M1.8 原分辨率分块导出与隐私导出**：`TiledExporter`（带 Overlap 边距、进度与取消）、JPEG/PNG/WebP 导出与质量/尺寸控制、保留 ICC Profile、可选保留 EXIF 或剥离 GPS、移动端优先 `navigator.share` 入相册 + 下载降级。
9. **M1.9 移动端 & 桌面端深色工作台 UI**：完成所有面板、响应式布局、iPhone 安全区适配、无障碍与触控打磨。
10. **M1.10 全面测试与完整交付文档**：单元测试 + 集成测试 + Playwright 像素回归/端到端测试、编写 README、`cgp-v1-spec.md`、`color-pipeline.md`、`compatibility.md`。

### Phase 2：进阶专业照片调色（已完成并上线）
- [x] **M2.1 CGP v1.1.0 协议升级**：开放 `clarity` / `texture` / `dehaze` / `denoise` 参数，同步升级 Zod 容错解析器与 4 模式 AI Prompt（`capability_profile: "phase2-photo-v2"`）。
- [x] **M2.2 多 Pass 空间卷积滤镜与 Halo Overlap 分块导出**：实现 `RGBA16F` FBO 池、5×5 保边双边降噪、9-tap 可分离双尺度高斯模糊、暗通道去雾、频段分离纹理/清晰度，并升级 `TiledExporter` 自适应扩展 64px Halo 边距实现零拼缝导出。
- [x] **M2.3 高级色彩管理深化**：实现精确 Adobe RGB (1998) `563/256` 转换与输入色域覆盖、实时目标色域软打样（sRGB / Display P3 / Adobe RGB）+ 洋红斜纹超色域警告，以及基于 GPU `RGBA32F` 浮点直出的真 16-bit/通道无损 PNG 编码器。
- [x] **M2.4 WebGPU 渐进增强后端**：完整实现 WGSL 10 阶段 + 多 Pass 空间卷积渲染器（`WebGPUBackend`），通过 `createRenderBackend` 工厂自动过滤软件适配器/校验 Swapchain 并安全回退 WebGL 2.0，Apple Metal-3 硬件双后端一致性误差 `< 0.0005/255`。
- [x] **M2.5 LibRaw 0.22.1 WASM 真实相机 RAW / ProRAW 后台解码**：独立 ES Module Web Worker 按需加载 `libraw-wasm-nothread`（无需 COOP/COEP），调用 `imageData()` 执行真实 AHD 传感器去马赛克（绝不冒用内嵌 JPEG 预览图），支持内存受限半尺寸真实传感器降级与 Worker 即时销毁。
- [x] **M2.6 多图批量调色与打包导出**：支持一次多选/追加多张照片、底部胶片条快速切换、一键同步当前 CGP 调色方案（可选同步裁剪/旋转）、逐张串行全分辨率导出并即时释放内存，支持纯前端零依赖 STORE ZIP 打包或逐张下载及中途取消。
- [x] **M2.7–M2.8 全面自动化测试与线上发布**：24/24 Vitest 单元/集成测试 + 7/7 Playwright 真实浏览器 GPU/WASM/Batch/隐私/离线测试 + 实时部署上线至 `https://web.alenli.cn/about/color-studio/`。

### Phase 3：本地视频调色引擎（已完成并上线）
- [x] **M3.1 CGP v1.2.0 视频协议与 Log IDT 数学库**：扩展 `input_profile`（`standard` / `rec709` / `apple_log` / `s_log3` / `c_log3` / `d_log_m` / `hlg` / `pq`）、视频 `source_context` 字段与跨镜头一致性 AI Prompt，并实装精确 D65 色域矩阵与相机 Log/BT.2100 反演函数库。
- [x] **M3.2 WebGL 2.0 + WebGPU 双后端 Log/HDR IDT 与零分配视频帧上传**：在 GLSL 与 WGSL 同步实装 7 种视频色彩配置 IDT（Apple Metal-3 实测双后端误差均为 `0/255`），并实现 `texSubImage2D` / `copyExternalImageToTexture` 原地视频帧更新。
- [x] **M3.3 视频能力检测、MP4/MOV 容器分析、解码器与关键帧 Contact Sheet**：使用纯前端 `mp4box` 解析编解码、帧率、音轨与 `colr`（CICP）色彩标签，提供诚实能力边界提示（如 ProRes / HDR→SDR），并支持均匀/手动抽取视频关键帧拼接 Contact Sheet。
- [x] **M3.4 WebCodecs + 纯 JS MP4 本地逐帧导出与原音轨无损保留**：基于 `VideoDecoder`/`VideoEncoder` + `mp4box` + `mp4-muxer` 实现无需 `SharedArrayBuffer` 的逐帧 GPU 调色导出、分辨率/帧率/码率控制、零重编码 AAC/Opus 无损音轨直通、实时进度与随时取消，并提供诚实的 `MediaRecorder` 降级路径。
- [x] **M3.5 统一视频视口与工作台 UI**：提供不遮挡画面的视频播放控制条（播放/暂停、逐帧步进、进度拖拽、静音、抽帧 AI 入口）、色彩面板 Log/HDR IDT 选择器、AI 视频关键帧工作流弹窗与视频导出弹窗。
- [x] **M3.6–M3.7 自动化回归与线上发布**：27/27 Vitest 单元/集成测试 + 9/9 Playwright 真实浏览器照片/RAW/批量/视频全流程测试通过，已推送 GitHub `origin/main` 并部署上线至 `https://web.alenli.cn/about/color-studio/`。

### Phase 4：可选 BYOK AI 自动化（已完成并上线）
- [x] **M4.1 纯前端多模型 BYOK 适配器与加密密钥库**：保留「零 Key 外部复制粘贴」为默认主流程不变，新增 Google Gemini（`x-goog-api-key` 请求头直连）、OpenAI / OpenAI 兼容网关（可自定义 Base URL 与 Model ID）及 Anthropic Claude（`anthropic-dangerous-direct-browser-access: true` + 诚实 CORS 反代指引）适配器；API Key 默认仅存于内存会话，可选基于 Web Crypto API（PBKDF2-SHA256 150,000 次迭代 + AES-256-GCM 随机 Salt/IV）本地加密持久化并支持一键清空，绝不写入项目/配方 JSON 或 URL Hash。
- [x] **M4.2 画质自动质检与异常参数软修正引擎**：结合 CGP 参数校验与真实 GPU 直方图裁剪统计，自动检出极端曝光、高光过曝、暗部死黑、过饱和、肤色偏色、反相/过陡曲线、视频局部空间滤镜过强及极端色轮染色，提供确定性一键本地软修正（含曲线对角线安全包络单调规整与重度过曝回收）以及可选 BYOK「AI 自动纠偏重生成」。
- [x] **M4.3–M4.4 隐私审查闸门、四大自动化工作流与多轮对话微调 UI**：每次 BYOK 外发前强制弹出审查确认弹窗（展示目标服务商域名、Endpoint URL、所有 ≤1280px 去 EXIF/GPS 压缩分析图/视频 Contact Sheet/参考图/BEFORE|AFTER 对比图缩略图与完整 Prompt，支持 `AbortController` 随时中止），完整支持一键智能推荐、自然语言风格生成、参考图自动色彩匹配、多轮对话式连续迭代微调（每轮可切换/撤销）。
- [x] **M4.5–M4.6 全面自动化测试、文档更新与线上发布**：33/33 Vitest 单元/集成测试 + 11/11 Playwright 真实浏览器 E2E 测试（含 Mock Gemini/OpenAI/Claude 拦截校验零原图/GPS 外泄、真实 AES-GCM 加密库、隐私确认闸门、质检软修正、多轮对话撤销与 390px 零横向溢出），已推送 GitHub `origin/main` 并部署上线至 `https://web.alenli.cn/about/color-studio/`。

---

## 7B. LUMA 计算摄影直出演进路线（Stages L1–L4 · 原地升级）

> **演进目标（LUMA — Shoot once. Get the photograph you imagined.）**：在保留全部 Phase 1–4 专业底座（WebGPU/WebGL2、LibRaw WASM、批量、视频、BYOK、离线 PWA）的基础上，面向 iPhone 17 等移动摄影场景全面升级色彩影调直出质感、本地图像分析与自适应直出、端侧人像语义分割肤色保护与极简「直出 / 专业」双模式体验。

### Stage L1：光学影调、真 Display P3 管线、48MP 内存优化与画质基准（已完成并上线）
- [x] **L1.1 真端到端 Display P3 广色域管线与软色域滚降**：解码阶段先嗅探 ICC 再以 `{ colorSpace: 'display-p3' }` 画布解码（彻底杜绝 P3 进 GPU 前被静默裁切回 sRGB），WebGL2 (`unpackColorSpace = 'display-p3'`) 与 WebGPU (`copyExternalImageToTexture` `colorSpace`) 同步打通；OKLab 8 步二分保色相软色域压缩（`softGamutCompressLinear`，`< 0.1°` OKLab 色相漂移）。
- [x] **L1.2 电影级 Filmic Tone Mapping、光学 Bloom 与去手机过锐（CGP v2.0 扩展）**：双 GPU 后端（GLSL & WGSL）与 CPU 参考数学同步实装 `tone.{filmic_shoulder, shadow_toe, local_contrast}` 与 `details.{bloom, anti_oversharpen, color_denoise}`，升级 `TiledExporter` 在开启光学 Bloom 时自动扩展 `96px` Halo 重叠区实现零拼缝导出。
- [x] **L1.3 iPhone 48MP / 24MP 内存安全架构**：超过 `12MP` 的照片编辑期立即释放全分辨率 Canvas，仅驻留原图 `Blob` + 代理纹理，在单图/批量导出时通过 `acquireFullResolutionCanvas()` 按需重解码分块渲染并即时销毁，峰值内存大幅下降。
- [x] **L1.4 客观画质评测基准体系**：建立 [imageQualityMetrics.ts](file:///Users/alen/project/AI_Color_Grading_Studio/src/core/quality/imageQualityMetrics.ts)（高光/暗部溢出、Monk MST-1..10 肤色稳定度 Δh°、Display P3 软色域压缩色相漂移、边缘光晕 Halo 能量、色阶断层 Banding 与预览/分块一致性）并纳入 37/37 Vitest + 12/12 Playwright + Apple Metal-3 WebGPU 自动化回归。

### Stage L2：本地图像分析 + 模式 A 纯本地自动直出 + 12 款自适应原创风格
- [ ] 区分直接元数据与算法估计的本地图像分析器（曝光/动态范围/色温偏色/Smart-HDR 平坦度/过锐/噪声/天空与绿植荧光/肤色分布）；
- [ ] 模式 A 纯本地零 Key 自动处理 + 候选方案与原图同台评分排序（防负优化）；
- [ ] 12 款原创自适应风格（`AI Signature`, `Natural`, `Portrait`, `Tokyo`, `Hong Kong`, `Classic Chrome`, `Classic Film`, `Nostalgia`, `Landscape`, `Cinematic`, `Midnight`, `Monochrome`）遵循 $P_{\mathrm{final}}=F(P_{\mathrm{base}},I,S,Q,U)$ 动态适配。

### Stage L3：端侧人像语义分割、专业肤色处理与主体背景分离（25% 最高权重）
- [ ] 端侧懒加载 MediaPipe Selfie Multiclass（6 类掩码）+ Face Landmarker（眼唇保护）+ GPU Guided Filter 边缘细化；
- [ ] 逆光人脸补光、混合光源肤色去黄去油（保留毛孔纹理、默认不美白不磨皮）、人物与背景光影/色彩分离（低置信度自动降强或关闭）；
- [ ] CGP v2.0 `portrait` 协议同步打通本地模式 A、外部 Prompt（模式 B）与 BYOK（模式 C）。

### Stage L4：LUMA 极简直出 UI（「直出 / 专业」双模式）与本地个人审美学习
- [ ] 默认「极简直出模式」（选图 → 自动展示最佳推荐与底部候选条 → 1 步分享保存），一键展开「专业微调」保留全部 9 面板与视频/批量工具；
- [ ] 完善双击放大等触控手势与本地 IndexedDB 个人审美偏好权重学习（可透明查看、开关与一键清空）。

---

## 8. 生产部署方案（自有博客子路径挂载）

- **目标线上地址**：`https://web.alenli.cn/about/color-studio/`（挂载于主机 `root@100.127.72.36` 的现有博客 Nginx 站点 `/etc/nginx/sites-available/blog` 下，保留原有 Next.js `/about` 页面零冲突）。
- **静态目录**：`/var/www/color-studio/`（归属 `www-data:www-data`，沿用服务器现有 `/var/www/pdf/` 与 `/etc/nginx/snippets/web-fardrop.conf` 规范）。
- **Nginx 片段配置**：`/etc/nginx/snippets/color-studio.conf`（仓库内版本化文件见 `deploy/blog-server/color-studio.conf`），通过 `include /etc/nginx/snippets/color-studio.conf;` 引入主站配置：
  - `/about/color-studio` → `301` 跳转至 `/about/color-studio/`，确保相对资源与 PWA 作用域一致；
  - `/about/color-studio/assets/*` → `Cache-Control: public, max-age=31536000, immutable`，显式声明 `.js/.mjs/.css/.wasm` MIME；
  - `/about/color-studio/sw.js` → `no-cache, no-store, must-revalidate`；
  - `/about/color-studio/manifest.webmanifest` → `application/manifest+json`，PWA `scope`、`start_url` 与 `id` 严格限定为 `/about/color-studio/`，避免影响博客根域名 `/manifest.json` 与其他应用；
  - 同时提供 `public/cover.svg`（`https://web.alenli.cn/about/color-studio/cover.svg`），便于直接在博客 `/about` 页面中新增入口卡片。
- **构建与一键发布**：使用 `npm run build:blog`（`VITE_BASE_PATH=/about/color-studio/`）或执行 `bash deploy/blog-server/deploy.sh` 完成增量 rsync 同步与 Nginx 热重载。
- **备选静态托管**：同时保留 Cloudflare Pages / Vercel / GitHub Pages 配置作为通用静态托管备选。

---

## 9. 自动化验收与质量门槛（Definition of Done）

1. **恒等性红线**：所有参数为默认值时，输入经 GPU 渲染与导出后的像素值与原图误差为 `0`（或浮点舍入 ≤ 1/255）。
2. **预览与导出一致性**：代理预览与原分辨率分块导出在同采样尺寸下色彩与暗角/颗粒观感一致，分块接缝零伪影。
3. **协议安全与容错**：空文本、截断 JSON、Markdown 包裹、未知字段、非法类型、越界数值、恶意脚本字符串均安全拦截或清洗降级，绝不白屏崩溃或执行代码。
4. **隐私红线**：自动化 E2E 测试校验导入图片、编辑、导出全流程**零业务网络上传请求**。
5. **离线与构建验收**：`tsc --noEmit`、`npm run build`、Vitest 全量测试、Playwright 浏览器测试（含离线 PWA 模式与移动端视口检查）全部通过。
6. **诚实标注限制**：真机 iPhone Safari / Android Chrome 实机内存压力与触控体验需结合真机访问预览地址完成最终验收；所有浏览器/格式降级策略在 `docs/compatibility.md` 中清晰写明。
