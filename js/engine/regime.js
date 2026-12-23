import { REGIME_LABEL } from '../constants.js';
import { percentileRank } from '../util/stats.js';

/**
 * Detektor rezim pasar transparan dari ADX(14), persentil ATR(14) & lebar BB (200 candle),
 * kemiringan EMA50, dan struktur HTF.
 */
export function detectRegime(candles, ind, htfBias = 'NONE') {
  const n = candles.length;
  if (n < 60 || !ind) {
    return { code: 'unknown', ...REGIME_LABEL.unknown, adx: null, atrPct: 50, bbWidthPct: 50, slope: 0 };
  }
  const i = n - 1;
  const adx = ind.adx[i] ?? 18;
  const atrHist = ind.atr14.slice(Math.max(0, i - 199), i + 1).filter(Number.isFinite);
  const bbHist = ind.bb.width.slice(Math.max(0, i - 199), i + 1).filter(Number.isFinite);
  const atrCur = ind.atr14[i];
  const bbCur = ind.bb.width[i];
  const atrPct = percentileRank(atrHist, atrCur);
  const bbWidthPct = percentileRank(bbHist, bbCur);
  const emaNow = ind.ema50[i];
  const emaPrev = ind.ema50[Math.max(0, i - 10)];
  const slope = emaNow && emaPrev ? ((emaNow - emaPrev) / emaPrev) * 100 : 0;

  let code = 'range';
  if (bbWidthPct <= 20 && atrPct <= 30) {
    code = 'compression';
  } else if (atrPct >= 85) {
    code = 'expansion';
  } else if (adx >= 22 && (slope > 0.08 || htfBias === 'BULL') && candles[i].c >= (emaNow || 0)) {
    code = 'trend_up';
  } else if (adx >= 22 && (slope < -0.08 || htfBias === 'BEAR') && candles[i].c <= (emaNow || Infinity)) {
    code = 'trend_down';
  } else if (adx < 20) {
    code = 'range';
  } else {
    code = slope >= 0 ? 'trend_up' : 'trend_down';
  }

  return {
    code,
    ...REGIME_LABEL[code],
    adx,
    atrPct: Math.round(atrPct),
    bbWidthPct: Math.round(bbWidthPct),
    slope,
  };
}
