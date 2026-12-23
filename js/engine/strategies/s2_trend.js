import { computeChecklistScore } from '../scoring.js';
import { TF_MS } from '../../constants.js';

export const meta = {
  id: 'S2_TREND',
  short: 'EMA',
  name: 'Trend Pullback (EMA + ADX)',
  description: 'EMA20 > EMA50 > EMA200 (atau kebalikannya), ADX(14) ≥ 20 tidak menurun, pullback ke EMA20–EMA50 + RSI(14) ≤ 45/≥ 55.',
  modes: ['scalping', 'intraday', 'swing'],
  regimes: ['trend_up', 'trend_down', 'expansion'],
  params: { adxMin: 20, maxExtAtr: 2.5 },
};

export function evaluate(ctx) {
  const { candles, ind, htfBias = 'NONE', params = {}, newsBlackout } = ctx;
  if (!candles || candles.length < 210 || !ind) return null;
  const i = candles.length - 1;
  const c = candles[i];
  const prev = candles[i - 1];
  const e20 = ind.ema20[i], e50 = ind.ema50[i], e200 = ind.ema200[i];
  const atr = ind.atr14[i];
  const adx = ind.adx[i], adx1 = ind.adx[i - 1], adx2 = ind.adx[i - 2];
  if ([e20, e50, e200, atr, adx, adx1, adx2].some((x) => !Number.isFinite(x)) || atr <= 0) return null;

  const adxDeclining3 = adx < adx1 && adx1 < adx2;
  if (adx < (params.adxMin ?? 20) || adxDeclining3) return null;

  const minRR = params.minRR ?? 1.5;
  const tfDur = TF_MS[ctx.tf] || 900_000;
  const newsFree = !(newsBlackout && newsBlackout.blocked);

  // LONG
  if (e20 > e50 && e50 > e200 && c.c > e200 && c.c - e20 <= 2.5 * atr) {
    let touched = false, rsiDip = false, pbLow = c.l;
    for (let j = i - 3; j <= i; j++) {
      if (candles[j].l < pbLow) pbLow = candles[j].l;
      if (candles[j].l <= (ind.ema20[j] || e20) && candles[j].l >= (ind.ema50[j] || e50) - 0.25 * atr) touched = true;
      if ((ind.rsi14[j] ?? 100) <= 45) rsiDip = true;
    }
    if (touched && rsiDip && c.c > c.o && c.c > prev.h) {
      const entry = c.c;
      const slDist = Math.max(0.8 * atr, entry - (pbLow - 0.2 * atr));
      const sl = entry - slDist;
      const swingHigh = Math.max(...candles.slice(Math.max(0, i - 25), i).map((x) => x.h));
      const rrSwing = (swingHigh - entry) / slDist;
      const tp1 = rrSwing >= minRR ? swingHigh : entry + slDist * Math.max(minRR, 2.0);
      const tp2 = entry + slDist * 3.0;
      const rr = (tp1 - entry) / slDist;
      const { total, grade, breakdown } = computeChecklistScore({
        htfBias: htfBias === 'BULL' ? 20 : htfBias === 'NONE' ? 12 : 4,
        trigger: 14,
        displacement: 12,
        zoneQuality: 12,
        location: 8,
        session: 8,
        newsFree,
      }, minRR, rr);
      return {
        id: `S2_${ctx.symbol}_${c.t}_LONG`,
        symbol: ctx.symbol, mode: ctx.mode, strategy: 'S2_TREND', model: 'EMA Pullback',
        dir: 'LONG', entryType: 'market', entry, sl, tp: [tp1, tp2], rr,
        score: total, grade, scoreBreakdown: breakdown,
        createdAt: c.t, expiresAt: c.t + tfDur * (params.expiryBars || 24),
        status: 'PENDING', source: ctx.source || 'binance', latency: ctx.latencyMs ?? null,
        reasons: [
          'Susunan tren naik valid: EMA20 > EMA50 > EMA200 & harga di atas EMA200.',
          `ADX(14) = ${adx.toFixed(1)} (≥ 20 dan tidak menurun 3 candle).`,
          'Pullback menyentuh zona EMA20–EMA50 dengan RSI(14) turun ≤ 45.',
          'Candle bullish pemicu menutup di atas high candle sebelumnya.',
        ],
      };
    }
  }

  // SHORT
  if (e20 < e50 && e50 < e200 && c.c < e200 && e20 - c.c <= 2.5 * atr) {
    let touched = false, rsiPeak = false, pbHigh = c.h;
    for (let j = i - 3; j <= i; j++) {
      if (candles[j].h > pbHigh) pbHigh = candles[j].h;
      if (candles[j].h >= (ind.ema20[j] || e20) && candles[j].h <= (ind.ema50[j] || e50) + 0.25 * atr) touched = true;
      if ((ind.rsi14[j] ?? 0) >= 55) rsiPeak = true;
    }
    if (touched && rsiPeak && c.c < c.o && c.c < prev.l) {
      const entry = c.c;
      const slDist = Math.max(0.8 * atr, (pbHigh + 0.2 * atr) - entry);
      const sl = entry + slDist;
      const swingLow = Math.min(...candles.slice(Math.max(0, i - 25), i).map((x) => x.l));
      const rrSwing = (entry - swingLow) / slDist;
      const tp1 = rrSwing >= minRR ? swingLow : entry - slDist * Math.max(minRR, 2.0);
      const tp2 = entry - slDist * 3.0;
      const rr = (entry - tp1) / slDist;
      const { total, grade, breakdown } = computeChecklistScore({
        htfBias: htfBias === 'BEAR' ? 20 : htfBias === 'NONE' ? 12 : 4,
        trigger: 14,
        displacement: 12,
        zoneQuality: 12,
        location: 8,
        session: 8,
        newsFree,
      }, minRR, rr);
      return {
        id: `S2_${ctx.symbol}_${c.t}_SHORT`,
        symbol: ctx.symbol, mode: ctx.mode, strategy: 'S2_TREND', model: 'EMA Pullback',
        dir: 'SHORT', entryType: 'market', entry, sl, tp: [tp1, tp2], rr,
        score: total, grade, scoreBreakdown: breakdown,
        createdAt: c.t, expiresAt: c.t + tfDur * (params.expiryBars || 24),
        status: 'PENDING', source: ctx.source || 'binance', latency: ctx.latencyMs ?? null,
        reasons: [
          'Susunan tren turun valid: EMA20 < EMA50 < EMA200 & harga di bawah EMA200.',
          `ADX(14) = ${adx.toFixed(1)} (≥ 20 dan tidak menurun 3 candle).`,
          'Pullback menyentuh zona EMA20–EMA50 dengan RSI(14) naik ≥ 55.',
          'Candle bearish pemicu menutup di bawah low candle sebelumnya.',
        ],
      };
    }
  }
  return null;
}
