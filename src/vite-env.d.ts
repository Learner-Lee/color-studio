/// <reference types="vite/client" />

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
