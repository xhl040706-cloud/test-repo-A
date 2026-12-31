import { config } from '../config.js';
import { createMockProvider } from './mockProvider.js';

export function createProvider(name = config.PRICE_PROVIDER, options = {}) {
  if (name === 'mock') return createMockProvider(options);
  throw new Error(`Unknown PRICE_PROVIDER: ${name}（当前仅支持 mock）`);
}
