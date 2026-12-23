import { spreadRatioToSL } from '../util/risk.js';

/**
 * Skor daftar periksa 0–100 (BUKAN probabilitas):
 * Bias HTF 20, Pemicu 15, Displacement/Impuls 15, Kualitas Zona 15,
 * Lokasi 10, Sesi 10, R:R di atas min 10, Bebas Berita 5.
 */
export function computeChecklistScore(parts = {}, minRR = 2.0, rr = 0) {
  const clamp = (v, max) => Math.max(0, Math.min(max, Math.round(v || 0)));
  const b = {
    htfBias: clamp(parts.htfBias, 20),
    trigger: clamp(parts.trigger, 15),
    displacement: clamp(parts.displacement, 15),
    zoneQuality: clamp(parts.zoneQuality, 15),
    location: clamp(parts.location, 10),
    session: clamp(parts.session, 10),
    rrBonus: rr >= minRR ? clamp(Math.min(10, 5 + ((rr - minRR) / minRR) * 5), 10) : 0,
    newsFree: parts.newsFree === false ? 0 : 5,
  };
  const total = Object.values(b).reduce((a, x) => a + x, 0);
  const grade = total >= 80 ? 'A' : total >= 65 ? 'B' : total >= 50 ? 'C' : 'D';
  return { total, grade, breakdown: b };
}

export function applyCommonFilters(signal, ctx) {
  const reasons = [];
  if (ctx.stale) reasons.push('Data basi (> 2 interval) — sinyal ditolak.');
  const minRR = ctx.params?.minRR ?? 1.5;
  if (signal.rr < minRR) reasons.push(`R:R (${signal.rr.toFixed(2)}) di bawah minimum mode (${minRR}).`);

  if (ctx.newsBlackout?.blocked && ctx.params?.newsAction === 'block') {
    reasons.push(`Blackout berita High: ${ctx.newsBlackout.event?.title || ''}.`);
  }
  if (ctx.spread > 0) {
    const ratio = spreadRatioToSL(ctx.spread, signal.entry, signal.sl);
    if (ratio > 0.25) reasons.push(`Spread terlalu besar (${(ratio * 100).toFixed(0)}% dari jarak SL > 25%).`);
  }
  if (ctx.atrPercentile !== undefined && ctx.atrPercentile !== null) {
    if (ctx.atrPercentile < 10) reasons.push(`Volatilitas terlalu rendah (persentil ATR ${ctx.atrPercentile} < 10).`);
    if (ctx.atrPercentile > 95) reasons.push(`Volatilitas ekstrem (persentil ATR ${ctx.atrPercentile} > 95).`);
  }
  return { passed: reasons.length === 0, rejectReasons: reasons };
}
