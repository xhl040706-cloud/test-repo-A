import { todayKey } from '../utils/date.js';

const AIRLINES = [
  { code: 'CA', name: '中国国航' },
  { code: 'MU', name: '东方航空' },
  { code: 'CZ', name: '南方航空' },
  { code: 'HU', name: '海南航空' },
  { code: '3U', name: '四川航空' },
  { code: 'MF', name: '厦门航空' },
];

function hashString(value) {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function mulberry32(seed) {
  let state = seed >>> 0;
  return function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function round2(value) {
  return Math.round(value * 100) / 100;
}

export function createMockProvider({ now = () => new Date() } = {}) {
  const callCounts = new Map();
  const lastPrices = new Map();

  return {
    async fetchQuote({ origin, destination, departDate, cabin }) {
      const seedBase = `${origin}-${destination}-${departDate}-${cabin}-${todayKey(now())}`;
      const seedHash = hashString(seedBase);
      const count = (callCounts.get(seedBase) || 0) + 1;
      callCounts.set(seedBase, count);

      const base = 400 + (seedHash % 160001) / 100; // 400.00 ~ 2000.00
      const rng = mulberry32(hashString(`${seedBase}#${count}`));
      let price = round2(base * (0.6 + rng() * 0.9));
      price = Math.min(round2(base * 1.5), Math.max(round2(base * 0.6), price));
      const prevPrice = lastPrices.get(seedBase);
      if (prevPrice !== undefined && price === prevPrice) {
        const bumped = round2(price * 1.03);
        price = bumped <= round2(base * 1.5) ? bumped : round2(price * 0.97);
      }
      lastPrices.set(seedBase, price);

      const airline = AIRLINES[(seedHash % AIRLINES.length + AIRLINES.length) % AIRLINES.length];
      const flightDigits = 100 + Math.floor(rng() * 9900);
      const flightNo = `${airline.code}${flightDigits}`;
      const hour = 8 + Math.floor(rng() * 14); // 8 ~ 21
      const minute = [0, 15, 30, 45][Math.floor(rng() * 4)];
      const departTime = `${departDate}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00`;

      return {
        price,
        airline: airline.name,
        flightNo,
        departTime,
      };
    },
  };
}
