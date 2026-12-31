# AI Color Grading Studio

**AI 驱动、纯前端本地 GPU 执行的专业照片调色平台（Mobile First · Local First · Privacy First）**

> **核心思想**：多模态 AI（Gemini / ChatGPT / Claude 等）负责理解画面、审美分析与调色决策；用户设备本地 WebGL 2.0 浮点 GPU 引擎负责真实、高精度、非破坏性渲染与原分辨率导出。原始照片永不上传至应用服务器。

---

## 核心特性（Phase 1 已完整实现）

### 1. 开放统一协议与外部 AI 闭环（CGP v1.0）
- **Color Grading Protocol (CGP v1.0)**：版本化开放 JSON 协议（含完整 JSON Schema 与稀疏增量编码），严格同步 Prompt、UI 与 GPU 数学定义，杜绝空转参数。
- **4 种 AI 调色模式 Prompt 引擎**：
  - **AI 智能推荐（默认）**：自动分析场景、主体、曝光、光线、色彩、白平衡、肤色、动态范围与问题，生成 3–5 套自适应差异化方案（最佳推荐 / 自然优化 / 胶片质感 / 艺术风格）。
  - **用户指定风格**：自然语言描述 + 快捷风格标签（胶片质感、日系清透、海边胶片、电影青橙、港风复古、自然人像、黑白纪实等）。
  - **参考图调色**：原图 + 风格参考图色彩关系迁移。
  - **AI 二次优化**：一键生成「Before | After 前后对比拼图」并附带当前稀疏 JSON，基于现有方案迭代微调。
- **两阶段容错安全解析**：支持直接粘贴带 Markdown 代码块与说明文字的 AI 回复；纯文本解析绝不 `eval`；自动修复尾逗号/注释/正号前缀/常见别名，越界数值安全 Clamp 并透明告知用户。
- **轻量化 AI 分析图**：一键生成 ≤ 1280px JPEG 并优先调用系统分享面板（`navigator.share`）交给 Gemini / ChatGPT / Claude。
- **无后端配方分享**：通过 `#cgp=...` URL Hash 压缩分享调色配方，零后端依赖。

### 2. 真实 GPU 调色引擎（WebGL 2.0 · GLSL ES 3.00）
- **基础光影（线性工作空间 + 软高光滚降）**：曝光（EV）、对比度、高光、阴影、白色色阶、黑色色阶、鲜明度（Brilliance）、褪色（Fade）。
- **感知色彩（OKLab）**：亮度归一化色温（Temperature）、色调（Tint）、**白平衡吸管校准**、带人像肤色保护的自然饱和度（Vibrance）、饱和度（Saturation）。
- **8 色 HSL 色彩混合器**：红、橙、黄、绿、青、蓝、紫、洋红独立色相 / 饱和度 / 明度调节（平滑余弦色相窗 + 中性灰保护）。
- **单调三次样条曲线系统**：RGB 主曲线与 R / G / B 单通道可视化控制点编辑（Fritsch-Carlson 单调三次样条，零过冲，256×1 `RGBA32F` 纹理）。
- **4 分区专业色轮**：阴影 / 中间调 / 高光 / 全局色轮 + 混合度（Blending）与暗亮平衡（Balance）。
- **3D LUT 系统**：支持导入任意 Adobe `.cube` 3D LUT（6-Simplex 四面体插值），内置 4 款原创电影/胶片 LUT（`Kodak Coastal 2383`、`Fuji Clean Air`、`Cinematic Teal & Amber`、`Silver Tri-X B&W`），支持 LUT 强度调节。
- **细节与质感**：亮度反锐化（Luminance USM）、归一化画幅暗角（Vignette）、分辨率无关有机胶片颗粒（Grain + Grain Size）。
- **轻量非破坏性几何变换**：90° 旋转、水平/垂直翻转、±45° 自动防黑边拉直、常用画幅比例与拖拽裁剪框。
- **专业辅助工具**：实时 RGB + 亮度直方图、高光过曝（红）/ 阴影死黑（蓝）溢出斑马纹、长按原图、滑动前后对比、**AI 方案 A/B 左右互比**、风格整体强度 `0–100%`、完整 Undo/Redo 编辑历史。

