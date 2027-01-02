import { expect, test } from '@playwright/test';

test.describe('AI Color Grading Studio — Real WebGL2 GPU & E2E Verification', () => {
  test('GPU engine preserves exact identity at default params and executes all grading stages accurately', async ({
    page,
    browserName,
  }, testInfo) => {
    // Run mathematical GPU suite once on desktop-chrome to avoid redundant double work
    test.skip(testInfo.project.name !== 'desktop-chrome', 'GPU math suite runs on desktop-chrome');
    void browserName;

    await page.goto('/');
    await page.waitForSelector('[data-testid="studio-app"]');

    const result = await page.evaluate(async () => {
      const api = window.__COLOR_STUDIO_ENGINE__;
      if (!api) throw new Error('Engine test bridge missing');

      // Build synthetic 256x256 color chart canvas:
      // Top-left quadrant: smooth gradient; Top-right: pure red (210, 40, 40)
      // Bottom-left: pure blue (40, 90, 220); Bottom-right: neutral mid-gray (128, 128, 128)
      // Plus pure black (0,0,0) patch at (10, 240) and bright patch (220,220,220) at (240, 240)
      const w = 256;
      const h = 256;
      const src = document.createElement('canvas');
      src.width = w;
      src.height = h;
      const ctx = src.getContext('2d')!;
      const img = ctx.createImageData(w, h);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 4;
          let r = 128,
            g = 128,
            b = 128;
          if (x < 128 && y < 128) {
            r = Math.round((x / 127) * 255);
            g = Math.round((y / 127) * 255);
            b = Math.round(((x + y) / 254) * 255);
          } else if (x >= 128 && y < 128) {
            r = 210;
            g = 40;
            b = 40;
          } else if (x < 128 && y >= 128) {
            r = 40;
            g = 90;
            b = 220;
          } else {
            r = 128;
            g = 128;
            b = 128;
          }
          if (x >= 4 && x < 24 && y >= 232 && y < 252) {
            r = 0;
            g = 0;
            b = 0;
          }
          if (x >= 232 && x < 252 && y >= 232 && y < 252) {
            r = 220;
            g = 220;
            b = 220;
          }
          img.data[i] = r;
          img.data[i + 1] = g;
          img.data[i + 2] = b;
          img.data[i + 3] = 255;
        }
      }
      ctx.putImageData(img, 0, 0);

      const glCanvas = document.createElement('canvas');
      glCanvas.width = w;
      glCanvas.height = h;
      const backend = new api.WebGL2Backend(glCanvas);
      backend.setSourceImage(src, w, h, 'srgb');

      const tile = {
        u0: 0,
        v0: 0,
        uSize: 1,
        vSize: 1,
        pixelWidth: w,
        pixelHeight: h,
        fullOutputWidth: w,
        fullOutputHeight: h,
      };
      const defAdj = api.createDefaultAdjustments();
      const defTr = api.createDefaultTransform();

      // 1) Identity check
      const idPixels = backend.renderToPixels(defAdj, defTr, tile);
      let maxIdDiff = 0;
      for (let i = 0; i < img.data.length; i++) {
        const d = Math.abs(idPixels[i] - img.data[i]);
        if (d > maxIdDiff) maxIdDiff = d;
      }

      const pxAt = (buf: Uint8ClampedArray, x: number, y: number) => {
        const o = (y * w + x) * 4;
        return [buf[o], buf[o + 1], buf[o + 2]];
      };

      // 2) Exposure +1 EV on mid-gray (180, 180)
      const expAdj = api.createDefaultAdjustments();
      expAdj.light.exposure_ev = 1.0;
      const expPx = pxAt(backend.renderToPixels(expAdj, defTr, tile), 180, 180);

      // 3) Saturation -100 on red (192, 64) and blue (64, 192)
      const bwAdj = api.createDefaultAdjustments();
      bwAdj.color.saturation = -100;
      const bwBuf = backend.renderToPixels(bwAdj, defTr, tile);
      const bwRed = pxAt(bwBuf, 192, 64);
      const bwBlue = pxAt(bwBuf, 64, 192);

      // 4) Temperature +60 on neutral gray (180, 180)
      const warmAdj = api.createDefaultAdjustments();
      warmAdj.color.temperature = 60;
      const warmGray = pxAt(backend.renderToPixels(warmAdj, defTr, tile), 180, 180);

      // 5) HSL Blue Hue shift leaves Red untouched
      const hslAdj = api.createDefaultAdjustments();
      hslAdj.hsl.blue.hue = -60;
      hslAdj.hsl.blue.lightness = 30;
      const hslBuf = backend.renderToPixels(hslAdj, defTr, tile);
      const hslBlue = pxAt(hslBuf, 64, 192);
      const hslRed = pxAt(hslBuf, 192, 64);

      // 6) Curve shadow lift raises black (14, 242)
      const curveAdj = api.createDefaultAdjustments();
      curveAdj.curves.rgb = [
        [0, 0.25],
        [1, 1],
      ];
      const liftedBlack = pxAt(backend.renderToPixels(curveAdj, defTr, tile), 14, 242);

      // 7) 3D LUT (Silver Tri-X B&W)
      const lutText = await (await fetch('./luts/silver_tri_x.cube')).text();
      const parsedLut = api.parseCubeLut(lutText, 'silver_tri_x', 'Silver Tri-X');
      backend.setLut(parsedLut);
      const lutAdj = api.createDefaultAdjustments();
      lutAdj.lut = { id: 'silver_tri_x', name: 'Silver Tri-X', strength: 100, input_space: 'srgb' };
      const lutBlue = pxAt(backend.renderToPixels(lutAdj, defTr, tile, parsedLut), 64, 192);

      // 8) Vignette darkens corner vs center (compare same 128 mid-gray patch at (140,140) vs (226,226), plus bright 220 corner at (250,250))
      const vigAdj = api.createDefaultAdjustments();
      vigAdj.details.vignette = -80;
      const vigBuf = backend.renderToPixels(vigAdj, defTr, tile);
      const vigCenter = pxAt(vigBuf, 140, 140);
      const vigCornerGray = pxAt(vigBuf, 226, 226);
      const vigCornerBright = pxAt(vigBuf, 250, 250);

      backend.dispose();

      return {
        maxIdDiff,
        expPx,
        bwRed,
        bwBlue,
        warmGray,
        hslBlue,
        hslRed,
        liftedBlack,
        lutBlue,
        vigCenter,
        vigCornerGray,
        vigCornerBright,
      };
    });

    // Strict identity assertion (max difference = 0 across all 65,536 pixels!)
    expect(result.maxIdDiff).toBe(0);

    // Exposure +1 EV brightens 128 mid-gray significantly (128 -> ~173)
    expect(result.expPx[0]).toBeGreaterThan(160);
    expect(result.expPx[1]).toBeGreaterThan(160);
    expect(result.expPx[2]).toBeGreaterThan(160);

    // Saturation -100 produces neutral monochrome
    expect(Math.abs(result.bwRed[0] - result.bwRed[1])).toBeLessThanOrEqual(1);
    expect(Math.abs(result.bwRed[1] - result.bwRed[2])).toBeLessThanOrEqual(1);
    expect(Math.abs(result.bwBlue[0] - result.bwBlue[2])).toBeLessThanOrEqual(1);

    // Temperature +60 warms neutral gray (R > B)
    expect(result.warmGray[0]).toBeGreaterThan(result.warmGray[2] + 18);

    // HSL blue shift alters blue (40,90,220 -> cyan/brighter) while leaving red (210,40,40) intact
    expect(Math.abs(result.hslBlue[1] - 90)).toBeGreaterThan(25);
    expect(Math.abs(result.hslRed[0] - 210)).toBeLessThanOrEqual(1);
    expect(Math.abs(result.hslRed[1] - 40)).toBeLessThanOrEqual(1);

    // Curve lift raises pure black to ~64
    expect(result.liftedBlack[0]).toBeGreaterThanOrEqual(60);
    expect(result.liftedBlack[0]).toBeLessThanOrEqual(68);

    // 3D LUT Silver Tri-X turns saturated blue near-neutral silver-warm monochrome
    expect(Math.abs(result.lutBlue[0] - result.lutBlue[2])).toBeLessThan(12);

    // Vignette darkens corners significantly relative to center & original brightness
    expect(result.vigCornerGray[0]).toBeLessThan(result.vigCenter[0] - 40);
    expect(result.vigCornerBright[0]).toBeLessThan(115); // darkened from 220 -> ~92
  });

  test('preview and multi-tile full-res export are pixel-consistent with zero tile boundary seams', async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop-chrome', 'Tiled consistency suite runs on desktop-chrome');

    await page.goto('/');
    await page.waitForSelector('[data-testid="studio-app"]');

    const consistency = await page.evaluate(async () => {
      const api = window.__COLOR_STUDIO_ENGINE__!;
      const w = 320;
      const h = 320;
      const src = document.createElement('canvas');
      src.width = w;
      src.height = h;
      const ctx = src.getContext('2d')!;
      // Rich smooth landscape-like gradient with sharp diagonal edge to stress sharpness halo overlap
      const grad = ctx.createLinearGradient(0, 0, w, h);
      grad.addColorStop(0, '#2864b4');
      grad.addColorStop(0.5, '#e69b50');
      grad.addColorStop(1, '#1e3c2a');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#f5d2b8';
      ctx.beginPath();
      ctx.arc(160, 160, 68, 0, Math.PI * 2);
      ctx.fill();

      // Complex multi-stage look including sharpness, vignette, grain, curves, HSL, wheels, LUT
      const adj = api.createDefaultAdjustments();
      adj.master_strength = 92;
      adj.light.exposure_ev = 0.2;
      adj.light.contrast = 14;
      adj.light.highlights = -22;
      adj.light.shadows = 18;
      adj.light.fade = 8;
      adj.color.temperature = 10;
      adj.color.vibrance = 16;
      adj.hsl.blue = { hue: -12, saturation: 14, lightness: 6 };
      adj.curves.rgb = [
        [0, 0.03],
        [0.3, 0.32],
        [0.7, 0.74],
        [1, 0.98],
      ];
      adj.color_wheels.shadows = { hue: 200, saturation: 18, luminance: 0 };
      adj.details = {
        ...adj.details,
        sharpness: 45,
        clarity: 28,
        texture: 22,
        dehaze: 18,
        denoise: 20,
        vignette: -30,
        grain: 25,
        grain_size: 40,
      };

      const tr = api.createDefaultTransform();

      // 1) Single-pass preview pixels
      const glCanvas = document.createElement('canvas');
      glCanvas.width = w;
      glCanvas.height = h;
      const backend = new api.WebGL2Backend(glCanvas);
      backend.setSourceImage(src, w, h, 'srgb');
      const previewPixels = backend.renderToPixels(adj, tr, {
        u0: 0,
        v0: 0,
        uSize: 1,
        vSize: 1,
        pixelWidth: w,
        pixelHeight: h,
        fullOutputWidth: w,
        fullOutputHeight: h,
      });
      backend.dispose();

      // 2) Forced 9-tile export (tileSize = 128 -> 3x3 tiles with 8px Halo Overlap) as lossless PNG
      const exported = await api.exportGradedImageTiled(src, adj, tr, null, null, {
        format: 'image/png',
        quality: 1,
        maxEdge: null,
        preserveExif: false,
        stripGps: true,
        preserveIcc: false,
        tileSize: 128,
      });

      // Decode exported PNG back to RGBA
      const bmp = await createImageBitmap(exported.blob);
      const dec = document.createElement('canvas');
      dec.width = bmp.width;
      dec.height = bmp.height;
      const decCtx = dec.getContext('2d')!;
      decCtx.drawImage(bmp, 0, 0);
      const exportPixels = decCtx.getImageData(0, 0, bmp.width, bmp.height).data;
      bmp.close();

      let sumDiff = 0;
      let maxDiff = 0;
      let seamMaxDiff = 0;
      const totalChannels = w * h * 3;

      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const o = (y * w + x) * 4;
          for (let c = 0; c < 3; c++) {
            const d = Math.abs(previewPixels[o + c] - exportPixels[o + c]);
            sumDiff += d;
            if (d > maxDiff) maxDiff = d;
            if (x === 127 || x === 128 || y === 127 || y === 128) {
              if (d > seamMaxDiff) seamMaxDiff = d;
            }
          }
        }
      }

      return {
        width: exported.width,
        height: exported.height,
        tileCount: exported.tileCount,
        meanDiff: sumDiff / totalChannels,
        maxDiff,
        seamMaxDiff,
      };
    });

    expect(consistency.width).toBe(320);
    expect(consistency.height).toBe(320);
    expect(consistency.tileCount).toBe(9);
    expect(consistency.meanDiff).toBeLessThan(0.5);
    expect(consistency.maxDiff).toBeLessThanOrEqual(2);
    expect(consistency.seamMaxDiff).toBeLessThanOrEqual(2);
  });

  test('full studio workflow: import, AI prompt/JSON, real thumbnails, crop/rotate, export, privacy audit, reload recovery, and offline mode', async ({
    page,
    context,
  }, testInfo) => {
    const externalRequests: string[] = [];
    const uploadMethods: string[] = [];

    page.on('request', (req) => {
      const url = req.url();
      if (!url.startsWith('http://127.0.0.1:4173') && !url.startsWith('data:') && !url.startsWith('blob:')) {
        externalRequests.push(url);
      }
      if (req.method() !== 'GET' && req.method() !== 'HEAD') {
        uploadMethods.push(`${req.method()} ${url}`);
      }
    });

    await page.goto('/');
    await expect(page.getByTestId('empty-import-state')).toBeVisible();

    // Import a custom synthetic JPEG photo via file input
    const jpegBuffer = await page.evaluate(async () => {
      const c = document.createElement('canvas');
      c.width = 480;
      c.height = 320;
      const ctx = c.getContext('2d')!;
      const g = ctx.createLinearGradient(0, 0, 480, 320);
      g.addColorStop(0, '#1e4fa3');
      g.addColorStop(0.55, '#f0a65b');
      g.addColorStop(1, '#253d2e');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 480, 320);
      const blob = await new Promise<Blob>((res) => c.toBlob((b) => res(b!), 'image/jpeg', 0.92));
      return Array.from(new Uint8Array(await blob.arrayBuffer()));
    });

    await page.getByTestId('file-import-input').setInputFiles({
      name: 'user_sunset_test.jpg',
      mimeType: 'image/jpeg',
      buffer: Buffer.from(jpegBuffer),
    });

    await expect(page.getByTestId('grading-canvas')).toBeVisible();
    await expect(page.getByText(/user_sunset_test\.jpg/).first()).toBeVisible();

    // Clicking a built-in style preset applies parameters directly onto the user's photo without replacing it
    const isMobile = testInfo.project.name === 'mobile-viewport';
    if (isMobile) {
      await page.getByTestId('mobile-tab-ai').click();
    }
    await page.getByTestId('style-preset-coastal_film').click();
    await expect(page.getByText(/user_sunset_test\.jpg/).first()).toBeVisible();

    // Open AI Workflow Modal -> inspect Prompt -> test invalid JSON -> paste valid Markdown-wrapped JSON
    await page.getByTestId('btn-open-ai-modal').first().click();
    await expect(page.getByTestId('modal-ai-workflow')).toBeVisible();

    const promptVal = await page.getByTestId('prompt-preview-textarea').inputValue();
    expect(promptVal).toContain('CGP');
    expect(promptVal).toContain('480×320');

    // Switch to Import JSON tab
    await page.getByTestId('ai-tab-import').click();

    // Invalid JSON must show error without crashing
    await page.getByTestId('cgp-json-textarea').fill('not valid json { broken');
    await page.getByTestId('btn-apply-cgp-json').click();
    await expect(page.getByTestId('cgp-import-error')).toBeVisible();

    // Paste realistic Markdown-fenced Gemini response with 3 looks + alias + clamp
    const mockGeminiReply = `以下是针对您照片的 3 套调色方案：
\`\`\`json
{
  "schema_version": "1.0.0",
  "analysis": {
    "scene": "日落海平线",
    "subject": "蓝橙渐变天空与暗绿前景",
    "lighting": "黄昏斜阳",
    "skin_tone_present": false,
    "issues": ["前景偏暗"]
  },
  "recommendations": [
    {
      "id": "gemini_coastal",
      "name": "海风胶片",
      "recommended": true,
      "tags": ["胶片", "最佳推荐"],
      "reason": "通透蓝调配合柔和落日暖光",
      "cautions": ["注意高光云层层次"],
      "adjustments": {
        "light": { "exposure": 0.15, "highlights": -25, "shadows": 22, "fade": 8 },
        "color": { "temperature": 8, "vibrance": 15 },
        "hsl": { "blue": { "hue": -10, "saturation": 12 } },
        "details": { "vignette": -15, "grain": 12 }
      }
    },
    {
      "id": "gemini_airy",
      "name": "日系清透",
      "recommended": false,
      "tags": ["日系"],
      "reason": "轻盈明亮氛围",
      "adjustments": {
        "light": { "exposure_ev": 0.3, "contrast": -14, "shadows": 30 },
        "color": { "temperature": -12, "saturation": -8 }
      }
    },
    {
      "id": "gemini_mono",
      "name": "银盐黑白",
      "recommended": false,
      "tags": ["黑白"],
      "reason": "极简光影纪实",
      "adjustments": {
        "light": { "contrast": 26, "blacks": -15 },
        "color": { "saturation": -100 }
      }
    }
  ]
}
\`\`\``;

    await page.getByTestId('cgp-json-textarea').fill(mockGeminiReply);
    await page.getByTestId('btn-apply-cgp-json').click();
    await expect(page.getByTestId('modal-ai-workflow')).toBeHidden();

    // Verify all 3 AI recommendations appear and generate real data-URL thumbnails from user's photo
    const card1 = page.getByTestId('rec-card-gemini_coastal').first();
    const card2 = page.getByTestId('rec-card-gemini_airy').first();
    const card3 = page.getByTestId('rec-card-gemini_mono').first();
    await expect(card1).toBeVisible();
    await expect(card2).toBeVisible();
    await expect(card3).toBeVisible();

    await expect
      .poll(async () => {
        return card1.locator('img').getAttribute('src');
      })
      .toMatch(/^data:image\/jpeg;base64,/);

    // Switch look & test A/B split compare
    await card2.click();
    await page.getByTestId('btn-split-ab').click();
    await expect(page.getByTestId('split-handle')).toBeVisible();
    await page.getByTestId('btn-split-ab').click();

    // Test Undo / Redo
    await page.getByTestId('btn-undo').click();
    await page.getByTestId('btn-redo').click();

    // Test Non-Destructive Crop / Rotate
    if (isMobile) {
      await page.getByTestId('mobile-tab-crop').click();
    } else {
      await page.getByTestId('desktop-tab-crop').click();
    }
    await expect(page.getByTestId('crop-frame')).toBeVisible();
    await page.getByTestId('btn-rotate-cw').click();
    await page.getByTestId('aspect-1:1').click();

    // Switch back to Light tab and verify manual adjustment
    if (isMobile) {
      await page.getByTestId('mobile-tab-light').click();
    } else {
      await page.getByTestId('desktop-tab-light').click();
    }
    await expect(page.getByTestId('slider-exposure')).toBeVisible();

    // Test full-resolution tiled Export
    await page.getByTestId('btn-open-export').click();
    await expect(page.getByTestId('modal-export')).toBeVisible();
    await page.getByTestId('btn-start-export').click();
    await expect(page.getByTestId('export-result-box')).toBeVisible();
    await expect(page.getByTestId('export-result-box')).toContainText('320×320');
    await page.getByTestId('btn-close-export').click();
    await expect(page.getByTestId('modal-export')).toBeHidden();

    // Wait briefly for debounced IndexedDB auto-draft save (450ms), then reload to verify iOS recovery
    await page.waitForTimeout(700);
    await page.reload();
    await expect(page.getByTestId('grading-canvas')).toBeVisible();
    await expect(page.getByTestId('rec-card-gemini_coastal').first()).toBeVisible();

    // Verify 100% offline local grading & export works when network is disconnected
    await context.setOffline(true);
    await page.getByTestId('rec-card-gemini_mono').first().click();
    await page.getByTestId('btn-open-export').click();
    await page.getByTestId('btn-start-export').click();
    await expect(page.getByTestId('export-result-box')).toBeVisible();
    await context.setOffline(false);

    // Privacy Redline: zero external requests, zero upload HTTP methods!
    expect(externalRequests).toEqual([]);
    expect(uploadMethods).toEqual([]);
  });

  test('Phase 2 core engine: multi-pass spatial filters, 16-bit PNG export, WebGPU parity/fallback, and genuine LibRaw WASM DNG decode', async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop-chrome', 'Phase 2 GPU/WASM core suite runs on desktop-chrome');

    await page.goto('/');
    await page.waitForSelector('[data-testid="studio-app"]');

    const p2 = await page.evaluate(async () => {
      const api = window.__COLOR_STUDIO_ENGINE__!;

      // ================================================================
      // 1) Multi-pass Spatial Filters physical verification
      // ================================================================
      const w = 160;
      const h = 160;
      const src = document.createElement('canvas');
      src.width = w;
      src.height = h;
      const ctx = src.getContext('2d')!;
      const img = ctx.createImageData(w, h);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 4;
          let r = 128,
            g = 128,
            b = 128;
          if (y < 80 && x < 80) {
            // Top-left: noisy mid-gray patch (deterministic checkerboard +/-26 noise)
            const noise = ((x + y) % 2 === 0 ? 26 : -26);
            r = g = b = 128 + noise;
          } else if (y < 80 && x >= 80) {
            // Top-right: crisp high-contrast black/white step edge at x = 120
            r = g = b = x < 120 ? 20 : 235;
          } else if (y >= 80 && x < 80) {
            // Bottom-left: hazy low-contrast gradient [120..165] with soft bright disc
            const dist = Math.hypot(x - 40, y - 120);
            r = Math.round(135 + (dist < 22 ? 24 : 0));
            g = Math.round(140 + (dist < 22 ? 22 : 0));
            b = Math.round(150 + (dist < 22 ? 18 : 0));
          } else {
            // Bottom-right: mid-frequency stripes (period 12px) for Clarity & Texture
            const wave = Math.sin(((x - 80) / 12) * Math.PI * 2);
            r = g = b = Math.round(128 + wave * 36);
          }
          img.data[i] = r;
          img.data[i + 1] = g;
          img.data[i + 2] = b;
          img.data[i + 3] = 255;
        }
      }
      ctx.putImageData(img, 0, 0);

      const glCanvas = document.createElement('canvas');
      glCanvas.width = w;
      glCanvas.height = h;
      const glBackend = new api.WebGL2Backend(glCanvas);
      glBackend.setSourceImage(src, w, h, 'srgb');

      const tile = {
        u0: 0,
        v0: 0,
        uSize: 1,
        vSize: 1,
        pixelWidth: w,
        pixelHeight: h,
        fullOutputWidth: w,
        fullOutputHeight: h,
      };
      const defTr = api.createDefaultTransform();

      const patchStdDev = (buf: Uint8ClampedArray, x0: number, y0: number, x1: number, y1: number) => {
        let sum = 0;
        let sumSq = 0;
        let n = 0;
        for (let y = y0; y < y1; y++) {
          for (let x = x0; x < x1; x++) {
            const v = buf[(y * w + x) * 4];
            sum += v;
            sumSq += v * v;
            n++;
          }
        }
        const mean = sum / n;
        return Math.sqrt(Math.max(0, sumSq / n - mean * mean));
      };

      const baseBuf = glBackend.renderToPixels(api.createDefaultAdjustments(), defTr, tile);
      const baseNoiseStd = patchStdDev(baseBuf, 10, 10, 70, 70);
      const baseHazeStd = patchStdDev(baseBuf, 10, 90, 70, 150);
      const baseStripeStd = patchStdDev(baseBuf, 90, 90, 150, 150);

      // Bilateral Denoise reduces noise variance while preserving sharp step edge
      const dnAdj = api.createDefaultAdjustments();
      dnAdj.details.denoise = 85;
      const dnBuf = glBackend.renderToPixels(dnAdj, defTr, tile);
      const denoisedNoiseStd = patchStdDev(dnBuf, 10, 10, 70, 70);
      const stepLeft = dnBuf[(40 * w + 115) * 4];
      const stepRight = dnBuf[(40 * w + 125) * 4];

      // Dehaze removes atmospheric veil (lowers milky floor) and increases local contrast on hazy patch
      const dhAdj = api.createDefaultAdjustments();
      dhAdj.details.dehaze = 75;
      const dhBuf = glBackend.renderToPixels(dhAdj, defTr, tile);
      const dehazedHazeStd = patchStdDev(dhBuf, 10, 90, 70, 150);
      const baseHazeFloor = baseBuf[(95 * w + 15) * 4];
      const dehazedHazeFloor = dhBuf[(95 * w + 15) * 4];

      // Clarity & Texture boost stripe micro/mid contrast
      const clAdj = api.createDefaultAdjustments();
      clAdj.details.clarity = 70;
      const clarityStripeStd = patchStdDev(glBackend.renderToPixels(clAdj, defTr, tile), 90, 90, 150, 150);

      const txAdj = api.createDefaultAdjustments();
      txAdj.details.texture = 70;
      const textureStripeStd = patchStdDev(glBackend.renderToPixels(txAdj, defTr, tile), 90, 90, 150, 150);

      // ================================================================
      // 2) True 16-bit PNG export + Adobe RGB output verification
      // ================================================================
      const exp16 = await api.exportGradedImageTiled(src, clAdj, defTr, null, null, {
        format: 'image/png',
        bitDepth: 16,
        outputColorSpace: 'adobe-rgb',
        quality: 1,
        maxEdge: null,
        preserveExif: false,
        stripGps: true,
        preserveIcc: false,
      });
      const png16Bytes = new Uint8Array(await exp16.blob.arrayBuffer());
      const png16BitDepth = png16Bytes[24];
      const png16ColorType = png16Bytes[25];
      const png16Bmp = await createImageBitmap(exp16.blob);
      const png16DecodedDims = [png16Bmp.width, png16Bmp.height];
      png16Bmp.close();

      // ================================================================
      // 3) WebGPU progressive backend parity or safe WebGL2 fallback
      // ================================================================
      const probeCanvas = document.createElement('canvas');
      probeCanvas.width = w;
      probeCanvas.height = h;
      const { backend: chosenBackend, fallbackReason } = await api.createRenderBackend(probeCanvas, 'webgpu');
      const chosenKind = chosenBackend.capabilities.backend;

      let webgpuIdentityMaxDiff: number | null = null;
      let webgpuParityMeanDiff: number | null = null;

      if (chosenKind === 'webgpu') {
        chosenBackend.setSourceImage(src, w, h, 'srgb');
        const gpuIdPx = await Promise.resolve(
          chosenBackend.renderToPixels(api.createDefaultAdjustments(), defTr, tile),
        );
        let maxD = 0;
        for (let i = 0; i < img.data.length; i++) {
          const d = Math.abs(gpuIdPx[i] - img.data[i]);
          if (d > maxD) maxD = d;
        }
        webgpuIdentityMaxDiff = maxD;

        const complexAdj = api.createDefaultAdjustments();
        complexAdj.light.exposure_ev = 0.25;
        complexAdj.light.contrast = 18;
        complexAdj.color.temperature = 14;
        complexAdj.details.clarity = 35;
        complexAdj.details.dehaze = 25;
        complexAdj.details.denoise = 30;
        complexAdj.details.vignette = -25;

        const glComplex = glBackend.renderToPixels(complexAdj, defTr, tile);
        const gpuComplex = await Promise.resolve(chosenBackend.renderToPixels(complexAdj, defTr, tile));
        let diffSum = 0;
        for (let i = 0; i < glComplex.length; i += 4) {
          diffSum +=
            Math.abs(glComplex[i] - gpuComplex[i]) +
            Math.abs(glComplex[i + 1] - gpuComplex[i + 1]) +
            Math.abs(glComplex[i + 2] - gpuComplex[i + 2]);
        }
        webgpuParityMeanDiff = diffSum / (w * h * 3);
      }

      chosenBackend.dispose();
      glBackend.dispose();

      // ================================================================
      // 4) Genuine LibRaw WASM Web Worker DNG sensor decoding + corrupt RAW rejection
      // ================================================================
      // Construct a minimal, 100% genuine uncompressed 64x64 16-bit RGGB Bayer DNG
      const buildMinimalBayerDng = (): Uint8Array => {
        const bw = 64;
        const bh = 64;
        const pixelByteLen = bw * bh * 2;
        const numEntries = 17;
        const ifdOffset = 8;
        const ifdSize = 2 + numEntries * 12 + 4;
        const extraStart = ifdOffset + ifdSize;

        const makeStr = 'ColorStudioTest\0';
        const modelStr = 'VirtualBayer64\0';
        const makeOffset = extraStart;
        const modelOffset = makeOffset + makeStr.length;
        const matrixOffset = ((modelOffset + modelStr.length + 3) & ~3);
        const pixelOffset = matrixOffset + 9 * 8; // 9 SRATIONALs
        const totalBytes = pixelOffset + pixelByteLen;

        const buf = new Uint8Array(totalBytes);
        const dv = new DataView(buf.buffer);

        // TIFF Little-Endian Header ("II", 42, IFD0 offset)
        buf[0] = 0x49;
        buf[1] = 0x49;
        dv.setUint16(2, 42, true);
        dv.setUint32(4, ifdOffset, true);

        dv.setUint16(ifdOffset, numEntries, true);
        let p = ifdOffset + 2;
        const writeEntry = (tag: number, type: number, count: number, valueOrOffset: number) => {
          dv.setUint16(p, tag, true);
          dv.setUint16(p + 2, type, true);
          dv.setUint32(p + 4, count, true);
          dv.setUint32(p + 8, valueOrOffset, true);
          p += 12;
        };

        // Tags MUST be in ascending numeric order per TIFF/DNG spec!
        writeEntry(0x00fe, 4, 1, 0); // NewSubfileType = 0 (Full resolution RAW)
        writeEntry(0x0100, 4, 1, bw); // ImageWidth
        writeEntry(0x0101, 4, 1, bh); // ImageLength
        writeEntry(0x0102, 3, 1, 16); // BitsPerSample = 16
        writeEntry(0x0103, 3, 1, 1); // Compression = 1 (Uncompressed)
        writeEntry(0x0106, 3, 1, 32803); // PhotometricInterpretation = CFA (32803)
        writeEntry(0x010f, 2, makeStr.length, makeOffset); // Make
        writeEntry(0x0110, 2, modelStr.length, modelOffset); // Model
        writeEntry(0x0111, 4, 1, pixelOffset); // StripOffsets
        writeEntry(0x0112, 3, 1, 1); // Orientation = 1
        writeEntry(0x0115, 3, 1, 1); // SamplesPerPixel = 1
        writeEntry(0x0116, 4, 1, bh); // RowsPerStrip
        writeEntry(0x0117, 4, 1, pixelByteLen); // StripByteCounts
        writeEntry(0x828d, 3, 2, 2 | (2 << 16)); // CFARepeatPatternDim = [2, 2]
        writeEntry(0x828e, 1, 4, 0 | (1 << 8) | (1 << 16) | (2 << 24)); // CFAPattern = RGGB
        writeEntry(0xc612, 1, 4, 1 | (4 << 8) | (0 << 16) | (0 << 24)); // DNGVersion = 1.4.0.0
        writeEntry(0xc621, 10, 9, matrixOffset); // ColorMatrix1 (3x3 identity SRATIONAL)
        dv.setUint32(p, 0, true); // Next IFD = 0

        // Strings
        for (let i = 0; i < makeStr.length; i++) buf[makeOffset + i] = makeStr.charCodeAt(i);
        for (let i = 0; i < modelStr.length; i++) buf[modelOffset + i] = modelStr.charCodeAt(i);

        // ColorMatrix1 = 3x3 identity (10000 / 10000)
        const mat = [10000, 0, 0, 0, 10000, 0, 0, 0, 10000];
        for (let i = 0; i < 9; i++) {
          dv.setInt32(matrixOffset + i * 8, mat[i], true);
          dv.setInt32(matrixOffset + i * 8 + 4, 10000, true);
        }

        // Fill RGGB Bayer sensor: Left half bright Red, Right half bright Blue
        for (let y = 0; y < bh; y++) {
          for (let x = 0; x < bw; x++) {
            const isLeft = x < bw / 2;
            const cfaPhase = ((y & 1) << 1) | (x & 1); // 0=R, 1=G, 2=G, 3=B
            let val = 4000;
            if (isLeft) {
              val = cfaPhase === 0 ? 48000 : cfaPhase === 3 ? 4000 : 12000;
            } else {
              val = cfaPhase === 3 ? 48000 : cfaPhase === 0 ? 4000 : 12000;
            }
            dv.setUint16(pixelOffset + (y * bw + x) * 2, val, true);
          }
        }
        return buf;
      };

      const dngBlob = new Blob([buildMinimalBayerDng().buffer as ArrayBuffer], {
        type: 'image/x-adobe-dng',
      });
      const rawOut = await api.decodeCameraRaw(dngBlob);
      const rawCtx = rawOut.canvas.getContext('2d')!;
      const leftPx = rawCtx.getImageData(16, 32, 1, 1).data;
      const rightPx = rawCtx.getImageData(48, 32, 1, 1).data;

      // Corrupt RAW must reject honestly (NEVER fall back to fake preview)
      let corruptError = '';
      try {
        await api.decodeCameraRaw(new Blob([new Uint8Array([0x00, 0x01, 0x02, 0x03, 0xff, 0xd8])]));
      } catch (err) {
        corruptError = err instanceof Error ? err.message : String(err);
      }

      return {
        baseNoiseStd,
        denoisedNoiseStd,
        stepContrast: stepRight - stepLeft,
        baseHazeStd,
        dehazedHazeStd,
        baseHazeFloor,
        dehazedHazeFloor,
        baseStripeStd,
        clarityStripeStd,
        textureStripeStd,
        png16BitDepth,
        png16ColorType,
        png16DecodedDims,
        exp16BitDepth: exp16.bitDepth,
        exp16ColorSpace: exp16.outputColorSpace,
        chosenKind,
        fallbackReason: fallbackReason ?? null,
        webgpuIdentityMaxDiff,
        webgpuParityMeanDiff,
        rawWidth: rawOut.width,
        rawHeight: rawOut.height,
        rawMake: rawOut.meta.make ?? '',
        rawLeftRgb: [leftPx[0], leftPx[1], leftPx[2]],
        rawRightRgb: [rightPx[0], rightPx[1], rightPx[2]],
        corruptError,
      };
    });

    // 1) Spatial filter physical behavior assertions
    expect(p2.denoisedNoiseStd).toBeLessThan(p2.baseNoiseStd * 0.65);
    expect(p2.stepContrast).toBeGreaterThan(150);
    expect(p2.dehazedHazeStd).toBeGreaterThan(p2.baseHazeStd * 1.08);
    expect(p2.dehazedHazeFloor).toBeLessThan(p2.baseHazeFloor - 15);
    expect(p2.clarityStripeStd).toBeGreaterThan(p2.baseStripeStd);
    expect(p2.textureStripeStd).toBeGreaterThan(p2.baseStripeStd);

    // 2) True 16-bit PNG & Adobe RGB output assertions
    expect(p2.exp16BitDepth).toBe(16);
    expect(p2.exp16ColorSpace).toBe('adobe-rgb');
    expect(p2.png16BitDepth).toBe(16);
    expect(p2.png16ColorType).toBe(2);
    expect(p2.png16DecodedDims).toEqual([160, 160]);

    // 3) WebGPU parity or graceful WebGL2 fallback assertion
    if (p2.chosenKind === 'webgpu') {
      expect(p2.webgpuIdentityMaxDiff).toBe(0);
      expect(p2.webgpuParityMeanDiff).toBeLessThan(2.5);
    } else {
      expect(p2.chosenKind).toBe('webgl2');
      expect(p2.fallbackReason).toBeTruthy();
    }

    // 4) Real LibRaw WASM AHD Bayer demosaic verification
    expect(p2.rawWidth).toBe(64);
    expect(p2.rawHeight).toBe(64);
    expect(p2.rawMake).toContain('ColorStudioTest');
    // Left half of Bayer sensor had strong R channel -> demosaiced R > B
    expect(p2.rawLeftRgb[0]).toBeGreaterThan(p2.rawLeftRgb[2] + 35);
    // Right half of Bayer sensor had strong B channel -> demosaiced B > R
    expect(p2.rawRightRgb[2]).toBeGreaterThan(p2.rawRightRgb[0] + 35);
    // Corrupt RAW rejected cleanly with honest LibRaw WASM error
    expect(p2.corruptError).toContain('LibRaw WASM');
  });

  test('Phase 2 UI: multi-photo batch sync & ZIP export, soft proofing, spatial details sliders, and zero mobile header overflow', async ({
    page,
  }, testInfo) => {
    const externalRequests: string[] = [];
    page.on('request', (req) => {
      const url = req.url();
      if (!url.startsWith('http://127.0.0.1:4173') && !url.startsWith('data:') && !url.startsWith('blob:')) {
        externalRequests.push(url);
      }
    });

    await page.goto('/');
    await expect(page.getByTestId('empty-import-state')).toBeVisible();

    // Generate 3 distinct JPEG files in browser memory
    const jpegs = await page.evaluate(async () => {
      const colors = ['#2b5da8', '#b85a2b', '#2b7a52'];
      const out: number[][] = [];
      for (const fill of colors) {
        const c = document.createElement('canvas');
        c.width = 240;
        c.height = 180;
        const ctx = c.getContext('2d')!;
        ctx.fillStyle = fill;
        ctx.fillRect(0, 0, 240, 180);
        const blob = await new Promise<Blob>((res) => c.toBlob((b) => res(b!), 'image/jpeg', 0.9));
        out.push(Array.from(new Uint8Array(await blob.arrayBuffer())));
      }
      return out;
    });

    // Multi-select 3 photos into batch mode
    await page.getByTestId('file-import-input').setInputFiles([
      { name: 'batch_01.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(jpegs[0]) },
      { name: 'batch_02.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(jpegs[1]) },
      { name: 'batch_03.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(jpegs[2]) },
    ]);

    await expect(page.getByTestId('grading-canvas')).toBeVisible();
    await expect(page.getByTestId('batch-filmstrip')).toBeVisible();

    // Verify zero horizontal layout overflow on both desktop & mobile viewports
    const noOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 1,
    );
    expect(noOverflow).toBe(true);

    // Verify Phase 2 Details spatial sliders & Color Soft Proofing UI
    const isMobile = testInfo.project.name === 'mobile-viewport';
    await page.getByTestId(isMobile ? 'mobile-tab-details' : 'desktop-tab-details').click();
    await expect(page.getByTestId('slider-clarity')).toBeVisible();
    await expect(page.getByTestId('slider-texture')).toBeVisible();
    await expect(page.getByTestId('slider-dehaze')).toBeVisible();
    await expect(page.getByTestId('slider-denoise')).toBeVisible();

    await page.getByTestId(isMobile ? 'mobile-tab-color' : 'desktop-tab-color').click();
    await page.getByTestId('soft-proof-srgb').click();
    await page.getByTestId('btn-gamut-warning').click();
    await expect(page.getByTestId('badge-soft-proof')).toBeVisible();
    await page.getByTestId('soft-proof-off').click();

    // Apply a built-in style preset, click it again to verify toggle-back-to-original, then re-apply
    if (isMobile) {
      await page.getByTestId('mobile-tab-ai').click();
    }
    await page.getByTestId('style-preset-coastal_film').click();
    await page.getByTestId('style-preset-coastal_film').click(); // toggle off
    await page.getByTestId('style-preset-coastal_film').click(); // re-apply

    // Sync look across all 3 photos via filmstrip & open Batch Export Modal
    await page.getByTestId('btn-filmstrip-sync-all').click();
    await page.getByTestId('btn-filmstrip-export').click();
    await expect(page.getByTestId('modal-batch')).toBeVisible();
    await expect(page.getByTestId('batch-queue-list')).toContainText('batch_03.jpg');

    // Run real sequential tiled batch export -> ZIP package
    await page.getByTestId('btn-start-batch-export').click();
    await expect(page.getByTestId('batch-zip-result')).toBeVisible({ timeout: 20000 });
    await expect(page.getByTestId('batch-zip-result')).toContainText('3 张成功');
    await page.getByTestId('btn-close-batch').click();

    // Verify 16-bit PNG option in Export Modal & Backend selector in Diagnostics Modal
    await page.getByTestId('btn-open-export').click();
    await page.getByTestId('export-format-png').click();
    await expect(page.getByTestId('export-bitdepth-16')).toBeVisible();
    await page.getByTestId('btn-close-export').click();

    await page.getByTestId('btn-diagnostics').click();
    await expect(page.getByTestId('backend-pref-auto')).toBeVisible();
    await expect(page.getByTestId('diag-active-backend')).toBeVisible();

    expect(externalRequests).toEqual([]);
  });

  test('Phase 3 video engine: GPU Log/HDR IDT math parity, real MP4 import & playback, keyframe Contact Sheet AI workflow, WebCodecs MP4 export, and privacy audit', async ({
    page,
  }, testInfo) => {
    const externalRequests: string[] = [];
    const uploadMethods: string[] = [];
    page.on('request', (req) => {
      const url = req.url();
      if (!url.startsWith('http://127.0.0.1:4173') && !url.startsWith('data:') && !url.startsWith('blob:')) {
        externalRequests.push(url);
      }
      if (req.method() !== 'GET' && req.method() !== 'HEAD') {
        uploadMethods.push(`${req.method()} ${url}`);
      }
    });

    await page.goto('/');
    await expect(page.getByTestId('empty-import-state')).toBeVisible();

    // 1) Synthesize a 100% genuine H.264 MP4 video (with optional Opus/AAC audio track) locally in Chromium via WebCodecs + mp4-muxer
    const syntheticMp4Info = await page.evaluate(async () => {
      const api = window.__COLOR_STUDIO_ENGINE__!;
      const w = 320;
      const h = 180;
      const fps = 24;
      const totalFrames = 24; // 1.0 second clip

      // Check GPU Log/HDR IDT accuracy against exact CPU reference math (on desktop)
      const glCanvas = document.createElement('canvas');
      glCanvas.width = 16;
      glCanvas.height = 16;
      const glBackend = new api.WebGL2Backend(glCanvas);
      const patchCanvas = document.createElement('canvas');
      patchCanvas.width = 16;
      patchCanvas.height = 16;
      const pCtx = patchCanvas.getContext('2d')!;
      pCtx.fillStyle = 'rgb(125, 110, 95)';
      pCtx.fillRect(0, 0, 16, 16);
      glBackend.setSourceImage(patchCanvas, 16, 16, 'srgb');

      const linearToSrgbByte = (lin: number) => {
        const c = Math.max(0, Math.min(1, lin));
        const s = c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
        return Math.round(Math.max(0, Math.min(1, s)) * 255);
      };

      const idtErrors: Record<string, number> = {};
      for (const prof of ['rec709', 'apple_log', 's_log3', 'c_log3', 'd_log_m', 'hlg', 'pq'] as const) {
        const adj = api.createDefaultAdjustments();
        adj.input_profile = prof;
        const px = glBackend.renderToPixels(adj, api.createDefaultTransform(), {
          u0: 0,
          v0: 0,
          uSize: 1,
          vSize: 1,
          pixelWidth: 16,
          pixelHeight: 16,
          fullOutputWidth: 16,
          fullOutputHeight: 16,
        });
        const [lr, lg, lb] = api.applyInputProfileIdtCpu(125 / 255, 110 / 255, 95 / 255, prof);
        const expRgb = [linearToSrgbByte(lr), linearToSrgbByte(lg), linearToSrgbByte(lb)];
        const o = (8 * 16 + 8) * 4;
        idtErrors[prof] = Math.max(
          Math.abs(px[o] - expRgb[0]),
          Math.abs(px[o + 1] - expRgb[1]),
          Math.abs(px[o + 2] - expRgb[2]),
        );
      }
      glBackend.dispose();

      // Probe whether AudioEncoder supports Opus/AAC so we can also embed a real audio track
      let audioCodecKind: 'opus' | 'aac' | null = null;
      let audioWebCodec = '';
      if (typeof AudioEncoder !== 'undefined' && typeof AudioData !== 'undefined') {
        for (const cand of [
          { kind: 'opus' as const, codec: 'opus' },
          { kind: 'aac' as const, codec: 'mp4a.40.2' },
        ]) {
          try {
            const sup = await AudioEncoder.isConfigSupported({
              codec: cand.codec,
              sampleRate: 48000,
              numberOfChannels: 1,
              bitrate: 64000,
            });
            if (sup.supported) {
              audioCodecKind = cand.kind;
              audioWebCodec = cand.codec;
              break;
            }
          } catch {
            // ignore
          }
        }
      }

      const target = new api.Mp4ArrayBufferTarget();
      const muxer = new api.Mp4Muxer({
        target,
        video: { codec: 'avc', width: w, height: h, frameRate: fps },
        audio: audioCodecKind
          ? { codec: audioCodecKind, sampleRate: 48000, numberOfChannels: 1 }
          : undefined,
        fastStart: 'in-memory',
      });

      const vEncoder = new VideoEncoder({
        output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
        error: (e) => {
          throw e;
        },
      });
      vEncoder.configure({
        codec: 'avc1.42001f',
        width: w,
        height: h,
        bitrate: 1_200_000,
        framerate: fps,
        avc: { format: 'avc' },
      });

      const fc = document.createElement('canvas');
      fc.width = w;
      fc.height = h;
      const fctx = fc.getContext('2d')!;
      const durUs = Math.round(1_000_000 / fps);

      for (let i = 0; i < totalFrames; i++) {
        const t = i / (totalFrames - 1);
        // Strong saturated blue-to-amber scene so monochrome grading produces unmistakable pixel delta
        const r = Math.round(30 + t * 180);
        const g = Math.round(90 + Math.sin(t * Math.PI) * 50);
        const b = Math.round(220 - t * 140);
        fctx.fillStyle = `rgb(${r}, ${g}, ${b})`;
        fctx.fillRect(0, 0, w, h);
        fctx.fillStyle = '#ffffff';
        fctx.fillRect(20 + i * 10, 70, 36, 36);

        const frame = new VideoFrame(fc, { timestamp: i * durUs, duration: durUs });
        vEncoder.encode(frame, { keyFrame: i === 0 });
        frame.close();
      }
      await vEncoder.flush();
      vEncoder.close();

      if (audioCodecKind && typeof AudioEncoder !== 'undefined' && typeof AudioData !== 'undefined') {
        const aEncoder = new AudioEncoder({
          output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
          error: (e) => {
            throw e;
          },
        });
        aEncoder.configure({
          codec: audioWebCodec,
          sampleRate: 48000,
          numberOfChannels: 1,
          bitrate: 64000,
        });
        // 1 second of quiet 440Hz sine wave in 20ms chunks (960 frames * 50)
        const chunkSamples = 960;
        for (let c = 0; c < 50; c++) {
          const pcm = new Float32Array(chunkSamples);
          for (let s = 0; s < chunkSamples; s++) {
            pcm[s] = 0.08 * Math.sin((2 * Math.PI * 440 * (c * chunkSamples + s)) / 48000);
          }
          const ad = new AudioData({
            format: 'f32',
            sampleRate: 48000,
            numberOfChannels: 1,
            numberOfFrames: chunkSamples,
            timestamp: c * 20_000,
            data: pcm,
          });
          aEncoder.encode(ad);
          ad.close();
        }
        await aEncoder.flush();
        aEncoder.close();
      }

      muxer.finalize();
      return {
        idtErrors,
        hasSyntheticAudio: Boolean(audioCodecKind),
        bytes: Array.from(new Uint8Array(target.buffer)),
      };
    });

    // Verify all 7 Log/HDR GPU IDT shaders match exact CPU color science math within <= 2/255
    for (const err of Object.values(syntheticMp4Info.idtErrors)) {
      expect(err).toBeLessThanOrEqual(2);
    }

    // 2) Import the real MP4 video via Studio file input
    await page.getByTestId('file-import-input').setInputFiles({
      name: 'sunset_clip_test.mp4',
      mimeType: 'video/mp4',
      buffer: Buffer.from(syntheticMp4Info.bytes),
    });

    await expect(page.getByTestId('grading-canvas')).toBeVisible();
    await expect(page.getByTestId('video-playback-bar')).toBeVisible();
    await expect(page.getByTestId('badge-video-mode')).toBeVisible();

    // Verify zero horizontal overflow on both desktop & mobile 390px viewports
    const noOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 1,
    );
    expect(noOverflow).toBe(true);

    // Verify playback toggle + scrubbing + Log IDT switching
    await page.getByTestId('btn-video-play').click();
    await page.waitForTimeout(200);
    await page.getByTestId('btn-video-play').click();

    const isMobile = testInfo.project.name === 'mobile-viewport';
    await page.getByTestId(isMobile ? 'mobile-tab-color' : 'desktop-tab-color').click();
    await page.getByTestId('input-profile-apple_log').click();
    await expect(page.getByTestId('badge-log-idt')).toContainText('Apple Log');
    await page.getByTestId('input-profile-standard').click();

    // Verify preset apply & toggle-back-to-original on video
    if (isMobile) {
      await page.getByTestId('mobile-tab-ai').click();
    }
    await page.getByTestId('style-preset-coastal_film').click();
    await page.getByTestId('style-preset-coastal_film').click(); // toggle off
    await page.getByTestId('style-preset-coastal_film').click(); // re-apply

    // 3) Video AI Keyframe Extraction & Contact Sheet Workflow
    await page.getByTestId('btn-open-ai-modal').first().click();
    await expect(page.getByTestId('video-keyframe-panel')).toBeVisible();
    await page.getByTestId('btn-extract-4-keyframes').click();
    await expect(page.getByTestId('video-keyframes-strip')).toBeVisible();
    await expect(page.getByTestId('video-keyframes-strip').locator('img')).toHaveCount(4);

    const videoPrompt = await page.getByTestId('prompt-preview-textarea').inputValue();
    expect(videoPrompt).toContain('Contact Sheet');
    expect(videoPrompt).toContain('跨镜头一致性优先');

    await page.getByTestId('btn-build-contact-sheet').click();
    await expect(page.getByTestId('contact-sheet-preview')).toBeVisible();
    await page.getByLabel('关闭').click();

    // 4) Local Frame-by-Frame WebCodecs MP4 Video Export via UI
    await page.getByTestId('btn-open-export').click();
    await expect(page.getByTestId('modal-export')).toBeVisible();
    await page.getByTestId('btn-start-export').click();
    await expect(page.getByTestId('export-result-box')).toBeVisible({ timeout: 25000 });
    await expect(page.getByTestId('export-result-box')).toContainText('320×180');
    await page.getByTestId('btn-close-export').click();

    // 5) Programmatic monochrome video export verification on desktop-chrome:
    //    Prove exported MP4 actually carries GPU-graded pixels + lossless audio passthrough!
    if (testInfo.project.name === 'desktop-chrome') {
      const exportAudit = await page.evaluate(
        async ({ rawBytes, hadAudio }) => {
          const api = window.__COLOR_STUDIO_ENGINE__!;
          const srcBlob = new Blob([new Uint8Array(rawBytes)], { type: 'video/mp4' });
          const srcMeta = await api.inspectVideoFile(srcBlob, 'audit.mp4');

          const bwAdj = api.createDefaultAdjustments();
          bwAdj.color.saturation = -100;

          const out = await api.exportGradedVideo(
            srcBlob,
            srcMeta,
            bwAdj,
            api.createDefaultTransform(),
            null,
            {
              maxEdge: null,
              fps: 24,
              bitrate: 1_500_000,
              preserveAudio: true,
            },
          );

          const outMeta = await api.inspectVideoFile(out.blob, out.file.name);

          // Decode frame 0 from exported MP4 to verify monochrome pixels!
          const decVideo = await api.decodeVideoFile(out.file);
          const ctx = decVideo.posterCanvas.getContext('2d')!;
          const px = ctx.getImageData(10, 10, 1, 1).data;
          decVideo.videoElement.pause();
          URL.revokeObjectURL(decVideo.objectUrl);

          return {
            exportEngine: out.exportEngine,
            width: out.width,
            height: out.height,
            frameCount: out.frameCount,
            audioPreserved: out.audioPreserved,
            outHasAudio: outMeta.hasAudio,
            hadAudio,
            exportedRgb: [px[0], px[1], px[2]],
          };
        },
        { rawBytes: syntheticMp4Info.bytes, hadAudio: syntheticMp4Info.hasSyntheticAudio },
      );

      expect(exportAudit.width).toBe(320);
      expect(exportAudit.height).toBe(180);
      expect(exportAudit.frameCount).toBeGreaterThanOrEqual(20);
      expect(exportAudit.exportEngine).toMatch(/^webcodecs-/);
      if (exportAudit.hadAudio) {
        expect(exportAudit.audioPreserved).toBe(true);
        expect(exportAudit.outHasAudio).toBe(true);
      }
      // Original frame 0 was vivid blue (30, 90, 220); exported monochrome frame must have R ≈ G ≈ B!
      expect(Math.abs(exportAudit.exportedRgb[0] - exportAudit.exportedRgb[2])).toBeLessThanOrEqual(10);
    }

    // Privacy Redline: zero external network requests or uploads!
    expect(externalRequests).toEqual([]);
    expect(uploadMethods).toEqual([]);
  });

  test('Phase 4 BYOK multi-provider automation (Gemini/OpenAI/Claude), AES-GCM vault, privacy consent gate, zero EXIF/original leak, multi-turn chat undo, and quality audit auto-fix', async ({
    page,
  }, testInfo) => {
    const isMobile = testInfo.project.name === 'mobile-viewport';
    const interceptedByokCalls: Array<{
      provider: string;
      url: string;
      headers: Record<string, string>;
      body: Record<string, unknown>;
    }> = [];
    const unexpectedExternalRequests: string[] = [];

    // Intercept mock Gemini, OpenAI, and Anthropic endpoints locally (zero real external traffic)
    await page.route('https://generativelanguage.googleapis.com/**', async (route) => {
      const req = route.request();
      const body = JSON.parse(req.postData() || '{}') as Record<string, unknown>;
      interceptedByokCalls.push({
        provider: 'gemini',
        url: req.url(),
        headers: req.headers(),
        body,
      });

      // Return 3 CGP v1.2 recommendations where primary intentionally has extreme clipped parameters
      // to exercise automatic post-AI Quality Inspection & one-click local soft-fix!
      const mockCgp = {
        schema_version: '1.2.0',
        pipeline_version: '3.0',
        capability_profile: 'phase3-photo-video-v3',
        analysis: {
          scene: 'coastal portrait',
          subject: 'traveler by sea',
          lighting: 'bright afternoon',
          exposure_assessment: 'balanced',
          dynamic_range: 'high',
          dominant_colors: ['blue', 'warm skin'],
          skin_tone_present: true,
          issues: ['slightly harsh sky'],
          aesthetic_notes: 'film tone',
        },
        recommendations: [
          {
            id: 'overcooked_demo',
            name: '高反差日光测试版',
            recommended: true,
            tags: ['主推'],
            reason: '测试自动质检拦截过曝与色溢',
            description: '刻意拉高曝光与饱和以验证质检',
            cautions: ['注意高光溢出'],
            intensity_default: 100,
            adjustments: {
              light: { exposure_ev: 3.1, highlights: 55, whites: 60 },
              color: { saturation: 82, vibrance: 68, temperature: 55 },
              hsl: { orange: { hue: -30, saturation: 42, lightness: 0 } },
              curves: {
                rgb: [
                  [0, 0],
                  [0.45, 0.85],
                  [0.65, 0.25],
                  [1, 1],
                ],
              },
            },
          },
          {
            id: 'clean_natural',
            name: '自然通透版',
            recommended: false,
            tags: ['自然'],
            reason: '温和通透',
            description: '自然平衡',
            cautions: [],
            intensity_default: 90,
            adjustments: {
              light: { exposure_ev: 0.1, highlights: -18, shadows: 14 },
              color: { vibrance: 12 },
            },
          },
          {
            id: 'soft_film',
            name: '柔和胶片版',
            recommended: false,
            tags: ['胶片'],
            reason: '柔和颗粒',
            description: '温暖柔和',
            cautions: [],
            intensity_default: 85,
            adjustments: {
              light: { fade: 14, contrast: -8 },
              color: { temperature: 10 },
              details: { grain: 14 },
            },
          },
        ],
      };

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          candidates: [{ content: { parts: [{ text: JSON.stringify(mockCgp) }] } }],
          usageMetadata: { promptTokenCount: 250, candidatesTokenCount: 180 },
        }),
      });
    });

    await page.route('https://api.openai.com/**', async (route) => {
      const req = route.request();
      const body = JSON.parse(req.postData() || '{}') as Record<string, unknown>;
      interceptedByokCalls.push({
        provider: 'openai',
        url: req.url(),
        headers: req.headers(),
        body,
      });
      const mockRefCgp = {
        schema_version: '1.2.0',
        analysis: {
          scene: 'reference matched coastal',
          subject: 'matched palette',
          lighting: 'warm dusk',
          exposure_assessment: 'balanced',
          dynamic_range: 'medium',
          dominant_colors: ['amber', 'teal'],
          skin_tone_present: false,
          issues: [],
          aesthetic_notes: 'matched to reference',
        },
        recommendations: [
          {
            id: 'ref_matched_teal_gold',
            name: '参考图青金匹配',
            recommended: true,
            tags: ['参考图匹配'],
            reason: '迁移参考图冷暖关系',
            description: '阴影微青、高光暖金',
            cautions: [],
            intensity_default: 95,
            adjustments: {
              light: { contrast: 12, highlights: -16 },
              color: { temperature: 14, vibrance: 16 },
            },
          },
        ],
      };
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          choices: [{ message: { content: JSON.stringify(mockRefCgp) } }],
          usage: { prompt_tokens: 320, completion_tokens: 140 },
        }),
      });
    });

    await page.route('https://api.anthropic.com/**', async (route) => {
      const req = route.request();
      const body = JSON.parse(req.postData() || '{}') as Record<string, unknown>;
      interceptedByokCalls.push({
        provider: 'anthropic',
        url: req.url(),
        headers: req.headers(),
        body,
      });
      const mockRefineCgp = {
        schema_version: '1.2.0',
        analysis: {
          scene: 'refined look',
          subject: 'refined',
          lighting: 'soft',
          exposure_assessment: 'balanced',
          dynamic_range: 'high',
          dominant_colors: ['warm'],
          skin_tone_present: true,
          issues: [],
          aesthetic_notes: 'softer highlights',
        },
        recommendations: [
          {
            id: 'claude_refined_soft',
            name: 'Claude 柔和微调版',
            recommended: true,
            tags: ['二次微调'],
            reason: '按反馈柔和高光并偏暖',
            description: '温和耐看',
            cautions: [],
            intensity_default: 90,
            adjustments: {
              light: { exposure_ev: -0.1, highlights: -32, shadows: 12 },
              color: { temperature: 18, saturation: 6 },
            },
          },
        ],
      };
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          content: [{ type: 'text', text: JSON.stringify(mockRefineCgp) }],
          usage: { input_tokens: 280, output_tokens: 120 },
        }),
      });
    });

    page.on('request', (req) => {
      const url = req.url();
      if (
        !url.startsWith('http://127.0.0.1:4173') &&
        !url.startsWith('http://localhost:4173') &&
        !url.startsWith('data:') &&
        !url.startsWith('blob:') &&
        !url.startsWith('https://generativelanguage.googleapis.com/') &&
        !url.startsWith('https://api.openai.com/') &&
        !url.startsWith('https://api.anthropic.com/')
      ) {
        unexpectedExternalRequests.push(url);
      }
    });

    await page.goto('/');
    await page.waitForSelector('[data-testid="studio-app"]');

    // 1) Synthesize a 1920x1280 JPEG carrying a fake APP1 EXIF/GPS marker payload to prove
    //    that original high-res bytes & GPS metadata NEVER leave the browser!
    const { highResBytes, refPhotoBytes } = await page.evaluate(async () => {
      const makeJpegBytes = async (w: number, h: number, colorA: string, colorB: string) => {
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        const ctx = c.getContext('2d')!;
        const g = ctx.createLinearGradient(0, 0, w, h);
        g.addColorStop(0, colorA);
        g.addColorStop(1, colorB);
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
        const blob = await new Promise<Blob>((res) => c.toBlob((b) => res(b!), 'image/jpeg', 0.92));
        return new Uint8Array(await blob.arrayBuffer());
      };

      const raw = await makeJpegBytes(1920, 1280, '#2a6cb8', '#e8a25d');
      // Inject a synthetic JPEG COM segment (0xFF 0xFE) right after SOI (0xFF 0xD8) with fake GPS text
      const markerText = new TextEncoder().encode('FAKE_GPS_SECRET_LAT_39_9042_LON_116_4074');
      const segLen = markerText.length + 2;
      const withSecret = new Uint8Array(raw.length + 2 + segLen);
      withSecret[0] = raw[0]; // 0xFF
      withSecret[1] = raw[1]; // 0xD8
      withSecret[2] = 0xff;
      withSecret[3] = 0xfe;
      withSecret[4] = (segLen >> 8) & 0xff;
      withSecret[5] = segLen & 0xff;
      withSecret.set(markerText, 6);
      withSecret.set(raw.subarray(2), 6 + markerText.length);

      const refBytes = await makeJpegBytes(640, 480, '#123845', '#d98a3c');
      return {
        highResBytes: Array.from(withSecret),
        refPhotoBytes: Array.from(refBytes),
      };
    });

    // Import high-res photo with fake GPS metadata
    await page.getByTestId('file-import-input').setInputFiles({
      name: 'vacation_gps_1920x1280.jpg',
      mimeType: 'image/jpeg',
      buffer: Buffer.from(highResBytes),
    });
    await expect(page.getByTestId('grading-canvas')).toBeVisible();

    // Open BYOK Direct tab from AiPanel
    await page.getByTestId('btn-open-byok-modal').click();
    await expect(page.getByTestId('byok-workspace')).toBeVisible();

    // 2) Configure Gemini API key & verify real browser PBKDF2+AES-GCM vault encryption
    await page.getByTestId('byok-api-key-input').fill('AIzaSyBrowserMockKey_998877');
    await page.getByTestId('byok-vault-passphrase-input').fill('pass-4-e2e');
    await page.getByTestId('btn-byok-vault-save').click();
    await expect(page.getByText('已加密保存', { exact: true })).toBeVisible({ timeout: 5000 });

    // Verify localStorage holds ONLY encrypted ciphertext and NEVER plaintext key
    const storedVaultRaw = await page.evaluate(() =>
      window.localStorage.getItem('ai_color_studio_byok_vault_v1'),
    );
    expect(storedVaultRaw).toBeTruthy();
    expect(storedVaultRaw).not.toContain('AIzaSyBrowserMockKey_998877');

    // 3) Trigger Gemini Smart Recommend -> Privacy Consent Gate MUST block until confirmed!
    await page.getByTestId('btn-byok-send').click();
    await expect(page.getByTestId('modal-ai-privacy-consent')).toBeVisible();
    await expect(page.getByTestId('consent-endpoint-host')).toHaveText(
      'generativelanguage.googleapis.com',
    );
    await expect(page.getByTestId('consent-attachments-list')).toContainText(/1280×85[34]/);
    await expect(page.getByTestId('consent-attachments-list')).toContainText('EXIF/GPS 已剥离');

    // Zero horizontal overflow on 390px mobile inside Consent Modal too!
    const consentNoOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 1,
    );
    expect(consentNoOverflow).toBe(true);

    // Crucial privacy invariant: ZERO requests sent before user clicks confirm!
    expect(interceptedByokCalls).toHaveLength(0);

    // Confirm and send to mock Gemini
    await page.getByTestId('btn-consent-confirm').click();
    await expect(page.getByTestId('modal-ai-privacy-consent')).toBeHidden({ timeout: 10000 });
    expect(interceptedByokCalls).toHaveLength(1);

    // Inspect intercepted Gemini payload: key in header only, JPEG stripped of GPS & downscaled!
    const geminiCall = interceptedByokCalls[0];
    expect(geminiCall.url).not.toContain('AIzaSyBrowserMockKey_998877');
    expect(geminiCall.headers['x-goog-api-key']).toBe('AIzaSyBrowserMockKey_998877');
    const gContents = geminiCall.body.contents as Array<{
      parts: Array<{ inline_data?: { mime_type: string; data: string }; text?: string }>;
    }>;
    const inlineImg = gContents[0].parts.find((p) => p.inline_data)?.inline_data;
    expect(inlineImg?.mime_type).toBe('image/jpeg');
    const sentBytes = Buffer.from(inlineImg!.data, 'base64');
    expect(sentBytes.toString('latin1')).not.toContain('FAKE_GPS_SECRET');
    expect(sentBytes.length).toBeLessThan(highResBytes.length);

    // 4) Post-AI Automatic Quality Inspection flags the intentionally extreme look -> one-click local auto-fix!
    const modal = page.getByTestId('modal-ai-workflow');
    await expect(modal.getByTestId('quality-audit-card')).toBeVisible();
    await expect(modal.getByTestId('quality-audit-card')).toHaveAttribute('data-grade', 'risk');
    await modal.getByTestId('btn-quality-autofix-local').click();
    await expect(modal.getByTestId('quality-audit-card')).toHaveAttribute('data-grade', 'pass');

    // 5) Reference Image Matching via OpenAI-compatible adapter + Multi-Turn Claude Chat + Undo (desktop-chrome)
    if (!isMobile) {
      // Ensure provider config section is expanded, switch to OpenAI & test reference match
      if (!(await modal.getByTestId('byok-provider-openai').isVisible().catch(() => false))) {
        await modal.getByTestId('btn-toggle-byok-config').click();
      }
      await modal.getByTestId('byok-provider-openai').click();
      await modal.getByTestId('byok-api-key-input').fill('sk-OpenAiMockKey_554433');
      await modal.getByTestId('btn-toggle-byok-config').click();

      await modal.getByTestId('byok-mode-reference_match').click();
      await modal.getByTestId('byok-reference-file-input').setInputFiles({
        name: 'cinema_ref.jpg',
        mimeType: 'image/jpeg',
        buffer: Buffer.from(refPhotoBytes),
      });
      await expect(modal.getByTestId('byok-reference-preview')).toBeVisible();
      await modal.getByTestId('btn-byok-send').click();
      await expect(page.getByTestId('modal-ai-privacy-consent')).toBeVisible();
      // Should display BOTH source preview AND reference photo preview
      await expect(page.getByTestId('consent-attachments-list').locator('img')).toHaveCount(2);
      await page.getByTestId('btn-consent-confirm').click();
      await expect(page.getByTestId('modal-ai-privacy-consent')).toBeHidden({ timeout: 10000 });

      const oaiCall = interceptedByokCalls[1];
      expect(oaiCall.provider).toBe('openai');
      expect(oaiCall.headers.authorization).toBe('Bearer sk-OpenAiMockKey_554433');

      // Switch to Anthropic Claude & test Multi-Turn Conversational Refinement + Undo
      await modal.getByTestId('btn-toggle-byok-config').click();
      await modal.getByTestId('byok-provider-anthropic').click();
      await modal.getByTestId('byok-api-key-input').fill('sk-ant-MockClaudeKey_112233');
      await modal.getByTestId('btn-toggle-byok-config').click();

      await modal.getByTestId('byok-mode-iterative_refine').click();
      await modal.getByTestId('byok-refine-input').fill('高光再柔和一点，偏暖胶片感');
      await modal.getByTestId('btn-byok-send').click();
      await expect(page.getByTestId('modal-ai-privacy-consent')).toBeVisible();
      await expect(page.getByTestId('consent-attachments-list')).toContainText('BEFORE | AFTER');
      await page.getByTestId('btn-consent-confirm').click();
      await expect(page.getByTestId('modal-ai-privacy-consent')).toBeHidden({ timeout: 10000 });

      const claudeCall = interceptedByokCalls[2];
      expect(claudeCall.provider).toBe('anthropic');
      expect(claudeCall.headers['anthropic-dangerous-direct-browser-access']).toBe('true');
      expect(claudeCall.headers['x-api-key']).toBe('sk-ant-MockClaudeKey_112233');

      // Assistant turn renders in chat timeline with one-click Undo
      await expect(modal.getByTestId('byok-chat-history')).toBeVisible();
      await expect(modal.getByTestId('byok-chat-history')).toContainText('Claude 柔和微调版');
      await modal.locator('[data-testid^="btn-undo-chat-turn-"]').last().click();
    }

    // 6) Clear all BYOK keys & encrypted vault, close modal, verify recommendations render & toggle off to original
    const configOpen = await modal.getByTestId('btn-byok-clear-keys').isVisible().catch(() => false);
    if (!configOpen) {
      await modal.getByTestId('btn-toggle-byok-config').click();
    }
    await modal.getByTestId('btn-byok-clear-keys').click();
    const vaultAfterClear = await page.evaluate(() =>
      window.localStorage.getItem('ai_color_studio_byok_vault_v1'),
    );
    expect(vaultAfterClear).toBeNull();

    await modal.getByLabel('关闭').click();

    // Verify zero unexpected outbound calls occurred
    expect(unexpectedExternalRequests).toEqual([]);

    // Verify zero horizontal overflow on mobile/desktop after closing
    const finalNoOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 1,
    );
    expect(finalNoOverflow).toBe(true);
  });

  test('LUMA Stage L1 GPU optical pipeline: Filmic Shoulder, Shadow Toe, Optical Bloom tiling consistency, Anti-Oversharpen halo reduction, Color NR, and Monk skin-tone stability', async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop-chrome', 'GPU optical benchmark runs on desktop-chrome');

    await page.goto('/');
    await page.waitForSelector('[data-testid="studio-app"]');

    const bench = await page.evaluate(async () => {
      const api = window.__COLOR_STUDIO_ENGINE__!;
      const w = 256;
      const h = 256;
      const src = document.createElement('canvas');
      src.width = w;
      src.height = h;
      const ctx = src.getContext('2d')!;
      const img = ctx.createImageData(w, h);

      // Construct multi-region optical test chart:
      // 1) Top-left (0..127, 0..127): Dark backdrop (20) with a bright lamp spot (252) at (50..74, 50..74) -> tests Optical Bloom!
      // 2) Top-right (128..255, 0..127): Oversharpened smartphone step edge (70 -> 35 halo | 225 halo -> 180) at x=192 -> tests Anti-Oversharpen!
      // 3) Bottom-left (0..127, 128..255): Flat washed-out gray shadow (52) + magenta/green high-ISO color noise on mid-gray (128) -> tests Shadow Toe & Color NR!
      // 4) Bottom-right (128..255, 128..255): 10 Monk Skin Tone patches (MST-1..MST-10) + warm highlight strip -> tests Filmic Shoulder & Skin Stability!
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 4;
          let r = 128;
          let g = 128;
          let b = 128;

          if (x < 128 && y < 128) {
            const inLamp = x >= 50 && x < 74 && y >= 50 && y < 74;
            r = g = b = inLamp ? 252 : 20;
          } else if (x >= 128 && y < 128) {
            let v = x < 192 ? 70 : 180;
            if (x === 191) v = 30;
            if (x === 192) v = 230;
            r = g = b = v;
          } else if (x < 128 && y >= 128) {
            if (y < 192) {
              // Flat washed-out Smart HDR shadow patch
              r = g = b = 52;
            } else {
              // High-ISO magenta/green checkerboard chroma noise with constant luma ~128
              const alt = (x + y) % 2 === 0 ? 1 : -1;
              r = 128 + alt * 26;
              g = 128 - alt * 12;
              b = 128 + alt * 24;
            }
          } else {
            if (y < 200) {
              // 10 Monk Skin Tone patches across x = 128..248
              const patchIdx = Math.min(9, Math.floor((x - 128) / 12));
              const [sr, sg, sb] = api.MONK_SKIN_TONE_PATCHES_SRGB[patchIdx];
              r = sr;
              g = sg;
              b = sb;
            } else {
              // Warm bright highlight block for Filmic Shoulder test
              r = 242;
              g = 190;
              b = 140;
            }
          }
          img.data[i] = r;
          img.data[i + 1] = g;
          img.data[i + 2] = b;
          img.data[i + 3] = 255;
        }
      }
      ctx.putImageData(img, 0, 0);

      const glCanvas = document.createElement('canvas');
      glCanvas.width = w;
      glCanvas.height = h;
      const backend = new api.WebGL2Backend(glCanvas);
      backend.setSourceImage(src, w, h, 'srgb');

      const tile = {
        u0: 0,
        v0: 0,
        uSize: 1,
        vSize: 1,
        pixelWidth: w,
        pixelHeight: h,
        fullOutputWidth: w,
        fullOutputHeight: h,
      };
      const defTr = api.createDefaultTransform();

      const pxAt = (buf: Uint8ClampedArray, x: number, y: number): [number, number, number] => {
        const o = (y * w + x) * 4;
        return [buf[o], buf[o + 1], buf[o + 2]];
      };

      // 1) Default identity stays EXACT 0!
      const idBuf = backend.renderToPixels(api.createDefaultAdjustments(), defTr, tile);
      const idCmp = api.compareImageBuffers(idBuf, img.data);

      // 2) Filmic Shoulder + Exposure push: compresses bright warm highlight below hard clip
      const pushedNoFilmic = api.createDefaultAdjustments();
      pushedNoFilmic.light.exposure_ev = 0.8;
      const noFilmicBuf = backend.renderToPixels(pushedNoFilmic, defTr, tile);
      const pushedWithFilmic = api.createDefaultAdjustments();
      pushedWithFilmic.light.exposure_ev = 0.8;
      pushedWithFilmic.tone.filmic_shoulder = 80;
      const withFilmicBuf = backend.renderToPixels(pushedWithFilmic, defTr, tile);
      const hiNoFilmic = pxAt(noFilmicBuf, 200, 225);
      const hiWithFilmic = pxAt(withFilmicBuf, 200, 225);

      // 3) Shadow Toe deepens flat Smart HDR shadow (52 -> lower) while preserving Monk skin tones
      const toeAdj = api.createDefaultAdjustments();
      toeAdj.tone.shadow_toe = 75;
      toeAdj.tone.filmic_shoulder = 45;
      toeAdj.color.vibrance = 22;
      const toeBuf = backend.renderToPixels(toeAdj, defTr, tile);
      const toeFlt = backend.renderToFloatPixels(toeAdj, defTr, tile);
      const shadowDeepened = pxAt(toeBuf, 40, 160)[0];
      const gradedSkinPatches8 = api.MONK_SKIN_TONE_PATCHES_SRGB.map((_, idx) =>
        pxAt(toeBuf, 128 + idx * 12 + 6, 160),
      );
      const gradedSkinPatchesFlt = api.MONK_SKIN_TONE_PATCHES_SRGB.map((_, idx) => {
        const o = (160 * w + (128 + idx * 12 + 6)) * 4;
        return [toeFlt[o] * 255, toeFlt[o + 1] * 255, toeFlt[o + 2] * 255] as [number, number, number];
      });
      const skinStability = api.measureSkinToneStability(
        api.MONK_SKIN_TONE_PATCHES_SRGB,
        gradedSkinPatches8,
      );
      const skinStabilityFloat = api.measureSkinToneStability(
        api.MONK_SKIN_TONE_PATCHES_SRGB,
        gradedSkinPatchesFlt,
      );

      // 4) Optical Bloom radiates warm glow into dark pixels adjacent to bright lamp (e.g. x=44, y=62)
      const bloomAdj = api.createDefaultAdjustments();
      bloomAdj.details.bloom = 80;
      const bloomBuf = backend.renderToPixels(bloomAdj, defTr, tile);
      const bloomOutsideBefore = pxAt(idBuf, 44, 62)[0];
      const bloomOutsideAfter = pxAt(bloomBuf, 44, 62)[0];

      // 5) Anti-Oversharpen objectively lowers halo energy on oversharpened edge quadrant
      const antiAdj = api.createDefaultAdjustments();
      antiAdj.details.anti_oversharpen = 85;
      const antiBuf = backend.renderToPixels(antiAdj, defTr, tile);
      const extractQuad = (buf: Uint8ClampedArray, qx: number, qy: number) => {
        const out = new Uint8ClampedArray(128 * 128 * 4);
        for (let y = 0; y < 128; y++) {
          for (let x = 0; x < 128; x++) {
            const sIdx = ((qy + y) * w + (qx + x)) * 4;
            const dIdx = (y * 128 + x) * 4;
            out[dIdx] = buf[sIdx];
            out[dIdx + 1] = buf[sIdx + 1];
            out[dIdx + 2] = buf[sIdx + 2];
            out[dIdx + 3] = 255;
          }
        }
        return out;
      };
      const haloBefore = api.evaluateImageQualityMetrics(extractQuad(idBuf, 128, 0), 128, 128).haloEnergy;
      const haloAfter = api.evaluateImageQualityMetrics(extractQuad(antiBuf, 128, 0), 128, 128).haloEnergy;

      // 6) Color Denoise cleans magenta/green chroma speckles without changing luminance
      const cnrAdj = api.createDefaultAdjustments();
      cnrAdj.details.color_denoise = 85;
      const cnrBuf = backend.renderToPixels(cnrAdj, defTr, tile);
      const chromaSpread = (buf: Uint8ClampedArray) => {
        const p = pxAt(buf, 60, 220);
        return Math.max(p[0], p[1], p[2]) - Math.min(p[0], p[1], p[2]);
      };
      const chromaNoiseBefore = chromaSpread(idBuf);
      const chromaNoiseAfter = chromaSpread(cnrBuf);

      // 7) Tiled Export consistency with ALL L1 optical filters active simultaneously (Bloom + Local Contrast + Filmic + Anti-Oversharpen + Color NR)
      const fullOptical = api.createDefaultAdjustments();
      fullOptical.tone.filmic_shoulder = 45;
      fullOptical.tone.shadow_toe = 35;
      fullOptical.tone.local_contrast = 25;
      fullOptical.details.bloom = 45;
      fullOptical.details.anti_oversharpen = 35;
      fullOptical.details.color_denoise = 30;
      const singlePassOptical = backend.renderToPixels(fullOptical, defTr, tile);

      const tiledExp = await api.exportGradedImageTiled(src, fullOptical, defTr, null, null, {
        format: 'image/png',
        quality: 1,
        maxEdge: null,
        preserveExif: false,
        stripGps: false,
        preserveIcc: false,
        tileSize: 128, // forces 2x2=4 tiles across lamp & edges!
      });
      const bmp = await createImageBitmap(tiledExp.blob);
      const cmpCanvas = document.createElement('canvas');
      cmpCanvas.width = w;
      cmpCanvas.height = h;
      cmpCanvas.getContext('2d')!.drawImage(bmp, 0, 0);
      bmp.close();
      const tiledRgba = cmpCanvas.getContext('2d')!.getImageData(0, 0, w, h).data;
      const tiledCmp = api.compareImageBuffers(singlePassOptical, tiledRgba);

      backend.dispose();
      return {
        idMaxDiff: idCmp.maxAbsDiff,
        hiNoFilmic,
        hiWithFilmic,
        shadowDeepened,
        skinStability,
        skinStabilityFloat,
        bloomOutsideBefore,
        bloomOutsideAfter,
        haloBefore,
        haloAfter,
        chromaNoiseBefore,
        chromaNoiseAfter,
        tiledTileCount: tiledExp.tileCount,
        tiledMeanDiff: tiledCmp.meanAbsDiff,
        tiledMaxDiff: tiledCmp.maxAbsDiff,
      };
    });

    expect(bench.idMaxDiff).toBe(0);
    // Filmic shoulder keeps pushed highlight noticeably softer than unrolled push
    expect(bench.hiWithFilmic[0]).toBeLessThan(bench.hiNoFilmic[0] - 8);
    // Shadow toe anchors flat 52 shadow deeper while Monk skin tones stay hue-stable (float < 0.5 deg max, 8-bit < 2.5 deg mean)
    expect(bench.shadowDeepened).toBeLessThan(46);
    expect(bench.shadowDeepened).toBeGreaterThan(28);
    expect(bench.skinStabilityFloat.maxHueDriftDeg).toBeLessThan(0.5);
    expect(bench.skinStability.meanHueDriftDeg).toBeLessThan(2.5);
    // Optical Bloom illuminates surrounding dark pixels
    expect(bench.bloomOutsideAfter).toBeGreaterThan(bench.bloomOutsideBefore + 8);
    // Anti-Oversharpen objectively reduces edge ringing halo energy
    expect(bench.haloAfter).toBeLessThan(bench.haloBefore * 0.85);
    // Color NR dramatically reduces chroma noise spread
    expect(bench.chromaNoiseAfter).toBeLessThan(bench.chromaNoiseBefore * 0.45);
    // 4-tile full optical multi-pass export matches single-pass preview with near-zero seam error
    expect(bench.tiledTileCount).toBe(4);
    expect(bench.tiledMeanDiff).toBeLessThan(0.8);
    expect(bench.tiledMaxDiff).toBeLessThanOrEqual(4);
  });
});
