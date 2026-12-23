/**
 * Kalkulator ukuran posisi / risiko baca-saja.
 * Catatan: nilai pip/kontrak adalah bawaan — selalu verifikasi dengan spesifikasi broker.
 */
export function calculatePositionSize({
  balance = 10000,
  riskPct = 1,
  entry = 0,
  sl = 0,
  tp = 0,
  pipSize = 0.0001,
  contractSize = 100000,
  assetClass = 'forex',
  quoteToAccountRate = 1,
}) {
  const riskMoney = Math.max(0, balance * (riskPct / 100));
  const slDist = Math.abs(entry - sl);
  if (!Number.isFinite(slDist) || slDist <= 0 || !Number.isFinite(riskMoney)) {
    return { valid: false, riskMoney, slDist: 0, slPips: 0, lots: 0, units: 0, rr: 0, pipValuePerLot: 0 };
  }
  const slPips = pipSize > 0 ? slDist / pipSize : 0;
  const units = (riskMoney / (slDist * (quoteToAccountRate || 1)));
  const lots = contractSize > 0 ? units / contractSize : units;
  const pipValuePerLot = pipSize * contractSize * (quoteToAccountRate || 1);
  const rr = tp && Number.isFinite(tp) ? Math.abs(tp - entry) / slDist : 0;
  return {
    valid: true,
    riskMoney,
    slDist,
    slPips,
    units,
    lots: assetClass === 'crypto' ? units : lots,
    rr,
    pipValuePerLot,
    unitLabel: assetClass === 'crypto' ? 'unit' : 'lot',
  };
}

export function spreadRatioToSL(spreadPrice, entry, sl) {
  const dist = Math.abs(entry - sl);
  if (!dist || dist <= 0 || !Number.isFinite(spreadPrice) || spreadPrice <= 0) return 0;
  return spreadPrice / dist;
}
