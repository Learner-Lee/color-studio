import { BUILT_IN_LUTS, BuiltInLutMeta } from '../core/cgp/presets';
import { LutInputSpace } from '../core/cgp/types';
import { parseCubeLut, ParsedCubeLut } from '../core/color/cubeLut';

export interface LutCatalogItem {
  id: string;
  name: string;
  description: string;
  inputSpace: LutInputSpace;
  isBuiltIn: boolean;
  size?: number;
}

class LutRegistry {
  private loaded = new Map<string, ParsedCubeLut>();
  private customMeta = new Map<string, LutCatalogItem>();
  private inflight = new Map<string, Promise<ParsedCubeLut | null>>();

  getCatalog(): LutCatalogItem[] {
    const builtIns: LutCatalogItem[] = BUILT_IN_LUTS.map((b: BuiltInLutMeta) => ({
      id: b.id,
      name: b.name,
      description: b.description,
      inputSpace: b.input_space,
      isBuiltIn: true,
      size: this.loaded.get(b.id)?.size ?? 17,
    }));
    return [...builtIns, ...Array.from(this.customMeta.values())];
  }

  getLoaded(id: string | null | undefined): ParsedCubeLut | null {
    if (!id) return null;
    return this.loaded.get(id) ?? null;
  }

  getLoadedMap(): Map<string, ParsedCubeLut> {
    return this.loaded;
  }

  async ensureLoaded(id: string): Promise<ParsedCubeLut | null> {
    const existing = this.loaded.get(id);
    if (existing) return existing;

    const pending = this.inflight.get(id);
    if (pending) return pending;

    const builtIn = BUILT_IN_LUTS.find((b) => b.id === id);
    if (!builtIn) return null;

    const promise = fetch(builtIn.url)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.text();
      })
      .then((text) => {
        const parsed = parseCubeLut(text, builtIn.id, builtIn.name, builtIn.input_space);
        this.loaded.set(builtIn.id, parsed);
        return parsed;
      })
      .catch(() => null)
      .finally(() => {
        this.inflight.delete(id);
      });

    this.inflight.set(id, promise);
    return promise;
  }

  async importCubeFile(file: File, inputSpace: LutInputSpace = 'srgb'): Promise<ParsedCubeLut> {
    const text = await file.text();
    const baseName = file.name.replace(/\.cube$/i, '').trim() || 'Custom LUT';
    const id = `custom_${baseName.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_${Date.now().toString(36)}`;
    const parsed = parseCubeLut(text, id, baseName, inputSpace);
    this.loaded.set(parsed.id, parsed);
    this.customMeta.set(parsed.id, {
      id: parsed.id,
      name: parsed.name,
      description: `自定义 ${parsed.size}³ .cube 3D LUT（输入空间：${inputSpace.toUpperCase()}）`,
      inputSpace,
      isBuiltIn: false,
      size: parsed.size,
    });
    return parsed;
  }

  removeCustomLut(id: string): void {
    this.customMeta.delete(id);
    this.loaded.delete(id);
  }
}

export const lutRegistry = new LutRegistry();
