import { computeBundle } from './indicators.js';
import { analyzeSMC, computeHtfBias } from './smc.js';
import { detectRegime } from './regime.js';
import { evaluateAllStrategies } from './strategies/index.js';
import { applyCommonFilters } from './scoring.js';
import { computeEnsemble } from './ensemble.js';
import { getModeParams } from './modes.js';
import { runBacktest, compareAllStrategies } from './backtest.js';
import { runOptimization, runMonteCarlo } from './optimize.js';
import { percentileRank } from '../util/stats.js';
import { TF_MS } from '../constants.js';

let cancelOpt = false;

self.addEventListener('message', (ev) => {
  const msg = ev.data || {};
  const { id, type, payload } = msg;

  if (type === 'cancel') {
    cancelOpt = true;
    return;
  }

  try {
    if (type === 'analyze') {
      const t0 = performance.now();
      const {
        candles = [],
        symbol = 'BTCUSDT',
        tf = 'M15',
        mode = 'intraday',
        assetClass = 'crypto',
        source = 'binance',
        spread = 0,
        latencyMs = null,
        enabledStrategies = null,
        customStrategies = [],
        modeOverrides = null,
        newsBlackout = null,
        htfCandles = null,
        minScore = 65,
        demoMode = false,
      } = payload || {};

      // HANYA candle tertutup yang memicu indikator/struktur/sinyal
      const closed = candles.filter((c) => c.closed !== false);
      if (closed.length < 25) {
        self.postMessage({ id, type: 'analysisResult', result: { insufficient: true, count: closed.length, ms: Math.round(performance.now() - t0) } });
        return;
      }
      const params = getModeParams(mode, modeOverrides);
      const ind = computeBundle(closed);
      const smc = analyzeSMC(closed, params);
      const htfTrends = [smc.swing.trend];
      if (Array.isArray(htfCandles) && htfCandles.length >= 40) {
        const htfSmc = analyzeSMC(htfCandles.filter((c) => c.closed !== false), params);
        htfTrends.push(htfSmc.swing.trend);
      }
      const htfBias = computeHtfBias(htfTrends);
      const regime = detectRegime(closed, ind, htfBias);
      const last = closed[closed.length - 1];
      const dur = TF_MS[tf] || 900_000;
      const stale = !demoMode && Date.now() - last.t > dur * 2.6 && last.t > 0 && assetClass === 'crypto';
      const atrHist = ind.atr14.slice(-200).filter(Number.isFinite);
      const atrPct = percentileRank(atrHist, ind.atr14[ind.atr14.length - 1]);

      const ctx = {
        candles: closed,
        lastCandle: last,
        ind,
        smc,
        htfBias,
        regime,
        symbol,
        tf,
        mode,
        assetClass,
        source,
        spread,
        latencyMs,
        params,
        newsBlackout,
        stale,
        atrPercentile: Math.round(atrPct),
      };

      const rawSignals = evaluateAllStrategies(ctx, enabledStrategies, customStrategies);
      const filtered = [];
      const rejected = [];
      for (const s of rawSignals) {
        const f = applyCommonFilters(s, ctx);
        if (f.passed && s.score >= minScore) filtered.push(s);
        else rejected.push({ ...s, rejectReasons: s.score < minScore ? [`Skor (${s.score}) di bawah ambang (${minScore}).`, ...f.rejectReasons] : f.rejectReasons });
      }
      const ensemble = computeEnsemble(rawSignals, regime, 2);

      // Ringkas array indikator yang dikirim ke main thread (hemat transfer)
      self.postMessage({
        id,
        type: 'analysisResult',
        result: {
          insufficient: false,
          ms: Math.round(performance.now() - t0),
          symbol,
          tf,
          htfBias,
          regime,
          stale,
          zone: smc.zone,
          smc: {
            trend: smc.trend,
            dealing: smc.dealing,
            obs: smc.internal.obs,
            fvgs: smc.activeFvgs,
            events: smc.internal.events.slice(-16),
            labels: smc.swing.labels.slice(-20),
            levels: smc.liquidity.levels.slice(-14),
            sweeps: smc.liquidity.sweeps.slice(-8),
          },
          ind,
          signals: filtered,
          allSignals: rawSignals,
          rejected,
          ensemble,
        },
      });
    } else if (type === 'backtest') {
      const res = runBacktest(payload);
      self.postMessage({ id, type: 'backtestResult', result: res });
    } else if (type === 'compare') {
      const res = compareAllStrategies(payload.candles, payload);
      self.postMessage({ id, type: 'compareResult', result: res });
    } else if (type === 'optimize') {
      cancelOpt = false;
      const res = runOptimization({
        ...payload,
        shouldCancel: () => cancelOpt,
        onProgress: (p) => self.postMessage({ id, type: 'progress', value: p }),
      });
      self.postMessage({ id, type: 'optimizeResult', result: res });
    } else if (type === 'montecarlo') {
      const res = runMonteCarlo(payload.trades, payload.iterations || 300);
      self.postMessage({ id, type: 'montecarloResult', result: res });
    }
  } catch (err) {
    self.postMessage({ id, type: 'error', error: err?.message || String(err) });
  }
});
