import { atrWilder } from './indicators.js';
import { getZonedParts, getActiveSessionNY } from '../util/time.js';

/**
 * Mesin Smart Money Concept (SMC) deterministik — HANYA candle tertutup, tanpa repaint.
 * Swing di indeks i baru terkonfirmasi pada indeks i + n, sehingga event hanya
 * dicatat pada atau setelah candle konfirmasi.
 */

export function detectFractalSwings(candles, n = 3) {
  const highs = [];
  const lows = [];
  const len = candles.length;
  for (let i = n; i < len - n; i++) {
    const ch = candles[i].h;
    const cl = candles[i].l;
    let isHigh = true;
    let isLow = true;
    for (let j = i - n; j <= i + n; j++) {
      if (j === i) continue;
      if (candles[j].h >= ch) isHigh = false;
      if (candles[j].l <= cl) isLow = false;
      if (!isHigh && !isLow) break;
    }
    if (isHigh) highs.push({ idx: i, confirmIdx: i + n, t: candles[i].t, price: ch, kind: 'high', broken: false });
    if (isLow) lows.push({ idx: i, confirmIdx: i + n, t: candles[i].t, price: cl, kind: 'low', broken: false });
  }
  return { highs, lows };
}

export function detectFVG(candles, atr, minAtrRatio = 0.15) {
  const out = [];
  for (let i = 2; i < candles.length; i++) {
    const c0 = candles[i - 2];
    const c2 = candles[i];
    const a = atr[i] || atr[i - 1] || Math.abs(c2.h - c2.l);
    const minSize = a * minAtrRatio;
    if (c2.l > c0.h) {
      const size = c2.l - c0.h;
      if (size >= minSize) {
        out.push({
          dir: 'BULL',
          idx: i,
          t: c2.t,
          low: c0.h,
          high: c2.l,
          ce: (c0.h + c2.l) / 2,
          size,
          mitigated: false,
          maxPenetration: 0,
        });
      }
    } else if (c2.h < c0.l) {
      const size = c0.l - c2.h;
      if (size >= minSize) {
        out.push({
          dir: 'BEAR',
          idx: i,
          t: c2.t,
          low: c2.h,
          high: c0.l,
          ce: (c2.h + c0.l) / 2,
          size,
          mitigated: false,
          maxPenetration: 0,
        });
      }
    }
  }
  // Catat penetrasi & mitigasi pada candle berikutnya (sepenuhnya kausal)
  for (const fvg of out) {
    for (let j = fvg.idx + 1; j < candles.length; j++) {
      const c = candles[j];
      if (fvg.dir === 'BULL') {
        if (c.l < fvg.high) {
          const pen = Math.min(1, (fvg.high - c.l) / (fvg.size || 1));
          if (pen > fvg.maxPenetration) fvg.maxPenetration = pen;
        }
        if (c.c < fvg.low) {
          fvg.mitigated = true;
          fvg.mitigatedIdx = j;
          break;
        }
      } else {
        if (c.h > fvg.low) {
          const pen = Math.min(1, (c.h - fvg.low) / (fvg.size || 1));
          if (pen > fvg.maxPenetration) fvg.maxPenetration = pen;
        }
        if (c.c > fvg.high) {
          fvg.mitigated = true;
          fvg.mitigatedIdx = j;
          break;
        }
      }
    }
  }
  return out;
}

/**
 * Hitung struktur BOS/CHoCH berbasis CLOSE (bukan sumbu) + label HH/HL/LH/LL + Order Block.
 */
