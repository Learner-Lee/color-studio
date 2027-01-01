# AI Color Grading Studio

**AI 驱动、纯前端本地 GPU 执行的专业照片调色平台（Mobile First · Local First · Privacy First）**

> **核心思想**：多模态 AI（Gemini / ChatGPT / Claude 等）负责理解画面、审美分析与调色决策；用户设备本地 **WebGPU / WebGL 2.0 双浮点 GPU 引擎** 负责真实、高精度、非破坏性渲染与原分辨率导出。无内置假样片、原始照片永不上传至应用服务器。

线上地址：**`https://web.alenli.cn/about/color-studio/`**（挂载于博客 `/about` 入口下，独立 PWA 作用域）

---

## 核心特性（Phase 1 & Phase 2 已完整实现）

### 1. 开放统一协议与外部 AI 闭环（CGP v1.1.0）
- **Color Grading Protocol (CGP v1.1.0)**：版本化开放 JSON 协议（含完整 JSON Schema 与稀疏增量编码，`capability_profile: "phase2-photo-v2"`），严格同步 Prompt、UI 与 GPU 数学定义，完全向后兼容 CGP v1.0。
- **4 种 AI 调色模式 Prompt 引擎**：
  - **AI 智能推荐（默认）**：自动分析场景、主体、曝光、光线、色彩、白平衡、肤色、动态范围与问题，生成 3–5 套自适应差异化方案。
  - **用户指定风格**：自然语言描述 + 快捷风格标签（胶片质感、日系清透、海边胶片、电影青橙、港风复古、自然人像、黑白纪实等）。
  - **参考图调色**：原图 + 风格参考图色彩关系迁移。
  - **AI 二次优化**：一键生成「Before | After 前后对比拼图」并附带当前稀疏 JSON，基于现有方案迭代微调。
- **9 款内置纯参数风格预设**：不内置任何示例照片，直接将专业参数套用于用户导入的原图；**再次点击当前已激活的预设、AI 推荐方案或 LUT 即可一键恢复原图**。
- **两阶段容错安全解析**：直接粘贴带 Markdown 代码块与说明文字的 AI 回复；纯文本解析绝不 `eval`；自动修复尾逗号/注释/正号前缀/常见别名，越界数值安全 Clamp 并透明提示。
- **轻量化 AI 分析图 & 无后端配方分享**：一键生成 ≤ 1280px JPEG 分享给外部 AI，支持 `#cgp=...` URL Hash 零后端配方分享。

### 2. 双后端专业 GPU 调色引擎（WebGPU 渐进增强 + WebGL 2.0）
- **WebGPU 渐进增强（WGSL）+ WebGL 2.0（GLSL ES 3.00）**：统一 `RenderBackend` 接口，自动探测硬件 WebGPU 适配器并过滤软件模拟回退，在不支持设备上无缝回退 WebGL 2.0，并支持在诊断面板手动切换。
- **基础光影（线性工作空间 + 软高光滚降）**：曝光（EV）、对比度、高光、阴影、白色色阶、黑色色阶、鲜明度（Brilliance）、褪色（Fade）。
- **感知色彩（OKLab）与高级色彩管理**：色温、色调、**白平衡吸管校准**、带肤色保护的自然饱和度（Vibrance）、饱和度；支持 **Adobe RGB (1998) / Display P3 / sRGB** 输入色域识别与手动覆盖、**目标色域软打样（Soft Proofing）** 与 **洋红斜纹超色域警告**。
- **8 色 HSL 色彩混合器 & Fritsch-Carlson 单调三次样条曲线**：8 色带独立 H/S/L，RGB + R/G/B 零过冲浮点 1D LUT 曲线。
- **4 分区专业色轮 & `.cube` 3D LUT**：阴影/中间调/高光/全局色轮 + Blending/Balance；支持导入任意 `.cube` 3D LUT（6-Simplex 四面体插值），附带 4 款内置原创 LUT。
- **多 Pass 空间卷积细节引擎（Phase 2）**：
  - **保边双边降噪（Bilateral Denoise）**：5×5 空间-色域联合核去除高感噪点并保留轮廓锐利；
  - **去雾（Dehaze）**：5×5 局部暗通道先验去除大气灰雾（负值可添加柔雾氛围）；
  - **清晰度（Clarity） & 纹理（Texture）**：9-tap 可分离双尺度高斯频段分离 + 中灰保护；
  - **亮度反锐化（USM）**、归一化暗角（Vignette）与分辨率无关有机胶片颗粒（Grain）。
