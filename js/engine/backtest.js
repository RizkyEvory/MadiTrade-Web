import { computeBundle } from './indicators.js';
import { analyzeSMC } from './smc.js';
import { resolveSignalWithCandle } from './lifecycle.js';
import { STRATEGY_MAP, evaluateCustomStrategy } from './strategies/index.js';
import { wilsonInterval } from '../util/stats.js';
import { getModeParams } from './modes.js';
import { getActiveSessionNY } from '../util/time.js';

/**
 * Backtest tanpa look-ahead — pada tiap bar t hanya menerima irisan candles[0..t].
 * Limit terisi bila harga menyentuh level; SL lebih dulu bila ambigu.
 */
export function runBacktest({
  candles,
  strategyId = 'S1_SMC',
  customDef = null,
  symbol = 'BTCUSDT',
  tf = 'M15',
  mode = 'intraday',
  assetClass = 'crypto',
  spread = 0,
  commissionR = 0.02,
  slippageR = 0.02,
  minScore = 50,
  startIdx = null,
  endIdx = null,
  paramOverride = null,
}) {
  if (!Array.isArray(candles) || candles.length < 80) {
    return { trades: [], metrics: emptyMetrics(), equity: [0], warning: 'Data candle kurang dari 80 baris untuk backtest.' };
  }
  const closed = candles.filter((c) => c.closed !== false);
  const n = closed.length;
  const from = Math.max(60, startIdx ?? Math.min(210, Math.floor(n * 0.25)));
  const to = Math.min(n - 1, endIdx ?? n - 1);
  const params = { ...getModeParams(mode), ...(paramOverride || {}) };
  const strat = STRATEGY_MAP[strategyId];
  if (strategyId !== 'CUSTOM' && !strat) {
    return { trades: [], metrics: emptyMetrics(), equity: [0], warning: `Strategi tidak dikenal: ${strategyId}` };
  }

  // Hitung indikator satu kali karena seluruh indikator kita sepenuhnya kausal (hanya memakai ≤ i)
  const ind = computeBundle(closed);
  const trades = [];
  let active = null;
  let lastTradeBar = -20;

  for (let i = from; i <= to; i++) {
    const bar = closed[i];
    if (active) {
      active = resolveSignalWithCandle(active, bar, i, bar.t);
      if (['SL', 'TP1', 'TP2', 'TP3', 'EXPIRED', 'CANCELLED'].includes(active.status)) {
        const netR = (active.rResult || 0) - (active.status === 'EXPIRED' || active.status === 'CANCELLED' ? 0 : commissionR + slippageR);
        trades.push({
          ...active,
          netR,
          session: getActiveSessionNY(active.createdAt).name,
          exitAt: bar.t,
        });
        active = null;
      }
      continue;
    }
    if (i - lastTradeBar < 8) continue;

    // Evaluasi setiap bar menggunakan slice prefiks (jaminan 0 look-ahead)
    const sliceLen = Math.min(i + 1, 280);
    const sliceStart = i + 1 - sliceLen;
    const subCandles = closed.slice(sliceStart, i + 1);
    const subInd = sliceInd(ind, sliceStart, i + 1);
    const smc = strategyId === 'S1_SMC' || strategyId === 'S7_FIB' ? analyzeSMC(subCandles, params) : null;
    const htfBias = smc ? smc.trend : (subInd.ema50[subInd.ema50.length - 1] >= (subInd.ema200[subInd.ema200.length - 1] || 0) ? 'BULL' : 'BEAR');

    const ctx = {
      candles: subCandles,
      lastCandle: bar,
      ind: subInd,
      smc,
      htfBias,
      symbol,
      tf,
      mode,
      assetClass,
      params,
      spread,
      source: 'backtest',
    };
    const sig = strategyId === 'CUSTOM' ? evaluateCustomStrategy(customDef, ctx) : strat.evaluate(ctx);
    if (sig && sig.score >= minScore) {
      active = sig;
      lastTradeBar = i;
    }
  }

  return buildReport(trades);
}

