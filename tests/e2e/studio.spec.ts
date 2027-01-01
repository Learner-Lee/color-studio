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
});