- **轻量非破坏性几何变换 & 专业辅助工具**：90° 旋转、水平/垂直翻转、±45° 自动防黑边拉直、画幅裁剪；实时 RGB/亮度直方图、过曝/死黑斑马纹、长按原图、前后分屏、AI 方案 A/B 互比、完整 Undo/Redo 历史。

### 3. 真实相机 RAW 解码、批量处理与高质量本地导出
- **LibRaw 0.22.1 WASM 真实 RAW / Apple ProRAW 解码**：独立按需 Web Worker（无需 COOP/COEP 响应头）解码 `.dng`、`.arw`、`.cr2`、`.cr3`、`.nef`、`.raf`、`.rw2`、`.orf`、`.pef`、`.srw`，严格调用 `imageData()` 执行真实 AHD 传感器去马赛克，绝不使用内嵌 JPEG 预览图冒充处理。
- **多图批量处理模式**：支持一次多选/拖入或追加多张照片（含 RAW/HEIC），提供底部胶片切换条、一键将当前 CGP 调色方案同步至全部/已选照片，逐张串行全分辨率渲染并即时释放内存，支持本地零依赖 **STORE ZIP 打包** 或逐张下载及中途取消。
- **自适应 Halo Overlap 分块导出与真 16-bit PNG**：`TiledExporter` 按设备自适应分块（开启空间滤镜自动扩展最高 64px 重叠区消除接缝）；支持 `JPEG` / `8-bit & 真 16-bit 无损 PNG`（GPU `RGBA32F` 直出 48-bit RGB） / `WebP`，可选输出色彩空间、保留 ICC Profile / EXIF 并一键清除 GPS 隐私。
- **移动端优先与离线 PWA**：iPhone Safari 安全区适配、IndexedDB 切后台自动防丢恢复、移动端优先系统分享入相册、纯前端零上传离线运行。

---

## 项目目录结构

```text
AI_Color_Grading_Studio/
├── docs/
│   ├── implementation_plan.md   # Phase 1–4 完整架构与实施计划
│   ├── cgp-v1-spec.md           # CGP v1.1.0 协议规范、JSON Schema、Prompt 与示例
│   ├── color-pipeline.md        # 色彩空间、10 阶段+多 Pass 管线与数学算法文档
│   └── compatibility.md         # 浏览器、格式与性能兼容性矩阵
├── public/
│   ├── cover.svg                # 博客 /about 入口卡片封面
│   ├── icons/                   # PWA 图标与 Apple Touch Icon
│   └── luts/                    # 4 款内置原创 .cube 3D LUT（无内置假样片）
├── src/
│   ├── core/
│   │   ├── cgp/                 # CGP v1.1 类型、默认值、Zod 容错解析器、9 款纯参数预设、URL Hash 编解码
│   │   ├── color/               # sRGB/P3/Adobe RGB/OKLab 数学、样条、.cube LUT、ICC+EXIF 写入器、16-bit PNG 编码器
│   │   ├── engine/              # RenderBackend 抽象、WebGL2 + WebGPU(WGSL) 双引擎、Halo 分块导出器、直方图、缩略图队列
│   │   ├── media/               # 格式嗅探、EXIF/ICC/GainMap 检出、HEIC 渐进解码、LibRaw WASM Web Worker 解码
│   │   ├── prompt/              # 4 模式 AI Prompt 引擎 & JSON Schema 生成器
│   │   └── storage/             # IndexedDB 草稿/项目/预设持久化、零依赖 STORE ZIP 打包器
│   ├── store/                   # Zustand 状态管理（含批量队列、软打样、后端切换、Undo/Redo、LUT 注册表）
│   └── ui/                      # 响应式组件、Canvas 视口、9 大调色面板与 5 大工作流弹窗（含批量处理）
├── tests/
│   ├── unit/                    # CGP v1.1、色彩科学（含 Adobe RGB/16-bit PNG）、元数据/ZIP/Prompt 单元测试
│   ├── integration/             # IndexedDB、Undo/Redo、预设二次点击复原与批量同步集成测试
│   └── e2e/                     # Playwright 真实浏览器 GPU 恒等性、多 Pass 分块、LibRaw DNG、WebGPU、批量与隐私 E2E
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

# 5. 运行真实浏览器 GPU/WASM 与端到端测试 (Playwright)
npx playwright install chromium
npm run test:e2e

# 6. 构建自有博客子路径版本并发布上线
npm run build:blog
bash deploy/blog-server/deploy.sh
```

