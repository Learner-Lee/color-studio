# Color Grading Protocol (CGP) v2.0.0 规范文档

**Color Grading Protocol (CGP)** 是 AI Color Grading Studio 的版本化开放 JSON 调色协议，用于解耦多模态 AI 模型（Gemini / ChatGPT / Claude 等）与本地 GPU 照片/视频调色引擎。

所有参数均由本项目调色引擎统一数学定义，**不假设** Apple Photos / Lightroom / DaVinci Resolve / Capture One 等商业软件中的同名参数具有相同数值曲线。

---

## 1. 协议元信息与兼容性规则

- `schema_version`: `"2.0.0"`（语义化版本，100% 零告警向后兼容 `"1.0.0"` / `"1.1.0"` / `"1.2.0"` 文档）
- `pipeline_version`: `"4.0"`（LUMA Stage L1 光学影调管线 + 真 Display P3 端到端广色域 + 相机 Log/HDR IDT + 多 Pass 空间卷积）
- `capability_profile`: `"luma-v4-optical"`（严格对应引擎当前 100% 实装的参数集）
- **稀疏增量原则（Sparse Delta Encoding）**：外部 AI 仅需输出非默认值的字段；任何缺失字段由引擎自动填充默认值，大幅减少 Token 与截断风险。
- **两阶段安全容错解析（Zero `eval`）**：
  1. 文本提取与修复：自动剥离 Markdown 代码块围栏与前后说明文字、修复尾逗号、`//` 注释、正号前缀（`+0.2`）与智能引号；严禁执行任意代码。
  2. 归一化与校验：支持常见 LLM 别名映射（如 `presets -> recommendations`、`exposure -> exposure_ev`、`black_point -> blacks`、`highlight_rolloff / filmic_rolloff -> tone.filmic_shoulder`、`shadow_depth -> tone.shadow_toe`、`light.local_contrast -> tone.local_contrast`、`halation -> details.bloom`、`soften_oversharpen / anti_sharpen -> details.anti_oversharpen`、`color_nr / chroma_denoise -> details.color_denoise`、`luminance_nr / noise_reduction / nr -> details.denoise`、`cyan -> aqua`、`luminance -> lightness`、`curves.master -> curves.rgb`、`sharpen -> sharpness`、`de_haze -> dehaze`、`log_profile / slog3 / applelog / hdr10 -> input_profile`），越界数值自动 Clamp 至合法区间，曲线控制点自动按 `x` 排序并归一化至 `[0, 1]`，未知实验字段安全跳过并向用户透明提示。

---

## 2. 参数完整定义表

