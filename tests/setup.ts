import 'fake-indexeddb/auto';

// Silence jsdom's unimplemented getContext stderr during unit/integration tests
if (typeof HTMLCanvasElement !== 'undefined') {
  HTMLCanvasElement.prototype.getContext = (() => null) as typeof HTMLCanvasElement.prototype.getContext;
}