---

## 相关技术文档

- [CGP v1.1.0 协议规范、JSON Schema 与 AI Prompt](file:///Users/alen/project/AI_Color_Grading_Studio/docs/cgp-v1-spec.md)
- [核心色彩管线与 GPU 调色算法文档](file:///Users/alen/project/AI_Color_Grading_Studio/docs/color-pipeline.md)
- [浏览器、文件格式与兼容性说明](file:///Users/alen/project/AI_Color_Grading_Studio/docs/compatibility.md)
- [Phase 1–4 总体架构与实施计划](file:///Users/alen/project/AI_Color_Grading_Studio/docs/implementation_plan.md)

---

## 自动化验收测试结果（Phase 1 + Phase 2）

- **TypeScript 严格类型检查** (`npm run typecheck`): **0 errors**
- **Vitest 单元测试与集成测试** (`npm test`): **4 suites / 24 tests passed (100%)**
  - CGP v1.1 解析、Markdown 提取、尾逗号/注释/别名/越界容错、空间参数校验、非法与脚本输入防御、URL Hash 配方编解码
  - sRGB / Linear / OKLab / Display P3 / **Adobe RGB (1998) `563/256`** 数学逆变换与超色域检测、Fritsch-Carlson 单调样条、`.cube` 3D LUT 四面体插值、防黑边拉直与 **16-bit PNG (`IHDR bitDepth=16 + iCCP + IDAT + IEND`)** 编码校验
  - JPEG EXIF/ICC 注入与 GPS 擦除、PNG `iCCP`、RAW（DNG/ARW/CR3/RAF）魔数嗅探、**STORE ZIP 打包与重名自动去重**、4 模式 Prompt 能力对齐与直方图统计
  - IndexedDB 持久化、Undo/Redo、**预设/AI 方案二次点击恢复原图**、软打样/后端切换与批量队列同步集成测试
- **Playwright 真实 Chromium 渲染、WASM 与 E2E 测试** (`npm run test:e2e`): **7 passed / 0 failed**
  - 默认参数零色差恒等性：256×256 全色域图 65,536 像素 **最大通道误差 `maxAbsDiff === 0`**
  - 9 块多 Pass 空间滤镜分块导出（同时开启 Clarity / Texture / Dehaze / Denoise / Sharpness，`tileSize=128`）vs 单 Pass 预览：**平均误差 < 0.5/255，分块接缝 `<= 2/255`**
  - 多 Pass 空间滤镜物理效果实测：双边降噪显著降低噪点标准差且保留锐利阶跃边缘；暗通道去雾有效消除灰雾并提升对比度；Clarity/Texture 提升中高频对比度
  - 真 16-bit PNG + Adobe RGB 导出并通过 `createImageBitmap` 无损回读校验
  - **WebGPU 渐进增强双后端回归**：在真实 Apple Silicon Metal-3 WebGPU 硬件上验证恒等性 `mean=0 / max=0`、单 Pass 对比 WebGL2 `mean=0 / max=0`、多 Pass 空间滤镜对比 WebGL2 `mean=0.0004/255 / max=1`（零校验错误）；在无硬件 WebGPU 环境下自动安全回退 WebGL 2.0
  - **LibRaw 0.22.1 WASM Web Worker 端到端实测**：构建真实 64×64 16-bit RGGB Bayer DNG 送入 Worker 执行真实 AHD 去马赛克并验证色彩矩阵还原与相机元数据提取，同时验证损坏 RAW 诚实报错（绝不冒用内嵌缩略图）
  - 桌面端（1440×900）与移动端（iPhone 14 Pro 390×844 零横向溢出）全流程：单图/多图批量导入 → AI Prompt/JSON 解析与真实原图缩略图 → 软打样 & 超色域警告 → 批量一键同步方案 & 打包 ZIP 导出 → 刷新自动恢复 → **断网离线模式** → **零外发/零上传隐私审计**

---

## 已知限制与后续路线图

- **Phase 3（本地视频调色）**：MP4 / MOV（H.264 / HEVC）实时 GPU 调色预览、视频关键帧 Contact Sheet 拼接与 AI Prompt、Apple Log / S-Log3 / C-Log3 / D-Log M 色彩转换（IDT）、WebCodecs 逐帧重编码与原音轨无损透传。
- **Phase 4（可选 BYOK 自动化）**：支持用户自带 API Key（Gemini / ChatGPT / Claude），在明示隐私边界的前提下实现一键 AI 调色与对话式微调。