| 分组 | 字段名 | 单位 | 合法范围 | 默认值 | 数学语义 |
| --- | --- | --- | --- | --- | --- |
| **全局** | `master_strength` | `%` | `0 .. 100` | `100` | 最终调色结果与原图/原片在工作空间的混合比例 |
| **输入转换** | `input_profile` | 枚举 | `standard` / `rec709` / `apple_log` / `s_log3` / `c_log3` / `d_log_m` / `hlg` / `pq` | `"standard"` | 相机 Log / BT.2100 HDR 输入色彩转换（IDT）至线性工作空间 |
| **`light`** | `exposure_ev` | `EV` | `-4.0 .. +4.0` | `0` | 线性光空间 `rgb * 2^EV` |
| | `contrast` | 无 | `-100 .. +100` | `0` | 中灰锚点平滑 Hermite S 曲线对比度 |
| | `highlights` | 无 | `-100 .. +100` | `0` | 亮度比率高光权重压缩/提亮（保护色相） |
| | `shadows` | 无 | `-100 .. +100` | `0` | 亮度比率阴影权重提亮/压暗 |
| | `whites` | 无 | `-100 .. +100` | `0` | 高光肩部白场端点调节 |
| | `blacks` | 无 | `-100 .. +100` | `0` | 暗部趾部黑场端点调节 |
| | `brilliance` | 无 | `-100 .. +100` | `0` | 智能中暗部通透度与亮部保护平衡 |
| | `fade` | 无 | `0 .. 100` | `0` | 胶片哑光黑位抬升（最大抬升 22% 黑位） |
| **`tone` (LUMA L1)** | `filmic_shoulder` | 无 | `0 .. 100` | `0` | 线性空间高光肩部柔顺滚降（拐点 `0.42`，渐近低于 `1.0`）+ 强高光自然退饱和，保留 18% 中灰与肤色不变 |
| | `shadow_toe` | 无 | `0 .. 100` | `0` | 暗部趾部扎实黑位重塑（锚定 `0` 与 `>=0.45` 中灰，消除 iPhone Smart HDR 暗部发灰平坦感） |
| | `local_contrast` | 无 | `-100 .. +100` | `0` | 宽半径低频局部对比度（立体光影层次塑造，区别于 Clarity 中频锐化） |
| **`color`** | `temperature` | 无 | `-100 .. +100` | `0` | 相对色温（负冷蓝 / 正暖黄，亮度归一化线性平衡） |
| | `tint` | 无 | `-100 .. +100` | `0` | 相对色调（负偏绿 / 正偏洋红，承接白平衡吸管） |
| | `vibrance` | 无 | `-100 .. +100` | `0` | OKLab 感知空间低饱和度优先增强 + 肤色保护 |
| | `saturation` | 无 | `-100 .. +100` | `0` | OKLab 感知色度全局缩放（`-100` 为纯中性黑白） |
| **`hsl.<band>`** | `hue` / `saturation` / `lightness` | 无 | `-100 .. +100` | `0` | 8 色带（`red`, `orange`, `yellow`, `green`, `aqua`, `blue`, `purple`, `magenta`）平滑余弦色相窗 |
| **`curves`** | `rgb` / `red` / `green` / `blue` | 归一化 `[0,1]^2` | 2–16 个控制点 | `[[0,0],[1,1]]` | Fritsch-Carlson 单调三次样条 1D LUT（零过冲） |
| **`color_wheels`** | `shadows` / `midtones` / `highlights` / `global` | `hue: °`, `sat: %`, `lum` | `0..360` / `0..100` / `-100..100` | `0` | 亮度分区色偏与明度平衡 |
| | `blending` / `balance` | `%` / 无 | `0..100` / `-100..100` | `50` / `0` | 分区过渡平滑度与暗亮支点偏移 |
| **`details`** | `sharpness` | 无 | `0 .. 100` | `0` | 尺度自适应亮度反锐化掩模（Luminance USM） |
| | `clarity` | 无 | `-100 .. +100` | `0` | 多 Pass 中频局部对比度增强（双尺度高斯频段分离 + 中灰加权） |
| | `texture` | 无 | `-100 .. +100` | `0` | 多 Pass 高频细节质感增强/柔化（独立于轮廓光晕） |
| | `dehaze` | 无 | `-100 .. +100` | `0` | 5×5 局部暗通道先验去雾（正值去除大气灰雾，负值营造柔焦雾感） |
| | `denoise` | 无 | `0 .. 100` | `0` | 5×5 空间-色域联合保边双边滤波降噪（亮度 + 色度） |
| | `color_denoise` | 无 | `0 .. 100` | `0` | 色度独立保边降噪（仅平滑高 ISO 紫绿杂色，保持亮度纹理与皮肤毛孔完整） |
| | `anti_oversharpen` | 无 | `0 .. 100` | `0` | 边缘感知高频振铃衰减（专门消除手机计算摄影强锐化产生的白边/黑边硬光晕） |
| | `bloom` | 无 | `0 .. 100` | `0` | 多 Pass 可分离亮部光学柔焦辉光（模拟 Pro-Mist 滤镜与镜头光学晕染） |
| | `vignette` | `-100 .. +100` | `-100 .. +100` | `0` | 归一化画幅椭圆暗角（负暗 / 正亮） |
| | `grain` / `grain_size` | 无 | `0 .. 100` | `0` / `35` | 分辨率无关双八度中灰加权胶片颗粒 |
| **`lut`** | `id`, `name`, `strength`, `input_space` | `%` | `strength: 0..100` | `null` | 3D `.cube` LUT（6-Simplex 四面体插值，sRGB/Rec.709 域） |

---

## 3. JSON Schema (Draft 2020-12)

