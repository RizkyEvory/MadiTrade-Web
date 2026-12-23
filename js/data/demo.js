import { TF_MS } from '../constants.js';

/**
 * Generator data SIMULASI deterministik — HANYA aktif jika pengguna sengaja
 * menyalakan Mode Demo (bawaan mati). Selalu menampilkan spanduk DEMO.
 */
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function generateDemoCandles(symbol = 'BTCUSDT', tf = 'M15', count = 320, basePrice = null) {
  const dur = TF_MS[tf] || 900_000;
  let hash = 0;
  for (let i = 0; i < symbol.length; i++) hash = (hash * 31 + symbol.charCodeAt(i)) | 0;
  const rng = mulberry32(hash ^ dur);
  const startPrice = basePrice || (
    symbol.includes('BTC') ? 94500 :
    symbol.includes('ETH') ? 3280 :
    symbol.includes('XAU') ? 2685 :
    symbol.includes('JPY') ? 154.2 :
    symbol.includes('EUR') ? 1.052 :
    symbol.includes('GBP') ? 1.268 : 120
  );
  const vol = startPrice * 0.0022 * Math.sqrt(dur / 900_000);
  const nowBucket = Math.floor(Date.now() / dur) * dur;
  const candles = [];
  let price = startPrice * 0.985;
  let regimeDrift = 0;
  for (let i = count - 1; i >= 0; i--) {
    const t = nowBucket - i * dur;
    if (i % 45 === 0) regimeDrift = (rng() - 0.48) * vol * 0.7;
    const o = price;
    const delta = (rng() - 0.495) * vol * 2.1 + regimeDrift;
    const c = Math.max(startPrice * 0.2, o + delta);
    const wickUp = rng() * vol * 0.95;
    const wickDn = rng() * vol * 0.95;
    const h = Math.max(o, c) + wickUp;
    const l = Math.min(o, c) - wickDn;
    const v = Math.round(50 + rng() * 450 + Math.abs(c - o) / (vol || 1) * 300);
    candles.push({
      t, o, h, l, c, v,
      s: symbol.includes('EUR') || symbol.includes('GBP') ? 0.00012 : symbol.includes('XAU') ? 0.25 : 0,
      closed: i > 0,
    });
    price = c;
  }
  return candles;
}
