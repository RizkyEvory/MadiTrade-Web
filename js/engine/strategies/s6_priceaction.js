import { computeChecklistScore } from '../scoring.js';
import { TF_MS } from '../../constants.js';

export const meta = {
  id: 'S6_PA',
  short: 'PA',
  name: 'Price Action di Level Kunci',
  description: 'Pin bar, engulfing, atau inside bar false-breakout di klaster S/R, PDH/PDL, atau angka bulat.',
  modes: ['scalping', 'intraday', 'swing'],
  regimes: ['range'],
  params: {},
};

function findKeyLevels(candles, atr, assetClass = 'crypto') {
  const levels = [];
  if (candles.length < 30) return levels;
  const last = candles[candles.length - 1].c;
  const tol = 0.25 * atr;
  // Klaster swing high/low ≥ 2 sentuhan
  const pts = [];
  for (let i = 2; i < candles.length - 2; i++) {
    const c = candles[i];
    if (c.h > candles[i - 1].h && c.h > candles[i + 1].h) pts.push(c.h);
    if (c.l < candles[i - 1].l && c.l < candles[i + 1].l) pts.push(c.l);
  }
  const clusters = [];
  for (const p of pts) {
    const found = clusters.find((cl) => Math.abs(cl.avg - p) <= tol);
    if (found) {
      found.avg = (found.avg * found.n + p) / (found.n + 1);
      found.n++;
    } else clusters.push({ avg: p, n: 1 });
  }
  for (const cl of clusters) {
    if (cl.n >= 2) levels.push({ price: cl.avg, kind: `S/R (${cl.n}×)` });
  }
  // Angka bulat
  const step = assetClass === 'forex' ? (last > 50 ? 0.5 : 0.005) : assetClass === 'metal' ? 10 : Math.pow(10, Math.max(0, Math.floor(Math.log10(last)) - 1));
  const round = Math.round(last / step) * step;
  levels.push({ price: round, kind: 'Angka Bulat' });
  levels.push({ price: round + step, kind: 'Angka Bulat' });
  levels.push({ price: round - step, kind: 'Angka Bulat' });
  return levels;
}

export function evaluate(ctx) {
  const { candles, ind, htfBias = 'NONE', assetClass = 'crypto', params = {}, newsBlackout } = ctx;
  if (!candles || candles.length < 40 || !ind) return null;
  const i = candles.length - 1;
  const c = candles[i];
  const p = candles[i - 1];
  const pp = candles[i - 2];
  const atr = ind.atr14[i];
  if (!Number.isFinite(atr) || atr <= 0) return null;

  const levels = findKeyLevels(candles.slice(0, -1), atr, assetClass);
  const nearLevel = (price) => levels.find((lv) => Math.abs(price - lv.price) <= 0.4 * atr);

  const body = Math.abs(c.c - c.o);
  const rng = Math.max(1e-9, c.h - c.l);
  const upperWick = c.h - Math.max(c.o, c.c);
  const lowerWick = Math.min(c.o, c.c) - c.l;
  const pBody = Math.abs(p.c - p.o);

  let dir = null, pattern = null, hitLv = null;
  // Pin bar
  if (lowerWick >= 2 * body && lowerWick >= 0.6 * rng && Math.min(c.o, c.c) >= c.l + rng * 0.65) {
    hitLv = nearLevel(c.l);
    if (hitLv) { dir = 'LONG'; pattern = 'Pin Bar Bullish'; }
  } else if (upperWick >= 2 * body && upperWick >= 0.6 * rng && Math.max(c.o, c.c) <= c.h - rng * 0.65) {
    hitLv = nearLevel(c.h);
    if (hitLv) { dir = 'SHORT'; pattern = 'Pin Bar Bearish'; }
  }
  // Engulfing
  if (!dir && body >= 0.8 * atr && body > pBody) {
    if (c.c > c.o && p.c < p.o && c.c >= p.o && c.o <= p.c) {
      hitLv = nearLevel(c.l);
      if (hitLv) { dir = 'LONG'; pattern = 'Bullish Engulfing'; }
    } else if (c.c < c.o && p.c > p.o && c.c <= p.o && c.o >= p.c) {
      hitLv = nearLevel(c.h);
      if (hitLv) { dir = 'SHORT'; pattern = 'Bearish Engulfing'; }
    }
  }
  // Inside bar false breakout
  if (!dir && p.h <= pp.h && p.l >= pp.l) {
    if (c.l < pp.l && c.c > pp.l && c.c < pp.h) {
      hitLv = nearLevel(c.l);
      if (hitLv) { dir = 'LONG'; pattern = 'Inside Bar False-Break Bull'; }
    } else if (c.h > pp.h && c.c < pp.h && c.c > pp.l) {
      hitLv = nearLevel(c.h);
      if (hitLv) { dir = 'SHORT'; pattern = 'Inside Bar False-Break Bear'; }
    }
  }
  if (!dir) return null;

  const isLong = dir === 'LONG';
  const entry = c.c;
  const sl = isLong ? c.l - 0.1 * atr : c.h + 0.1 * atr;
  const risk = Math.abs(entry - sl);
  if (risk <= 0) return null;
  const minRR = params.minRR ?? 1.5;
  const tp1 = isLong ? entry + risk * Math.max(minRR, 2.0) : entry - risk * Math.max(minRR, 2.0);
  const tp2 = isLong ? entry + risk * 3.0 : entry - risk * 3.0;
  const rr = Math.abs(tp1 - entry) / risk;
  const tfDur = TF_MS[ctx.tf] || 900_000;
  const newsFree = !(newsBlackout && newsBlackout.blocked);

  const { total, grade, breakdown } = computeChecklistScore({
    htfBias: htfBias === (isLong ? 'BULL' : 'BEAR') ? 19 : 11,
    trigger: 15,
    displacement: 11,
    zoneQuality: 12,
    location: 10,
    session: 8,
    newsFree,
  }, minRR, rr);

  return {
    id: `S6_${ctx.symbol}_${c.t}_${dir}`,
    symbol: ctx.symbol, mode: ctx.mode, strategy: 'S6_PA', model: pattern,
    dir, entryType: 'market', entry, sl, tp: [tp1, tp2], rr,
    score: total, grade, scoreBreakdown: breakdown,
    createdAt: c.t, expiresAt: c.t + tfDur * 18,
    status: 'PENDING', source: ctx.source || 'binance', latency: ctx.latencyMs ?? null,
    reasons: [
      `Pola ${pattern} terdeteksi di dekat ${hitLv.kind}.`,
      `SL ditempatkan ketat di luar ekstrem pola + 0.1 ATR.`,
      `Target TP1 pada kelipatan minimal R:R ${rr.toFixed(2)}.`,
    ],
  };
}
