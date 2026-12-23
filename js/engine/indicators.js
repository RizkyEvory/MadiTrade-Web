/**
 * Pustaka indikator teknikal deterministik — tanpa look-ahead, tanpa alokasi berlebih.
 * Semua input adalah array candle tertutup [{t,o,h,l,c,v}, ...].
 */

export function sma(values, period) {
  const n = values.length;
  const out = new Array(n).fill(null);
  if (period <= 0 || n < period) return out;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

export function ema(values, period) {
  const n = values.length;
  const out = new Array(n).fill(null);
  if (period <= 0 || n < period) return out;
  let sum = 0;
  for (let i = 0; i < period; i++) sum += values[i];
  let prev = sum / period;
  out[period - 1] = prev;
  const k = 2 / (period + 1);
  for (let i = period; i < n; i++) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

export function rsiWilder(closes, period = 14) {
  const n = closes.length;
  const out = new Array(n).fill(null);
  if (n <= period) return out;
  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i++) {
    const d = closes[i] - closes[i - 1];
    if (d >= 0) gainSum += d;
    else lossSum -= d;
  }
  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  for (let i = period + 1; i < n; i++) {
    const d = closes[i] - closes[i - 1];
    const g = d > 0 ? d : 0;
    const l = d < 0 ? -d : 0;
    avgGain = (avgGain * (period - 1) + g) / period;
    avgLoss = (avgLoss * (period - 1) + l) / period;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

export function trueRange(candles) {
  const n = candles.length;
  const tr = new Array(n).fill(0);
  for (let i = 0; i < n; i++) {
    const c = candles[i];
    if (i === 0) tr[i] = c.h - c.l;
    else {
      const pc = candles[i - 1].c;
      tr[i] = Math.max(c.h - c.l, Math.abs(c.h - pc), Math.abs(c.l - pc));
    }
  }
  return tr;
}

export function atrWilder(candles, period = 14) {
  const n = candles.length;
  const out = new Array(n).fill(null);
  if (n < period || period <= 0) return out;
  const tr = trueRange(candles);
  let sum = 0;
  for (let i = 0; i < period; i++) sum += tr[i];
  let prev = sum / period;
  out[period - 1] = prev;
  for (let i = period; i < n; i++) {
    prev = (prev * (period - 1) + tr[i]) / period;
    out[i] = prev;
  }
  return out;
}

export function adxWilder(candles, period = 14) {
  const n = candles.length;
  const adx = new Array(n).fill(null);
  const plusDI = new Array(n).fill(null);
  const minusDI = new Array(n).fill(null);
  if (n < period * 2) return { adx, plusDI, minusDI };

  const tr = trueRange(candles);
  const pDM = new Array(n).fill(0);
  const mDM = new Array(n).fill(0);
  for (let i = 1; i < n; i++) {
    const up = candles[i].h - candles[i - 1].h;
    const dn = candles[i - 1].l - candles[i].l;
    pDM[i] = up > dn && up > 0 ? up : 0;
    mDM[i] = dn > up && dn > 0 ? dn : 0;
  }
  let sTR = 0, sPDM = 0, sMDM = 0;
  for (let i = 1; i <= period; i++) {
    sTR += tr[i]; sPDM += pDM[i]; sMDM += mDM[i];
  }
  const dx = new Array(n).fill(null);
  plusDI[period] = sTR > 0 ? (100 * sPDM) / sTR : 0;
  minusDI[period] = sTR > 0 ? (100 * sMDM) / sTR : 0;
  const diSum0 = plusDI[period] + minusDI[period];
  dx[period] = diSum0 > 0 ? (100 * Math.abs(plusDI[period] - minusDI[period])) / diSum0 : 0;

  for (let i = period + 1; i < n; i++) {
    sTR = sTR - sTR / period + tr[i];
    sPDM = sPDM - sPDM / period + pDM[i];
    sMDM = sMDM - sMDM / period + mDM[i];
    const p = sTR > 0 ? (100 * sPDM) / sTR : 0;
    const m = sTR > 0 ? (100 * sMDM) / sTR : 0;
    plusDI[i] = p;
    minusDI[i] = m;
    const s = p + m;
    dx[i] = s > 0 ? (100 * Math.abs(p - m)) / s : 0;
  }
  let dxSum = 0;
  for (let i = period; i < period * 2; i++) dxSum += dx[i] || 0;
  let prevAdx = dxSum / period;
  adx[period * 2 - 1] = prevAdx;
  for (let i = period * 2; i < n; i++) {
    prevAdx = (prevAdx * (period - 1) + (dx[i] || 0)) / period;
    adx[i] = prevAdx;
  }
  return { adx, plusDI, minusDI };
}

export function bollingerBands(closes, period = 20, mult = 2) {
  const n = closes.length;
  const mid = sma(closes, period);
  const upper = new Array(n).fill(null);
  const lower = new Array(n).fill(null);
  const width = new Array(n).fill(null);
  for (let i = period - 1; i < n; i++) {
    const m = mid[i];
    let v = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const d = closes[j] - m;
      v += d * d;
    }
    const std = Math.sqrt(v / period); // simpangan baku populasi
    upper[i] = m + mult * std;
    lower[i] = m - mult * std;
    width[i] = m > 0 ? ((upper[i] - lower[i]) / m) * 100 : 0;
  }
  return { upper, mid, lower, width };
}

/**
 * Donchian dari N candle SEBELUMNYA (tanpa candle saat ini → tanpa look-ahead).
 */
export function donchianPrev(candles, period = 20) {
  const n = candles.length;
  const upper = new Array(n).fill(null);
  const lower = new Array(n).fill(null);
  const mid = new Array(n).fill(null);
  for (let i = period; i < n; i++) {
    let hi = -Infinity, lo = Infinity;
    for (let j = i - period; j < i; j++) {
      if (candles[j].h > hi) hi = candles[j].h;
      if (candles[j].l < lo) lo = candles[j].l;
    }
    upper[i] = hi;
    lower[i] = lo;
    mid[i] = (hi + lo) / 2;
  }
  return { upper, lower, mid };
}

export function macd(closes, fast = 12, slow = 26, signalPeriod = 9) {
  const n = closes.length;
  const emaF = ema(closes, fast);
  const emaS = ema(closes, slow);
  const line = new Array(n).fill(null);
  for (let i = 0; i < n; i++) {
    if (emaF[i] !== null && emaS[i] !== null) line[i] = emaF[i] - emaS[i];
  }
  const validStart = line.findIndex((x) => x !== null);
  const signal = new Array(n).fill(null);
  const hist = new Array(n).fill(null);
  if (validStart !== -1 && n - validStart >= signalPeriod) {
    const sub = ema(line.slice(validStart), signalPeriod);
    for (let i = 0; i < sub.length; i++) {
      if (sub[i] !== null) {
        signal[validStart + i] = sub[i];
        hist[validStart + i] = line[validStart + i] - sub[i];
      }
    }
  }
  return { line, signal, hist };
}

export function supertrend(candles, period = 10, mult = 3) {
  const n = candles.length;
  const atr = atrWilder(candles, period);
  const value = new Array(n).fill(null);
  const dir = new Array(n).fill(0); // 1 bull, -1 bear
  let fUpper = null, fLower = null, prevDir = 1;
  for (let i = 0; i < n; i++) {
    if (atr[i] === null) continue;
    const hl2 = (candles[i].h + candles[i].l) / 2;
    const bUpper = hl2 + mult * atr[i];
    const bLower = hl2 - mult * atr[i];
    if (fUpper === null) {
      fUpper = bUpper;
      fLower = bLower;
      prevDir = candles[i].c >= hl2 ? 1 : -1;
    } else {
      const pc = candles[i - 1].c;
      fUpper = bUpper < fUpper || pc > fUpper ? bUpper : fUpper;
      fLower = bLower > fLower || pc < fLower ? bLower : fLower;
      if (prevDir === -1 && candles[i].c > fUpper) prevDir = 1;
      else if (prevDir === 1 && candles[i].c < fLower) prevDir = -1;
    }
    dir[i] = prevDir;
    value[i] = prevDir === 1 ? fLower : fUpper;
  }
  return { value, dir };
}

/**
 * VWAP sesi dengan pita ±1σ / ±2σ (reset 00:00 UTC bawaan).
 */
export function sessionVWAP(candles, anchorHourUtc = 0) {
  const n = candles.length;
  const vwap = new Array(n).fill(null);
  const up1 = new Array(n).fill(null);
  const dn1 = new Array(n).fill(null);
  const up2 = new Array(n).fill(null);
  const dn2 = new Array(n).fill(null);
  const hasVolume = candles.some((c) => (c.v || 0) > 0);
  if (!hasVolume) return { vwap, up1, dn1, up2, dn2, hasVolume: false };

  let curDay = null;
  let cumPV = 0, cumV = 0, cumP2V = 0;
  for (let i = 0; i < n; i++) {
    const c = candles[i];
    const shifted = c.t - anchorHourUtc * 3_600_000;
    const dayKey = Math.floor(shifted / 86_400_000);
    if (dayKey !== curDay) {
      curDay = dayKey;
      cumPV = 0; cumV = 0; cumP2V = 0;
    }
    const tp = (c.h + c.l + c.c) / 3;
    const vol = Math.max(0, c.v || 0);
    cumPV += tp * vol;
    cumV += vol;
    cumP2V += tp * tp * vol;
    if (cumV > 0) {
      const m = cumPV / cumV;
      const variance = Math.max(0, cumP2V / cumV - m * m);
      const sd = Math.sqrt(variance);
      vwap[i] = m;
      up1[i] = m + sd; dn1[i] = m - sd;
      up2[i] = m + 2 * sd; dn2[i] = m - 2 * sd;
    }
  }
  return { vwap, up1, dn1, up2, dn2, hasVolume: true };
}

export function classicPivots(prevHigh, prevLow, prevClose) {
  const p = (prevHigh + prevLow + prevClose) / 3;
  return {
    p,
    r1: 2 * p - prevLow,
    s1: 2 * p - prevHigh,
    r2: p + (prevHigh - prevLow),
    s2: p - (prevHigh - prevLow),
  };
}

export function heikinAshi(candles) {
  const n = candles.length;
  const out = new Array(n);
  for (let i = 0; i < n; i++) {
    const c = candles[i];
    const haC = (c.o + c.h + c.l + c.c) / 4;
    const haO = i === 0 ? (c.o + c.c) / 2 : (out[i - 1].o + out[i - 1].c) / 2;
    const haH = Math.max(c.h, haO, haC);
    const haL = Math.min(c.l, haO, haC);
    out[i] = { t: c.t, o: haO, h: haH, l: haL, c: haC, v: c.v || 0, closed: c.closed };
  }
  return out;
}

export function computeBundle(candles) {
  const closes = candles.map((c) => c.c);
  const vols = candles.map((c) => c.v || 0);
  const atr14 = atrWilder(candles, 14);
  const atr50 = atrWilder(candles, 50);
  const rsi14 = rsiWilder(closes, 14);
  const rsi2 = rsiWilder(closes, 2);
  const adx = adxWilder(candles, 14);
  const bb = bollingerBands(closes, 20, 2);
  const donchian20 = donchianPrev(candles, 20);
  const macd12 = macd(closes, 12, 26, 9);
  const st = supertrend(candles, 10, 3);
  const vwap = sessionVWAP(candles, 0);
  return {
    closes,
    ema20: ema(closes, 20),
    ema50: ema(closes, 50),
    ema200: ema(closes, 200),
    volSma20: sma(vols, 20),
    atr14,
    atr50,
    rsi14,
    rsi2,
    adx: adx.adx,
    plusDI: adx.plusDI,
    minusDI: adx.minusDI,
    bb,
    donchian20,
    macd: macd12,
    supertrend: st,
    vwap,
  };
}