### 3. 移动端优先体验、隐私与离线 PWA
- **响应式双布局**：移动端（iPhone Safari / Android Chrome）单手底部控制面板 + 安全区适配 + 双指捏合缩放/拖动防系统误触；桌面端三栏专业工作台 + 键盘快捷键（`Ctrl/Cmd+Z`、`\` 按住原图）。
- **iOS 切后台防丢保护**：自动将当前原图与工程草稿持久化到本机 IndexedDB，切去外部 AI App 返回后自动恢复现场。
- **渐进格式支持**：原生解码 JPEG / PNG / WebP，Safari 硬件解码 HEIC，其他浏览器按需懒加载 `libheif-js` WASM；主动检出 Display P3 ICC Profile 与 iPhone HDR Gain Map 并在界面透明标注。
- **原分辨率分块导出与隐私保护**：`TiledExporter`（带 8px Halo Overlap 消除接缝、支持进度与随时取消）避免高像素 OOM；导出 JPEG/PNG 自动写回原始 ICC Profile 与可选 EXIF（可一键清除 GPS 地理位置）；移动端优先 `navigator.share` 直接存入系统相册。
- **PWA 离线运行**：支持添加至 iPhone 主屏幕独立运行，无网络环境下完整支持本地调色与导出。

---

## 项目目录结构

```text
AI_Color_Grading_Studio/
├── docs/
│   ├── implementation_plan.md   # Phase 1–4 完整架构与实施计划
│   ├── cgp-v1-spec.md           # CGP v1.0 协议规范、JSON Schema、Prompt 与示例
│   ├── color-pipeline.md        # 色彩空间、10 阶段管线顺序与数学算法文档
│   └── compatibility.md         # 浏览器、格式与性能兼容性矩阵
├── public/
│   ├── icons/                   # PWA 图标与 Apple Touch Icon
│   ├── luts/                    # 4 款内置原创 .cube 3D LUT
│   └── samples/                 # 3 张内置高质量演示样片
├── src/
│   ├── core/
│   │   ├── cgp/                 # CGP 类型、默认值、Zod 容错解析器、预设、URL Hash 编解码
│   │   ├── color/               # 色彩数学、Fritsch-Carlson 样条、.cube LUT、JPEG/PNG ICC+EXIF 写入器
│   │   ├── engine/              # RenderBackend 抽象、WebGL2 引擎、GLSL 着色器、分块导出器、直方图、缩略图队列
│   │   ├── media/               # 格式嗅探、EXIF/ICC/GainMap 检出、HEIC 渐进解码、AI 分析图/拼图生成
│   │   ├── prompt/              # 4 模式 AI Prompt 引擎 & JSON Schema 生成器
│   │   └── storage/             # IndexedDB 草稿、项目、预设与隐私清理
│   ├── store/                   # Zustand 状态管理、Undo/Redo 与 LUT 注册表
│   └── ui/                      # 响应式组件、Canvas 视口、9 大调色面板与 4 大工作流弹窗
├── tests/
│   ├── unit/                    # CGP 解析、色彩科学、曲线/LUT、二进制元数据与 Prompt 单元测试
│   ├── integration/             # IndexedDB 持久化与 Zustand 状态集成测试
│   └── e2e/                     # Playwright 真实 WebGL2 恒等性、分块一致性、隐私与移动/桌面 E2E 测试
└── deploy/                      # Cloudflare Pages / Vercel / GitHub Pages 静态部署配置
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

# 5. 运行真实浏览器 WebGL2 渲染与端到端测试 (Playwright)
npx playwright install chromium
npm run test:e2e

