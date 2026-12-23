import { runBacktest } from './backtest.js';

/**
 * Optimasi grid dengan pemisahan In-Sample (70%) / Out-of-Sample (30%),
 * deteksi potensi overfitting, dan simulasi Monte Carlo sebaran drawdown.
 */
export function runOptimization({ candles, strategyId, symbol, tf, mode, onProgress, shouldCancel }) {
  const n = candles.length;
  const split = Math.floor(n * 0.7);
  const minRRs = [1.5, 2.0, 2.5, 3.0];
  const minScores = [50, 60, 70, 80];
  const grid = [];
  const totalSteps = minRRs.length * minScores.length;
  let step = 0;

  for (const minRR of minRRs) {
    for (const minScore of minScores) {
      if (shouldCancel && shouldCancel()) return { cancelled: true, grid };
      const isRes = runBacktest({
        candles: candles.slice(0, split),
        strategyId, symbol, tf, mode, minScore,
        paramOverride: { minRR },
      });
      const oosRes = runBacktest({
        candles,
        strategyId, symbol, tf, mode, minScore,
        startIdx: split,
        endIdx: n - 1,
        paramOverride: { minRR },
      });
      grid.push({
        minRR,
        minScore,
        isTotalR: isRes.metrics.totalR,
        isN: isRes.metrics.filled,
        oosTotalR: oosRes.metrics.totalR,
        oosN: oosRes.metrics.filled,
      });
      step++;
      if (onProgress) onProgress(step / totalSteps);
    }
  }

  const sorted = [...grid].sort((a, b) => b.isTotalR - a.isTotalR);
  const best = sorted[0];
  const positiveNeighbors = grid.filter((g) => g.isTotalR > 0).length;
  const overfitWarning =
    (best && best.isTotalR > 0 && best.oosTotalR <= 0) ||
    positiveNeighbors <= 2
      ? 'Peringatan overfitting: parameter terbaik hanya unggul di satu titik IS atau gagal mempertahankan kinerja pada data OOS.'
      : null;

  return {
    cancelled: false,
    grid,
    minRRs,
    minScores,
    best,
    overfitWarning,
    splitBar: split,
  };
}

export function runMonteCarlo(trades, iterations = 300) {
  const rs = trades.filter((t) => t.status !== 'EXPIRED' && t.status !== 'CANCELLED').map((t) => t.netR);
  if (rs.length < 5) {
    return { ok: false, reason: 'Minimal 5 transaksi tereksekusi untuk uji Monte Carlo.' };
  }
  const drawdowns = [];
  const finals = [];
  for (let it = 0; it < iterations; it++) {
    const arr = [...rs];
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = arr[i]; arr[i] = arr[j]; arr[j] = tmp;
    }
    let eq = 0, peak = 0, maxDD = 0;
    for (const r of arr) {
      eq += r;
      if (eq > peak) peak = eq;
      if (peak - eq > maxDD) maxDD = peak - eq;
    }
    drawdowns.push(maxDD);
    finals.push(eq);
  }
  drawdowns.sort((a, b) => a - b);
  finals.sort((a, b) => a - b);
  const pick = (a, q) => a[Math.min(a.length - 1, Math.floor(a.length * q))];
  return {
    ok: true,
    iterations,
    samples: rs.length,
    ddP50: pick(drawdowns, 0.5),
    ddP95: pick(drawdowns, 0.95),
    ddMax: drawdowns[drawdowns.length - 1],
    finalP5: pick(finals, 0.05),
    finalP50: pick(finals, 0.5),
    finalP95: pick(finals, 0.95),
  };
}