function sliceInd(ind, s, e) {
  return {
    closes: ind.closes.slice(s, e),
    ema20: ind.ema20.slice(s, e),
    ema50: ind.ema50.slice(s, e),
    ema200: ind.ema200.slice(s, e),
    volSma20: ind.volSma20.slice(s, e),
    atr14: ind.atr14.slice(s, e),
    atr50: ind.atr50.slice(s, e),
    rsi14: ind.rsi14.slice(s, e),
    rsi2: ind.rsi2.slice(s, e),
    adx: ind.adx.slice(s, e),
    plusDI: ind.plusDI.slice(s, e),
    minusDI: ind.minusDI.slice(s, e),
    bb: {
      upper: ind.bb.upper.slice(s, e),
      mid: ind.bb.mid.slice(s, e),
      lower: ind.bb.lower.slice(s, e),
      width: ind.bb.width.slice(s, e),
    },
    donchian20: {
      upper: ind.donchian20.upper.slice(s, e),
      lower: ind.donchian20.lower.slice(s, e),
      mid: ind.donchian20.mid.slice(s, e),
    },
    macd: {
      line: ind.macd.line.slice(s, e),
      signal: ind.macd.signal.slice(s, e),
      hist: ind.macd.hist.slice(s, e),
    },
    supertrend: {
      value: ind.supertrend.value.slice(s, e),
      dir: ind.supertrend.dir.slice(s, e),
    },
    vwap: {
      hasVolume: ind.vwap.hasVolume,
      vwap: ind.vwap.vwap.slice(s, e),
      up1: ind.vwap.up1.slice(s, e),
      dn1: ind.vwap.dn1.slice(s, e),
      up2: ind.vwap.up2.slice(s, e),
      dn2: ind.vwap.dn2.slice(s, e),
    },
  };
}

function emptyMetrics() {
  return {
    total: 0, filled: 0, wins: 0, losses: 0,
    winRate: 0, wilsonLow: 0, wilsonHigh: 0,
    avgR: 0, expectancy: 0, profitFactor: 0,
    totalR: 0, maxDrawdownR: 0, maxLossStreak: 0,
    smallSample: true,
  };
}

export function buildReport(trades) {
  const filled = trades.filter((t) => t.status !== 'EXPIRED' && t.status !== 'CANCELLED');
  const wins = filled.filter((t) => t.netR > 0);
  const losses = filled.filter((t) => t.netR < 0);
  const grossWin = wins.reduce((a, t) => a + t.netR, 0);
  const grossLoss = Math.abs(losses.reduce((a, t) => a + t.netR, 0));
  const totalR = filled.reduce((a, t) => a + t.netR, 0);

  let eq = 0, peak = 0, maxDD = 0, streak = 0, maxStreak = 0;
  const equity = [0];
  const bySession = {};
  for (const t of filled) {
    eq += t.netR;
    equity.push(eq);
    if (eq > peak) peak = eq;
    const dd = peak - eq;
    if (dd > maxDD) maxDD = dd;
    if (t.netR < 0) { streak++; if (streak > maxStreak) maxStreak = streak; }
    else streak = 0;
    const sk = t.session || 'off';
    if (!bySession[sk]) bySession[sk] = { n: 0, r: 0, w: 0 };
    bySession[sk].n++;
    bySession[sk].r += t.netR;
    if (t.netR > 0) bySession[sk].w++;
  }

  const wci = wilsonInterval(wins.length, filled.length);
  return {
    trades,
    equity,
    bySession,
    warning: filled.length < 30 ? 'Sampel kecil (< 30 transaksi). Hasil statistik belum reliabel untuk kesimpulan.' : null,
    metrics: {
      total: trades.length,
      filled: filled.length,
      wins: wins.length,
      losses: losses.length,
      winRate: filled.length ? (wins.length / filled.length) * 100 : 0,
      wilsonLow: wci.low * 100,
      wilsonHigh: wci.high * 100,
      avgR: filled.length ? totalR / filled.length : 0,
      expectancy: filled.length ? totalR / filled.length : 0,
      profitFactor: grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? 99 : 0,
      totalR,
      maxDrawdownR: maxDD,
      maxLossStreak: maxStreak,
      smallSample: filled.length < 30,
    },
  };
}

export function compareAllStrategies(candles, commonOpts) {
  const ids = Object.keys(STRATEGY_MAP);
  return ids.map((id) => {
    const res = runBacktest({ ...commonOpts, candles, strategyId: id });
    return { strategyId: id, name: STRATEGY_MAP[id].meta.name, short: STRATEGY_MAP[id].meta.short, metrics: res.metrics };
  });
}
