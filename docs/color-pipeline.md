# 核心色彩管线与 GPU 调色算法文档

AI Color Grading Studio 的调色引擎完全独立于 UI 层（位于 `src/core/color/` 与 `src/core/engine/`），基于 WebGL 2.0 浮点纹理与 GLSL ES 3.00 单 Pass 核心管线实现，确保 **默认参数零色差**、**手机端 60fps 交互** 与 **预览 = 原分辨率导出严格一致**。

---

## 1. 严格固定的 10 阶段管线执行顺序

```mermaid
flowchart TD
    A["1. 解码与方向规范化 (EXIF Upright + ICC/GainMap 检出)"] --> B["2. 非破坏几何 UV 映射 (裁剪 / 90°旋转 / 翻转 / ±45°自动防黑边拉直)"]
    B --> C["3. 线性工作空间 (IEC 61966-2-1 EOTF -> 曝光 2^EV -> 亮度归一化白平衡 -> 高光/阴影/白场/黑场/鲜明度)"]
    C --> D["4. 软高光滚降 & OETF -> 感知对比度 (Hermite S-Curve) & 胶片褪色 Fade"]
    D --> E["5. OKLab 感知色彩空间 (肤色保护自然饱和度 Vibrance + 全局 Saturation)"]
    E --> F["6. 8 色带平滑余弦窗 HSL 混合器 (带低饱和度中性灰门控)"]
    F --> G["7. 4 分区色轮 (Shadows / Midtones / Highlights / Global + Blending / Balance)"]
    G --> H["8. 1D 单调三次样条曲线 (256x1 RGBA32F texelFetch + 线性插值)"]
    H --> I["9. 3D LUT (6-Simplex 四面体插值 Tetrahedral Interpolation)"]
    I --> J["10. 细节与质感 (亮度反锐化 USM / 归一化暗角 / 尺度无关有机颗粒) -> Master Strength 混合"]
```

---

## 2. 关键算法数学细节

### 2.1 默认参数数学恒等性（Zero Color Shift）
当所有参数均处于默认值时，每个管线阶段均为精确恒等映射（`f(x) = x`）：
- `exp2(0) = 1.0`；白平衡增益为 `(1, 1, 1)`；
- 曲线查表与 3D LUT 在恒等状态下跳过；
- 通过 Playwright 真实 WebGL2 像素级测试验证：**256×256 全色域测试图在默认参数下 65,536 像素最大通道误差 `maxAbsDiff === 0`**。

### 2.2 线性光曝光与亮度归一化白平衡
- 使用精确分段 **IEC 61966-2-1** EOTF / OETF 在 sRGB 与线性光之间转换。
- 曝光补偿：`rgb_lin *= 2^(exposure_ev)`。
- 白平衡增益：
  - `rGain = exp(temp * 0.35 + tint * 0.12)`
  - `gGain = exp(-tint * 0.24)`
  - `bGain = exp(-temp * 0.35 + tint * 0.12)`
  - 除以 Rec.709 亮度因子 `dot(gain, [0.2126, 0.7152, 0.0722])`，防止调节色温导致整体画面变亮或变暗。
- 白平衡吸管工具（`computeWhiteBalanceFromSample`）对该指数模型精确求逆，点击画面中性灰区域即可将结果写回 `temperature` 与 `tint`，维持单一参数真相源。

### 2.3 OKLab 肤色保护自然饱和度（Vibrance）
- 使用 Björn Ottosson 精确矩阵将 Linear RGB 转至感知均匀的 **OKLab** `(L, a, b)` 空间。
- 正向提升 `vibrance` 时同时应用两重权重：
  1. **低饱和度优先**：`1 - smoothstep(0.06, 0.24, C)`，避免高饱和色彩溢出。
  2. **人像肤色保护**：在 OKLab 色相角 `~0.78 rad` 附近平滑衰减增益系数，防止人像肤色发橙发焦。

### 2.4 8 色带平滑 HSL 混合器
- 8 色带中心位于 `0° (红), 30° (橙), 60° (黄), 120° (绿), 180° (青), 235° (蓝), 280° (紫), 325° (洋红)`。
- 使用平滑升余弦窗 `0.5 + 0.5 * cos(π * d / halfWidth)` 与低饱和度门控 `smoothstep(0.02, 0.14, S)`，消除色带边界断层并保护纯灰/纯白区域不沾染杂色。

### 2.5 Fritsch-Carlson 单调三次样条曲线
- 实现于 [spline.ts](file:///Users/alen/project/AI_Color_Grading_Studio/src/core/color/spline.ts)：通过检查相邻割线符号并在 `hypot(α, β) > 3` 时按 `τ = 3 / hypot(α, β)` 缩放切线，彻底消除普通三次样条的过冲（overshoot）与色阶反转。
- 将 RGB 主曲线与 R/G/B 通道曲线打包为 `256×1 RGBA32F` 浮点纹理，Shader 中采用 `texelFetch` + 手动线性插值，**不依赖** `OES_texture_float_linear` 扩展即可在所有 WebGL 2.0 移动与桌面 GPU 上以 32-bit 浮点精度运行。

### 2.6 3D LUT 六面体四面体插值（Tetrahedral Interpolation）
- 实现于 [cubeLut.ts](file:///Users/alen/project/AI_Color_Grading_Studio/src/core/color/cubeLut.ts)（CPU 参考实现）与 [shaders.ts](file:///Users/alen/project/AI_Color_Grading_Studio/src/core/engine/webgl2/shaders.ts)（GPU `sampler3D` + `texelFetch`）。
- 将每个单位立方体按 `(fr, fg, fb)` 大小关系精确分解为 6 个四面体进行插值，比常规三线性插值具有更高的色相过渡精度与更低的暗部条带伪影。

### 2.7 预览与原分辨率分块导出一致性
- **尺度无关暗角与颗粒**：Shader 统一使用全图归一化输出坐标 `vOutputUv = uTileRect.xy + vLocalUv * uTileRect.zw`，且颗粒频率绑定到画幅纵横比虚拟网格，确保 1600px 代理预览与 48MP 原图分块导出具有完全一致的暗角比例与颗粒粗细。
- **Halo Overlap 分块导出**：[TiledExporter.ts](file:///Users/alen/project/AI_Color_Grading_Studio/src/core/engine/TiledExporter.ts) 将原分辨率按 `tileSize`（移动端默认 1024px，桌面端 2048px）分块，开启锐化时每块四周自动扩展 `8px` 重叠边距渲染，再仅裁剪内部有效像素拼接，彻底消除 Tile 拼缝。
- **拉直自动防黑边**：[colorMath.ts](file:///Users/alen/project/AI_Color_Grading_Studio/src/core/color/colorMath.ts) 使用精确内接矩形缩放公式 `scale = max(|cos θ| + a|sin θ|, |cos θ| + |sin θ|/a)`，在 ±45° 拉直时绝不露出黑角。
- **纯前端元数据写回**：[metadataWriter.ts](file:///Users/alen/project/AI_Color_Grading_Studio/src/core/color/metadataWriter.ts) 在浏览器编码出 JPEG/PNG 后，按用户选择重新注入原始 **ICC Profile（JPEG APP2 / PNG iCCP）** 与 **EXIF APP1**，同时自动将 Orientation 归一为 `1`（避免二次旋转），并支持安全擦除 `0x8825` GPS IFD 保护地理位置隐私。
