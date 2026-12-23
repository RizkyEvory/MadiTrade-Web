/**
 * Konfluensi (Ensemble) multi-strategi berbobot rezim pasar.
 * Bobot: 1.0 (cocok), 0.6 (netral), 0.3 (kurang cocok).
 */
export function computeEnsemble(signals, regime, minAgree = 2) {
  const rec = new Set(regime?.rec || []);
  const avoid = new Set(regime?.avoid || []);
  const byStrategy = new Map();
  for (const s of signals) {
    if (!s || (s.dir !== 'LONG' && s.dir !== 'SHORT')) continue;
    const prev = byStrategy.get(s.strategy);
    if (!prev || s.score > prev.score) byStrategy.set(s.strategy, s);
  }

  let longW = 0, shortW = 0, longN = 0, shortN = 0;
  const rows = [];
  for (const [stratId, sig] of byStrategy.entries()) {
    const w = rec.has(stratId) ? 1.0 : avoid.has(stratId) ? 0.3 : 0.6;
    const contrib = w * (sig.score / 100);
    if (sig.dir === 'LONG') { longW += contrib; longN++; }
    else { shortW += contrib; shortN++; }
    rows.push({ strategy: stratId, dir: sig.dir, score: sig.score, weight: w, contrib });
  }

  const totalW = longW + shortW;
  const totalN = longN + shortN;
  if (!totalN || totalW === 0) {
    return { consensus: null, agreed: 0, total: 0, longW: 0, shortW: 0, rows: [] };
  }
  const dir = longW >= shortW ? 'LONG' : 'SHORT';
  const agreed = dir === 'LONG' ? longN : shortN;
  const oppW = dir === 'LONG' ? shortW : longW;
  const oppRatio = oppW / totalW;
  const consensus = agreed >= minAgree && oppRatio < 0.30 ? dir : null;

  return {
    consensus,
    direction: dir,
    agreed,
    total: totalN,
    longW,
    shortW,
    oppRatio,
    rows: rows.sort((a, b) => b.contrib - a.contrib),
  };
}
