import { computeChecklistScore } from '../scoring.js';
import { getActiveSessionNY } from '../../util/time.js';
import { TF_MS } from '../../constants.js';

export const meta = {
  id: 'S1_SMC',
  short: 'SMC',
  name: 'Smart Money Concept (SMC)',
  description: 'Model 1 (Sapuan + CHoCH + POI), Model 2 (BOS searah bias), dan Model 3 (Silver Bullet, eksperimental bawaan mati).',
  modes: ['scalping', 'intraday', 'swing'],
  regimes: ['trend_up', 'trend_down'],
  params: { silverBullet: false, entryStyle: 'ce' },
};

function makeSignal(base, ctx, scoreParts) {
  const minRR = ctx.params?.minRR ?? 2.0;
  const { total, grade, breakdown } = computeChecklistScore(scoreParts, minRR, base.rr);
  const tfDur = TF_MS[ctx.tf] || 900_000;
  const expiryBars = ctx.params?.expiryBars || 30;
  return {
    id: `S1_${ctx.symbol}_${ctx.lastCandle.t}_${base.dir}`,
    symbol: ctx.symbol,
    mode: ctx.mode,
    strategy: 'S1_SMC',
    model: base.model,
    dir: base.dir,
    entryType: base.entryType || 'limit',
    entry: base.entry,
    sl: base.sl,
    tp: base.tp,
    rr: base.rr,
    score: total,
    grade,
    scoreBreakdown: breakdown,
    createdAt: ctx.lastCandle.t,
    expiresAt: ctx.lastCandle.t + tfDur * expiryBars,
    status: 'PENDING',
    reasons: base.reasons,
    source: ctx.source || 'binance',
    latency: ctx.latencyMs ?? null,
    poi: base.poi || null,
  };
}