export function detectStructure(candles, atr, n = 3, displacementAtr = 1.0, fvgs = []) {
  const { highs, lows } = detectFractalSwings(candles, n);
  const events = [];
  const obs = [];
  const labels = [];
  let trend = 'NONE';
  let lastHigh = null;
  let lastLow = null;
  let prevHighPrice = null;
  let prevLowPrice = null;
  let hPtr = 0, lPtr = 0;

  const hasFvgAtLeg = (startIdx, endIdx, dir) =>
    fvgs.some((f) => f.dir === dir && f.idx >= startIdx && f.idx <= endIdx);

  for (let i = 0; i < candles.length; i++) {
    while (hPtr < highs.length && highs[hPtr].confirmIdx === i) {
      const sw = highs[hPtr++];
      const tag = prevHighPrice === null ? 'H' : sw.price > prevHighPrice ? 'HH' : 'LH';
      prevHighPrice = sw.price;
      sw.tag = tag;
      labels.push({ idx: sw.idx, t: sw.t, price: sw.price, tag, kind: 'high' });
      lastHigh = sw;
    }
    while (lPtr < lows.length && lows[lPtr].confirmIdx === i) {
      const sw = lows[lPtr++];
      const tag = prevLowPrice === null ? 'L' : sw.price < prevLowPrice ? 'LL' : 'HL';
      prevLowPrice = sw.price;
      sw.tag = tag;
      labels.push({ idx: sw.idx, t: sw.t, price: sw.price, tag, kind: 'low' });
      lastLow = sw;
    }

    const c = candles[i];
    const body = Math.abs(c.c - c.o);
    const a = atr[i] || (c.h - c.l) || 1e-9;

    // Bullish break (CLOSE > lastHigh.price)
    if (lastHigh && !lastHigh.broken && c.c > lastHigh.price) {
      lastHigh.broken = true;
      const type = trend === 'BEAR' ? 'CHoCH' : 'BOS';
      const disp = body >= a * displacementAtr || hasFvgAtLeg(lastHigh.idx, i, 'BULL');
      events.push({
        type,
        dir: 'BULL',
        breakIdx: i,
        t: c.t,
        level: lastHigh.price,
        fromIdx: lastHigh.idx,
        displacement: disp,
      });
      // Order Block bullish: candle dengan LOW terendah di antara swing yang ditembus dan penembus
      let obIdx = lastHigh.idx;
      for (let j = lastHigh.idx; j <= i; j++) {
        if (candles[j].l <= candles[obIdx].l) obIdx = j;
      }
      obs.push({
        dir: 'BULL',
        idx: obIdx,
        t: candles[obIdx].t,
        createdIdx: i,
        low: candles[obIdx].l,
        high: candles[obIdx].h,
        ce: (candles[obIdx].l + candles[obIdx].h) / 2,
        status: 'fresh',
        displacement: disp,
      });
      trend = 'BULL';
    }

    // Bearish break (CLOSE < lastLow.price)
    if (lastLow && !lastLow.broken && c.c < lastLow.price) {
      lastLow.broken = true;
      const type = trend === 'BULL' ? 'CHoCH' : 'BOS';
      const disp = body >= a * displacementAtr || hasFvgAtLeg(lastLow.idx, i, 'BEAR');
      events.push({
        type,
        dir: 'BEAR',
        breakIdx: i,
        t: c.t,
        level: lastLow.price,
        fromIdx: lastLow.idx,
        displacement: disp,
      });
      let obIdx = lastLow.idx;
      for (let j = lastLow.idx; j <= i; j++) {
        if (candles[j].h >= candles[obIdx].h) obIdx = j;
      }
      obs.push({
        dir: 'BEAR',
        idx: obIdx,
        t: candles[obIdx].t,
        createdIdx: i,
        low: candles[obIdx].l,
        high: candles[obIdx].h,
        ce: (candles[obIdx].l + candles[obIdx].h) / 2,
        status: 'fresh',
        displacement: disp,
      });
      trend = 'BEAR';
    }
  }

  // Update status Order Block (fresh → tested → mitigated)
  for (const ob of obs) {
    for (let j = ob.createdIdx + 1; j < candles.length; j++) {
      const c = candles[j];
      if (ob.dir === 'BULL') {
        if (c.l <= ob.high && c.c >= ob.low) ob.status = 'tested';
        if (c.c < ob.low) { ob.status = 'mitigated'; ob.mitigatedIdx = j; break; }
      } else {
        if (c.h >= ob.low && c.c <= ob.high) ob.status = 'tested';
        if (c.c > ob.high) { ob.status = 'mitigated'; ob.mitigatedIdx = j; break; }
      }
    }
  }

  const activeBullOB = obs.filter((o) => o.dir === 'BULL' && o.status !== 'mitigated').slice(-5);
  const activeBearOB = obs.filter((o) => o.dir === 'BEAR' && o.status !== 'mitigated').slice(-5);

  return {
    trend,
    events,
    labels,
    obs: [...activeBullOB, ...activeBearOB],
    allObs: obs,
    highs,
    lows,
    lastHigh,
    lastLow,
  };
}

