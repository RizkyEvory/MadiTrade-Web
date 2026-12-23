import { computeChecklistScore } from '../scoring.js';
import { TF_MS } from '../../constants.js';

export const meta = {
  id: 'S7_FIB',
  short: 'FIB',
  name: 'Fibonacci Golden Pocket',
  description: 'Retracement 0.618–0.65 (OTE 0.705) searah tren, SL di luar 0.786, TP 0% / 1.272 / 1.618.',
  modes: ['intraday', 'swing'],
  regimes: ['trend_up', 'trend_down'],
  params: {},
};

export function evaluate(ctx) {
  const { candles, smc, ind, htfBias = 'NONE', params = {}, newsBlackout } = ctx;
  if (!candles || candles.length < 50 || !smc || !smc.swing) return null;
  const highs = smc.swing.highs;
  const lows = smc.swing.lows;
  if (!highs.length || !lows.length) return null;
  const lastH = highs[highs.length - 1];
  const lastL = lows[lows.length - 1];
  const i = candles.length - 1;
  const c = candles[i];
  const atr = ind?.atr14[i] || c.c * 0.002;
  const minRR = params.minRR ?? 1.8;
  const tfDur = TF_MS[ctx.tf] || 900_000;
  const newsFree = !(newsBlackout && newsBlackout.blocked);

  // Bullish leg: low sebelum high
  if (lastL.idx < lastH.idx && lastH.price > lastL.price && (htfBias === 'BULL' || smc.trend === 'BULL')) {
    const rng = lastH.price - lastL.price;
    const f618 = lastH.price - rng * 0.618;
    const f65 = lastH.price - rng * 0.65;
    const f786 = lastH.price - rng * 0.786;
    if (c.l <= f618 && c.c >= f618 && c.c > c.o) {
      const entry = c.c;
      const sl = f786 - 0.1 * atr;
      const risk = entry - sl;
      if (risk <= 0) return null;
      const tp1 = lastH.price;
      const tp2 = lastH.price + rng * 0.272;
      const tp3 = lastH.price + rng * 0.618;
      const rr = (tp1 - entry) / risk;
      if (rr < Math.min(minRR, 1.5)) return null;
      const emaBonus = ind?.ema50[i] && Math.abs(ind.ema50[i] - (f618 + f65) / 2) <= 0.6 * atr ? 4 : 0;
      const { total, grade, breakdown } = computeChecklistScore({
        htfBias: htfBias === 'BULL' ? 20 : 12,
        trigger: 14,
        displacement: 12,
        zoneQuality: 11 + emaBonus,
        location: 10,
        session: 8,
        newsFree,
      }, minRR, rr);
      return {
        id: `S7_${ctx.symbol}_${c.t}_LONG`,
        symbol: ctx.symbol, mode: ctx.mode, strategy: 'S7_FIB', model: 'Golden Pocket Long',
        dir: 'LONG', entryType: 'market', entry, sl, tp: [tp1, tp2, tp3], rr,
        score: total, grade, scoreBreakdown: breakdown,
        createdAt: c.t, expiresAt: c.t + tfDur * 24,
        status: 'PENDING', source: ctx.source || 'binance', latency: ctx.latencyMs ?? null,
        reasons: [
          'Harga menolak di area Golden Pocket 0.618–0.65 dan menutup kembali di atas 0.618.',
          emaBonus ? 'Konfluensi tambahan: dekat dengan garis EMA50.' : 'Searah struktur swing bullish.',
          'SL di bawah level 0.786; TP1 0%, TP2 1.272, TP3 1.618.',
        ],
      };
    }
  }

  // Bearish leg: high sebelum low
  if (lastH.idx < lastL.idx && lastH.price > lastL.price && (htfBias === 'BEAR' || smc.trend === 'BEAR')) {
    const rng = lastH.price - lastL.price;
    const f618 = lastL.price + rng * 0.618;
    const f65 = lastL.price + rng * 0.65;
    const f786 = lastL.price + rng * 0.786;
    if (c.h >= f618 && c.c <= f618 && c.c < c.o) {
      const entry = c.c;
      const sl = f786 + 0.1 * atr;
      const risk = sl - entry;
      if (risk <= 0) return null;
      const tp1 = lastL.price;
      const tp2 = lastL.price - rng * 0.272;
      const tp3 = lastL.price - rng * 0.618;
      const rr = (entry - tp1) / risk;
      if (rr < Math.min(minRR, 1.5)) return null;
      const emaBonus = ind?.ema50[i] && Math.abs(ind.ema50[i] - (f618 + f65) / 2) <= 0.6 * atr ? 4 : 0;
      const { total, grade, breakdown } = computeChecklistScore({
        htfBias: htfBias === 'BEAR' ? 20 : 12,
        trigger: 14,
        displacement: 12,
        zoneQuality: 11 + emaBonus,
        location: 10,
        session: 8,
        newsFree,
      }, minRR, rr);
      return {
        id: `S7_${ctx.symbol}_${c.t}_SHORT`,
        symbol: ctx.symbol, mode: ctx.mode, strategy: 'S7_FIB', model: 'Golden Pocket Short',
        dir: 'SHORT', entryType: 'market', entry, sl, tp: [tp1, tp2, tp3], rr,
        score: total, grade, scoreBreakdown: breakdown,
        createdAt: c.t, expiresAt: c.t + tfDur * 24,
        status: 'PENDING', source: ctx.source || 'binance', latency: ctx.latencyMs ?? null,
        reasons: [
          'Harga menolak di area Golden Pocket 0.618–0.65 dan menutup kembali di bawah 0.618.',
          emaBonus ? 'Konfluensi tambahan: dekat dengan garis EMA50.' : 'Searah struktur swing bearish.',
          'SL di atas level 0.786; TP1 0%, TP2 1.272, TP3 1.618.',
        ],
      };
    }
  }
  return null;
}
