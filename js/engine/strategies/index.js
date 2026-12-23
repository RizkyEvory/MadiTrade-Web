import * as s1 from './s1_smc.js';
import * as s2 from './s2_trend.js';
import * as s3 from './s3_breakout.js';
import * as s4 from './s4_meanrev.js';
import * as s5 from './s5_snd.js';
import * as s6 from './s6_priceaction.js';
import * as s7 from './s7_fib.js';
import * as s8 from './s8_vwap.js';
import { evaluateCustomStrategy, validateCustomStrategy, CUSTOM_PRESETS } from './custom.js';

export const STRATEGIES = [s1, s2, s3, s4, s5, s6, s7, s8];
export const STRATEGY_MAP = Object.fromEntries(STRATEGIES.map((s) => [s.meta.id, s]));

export function evaluateAllStrategies(ctx, enabledIds = null, customDefs = []) {
  const signals = [];
  for (const strat of STRATEGIES) {
    if (enabledIds && !enabledIds.includes(strat.meta.id)) continue;
    try {
      const sig = strat.evaluate(ctx);
      if (sig) signals.push(sig);
    } catch {
      // Lewati error tunggal tanpa menjatuhkan analisis lain
    }
  }
  for (const def of customDefs || []) {
    try {
      const sig = evaluateCustomStrategy(def, ctx);
      if (sig) signals.push(sig);
    } catch {
      // ignore
    }
  }
  return signals;
}

export { evaluateCustomStrategy, validateCustomStrategy, CUSTOM_PRESETS };
