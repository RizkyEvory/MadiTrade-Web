import { computeChecklistScore } from '../scoring.js';
import { TF_MS } from '../../constants.js';

export const meta = {
  id: 'S4_MR',
  short: 'MR',
  name: 'Mean Reversion (Bollinger + RSI)',
  description: 'Khusus rezim range (ADX < 20): close keluar pita BB(20,2), kembali masuk dengan RSI ekstrem.',
  modes: ['scalping', 'intraday'],
  regimes: ['range'],
  params: { adxMax: 22 },
};

export function evaluate(ctx) {
  const { candles, ind, mode, newsBlackout, params = {} } = ctx;
  if (!candles || candles.length < 40 || !ind) return null;
  if (newsBlackout && newsBlackout.blocked) return null; // Tolak saat berita High
  const i = candles.length - 1;
  const c = candles[i];
  const prev = candles[i - 1];
  const adx = ind.adx[i];
  const atr = ind.atr14[i];
  const up = ind.bb.upper[i], mid = ind.bb.mid[i], lo = ind.bb.lower[i];
  const pUp = ind.bb.upper[i - 1], pLo = ind.bb.lower[i - 1];
  if (![adx, atr, up, mid, lo, pUp, pLo].every(Number.isFinite) || atr <= 0) return null;
  if (adx >= (params.adxMax ?? 22)) return null;

  const isScalp = mode === 'scalping';
  const rsiVal = isScalp ? ind.rsi2[i - 1] : ind.rsi14[i - 1];
  const oversold = isScalp ? 10 : 30;
  const overbought = isScalp ? 90 : 70;
  const tfDur = TF_MS[ctx.tf] || 900_000;

  // LONG
  if (prev.c < pLo && c.c > lo && (rsiVal ?? 50) <= oversold) {
    const entry = c.c;
    const sl = Math.min(prev.l, c.l) - 0.3 * atr;
    const risk = entry - sl;
    if (risk <= 0) return null;
    const rr = (mid - entry) / risk;
    if (rr < 1.2) return null;
    const { total, grade, breakdown } = computeChecklistScore({
      htfBias: 12, trigger: 14, displacement: 10, zoneQuality: 12, location: 10, session: 8, newsFree: true,
    }, 1.2, rr);
    return {
      id: `S4_${ctx.symbol}_${c.t}_LONG`,
      symbol: ctx.symbol, mode, strategy: 'S4_MR', model: 'BB + RSI Mean Reversion',
      dir: 'LONG', entryType: 'market', entry, sl, tp: [mid, up], rr,
      score: total, grade, scoreBreakdown: breakdown,
      createdAt: c.t, expiresAt: c.t + tfDur * 18,
      status: 'PENDING', source: ctx.source || 'binance', latency: ctx.latencyMs ?? null,
      reasons: [
        `Rezim range terkonfirmasi (ADX ${adx.toFixed(1)} < 22).`,
        'Candle sebelumnya menutup di bawah pita bawah BB(20,2) dan kini masuk kembali.',
        `${isScalp ? 'RSI(2)' : 'RSI(14)'} jenuh jual (${(rsiVal ?? 0).toFixed(1)}).`,
        `Target TP1 di SMA20 (tengah BB) dengan R:R ${rr.toFixed(2)}.`,
      ],
    };
  }

  // SHORT
  if (prev.c > pUp && c.c < up && (rsiVal ?? 50) >= overbought) {
    const entry = c.c;
    const sl = Math.max(prev.h, c.h) + 0.3 * atr;
    const risk = sl - entry;
    if (risk <= 0) return null;
    const rr = (entry - mid) / risk;
    if (rr < 1.2) return null;
    const { total, grade, breakdown } = computeChecklistScore({
      htfBias: 12, trigger: 14, displacement: 10, zoneQuality: 12, location: 10, session: 8, newsFree: true,
    }, 1.2, rr);
    return {
      id: `S4_${ctx.symbol}_${c.t}_SHORT`,
      symbol: ctx.symbol, mode, strategy: 'S4_MR', model: 'BB + RSI Mean Reversion',
      dir: 'SHORT', entryType: 'market', entry, sl, tp: [mid, lo], rr,
      score: total, grade, scoreBreakdown: breakdown,
      createdAt: c.t, expiresAt: c.t + tfDur * 18,
      status: 'PENDING', source: ctx.source || 'binance', latency: ctx.latencyMs ?? null,
      reasons: [
        `Rezim range terkonfirmasi (ADX ${adx.toFixed(1)} < 22).`,
        'Candle sebelumnya menutup di atas pita atas BB(20,2) dan kini masuk kembali.',
        `${isScalp ? 'RSI(2)' : 'RSI(14)'} jenuh beli (${(rsiVal ?? 0).toFixed(1)}).`,
        `Target TP1 di SMA20 (tengah BB) dengan R:R ${rr.toFixed(2)}.`,
      ],
    };
  }
  return null;
}