export function evaluate(ctx) {
  const { candles, smc, htfBias = 'NONE', params = {}, spread = 0, newsBlackout } = ctx;
  if (!candles || candles.length < 40 || !smc) return null;
  const i = candles.length - 1;
  const c = candles[i];
  const atr = smc.atr[i] || (c.h - c.l) || c.c * 0.002;
  const buffer = Math.max(0.1 * atr, spread || 0);
  const minRR = params.minRR ?? 1.5;
  const sess = getActiveSessionNY(c.t);
  const sessPts = ctx.assetClass === 'crypto' ? 8 : sess.isKillzone ? 10 : 4;
  const newsFree = !(newsBlackout && newsBlackout.blocked);

  // Model 3: Silver Bullet (bawaan mati)
  if (params.silverBullet && sess.silverBullet) {
    const fvg = [...smc.activeFvgs].reverse().find((f) => f.idx >= i - 6 && !f.mitigated);
    if (fvg && ((fvg.dir === 'BULL' && htfBias !== 'BEAR') || (fvg.dir === 'BEAR' && htfBias !== 'BULL'))) {
      const isLong = fvg.dir === 'BULL';
      const entry = fvg.ce;
      const sl = isLong ? fvg.low - buffer : fvg.high + buffer;
      const risk = Math.abs(entry - sl);
      if (risk > 0) {
        const tp1 = isLong ? entry + risk * 2 : entry - risk * 2;
        const tp2 = isLong ? entry + risk * 3 : entry - risk * 3;
        return makeSignal(
          {
            model: `Silver Bullet (${sess.silverBullet})`,
            dir: isLong ? 'LONG' : 'SHORT',
            entryType: 'limit',
            entry, sl, tp: [tp1, tp2], rr: 2.0,
            poi: { low: fvg.low, high: fvg.high },
            reasons: [
              `Jendela aktif ${sess.silverBullet}.`,
              `FVG ${fvg.dir} segar terbentuk dalam 6 candle terakhir.`,
              `Entry limit di CE 50% FVG dengan target minimal 1:2R.`,
            ],
          },
          ctx,
          { htfBias: htfBias === 'NONE' ? 10 : 20, trigger: 13, displacement: 12, zoneQuality: 12, location: 8, session: 10, newsFree }
        );
      }
    }
  }

  // Model 1: Sapuan Likuiditas + CHoCH Internal dengan displacement + POI (OB/FVG)
  const window = params.sweepChochWindow || 25;
  const recentChoch = [...smc.internal.events].reverse().find((e) => e.type === 'CHoCH' && i - e.breakIdx <= 12);
  if (recentChoch) {
    const isLong = recentChoch.dir === 'BULL';
    const biasOk = isLong
      ? htfBias === 'BULL' || (htfBias === 'NONE' && smc.zone === 'DISCOUNT')
      : htfBias === 'BEAR' || (htfBias === 'NONE' && smc.zone === 'PREMIUM');
    const sweepSide = isLong ? 'SSL' : 'BSL';
    const recentSweep = [...smc.liquidity.sweeps].reverse().find(
      (s) => s.side === sweepSide && s.idx <= recentChoch.breakIdx && recentChoch.breakIdx - s.idx <= window
    );
    if (biasOk && recentSweep && recentChoch.displacement) {
      const ob = [...smc.internal.obs].reverse().find((o) => o.dir === recentChoch.dir && o.status !== 'mitigated');
      const fvg = [...smc.activeFvgs].reverse().find((f) => f.dir === recentChoch.dir && !f.mitigated);
      let poi = null;
      let poiLabel = '';
      if (ob && fvg) {
        const lo = Math.max(ob.low, fvg.low);
        const hi = Math.min(ob.high, fvg.high);
        if (hi > lo) {
          poi = { low: lo, high: hi };
          poiLabel = 'irisan OB + FVG';
        }
      }
      if (!poi && ob) { poi = { low: ob.low, high: ob.high }; poiLabel = 'Order Block'; }
      if (!poi && fvg) { poi = { low: fvg.low, high: fvg.high }; poiLabel = 'Fair Value Gap'; }
      if (poi) {
        const entry = (poi.low + poi.high) / 2;
        const slBase = isLong ? Math.min(recentSweep.extreme, poi.low) : Math.max(recentSweep.extreme, poi.high);
        const sl = isLong ? slBase - buffer : slBase + buffer;
        const risk = Math.abs(entry - sl);
        if (risk > 0) {
          const targets = smc.liquidity.levels
            .filter((lv) => (isLong ? lv.price > entry + risk * minRR : lv.price < entry - risk * minRR))
            .sort((a, b) => (isLong ? a.price - b.price : b.price - a.price));
          if (!targets.length) return null; // R:R tidak memadai
          const tp1 = targets[0].price;
          const tp2 = targets[1] ? targets[1].price : (isLong ? entry + risk * (minRR + 1) : entry - risk * (minRR + 1));
          const rr = Math.abs(tp1 - entry) / risk;
          if (rr >= minRR) {
            return makeSignal(
              {
                model: 'Model 1: Sapuan + CHoCH + POI',
                dir: isLong ? 'LONG' : 'SHORT',
                entryType: 'limit',
                entry, sl, tp: [tp1, tp2], rr,
                poi,
                reasons: [
                  `Sapuan likuiditas ${recentSweep.kind} (${sweepSide}) terkonfirmasi.`,
                  `CHoCH ${recentChoch.dir} internal dengan displacement.`,
                  `POI aktif berbasis ${poiLabel} (entry di CE 50%).`,
                  `Bias HTF: ${htfBias}, posisi harga: ${smc.zone}.`,
                  `Target TP1 di likuiditas ${targets[0].kind} (R:R ${rr.toFixed(2)}).`,
                ],
              },
              ctx,
              {
                htfBias: htfBias === (isLong ? 'BULL' : 'BEAR') ? 20 : 12,
                trigger: 15,
                displacement: 14,
                zoneQuality: poiLabel.includes('irisan') ? 15 : 11,
                location: smc.zone === (isLong ? 'DISCOUNT' : 'PREMIUM') ? 10 : 5,
                session: sessPts,
                newsFree,
              }
            );
          }
        }
      }
    }
  }

  // Model 2: BOS searah bias HTF + POI segar
  const recentBos = [...smc.internal.events].reverse().find((e) => e.type === 'BOS' && i - e.breakIdx <= 10 && e.displacement);
  if (recentBos) {
    const isLong = recentBos.dir === 'BULL';
    if (htfBias === 'NONE' || (isLong ? htfBias === 'BULL' : htfBias === 'BEAR')) {
      const ob = [...smc.internal.obs].reverse().find((o) => o.dir === recentBos.dir && o.status !== 'mitigated');
      const fvg = [...smc.activeFvgs].reverse().find((f) => f.dir === recentBos.dir && !f.mitigated);
      const poi = ob ? { low: ob.low, high: ob.high } : fvg ? { low: fvg.low, high: fvg.high } : null;
      const label = ob ? 'Order Block' : 'Fair Value Gap';
      if (poi) {
        const entry = (poi.low + poi.high) / 2;
        const sl = isLong ? poi.low - buffer : poi.high + buffer;
        const risk = Math.abs(entry - sl);
        if (risk > 0) {
          const tp1 = isLong ? entry + risk * Math.max(minRR, 2.0) : entry - risk * Math.max(minRR, 2.0);
          const tp2 = isLong ? entry + risk * Math.max(minRR + 1, 3.0) : entry - risk * Math.max(minRR + 1, 3.0);
          const rr = Math.abs(tp1 - entry) / risk;
          return makeSignal(
            {
              model: 'Model 2: BOS Searah Bias',
              dir: isLong ? 'LONG' : 'SHORT',
              entryType: 'limit',
              entry, sl, tp: [tp1, tp2], rr,
              poi,
              reasons: [
                `BOS ${recentBos.dir} dengan displacement valid.`,
                `Mengikuti bias HTF (${htfBias === 'NONE' ? 'struktur lokal' : htfBias}).`,
                `Area pullback di ${label} segar (CE 50%).`,
                `TP1 disetel konservatif ${rr.toFixed(2)}R.`,
              ],
            },
            ctx,
            {
              htfBias: htfBias === (isLong ? 'BULL' : 'BEAR') ? 18 : 10,
              trigger: 12,
              displacement: 13,
              zoneQuality: ob && fvg ? 14 : 10,
              location: smc.zone === (isLong ? 'DISCOUNT' : 'PREMIUM') ? 9 : 5,
              session: sessPts,
              newsFree,
            }
          );
        }
      }
    }
  }

  return null;
}
