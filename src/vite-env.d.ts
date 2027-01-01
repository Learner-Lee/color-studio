/// <reference types="vite/client" />
/// <reference types="@webgpu/types" />

declare module 'libheif-js/wasm-bundle' {
  interface HeifImage {
    get_width(): number;
    get_height(): number;
    display(
      imageData: { data: Uint8ClampedArray; width: number; height: number },
      callback: (displayData: unknown) => void,
    ): void;
  }

  interface HeifDecoder {
    decode(data: Uint8Array): HeifImage[];
  }

  interface LibHeifModule {
    HeifDecoder: new () => HeifDecoder;
  }

  const libheif: LibHeifModule;
  export default libheif;
}

declare module 'libraw-wasm-nothread/dist/libraw.js' {
  import type { LibRawSettings, LibRawMetadata, LibRawImageData } from 'libraw-wasm-nothread';

  interface LibRawCppInstance {
    open(bytes: Uint8Array, settings?: LibRawSettings): void;
    metadata(fullOutput?: boolean): LibRawMetadata;
    imageData(): LibRawImageData;
  }

  interface LibRawWasmModule {
    LibRaw: new () => LibRawCppInstance;
  }

  export default function createLibRawModule(options?: {
    locateFile?: (path: string, prefix: string) => string;
  }): Promise<LibRawWasmModule>;
}

declare module '*.wasm?url' {
  const url: string;
  export default url;
}