完整 Schema 可通过 [promptEngine.ts](file:///Users/alen/project/AI_Color_Grading_Studio/src/core/prompt/promptEngine.ts) 中的 `generateCgpJsonSchema()` 动态导出，核心结构如下：

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "Color Grading Protocol (CGP) v2.0.0",
  "type": "object",
  "required": ["schema_version", "recommendations"],
  "properties": {
    "schema_version": { "type": "string", "const": "2.0.0" },
    "pipeline_version": { "type": "string", "default": "4.0" },
    "capability_profile": { "type": "string", "default": "luma-v4-optical" },
    "analysis": {
      "type": "object",
      "properties": {
        "scene": { "type": "string" },
        "subject": { "type": "string" },
        "lighting": { "type": "string" },
        "exposure_assessment": { "type": "string" },
        "dynamic_range": { "type": "string" },
        "dominant_colors": { "type": "array", "items": { "type": "string" } },
        "skin_tone_present": { "type": "boolean" },
        "issues": { "type": "array", "items": { "type": "string" } },
        "aesthetic_notes": { "type": "string" }
      }
    },
    "recommendations": {
      "type": "array",
      "minItems": 1,
      "maxItems": 10,
      "items": {
        "type": "object",
        "required": ["id", "name", "adjustments"],
        "properties": {
          "id": { "type": "string" },
          "name": { "type": "string" },
          "recommended": { "type": "boolean" },
          "tags": { "type": "array", "items": { "type": "string" } },
          "reason": { "type": "string" },
          "description": { "type": "string" },
          "cautions": { "type": "array", "items": { "type": "string" } },
          "intensity_default": { "type": "number", "minimum": 0, "maximum": 100 },
          "adjustments": { "type": "object" }
        }
      }
    }
  }
}
```

---

## 4. 示例完整 CGP v1.0 调色方案

```json
{
  "schema_version": "1.0.0",
  "pipeline_version": "1.0",
  "capability_profile": "phase1-photo-v1",
  "analysis": {
    "scene": "日落海滨海岸线",
    "subject": "海平线落日、海浪反光、沙滩与礁石岬角",
    "lighting": "侧逆光黄金时刻，高光集中于太阳与海面波光",
    "exposure_assessment": "整体曝光均衡，太阳核心高光略硬，左侧暗部偏闷",
    "dynamic_range": "高动态范围场景",
    "dominant_colors": ["天蓝", "琥珀金", "海青", "暖沙色"],
    "skin_tone_present": false,
    "issues": ["太阳周边高光偏硬", "左侧礁石阴影细节不足"],
    "aesthetic_notes": "适合保留暖金高光的同时增强海水青蓝通透感。"
  },
  "recommendations": [
    {
      "id": "coastal_film",
      "name": "海边胶片",
      "recommended": true,
      "tags": ["最佳推荐", "胶片", "通透"],
      "reason": "柔化落日刺眼高光，提升海水通透感与礁石暗部细节，并赋予细腻胶片氛围。",
      "description": "柔和反差 + 通透海青蓝 + 暖金日光高光",
      "cautions": ["若天空出现轻微软阶，可将蓝色饱和度回调 3-5 格"],
      "intensity_default": 92,
      "adjustments": {
        "master_strength": 92,
        "light": {
          "exposure_ev": -0.05,
          "contrast": -8,
          "highlights": -26,
          "shadows": 24,
          "whites": 6,
          "blacks": -6,
          "brilliance": 10,
          "fade": 8
        },
        "color": {
          "temperature": 6,
          "tint": 3,
          "vibrance": 16,
          "saturation": 4
        },
        "hsl": {
          "blue": { "hue": -10, "saturation": 12, "lightness": 6 },
          "aqua": { "hue": -6, "saturation": 14, "lightness": 8 }
        },
        "curves": {
          "rgb": [[0, 0.03], [0.25, 0.27], [0.5, 0.52], [0.78, 0.80], [1, 0.98]]
        },
        "color_wheels": {
          "shadows": { "hue": 205, "saturation": 14, "luminance": 0 },
          "highlights": { "hue": 42, "saturation": 16, "luminance": 0 }
        },
        "details": { "sharpness": 12, "vignette": -12, "grain": 14, "grain_size": 38 }
      }
    }
  ]
}
```

---

## 5. 多模态 AI 调色 Prompt 模板

应用内已内置 4 种同步生成模板（详见 [promptEngine.ts](file:///Users/alen/project/AI_Color_Grading_Studio/src/core/prompt/promptEngine.ts)）：

1. **AI 智能推荐（默认）**：引导 AI 分析场景、主体、曝光、光线、色彩分布、白平衡、肤色、动态范围与问题，自动生成 4 套有明确区分度的自适应方案（最佳推荐 / 自然优化 / 胶片氛围 / 进阶艺术）。
2. **用户指定风格**：注入用户自然语言描述（支持胶片质感、日系清透、港风复古、电影青橙、自然人像等快捷标签），生成核心贴合 + 克制自然 + 氛围强化 3 套方案。
3. **参考图调色**：引导 AI 分析图 1（原图）与图 2（风格参考图）的色彩关系、对比度与明暗分布差异，为图 1 生成自适应迁移参数。
4. **AI 二次优化**：自动附带当前稀疏 JSON 与应用一键生成的「Before | After 前后对比拼图」，在保留当前风格方向的基础上按用户反馈迭代微调。
5. **视频多帧 Contact Sheet 与跨镜头色彩一致性（Phase 3）**：导入视频后自动切换至视频模式，支持本地均匀/手动抽取多张关键帧并一键生成带时间戳标号的 Contact Sheet 拼图，同时在 Prompt 中注入分辨率、帧率、时长、编解码、Log/HDR 配置与「跨镜头色彩一致性优先」指导。
6. **可选 BYOK 自动化与画质纠偏闭环（Phase 4）**：在保持零 Key 手动复制粘贴为默认工作流的前提下，支持通过浏览器直连 Gemini / OpenAI 兼容 / Claude 自动执行上述 4 类模式及多轮对话连续微调，并在 AI 返回后运行参数 + 实时直方图质检，必要时生成结构化纠偏 Prompt 或执行一键本地软修正。所有 BYOK 凭据与导出 CGP JSON / `#cgp=...` 配方完全隔离。
