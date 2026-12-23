import { computeChecklistScore } from '../scoring.js';
import { TF_MS } from '../../constants.js';

export const meta = {
  id: 'S5_SND',
  short: 'S&D',
  name: 'Supply & Demand',
  description: 'Basis konsolidasi kecil (1–5 candle) diikuti impuls ≥ 2 ATR; entry limit di garis proksimal pada retest pertama.',
  modes: ['intraday', 'swing'],
  regimes: ['range', 'trend_up', 'trend_down'],
  params: { impulseAtr: 2.0 },
};

export function detectSndZones(candles, atr, impulseAtr = 2.0) {
  const zones = [];
  for (let i = 6; i < candles.length - 3; i++) {
    const a = atr[i];
    if (!Number.isFinite(a) || a <= 0) continue;
    // Cari basis 1–4 candle kecil tepat sebelum impuls
    let baseCount = 0;
    for (let k = 0; k < 4; k++) {
      const b = candles[i - 1 - k];
      const rng = b.h - b.l;
      const body = Math.abs(b.c - b.o);
      if (rng <= 0.9 * a && body <= 0.55 * Math.max(rng, 1e-9)) baseCount++;
      else break;
    }
    if (baseCount < 1) continue;
    const baseSlice = candles.slice(i - baseCount, i);
    const moveUp = candles[i + 2].c - candles[i].o;
    const moveDn = candles[i].o - candles[i + 2].c;
    if (moveUp >= impulseAtr * a) {
      const proximal = Math.max(...baseSlice.map((b) => Math.max(b.o, b.c)));
      const distal = Math.min(...baseSlice.map((b) => b.l));
      zones.push({ dir: 'DEMAND', startIdx: i - baseCount, departIdx: i + 2, t: baseSlice[0].t, proximal, distal, fresh: true, strength: moveUp / a });
    } else if (moveDn >= impulseAtr * a) {
      const proximal = Math.min(...baseSlice.map((b) => Math.min(b.o, b.c)));
      const distal = Math.max(...baseSlice.map((b) => b.h));
      zones.push({ dir: 'SUPPLY', startIdx: i - baseCount, departIdx: i + 2, t: baseSlice[0].t, proximal, distal, fresh: true, strength: moveDn / a });
    }
  }
  for (const z of zones) {
    for (let j = z.departIdx + 1; j < candles.length; j++) {
      const c = candles[j];
      if (z.dir === 'DEMAND' && c.l <= z.proximal) { z.fresh = false; break; }
      if (z.dir === 'SUPPLY' && c.h >= z.proximal) { z.fresh = false; break; }
    }
  }
  return zones.filter((z) => z.fresh).slice(-8);
}

export function evaluate(ctx) {
  const { candles, ind, htfBias = 'NONE', params = {}, newsBlackout } = ctx;
  if (!candles || candles.length < 40 || !ind) return null;
  const zones = detectSndZones(candles, ind.atr14, params.impulseAtr ?? 2.0);
  if (!zones.length) return null;
  const i = candles.length - 1;
  const c = candles[i];
  const atr = ind.atr14[i] || 1;
  const minRR = params.minRR ?? 2.0;
  const tfDur = TF_MS[ctx.tf] || 900_000;
  const newsFree = !(newsBlackout && newsBlackout.blocked);

  // Pilih zona segar terdekat dengan harga saat ini
  const ranked = zones
    .map((z) => ({ z, dist: Math.abs(c.c - z.proximal) }))
    .filter((x) => x.dist <= 6 * atr)
    .sort((a, b) => a.dist - b.dist);
  if (!ranked.length) return null;

  const z = ranked[0].z;
  const isLong = z.dir === 'DEMAND';
  const entry = z.proximal;
  const sl = isLong ? z.distal - 0.2 * atr : z.distal + 0.2 * atr;
  const risk = Math.abs(entry - sl);
  if (risk <= 0) return null;
  const tp1 = isLong ? entry + risk * Math.max(minRR, 2.0) : entry - risk * Math.max(minRR, 2.0);
  const tp2 = isLong ? entry + risk * 3.0 : entry - risk * 3.0;
  const rr = Math.abs(tp1 - entry) / risk;

  const { total, grade, breakdown } = computeChecklistScore({
    htfBias: htfBias === (isLong ? 'BULL' : 'BEAR') ? 20 : htfBias === 'NONE' ? 12 : 5,
    trigger: 11,
    displacement: Math.min(15, Math.round(z.strength * 4.5)),
    zoneQuality: 14,
    location: 9,
    session: 8,
    newsFree,
  }, minRR, rr);

  return {
    id: `S5_${ctx.symbol}_${c.t}_${isLong ? 'LONG' : 'SHORT'}`,
    symbol: ctx.symbol, mode: ctx.mode, strategy: 'S5_SND', model: isLong ? 'Fresh Demand Zone' : 'Fresh Supply Zone',
    dir: isLong ? 'LONG' : 'SHORT', entryType: 'limit', entry, sl, tp: [tp1, tp2], rr,
    score: total, grade, scoreBreakdown: breakdown,
    createdAt: c.t, expiresAt: c.t + tfDur * (params.expiryBars || 36),
    status: 'PENDING', source: ctx.source || 'binance', latency: ctx.latencyMs ?? null,
    poi: { low: Math.min(z.proximal, z.distal), high: Math.max(z.proximal, z.distal) },
    reasons: [
      `Zona ${z.dir} segar belum pernah diuji ulang.`,
      `Keberangkatan impulsif kuat (${z.strength.toFixed(1)}× ATR).`,
      'Entry limit pada garis proksimal zona; SL di luar distal + 0.2 ATR.',
    ],
  };
}