export function detectLiquidityAndSweeps(candles, swings, atr) {
  const levels = [];
  const lastPrice = candles.length ? candles[candles.length - 1].c : 0;
  const lastAtr = atr.length ? (atr[atr.length - 1] || lastPrice * 0.001) : 0;
  const tol = Math.max(0.1 * lastAtr, lastPrice * 0.0002);

  // EQH / EQL dari swing terkonfirmasi
  const sh = swings.highs.slice(-24);
  for (let i = 0; i < sh.length; i++) {
    for (let j = i + 1; j < sh.length; j++) {
      if (Math.abs(sh[i].price - sh[j].price) <= tol && sh[j].idx - sh[i].idx >= 3) {
        levels.push({ kind: 'EQH', side: 'BSL', price: (sh[i].price + sh[j].price) / 2, idx: sh[j].idx, t: sh[j].t });
        break;
      }
    }
  }
  const sl = swings.lows.slice(-24);
  for (let i = 0; i < sl.length; i++) {
    for (let j = i + 1; j < sl.length; j++) {
      if (Math.abs(sl[i].price - sl[j].price) <= tol && sl[j].idx - sl[i].idx >= 3) {
        levels.push({ kind: 'EQL', side: 'SSL', price: (sl[i].price + sl[j].price) / 2, idx: sl[j].idx, t: sl[j].t });
        break;
      }
    }
  }

  // PDH / PDL & PWH / PWL / PMH / PML berbasis tanggal UTC
  if (candles.length > 2) {
    const days = new Map();
    for (const c of candles) {
      const k = new Date(c.t).toISOString().slice(0, 10);
      if (!days.has(k)) days.set(k, { h: c.h, l: c.l, t: c.t });
      else {
        const d = days.get(k);
        if (c.h > d.h) d.h = c.h;
        if (c.l < d.l) d.l = c.l;
      }
    }
    const keys = [...days.keys()].sort();
    if (keys.length >= 2) {
      const prev = days.get(keys[keys.length - 2]);
      levels.push({ kind: 'PDH', side: 'BSL', price: prev.h, t: prev.t });
      levels.push({ kind: 'PDL', side: 'SSL', price: prev.l, t: prev.t });
    }
    // Session Asia high/low hari ini (NY time)
    const asiaCandles = candles.slice(-120).filter((c) => getActiveSessionNY(c.t).inAsia);
    if (asiaCandles.length >= 2) {
      let ah = -Infinity, al = Infinity;
      for (const c of asiaCandles) { if (c.h > ah) ah = c.h; if (c.l < al) al = c.l; }
      levels.push({ kind: 'ASIA_H', side: 'BSL', price: ah, t: asiaCandles[0].t });
      levels.push({ kind: 'ASIA_L', side: 'SSL', price: al, t: asiaCandles[0].t });
    }
  }

  // Tambahkan swing high/low terbaru yang belum tersapu
  for (const h of sh.slice(-4)) levels.push({ kind: 'SW_H', side: 'BSL', price: h.price, idx: h.idx, t: h.t });
  for (const l of sl.slice(-4)) levels.push({ kind: 'SW_L', side: 'SSL', price: l.price, idx: l.idx, t: l.t });

  // Deteksi sapuan: high > level dan close <= level (atau kembali dalam ≤ 2 candle)
  const sweeps = [];
  const startScan = Math.max(0, candles.length - 60);
  for (const lv of levels) {
    const minIdx = lv.idx !== undefined ? lv.idx + 1 : startScan;
    for (let i = Math.max(startScan, minIdx); i < candles.length; i++) {
      const c = candles[i];
      if (lv.side === 'BSL' && c.h > lv.price) {
        const backNow = c.c <= lv.price;
        const backSoon = !backNow && (
          (i + 1 < candles.length && candles[i + 1].c <= lv.price) ||
          (i + 2 < candles.length && candles[i + 2].c <= lv.price)
        );
        if (backNow || backSoon) {
          sweeps.push({ side: 'BSL', kind: lv.kind, level: lv.price, idx: i, t: c.t, extreme: c.h });
          break;
        }
      } else if (lv.side === 'SSL' && c.l < lv.price) {
        const backNow = c.c >= lv.price;
        const backSoon = !backNow && (
          (i + 1 < candles.length && candles[i + 1].c >= lv.price) ||
          (i + 2 < candles.length && candles[i + 2].c >= lv.price)
        );
        if (backNow || backSoon) {
          sweeps.push({ side: 'SSL', kind: lv.kind, level: lv.price, idx: i, t: c.t, extreme: c.l });
          break;
        }
      }
    }
  }

  return { levels, sweeps, tolerance: tol };
}

