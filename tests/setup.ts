import 'fake-indexeddb/auto';

// Silence jsdom's unimplemented getContext stderr during unit/integration tests
if (typeof HTMLCanvasElement !== 'undefined') {
  HTMLCanvasElement.prototype.getContext = (() => null) as typeof HTMLCanvasElement.prototype.getContext;
}

// Ensure clean in-memory Storage in Vitest when Node's experimental localStorage stub is unconfigured
if (typeof window !== 'undefined') {
  const hasRealStorage = (() => {
    try {
      return typeof window.localStorage?.getItem === 'function';
    } catch {
      return false;
    }
  })();

  if (!hasRealStorage) {
    const store = new Map<string, string>();
    const memoryStorage: Storage = {
      get length() {
        return store.size;
      },
      clear() {
        store.clear();
      },
      getItem(key: string) {
        return store.has(key) ? store.get(key)! : null;
      },
      key(index: number) {
        return Array.from(store.keys())[index] ?? null;
      },
      removeItem(key: string) {
        store.delete(key);
      },
      setItem(key: string, value: string) {
        store.set(key, String(value));
      },
    };
    Object.defineProperty(window, 'localStorage', {
      value: memoryStorage,
      configurable: true,
      writable: true,
    });
  }
}
