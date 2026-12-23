/**
 * Siklus hidup sinyal: Menunggu → Terpicu → TP1 → TP2 → TP3 | SL | Kedaluwarsa | Dibatalkan.
 * Aturan konservatif: jika SL dan TP tersentuh pada candle yang sama, SL selalu dianggap lebih dulu.
 */
export function resolveSignalWithCandle(sig, candle, barIndex = 0, nowMs = candle.t) {
  if (!sig || !candle) return sig;
  const terminal = new Set(['SL', 'TP3', 'EXPIRED', 'CANCELLED']);
  if (terminal.has(sig.status)) return sig;

  const s = { ...sig };
  const isLong = s.dir === 'LONG';
  const tp1 = s.tp?.[0];
  const tp2 = s.tp?.[1];
  const tp3 = s.tp?.[2];

  // Cek kedaluwarsa sebelum terpicu
  if (s.status === 'PENDING') {
    if (s.expiresAt && nowMs > s.expiresAt) {
      s.status = 'EXPIRED';
      s.resolvedAt = nowMs;
      s.rResult = 0;
      return s;
    }
    // Pembatalan jika close menembus SL sebelum terisi
    if ((isLong && candle.c <= s.sl) || (!isLong && candle.c >= s.sl)) {
      s.status = 'CANCELLED';
      s.resolvedAt = nowMs;
      s.rResult = 0;
      return s;
    }
    const touched =
      s.entryType === 'market' ||
      (candle.l <= s.entry && candle.h >= s.entry);
    if (touched) {
      s.status = 'TRIGGERED';
      s.triggeredAt = nowMs;
      s.triggeredBar = barIndex;
    } else {
      return s;
    }
  }

  // Evaluasi posisi aktif (SL selalu dicek lebih dulu bila ambigu!)
  const riskDist = Math.abs(s.entry - s.sl) || 1e-9;
  const hitSL = isLong ? candle.l <= s.sl : candle.h >= s.sl;
  const hitTP1 = tp1 !== undefined && (isLong ? candle.h >= tp1 : candle.l <= tp1);
  const hitTP2 = tp2 !== undefined && (isLong ? candle.h >= tp2 : candle.l <= tp2);
  const hitTP3 = tp3 !== undefined && (isLong ? candle.h >= tp3 : candle.l <= tp3);

  if (hitSL) {
    s.status = 'SL';
    s.resolvedAt = nowMs;
    s.rResult = -1;
    return s;
  }
  if (hitTP3) {
    s.status = 'TP3';
    s.resolvedAt = nowMs;
    s.rResult = Math.abs(tp3 - s.entry) / riskDist;
    return s;
  }
  if (hitTP2) {
    s.status = 'TP2';
    s.rResult = Math.abs(tp2 - s.entry) / riskDist;
    return s;
  }
  if (hitTP1) {
    s.status = 'TP1';
    s.rResult = Math.abs(tp1 - s.entry) / riskDist;
    if (!tp2) s.resolvedAt = nowMs;
    return s;
  }
  return s;
}
