# 核心色彩管线与 GPU 调色算法文档

AI Color Grading Studio 的调色引擎完全独立于 UI 层（位于 `src/core/color/` 与 `src/core/engine/`），基于统一 `RenderBackend` 抽象实现 **WebGPU（WGSL 渐进增强）+ WebGL 2.0（GLSL ES 3.00 兜底）双浮点 GPU 后端**，并支持自适应单 Pass / 多 Pass 空间卷积渲染，确保 **默认参数零色差**、**手机端 60fps 交互**、**双后端像素一致** 与 **预览 = 原分辨率导出严格一致**。

---

## 1. 严格固定的 10 阶段管线执行顺序

```mermaid
flowchart TD
    A["1. 先嗅探 ICC -> 真 Display P3 / sRGB 方向规范化解码 (+ 48MP 按需内存保护)"] --> B["2. 非破坏几何 UV 映射 (裁剪 / 90°旋转 / 翻转 / ±45°自动防黑边拉直)"]
    B --> C["3. 线性工作空间 (sRGB/P3/Adobe RGB EOTF 或 相机 Log/HDR IDT -> 曝光 2^EV -> 亮度归一化白平衡 -> 高光/阴影/白场/黑场/鲜明度/Shadow Toe -> Filmic Shoulder)"]
    C --> D["4. 软高光滚降 & OETF -> 感知对比度 (Hermite S-Curve) & 胶片褪色 Fade"]
    D --> E["5. 广色域感知 OKLab 空间 (肤色保护自然饱和度 Vibrance + 全局 Saturation)"]
    E --> F["6. 8 色带平滑余弦窗 HSL 混合器 (带低饱和度中性灰门控)"]
    F --> G["7. 4 分区色轮 (Shadows / Midtones / Highlights / Global + Blending / Balance)"]
    G --> H["8. 1D 单调三次样条曲线 (256x1 RGBA32F texelFetch + 线性插值)"]
    H --> I["9. 3D LUT (6-Simplex 四面体插值 Tetrahedral Interpolation)"]
    I --> J["10. 多 Pass 光学空间滤镜 (Bilateral/Color NR -> 双尺度高斯 + 光学 Bloom -> Dehaze / Local Contrast / Clarity / Texture / Anti-Oversharpen / USM / Vignette / Grain) -> Master Strength -> OKLab 8 步软色域压缩输出"]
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

### 2.7 多 Pass 空间卷积滤镜（Phase 2）
当 `clarity`、`texture`、`dehaze` 或 `denoise` 任一非零时，引擎在 `RGBA16F` 中间帧缓冲上自动切换至多 Pass 空间管线（全零时保持单 Pass 零开销路径）：
1. **Pass 1（Base & Original FBO）**：将非破坏几何变换后的原图与前 9 阶段逐像素调色结果写入 `origFbo` 与 `baseFbo`。
2. **Pass 2A（5×5 Bilateral Denoise）**：基于空间距离 `σ_s` 与色差距离 `σ_r` 的双边保边核，有效抹平高感彩色/亮度噪点同时保持强边缘锐利。
3. **Pass 2B（Separable 9-tap Gaussian Pyramid）**：通过水平+垂直可分离高斯卷积生成 Fine（`1.0×refScale`）与 Wide（`3.0×refScale`）两级平滑纹理。
4. **Pass 3（Spatial Composite）**：
   - **Dehaze**：5×5 局部暗通道先验估计大气透射率 `t = max(0.28, 1 - ω · min_c(I/A))`，去除灰雾同时防止暗部死黑；负值可反向添加柔和雾气。
   - **Texture / Clarity**：按 `(baseY - fineY)` 高频段与 `(fineY - wideY)` 中频段分离叠加并乘以中灰保护权重 `sin(π · Y)`，消除白边光晕。

### 2.8 高级色彩管理、Adobe RGB 软打样与真 16-bit PNG 输出
- **精确 Adobe RGB (1998)**：在 [colorMath.ts](file:///Users/alen/project/AI_Color_Grading_Studio/src/core/color/colorMath.ts) 及 GLSL/WGSL 中实现精确伽马 `563/256 (≈2.19921875)` EOTF/OETF 与 D65 线性变换矩阵，支持 Adobe RGB / Display P3 / sRGB 任意互转。
- **目标色域软打样（Soft Proofing）与超色域警告**：在预览阶段实时将工作色域投射至目标色域（sRGB / Display P3 / Adobe RGB）并检出 `< -0.002` 或 `> 1.002` 的越界通道，开启超色域警告时以洋红斜纹高亮标示。
- **真 16-bit/通道无损 PNG（48-bit RGB）**：[png16Encoder.ts](file:///Users/alen/project/AI_Color_Grading_Studio/src/core/color/png16Encoder.ts) 直接读取 GPU `RGBA32F` 浮点像素，按大端序量化为 `0..65535` 16-bit RGB 扫描线，打包为 RFC 1950 zlib + 标准 `IHDR(bitDepth=16, colorType=2)` + 可选 `iCCP` ICC 配置块。

### 2.9 LUMA Stage L1 光学影调、真 Display P3 管线与客观画质基准
实现于 [colorMath.ts](file:///Users/alen/project/AI_Color_Grading_Studio/src/core/color/colorMath.ts)、[shaders.ts](file:///Users/alen/project/AI_Color_Grading_Studio/src/core/engine/webgl2/shaders.ts)、[wgslShaders.ts](file:///Users/alen/project/AI_Color_Grading_Studio/src/core/engine/webgpu/wgslShaders.ts) 与 [imageQualityMetrics.ts](file:///Users/alen/project/AI_Color_Grading_Studio/src/core/quality/imageQualityMetrics.ts)：
- **真端到端 Display P3 解码与 GPU 纹理上传**：[decoder.ts](file:///Users/alen/project/AI_Color_Grading_Studio/src/core/media/decoder.ts) 在解码图片前先行嗅探原始二进制 ICC Profile；检出 Display P3 且浏览器支持 Canvas 2D P3 上下文时，直接以 `{ colorSpace: 'display-p3' }` 绘制画布与代理纹理，并通过 WebGL2 `gl.unpackColorSpace = 'display-p3'` 与 WebGPU `copyExternalImageToTexture(..., { colorSpace: 'display-p3' })` 无损送入浮点着色器，杜绝导入阶段静默裁切回 sRGB。
- **CSS Color 4 8 步 OKLab 保色相软色域压缩（`softGamutCompressLinear`）**：当 Display P3 / Adobe RGB 广色域映射回 sRGB 时，保持 OKLab 亮度 `L` 与色相角 `h` 恒定，通过 8 步二分搜索精确求解目标色域边界色度，将广色域主色映射色相漂移从传统线性缩放的 `~3.6°` 降至 **`< 0.1°`**（域内颜色零开销恒等直通）。
- **Filmic Shoulder & Shadow Toe**：
  - `filmic_shoulder` 在线性空间以 `driver = max(Y, R, G, B)`、拐点 `knee = 0.42` 执行 `target = knee + (0.58 · excess) / (0.58 + excess · s · 1.35)` 平滑肩部滚降，并在 `target > 0.55` 叠加轻度高光自然退饱和，保护 18% 中灰与 Monk 10 级肤色浮漂 `< 0.1°`；
  - `shadow_toe` 在 `targetY ∈ (0, 0.45)` 按 `pow(1 - u, 1.35) · 0.48` 重塑扎实黑位，消除 iPhone Smart HDR 暗部泛灰扁平感且严格锚定纯黑与中灰。
- **多 Pass 光学 Bloom、Anti-Oversharpen、Local Contrast 与 Color NR**：
  - **Optical Bloom**：独立亮部阈值提取 + 宽半径可分离高斯辉光叠加，模拟 Pro-Mist 柔光镜；`TiledExporter` 在开启 Bloom 时自动扩展至 **`96px` Halo 重叠区** 消除 4 分块边界接缝；
  - **Anti-Oversharpen**：检测手机数码过锐产生的高频局部振铃能量并进行边缘感知衰减，客观测试将硬边光晕能量降低 `> 15%`；
  - **Color Denoise**：在 5×5 保边双边核内仅替换色度差 `(rgb - luma)` 而保持原亮度 `Y` 不变，消除高感红绿杂色而不涂抹皮肤纹理；
  - **Local Contrast**：利用广半径 `wideBlur` 通道提升立体光影层次。

### 2.10 相机 Log 与 HDR 输入色彩转换（Phase 3 IDT）
实现于 [logProfiles.ts](file:///Users/alen/project/AI_Color_Grading_Studio/src/core/color/logProfiles.ts)、[shaders.ts](file:///Users/alen/project/AI_Color_Grading_Studio/src/core/engine/webgl2/shaders.ts) 与 [wgslShaders.ts](file:///Users/alen/project/AI_Color_Grading_Studio/src/core/engine/webgpu/wgslShaders.ts)，在阶段 3 线性光工作空间入口执行：
- **`standard`**：默认恒等直通（保持照片 `maxAbsDiff === 0` 零开销路径）。
- **`rec709`**：精确 ITU-R BT.709 反演 OETF，保留标准广播黑白端点。
- **`apple_log`**：严格依据 Apple Log 官方白皮书常数（18% 中灰 `P ≈ 0.4883 -> 0.18`）反演场景线性反射率 + 精确 D65 **Rec.2020 → Rec.709** 矩阵（行和严格等于 `1.0000000`）+ ACES 风格平滑高光滚降。
- **`s_log3`**：依据 Sony S-Log3 官方规范（18% 中灰 `420/1023 -> 0.18`）+ 精确 D65 **S-Gamut3.Cine → Rec.709** 矩阵 + 高光滚降。
- **`c_log3`**：依据 Canon Log 3 白皮书三段式反演（18% 中灰 `0.3312 -> 0.18`）+ 精确 D65 **Cinema Gamut → Rec.709** 矩阵 + 高光滚降。
- **`d_log_m`**：针对 DJI Mavic 3 / Osmo Pocket 3 / Action 系列的连续分段对数反演（18% 中灰 `0.3988 -> 0.18`）+ 高光滚降。
- **`hlg` & `pq`**：分别实现 **ITU-R BT.2100 HLG**（含 `Y^0.2` OOTF）与 **SMPTE ST 2084 PQ**（以 203-nit 漫反射白为基准）+ Rec.2020→Rec.709 矩阵 + SDR Tone Mapping；同时在界面中诚实标注当前浏览器视频导出为 8-bit SDR。
- **双后端一致性与零分配视频帧上传**：7 组 Log/HDR IDT 在 Apple Silicon Metal-3 WebGPU 与 WebGL 2.0 间实测误差均为 **`mean=0 / max=0`**；视频播放时复用已有 GPU 纹理通过 `texSubImage2D` / `copyExternalImageToTexture` 原地更新帧数据，消除每秒 60 次纹理分配抖动。

### 2.11 预览与原分辨率分块导出一致性 & WebGPU 双后端一致性
- **尺度无关暗角与颗粒**：Shader 统一使用全图归一化输出坐标 `vOutputUv = uTileRect.xy + vLocalUv * uTileRect.zw`，且颗粒频率绑定到画幅纵横比虚拟网格，确保 1600px 代理预览与 48MP 原图分块导出具有完全一致的暗角比例与颗粒粗细。
- **自适应 Halo Overlap 分块导出**：[TiledExporter.ts](file:///Users/alen/project/AI_Color_Grading_Studio/src/core/engine/TiledExporter.ts) 将原分辨率按 `tileSize`（移动端默认 1024px，桌面端 2048px）分块，开启锐化时扩展 `8px`、开启多 Pass 空间滤镜（Clarity / Texture / Dehaze / Denoise / Local Contrast / Anti-Oversharpen / Color NR）时扩展 `64px`、开启光学 **Bloom** 时自动扩展至 **`96px`** 重叠边距渲染，再精确裁剪核心有效区域拼接，彻底消除 Tile 拼缝（Playwright 全光学 4 分块实测 `meanDiff < 0.8/255`，最大误差 `<= 4/255`）。
- **WebGPU 渐进增强一致性**：[WebGPUBackend.ts](file:///Users/alen/project/AI_Color_Grading_Studio/src/core/engine/webgpu/WebGPUBackend.ts) 与 [wgslShaders.ts](file:///Users/alen/project/AI_Color_Grading_Studio/src/core/engine/webgpu/wgslShaders.ts) 完整镜像 GLSL 数学模型，并在初始化阶段拒绝软件模拟适配器（`isFallbackAdapter`）与无效 Swapchain，自动无缝回退至 WebGL 2.0。Apple Metal-3 硬件实测恒等/单 Pass/含全部 L1 光学参数的多 Pass 与 WebGL 2.0 误差均为 `0/255`，Display P3→sRGB OKLab 软色域压缩误差 `mean = 0.028/255`。
- **拉直自动防黑边**：[colorMath.ts](file:///Users/alen/project/AI_Color_Grading_Studio/src/core/color/colorMath.ts) 使用精确内接矩形缩放公式 `scale = max(|cos θ| + a|sin θ|, |cos θ| + |sin θ|/a)`，在 ±45° 拉直时绝不露出黑角。
- **纯前端元数据写回**：[metadataWriter.ts](file:///Users/alen/project/AI_Color_Grading_Studio/src/core/color/metadataWriter.ts) 在浏览器编码出 JPEG/PNG 后，按用户选择重新注入原始 **ICC Profile（JPEG APP2 / PNG iCCP）** 与 **EXIF APP1**，同时自动将 Orientation 归一为 `1`（避免二次旋转），并支持安全擦除 `0x8825` GPS IFD 保护地理位置隐私。
