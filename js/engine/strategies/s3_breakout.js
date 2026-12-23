import { computeChecklistScore } from '../scoring.js';
import { percentileRank } from '../../util/stats.js';
import { TF_MS } from '../../constants.js';

export const meta = {
  id: 'S3_BREAK',
  short: 'BRK',
  name: 'Breakout (Donchian & Squeeze)',
  description: 'Breakout Donchian(20) sebelumnya setelah kompresi BB/ATR, badan ≥ 1 ATR, konfirmasi volume bila tersedia.',
  modes: ['scalping', 'intraday', 'swing'],
  regimes: ['compression', 'expansion', 'trend_up', 'trend_down'],
  params: { donchianPeriod: 20, volMult: 1.3 },
};

export function evaluate(ctx) {
  const { candles, ind, htfBias = 'NONE', params = {}, newsBlackout } = ctx;
  if (!candles || candles.length < 110 || !ind) return null;
  const i = candles.length - 1;
  const c = candles[i];
  const atr = ind.atr14[i];
  const donHi = ind.donchian20.upper[i];
  const donLo = ind.donchian20.lower[i];
  const donMid = ind.donchian20.mid[i];
  if (![atr, donHi, donLo, donMid].every(Number.isFinite) || atr <= 0) return null;

  // Prasyarat kompresi dalam 10 candle terakhir
  let compressed = false;
  for (let j = i - 10; j <= i - 1; j++) {
    const bbHist = ind.bb.width.slice(Math.max(0, j - 99), j + 1).filter(Number.isFinite);
    const bbPct = percentileRank(bbHist, ind.bb.width[j]);
    const atrRatio = ind.atr50[j] > 0 ? ind.atr14[j] / ind.atr50[j] : 1;
    if (bbPct <= 25 || atrRatio < 0.85) { compressed = true; break; }
  }
  if (!compressed) return null;

  const body = Math.abs(c.c - c.o);
  const range = Math.max(1e-9, c.h - c.l);
  const hasVol = (c.v || 0) > 0 && (ind.volSma20[i] || 0) > 0;
  const volOk = !hasVol || c.v >= ind.volSma20[i] * (params.volMult ?? 1.3);
  if (body < 0.9 * atr || !volOk) return null;

  const boxHeight = donHi - donLo;
  const minRR = params.minRR ?? 1.5;
  const tfDur = TF_MS[ctx.tf] || 900_000;
  const newsFree = !(newsBlackout && newsBlackout.blocked);

  const isLong = c.c > donHi + 0.1 * atr && (c.c - c.l) / range >= 0.72;
  const isShort = c.c < donLo - 0.1 * atr && (c.h - c.c) / range >= 0.72;
  if (!isLong && !isShort) return null;

  const entry = c.c;
  const rawSl = isLong ? Math.max(donMid, donHi - 0.5 * atr) : Math.min(donMid, donLo + 0.5 * atr);
  const slDist = Math.max(0.8 * atr, Math.abs(entry - rawSl));
  const sl = isLong ? entry - slDist : entry + slDist;
  const tp1 = isLong ? entry + Math.max(boxHeight, slDist * minRR) : entry - Math.max(boxHeight, slDist * minRR);
  const tp2 = isLong ? entry + Math.max(boxHeight * 2, slDist * 2.5) : entry - Math.max(boxHeight * 2, slDist * 2.5);
  const rr = Math.abs(tp1 - entry) / slDist;
  const dir = isLong ? 'LONG' : 'SHORT';

  const { total, grade, breakdown } = computeChecklistScore({
    htfBias: htfBias === (isLong ? 'BULL' : 'BEAR') ? 18 : 11,
    trigger: 14,
    displacement: Math.min(15, 10 + (body / atr) * 3),
    zoneQuality: 12,
    location: 9,
    session: 8,
    newsFree,
  }, minRR, rr);

  return {
    id: `S3_${ctx.symbol}_${c.t}_${dir}`,
    symbol: ctx.symbol, mode: ctx.mode, strategy: 'S3_BREAK', model: 'Donchian Squeeze Breakout',
    dir, entryType: 'market', entry, sl, tp: [tp1, tp2], rr,
    score: total, grade, scoreBreakdown: breakdown,
    createdAt: c.t, expiresAt: c.t + tfDur * (params.expiryBars || 24),
    status: 'PENDING', source: ctx.source || 'binance', latency: ctx.latencyMs ?? null,
    reasons: [
      `Close menembus batas Donchian(20) sebelumnya (${isLong ? 'atas' : 'bawah'}) minimal 0.1 ATR.`,
      'Kompresi volatilitas (BB squeeze / rasio ATR) terdeteksi dalam 10 candle terakhir.',
      `Badan candle impulsif (${(body / atr).toFixed(2)}× ATR) dan penutupan kuat.`,
      hasVol ? `Volume ${((c.v / ind.volSma20[i])).toFixed(2)}× rata-rata 20 candle.` : 'Instrumen tanpa volume (filter volume dilewati).',
    ],
  };
}