export function computeDealingRange(swingStructure) {
  const sh = swingStructure.highs;
  const sl = swingStructure.lows;
  if (!sh.length || !sl.length) return null;
  const hi = sh[sh.length - 1].price;
  const lo = sl[sl.length - 1].price;
  const high = Math.max(hi, lo);
  const low = Math.min(hi, lo);
  if (high <= low) return null;
  const eq = (high + low) / 2;
  const rng = high - low;
  return {
    high,
    low,
    eq,
    oteBullLow: high - rng * 0.786,
    oteBullHigh: high - rng * 0.618,
    oteBearLow: low + rng * 0.618,
    oteBearHigh: low + rng * 0.786,
  };
}

export function analyzeSMC(candles, params = {}) {
  const nInt = params.fractalInternal || 3;
  const nSw = params.fractalSwing || 8;
  const dispK = params.displacementAtr || 1.0;
  const minFvgAtr = params.minFvgAtr || 0.15;
  const atr = atrWilder(candles, 14);
  const fvgs = detectFVG(candles, atr, minFvgAtr);
  const internal = detectStructure(candles, atr, nInt, dispK, fvgs);
  const swing = detectStructure(candles, atr, nSw, dispK, fvgs);
  const liquidity = detectLiquidityAndSweeps(candles, swing, atr);
  const dealing = computeDealingRange(swing);
  const lastClose = candles.length ? candles[candles.length - 1].c : 0;
  const zone = dealing ? (lastClose < dealing.eq ? 'DISCOUNT' : 'PREMIUM') : 'UNKNOWN';

  return {
    atr,
    fvgs,
    activeFvgs: fvgs.filter((f) => !f.mitigated).slice(-10),
    internal,
    swing,
    liquidity,
    dealing,
    zone,
    trend: swing.trend !== 'NONE' ? swing.trend : internal.trend,
  };
}

/**
 * Hitung Bias HTF dari dua rangkaian timeframe bila tersedia.
 */
export function computeHtfBias(htfTrends = []) {
  const valid = htfTrends.filter((t) => t === 'BULL' || t === 'BEAR');
  if (!valid.length) return 'NONE';
  const bulls = valid.filter((t) => t === 'BULL').length;
  const bears = valid.filter((t) => t === 'BEAR').length;
  if (bulls > 0 && bears > 0) return 'NONE'; // bertentangan
  return bulls > 0 ? 'BULL' : 'BEAR';
}
