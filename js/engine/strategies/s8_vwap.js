import { computeChecklistScore } from '../scoring.js';
import { TF_MS } from '../../constants.js';

export const meta = {
  id: 'S8_VWAP',
  short: 'VWAP',
  name: 'VWAP & Sesi',
  description: 'Khusus instrumen bervolume (kripto & tick volume MT5). Pullback ke VWAP/±1σ atau reversi dari ±2σ.',
  modes: ['scalping', 'intraday'],
  regimes: ['trend_up', 'trend_down', 'range'],
  params: {},
};

export function evaluate(ctx) {
  const { candles, ind, htfBias = 'NONE', params = {}, newsBlackout } = ctx;
  if (!candles || candles.length < 30 || !ind || !ind.vwap?.hasVolume) return null;
  const i = candles.length - 1;
  const c = candles[i];
  const d = new Date(c.t);
  // Hindari 15 menit pertama sesi UTC
  if (d.getUTCHours() === 0 && d.getUTCMinutes() < 15) return null;

  const vw = ind.vwap.vwap[i], u1 = ind.vwap.up1[i], d1 = ind.vwap.dn1[i], u2 = ind.vwap.up2[i], d2 = ind.vwap.dn2[i];
  const atr = ind.atr14[i];
  const rsi = ind.rsi14[i];
  if (![vw, u1, d1, u2, d2, atr].every(Number.isFinite) || atr <= 0) return null;
  const tfDur = TF_MS[ctx.tf] || 900_000;
  const newsFree = !(newsBlackout && newsBlackout.blocked);

  // Mode Reversi ekstrem ±2σ
  if (c.l <= d2 && c.c > d2 && c.c > c.o && (rsi ?? 50) <= 35) {
    const entry = c.c;
    const sl = c.l - 0.3 * atr;
    const risk = entry - sl;
    if (risk > 0) {
      const rr = (vw - entry) / risk;
      if (rr >= 1.2) {
        const { total, grade, breakdown } = computeChecklistScore({
          htfBias: 11, trigger: 14, displacement: 10, zoneQuality: 12, location: 10, session: 8, newsFree,
        }, 1.2, rr);
        return {
          id: `S8_${ctx.symbol}_${c.t}_LONG_REV`,
          symbol: ctx.symbol, mode: ctx.mode, strategy: 'S8_VWAP', model: 'VWAP −2σ Reversion',
          dir: 'LONG', entryType: 'market', entry, sl, tp: [vw, u1], rr,
          score: total, grade, scoreBreakdown: breakdown,
          createdAt: c.t, expiresAt: c.t + tfDur * 16,
          status: 'PENDING', source: ctx.source || 'binance', latency: ctx.latencyMs ?? null,
          reasons: ['Penolakan bullish pada pita VWAP −2σ.', `RSI(14) jenuh jual (${(rsi ?? 0).toFixed(1)}).`, 'Target TP1 kembali ke garis VWAP sesi.'],
        };
      }
    }
  }
  if (c.h >= u2 && c.c < u2 && c.c < c.o && (rsi ?? 50) >= 65) {
    const entry = c.c;
    const sl = c.h + 0.3 * atr;
    const risk = sl - entry;
    if (risk > 0) {
      const rr = (entry - vw) / risk;
      if (rr >= 1.2) {
        const { total, grade, breakdown } = computeChecklistScore({
          htfBias: 11, trigger: 14, displacement: 10, zoneQuality: 12, location: 10, session: 8, newsFree,
        }, 1.2, rr);
        return {
          id: `S8_${ctx.symbol}_${c.t}_SHORT_REV`,
          symbol: ctx.symbol, mode: ctx.mode, strategy: 'S8_VWAP', model: 'VWAP +2σ Reversion',
          dir: 'SHORT', entryType: 'market', entry, sl, tp: [vw, d1], rr,
          score: total, grade, scoreBreakdown: breakdown,
          createdAt: c.t, expiresAt: c.t + tfDur * 16,
          status: 'PENDING', source: ctx.source || 'binance', latency: ctx.latencyMs ?? null,
          reasons: ['Penolakan bearish pada pita VWAP +2σ.', `RSI(14) jenuh beli (${(rsi ?? 0).toFixed(1)}).`, 'Target TP1 kembali ke garis VWAP sesi.'],
        };
      }
    }
  }

  // Mode Tren pullback ke VWAP
  if (htfBias !== 'BEAR' && c.l <= vw && c.c > vw && c.c > c.o) {
    const entry = c.c;
    const sl = Math.min(d1, c.l - 0.25 * atr);
    const risk = entry - sl;
    if (risk > 0 && (u1 - entry) / risk >= (params.minRR ?? 1.2)) {
      const rr = (u1 - entry) / risk;
      const { total, grade, breakdown } = computeChecklistScore({
        htfBias: htfBias === 'BULL' ? 18 : 11, trigger: 13, displacement: 11, zoneQuality: 11, location: 9, session: 8, newsFree,
      }, 1.2, rr);
      return {
        id: `S8_${ctx.symbol}_${c.t}_LONG_PB`,
        symbol: ctx.symbol, mode: ctx.mode, strategy: 'S8_VWAP', model: 'VWAP Pullback Long',
        dir: 'LONG', entryType: 'market', entry, sl, tp: [u1, u2], rr,
        score: total, grade, scoreBreakdown: breakdown,
        createdAt: c.t, expiresAt: c.t + tfDur * 16,
        status: 'PENDING', source: ctx.source || 'binance', latency: ctx.latencyMs ?? null,
        reasons: ['Pullback menyentuh VWAP sesi dan menutup kembali bullish di atas VWAP.', 'Target di pita +1σ dan +2σ.'],
      };
    }
  }
  return null;
}