# 6. 本地预览生产构建（含 PWA Service Worker）
npm run preview
```

---

## 静态网站部署指南

本项目为 **100% 纯前端静态应用**，无需任何后端服务器、数据库或 API Key，且 Phase 1 不依赖 `SharedArrayBuffer`：

- **自有博客子路径部署（当前生产目标：`https://web.alenli.cn/about/color-studio/`）**：
  - 构建子路径专版（含严格限定在 `/about/color-studio/` 的 PWA Scope）：`npm run build:blog`
  - Nginx 片段配置：[deploy/blog-server/color-studio.conf](file:///Users/alen/project/AI_Color_Grading_Studio/deploy/blog-server/color-studio.conf)（安装在 `/etc/nginx/snippets/color-studio.conf`，静态目录 `/var/www/color-studio/`，零影响原 `/about` 页面）
  - 一键重新发布脚本：[deploy/blog-server/deploy.sh](file:///Users/alen/project/AI_Color_Grading_Studio/deploy/blog-server/deploy.sh)（执行 `bash deploy/blog-server/deploy.sh` 即可构建并 rsync 至 `root@100.127.72.36`）
  - 博客 `/about` 卡片封面图已内置：`https://web.alenli.cn/about/color-studio/cover.svg`
- **Cloudflare Pages**：构建命令 `npm run build`，输出目录 `dist`；可选复制 [deploy/cloudflare/_headers](file:///Users/alen/project/AI_Color_Grading_Studio/deploy/cloudflare/_headers) 至 `public/_headers`。
- **Vercel**：直接使用根目录与 [deploy/vercel/vercel.json](file:///Users/alen/project/AI_Color_Grading_Studio/deploy/vercel/vercel.json) 配置。
- **GitHub Pages**：将 [deploy/github-pages/deploy.yml](file:///Users/alen/project/AI_Color_Grading_Studio/deploy/github-pages/deploy.yml) 复制到 `.github/workflows/deploy.yml` 即可自动构建发布（默认相对路径 `VITE_BASE_PATH=./`）。

---

## 相关技术文档

- [CGP v1.0 协议规范、JSON Schema 与 AI Prompt](file:///Users/alen/project/AI_Color_Grading_Studio/docs/cgp-v1-spec.md)
- [核心色彩管线与 GPU 调色算法文档](file:///Users/alen/project/AI_Color_Grading_Studio/docs/color-pipeline.md)
- [浏览器、文件格式与兼容性说明](file:///Users/alen/project/AI_Color_Grading_Studio/docs/compatibility.md)
- [Phase 1–4 总体架构与实施计划](file:///Users/alen/project/AI_Color_Grading_Studio/docs/implementation_plan.md)

---

## 自动化验收测试结果（Phase 1）

- **TypeScript 严格类型检查** (`npm run typecheck`): **0 errors**
- **Vitest 单元测试与集成测试** (`npm test`): **4 suites / 20 tests passed (100%)**
  - CGP v1.0 解析、Markdown 代码块提取、尾逗号/注释/别名/越界容错、非法与脚本输入防御、URL Hash 配方编解码
  - IEC 61966-2-1 sRGB/Linear、OKLab、Display P3 矩阵、白平衡吸管反演、Fritsch-Carlson 单调样条零过冲、Adobe `.cube` 3D LUT 解析与六面体四面体插值、防黑边拉直与非破坏几何尺寸
  - JPEG EXIF APP1 Orientation 归一 + GPS 隐私擦除 + APP2 ICC Profile 注入、PNG `iCCP` 块注入、魔数格式嗅探、4 模式 Prompt 能力对齐与直方图统计
  - IndexedDB 草稿/项目/预设持久化与 Zustand 状态 Undo/Redo 集成
- **Playwright 真实 Chromium WebGL 2.0 渲染与 E2E 测试** (`npm run test:e2e`): **4 passed / 0 failed**
  - 默认参数零色差恒等性验证：256×256 全色域图 65,536 像素 **最大通道误差 `maxAbsDiff === 0`**
  - 曝光 / 饱和度 / 色温 / HSL 隔离 / 曲线提亮 / 3D LUT 四面体插值 / 暗角 真实 GPU 像素输出校验
  - 预览 vs 原分辨率 9 分块导出（`tileSize=128`, 8px Halo Overlap）一致性校验：**平均误差 < 0.5/255，分块接缝零伪影**
  - 桌面端（1440×900）与移动端（iPhone 14 Pro 触控视口）完整端到端流程：本地导入 → AI Prompt/JSON 解析与真实原图缩略图渲染 → A/B 方案互比 → Undo/Redo → 裁剪/旋转 → 原分辨率导出 → 刷新后 IndexedDB 自动恢复 → **断网离线模式本地调色与导出** → **零外发/零上传网络请求隐私审计**
- **生产构建与 PWA** (`npm run build`): Vite + Workbox 生成离线 Service Worker 与 `manifest.webmanifest`，`libheif-js` WASM 独立按需懒加载分包。

---

## 已知限制与后续路线图

- **Phase 2（进阶专业照片）**：LibRaw WASM 真实相机 RAW / Apple ProRAW 解码、多 Pass 空间卷积滤镜（Clarity / Texture / Dehaze / Bilateral Denoise）、WebGPU 渐进增强后端、批量导入与批量套用调色方案。
- **Phase 3（本地视频调色）**：MP4 / MOV（H.264 / HEVC）实时 GPU 调色预览、视频关键帧 Contact Sheet 拼接与 AI Prompt、Apple Log / S-Log3 / C-Log3 / D-Log M 色彩转换（IDT）、WebCodecs 逐帧重编码与原音轨无损透传。
- **Phase 4（可选 BYOK 自动化）**：支持用户自带 API Key（Gemini / ChatGPT / Claude），在明示隐私边界的前提下实现一键 AI 调色与对话式微调。
