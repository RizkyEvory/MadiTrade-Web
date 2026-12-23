import { computeChecklistScore } from '../scoring.js';
import { TF_MS } from '../../constants.js';

/**
 * Pembuat Strategi tanpa kode — interpreter JSON terstruktur ketat.
 * DILARANG memakai eval, new Function, atau kode JavaScript buatan pengguna.
 */
const ALLOWED_SOURCES = new Set(['close', 'open', 'high', 'low', 'ema20', 'ema50', 'ema200', 'rsi14', 'rsi2', 'adx', 'atr14', 'bbUpper', 'bbMid', 'bbLower', 'macdLine', 'macdSignal', 'macdHist', 'supertrend', 'vwap', 'number']);
const ALLOWED_OPS = new Set(['>', '<', '>=', '<=', 'crosses_above', 'crosses_below']);
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype', 'eval', 'function', 'script', 'code']);

export const CUSTOM_PRESETS = [
  {
    id: 'preset_ema_rsi',
    name: 'EMA Cross + RSI Filter',
    dir: 'LONG',
    logic: 'AND',
    rules: [
      { left: 'ema20', op: 'crosses_above', right: 'ema50', lookback: 3 },
      { left: 'rsi14', op: '>', right: 'number', value: 50, lookback: 1 },
      { left: 'close', op: '>', right: 'ema200', lookback: 1 },
    ],
    slAtrMult: 1.5,
    tp1R: 2.0,
    tp2R: 3.0,
  },
  {
    id: 'preset_macd_st',
    name: 'MACD + Supertrend',
    dir: 'LONG',
    logic: 'AND',
    rules: [
      { left: 'macdLine', op: 'crosses_above', right: 'macdSignal', lookback: 3 },
      { left: 'close', op: '>', right: 'supertrend', lookback: 1 },
    ],
    slAtrMult: 1.4,
    tp1R: 2.0,
    tp2R: 3.2,
  },
  {
    id: 'preset_bb_squeeze',
    name: 'Bollinger Breakout (Squeeze)',
    dir: 'LONG',
    logic: 'AND',
    rules: [
      { left: 'close', op: 'crosses_above', right: 'bbUpper', lookback: 2 },
      { left: 'adx', op: '>', right: 'number', value: 18, lookback: 1 },
    ],
    slAtrMult: 1.2,
    tp1R: 2.0,
    tp2R: 3.5,
  },
];

function containsForbidden(obj) {
  if (!obj || typeof obj !== 'object') return false;
  for (const key of Object.keys(obj)) {
    if (FORBIDDEN_KEYS.has(key.toLowerCase())) return key;
    const val = obj[key];
    if (typeof val === 'string' && /(eval\s*\(|new\s+Function|javascript:|<script|import\s*\(|window\.|document\.)/i.test(val)) {
      return `pola berbahaya pada ${key}`;
    }
    if (typeof val === 'object' && val !== null) {
      const nested = containsForbidden(val);
      if (nested) return nested;
    }
  }
  return false;
}

export function validateCustomStrategy(def) {
  if (!def || typeof def !== 'object') return { ok: false, error: 'Definisi harus berupa objek JSON.' };
  const bad = containsForbidden(def);
  if (bad) return { ok: false, error: `Input ditolak karena mengandung elemen terlarang: ${bad}.` };
  if (!def.name || typeof def.name !== 'string') return { ok: false, error: 'Nama strategi wajib diisi.' };
  if (def.dir !== 'LONG' && def.dir !== 'SHORT') return { ok: false, error: 'Arah harus LONG atau SHORT.' };
  if (def.logic !== 'AND' && def.logic !== 'OR') return { ok: false, error: 'Logika grup harus AND atau OR.' };
  if (!Array.isArray(def.rules) || !def.rules.length) return { ok: false, error: 'Minimal satu aturan diperlukan.' };
  for (let idx = 0; idx < def.rules.length; idx++) {
    const r = def.rules[idx];
    if (!ALLOWED_SOURCES.has(r.left) || r.left === 'number') return { ok: false, error: `Aturan #${idx + 1}: sumber kiri tidak dikenal.` };
    if (!ALLOWED_OPS.has(r.op)) return { ok: false, error: `Aturan #${idx + 1}: operator tidak didukung.` };
    if (!ALLOWED_SOURCES.has(r.right)) return { ok: false, error: `Aturan #${idx + 1}: sumber kanan tidak dikenal.` };
    if (r.right === 'number' && !Number.isFinite(Number(r.value))) return { ok: false, error: `Aturan #${idx + 1}: nilai angka tidak valid.` };
    const lb = Number(r.lookback ?? 1);
    if (!Number.isInteger(lb) || lb < 1 || lb > 20) return { ok: false, error: `Aturan #${idx + 1}: lookback harus 1–20.` };
  }
  const slMult = Number(def.slAtrMult ?? 1.5);
  const tp1R = Number(def.tp1R ?? 2.0);
  if (!Number.isFinite(slMult) || slMult <= 0.2 || slMult > 10) return { ok: false, error: 'slAtrMult harus antara 0.2–10.' };
  if (!Number.isFinite(tp1R) || tp1R < 0.5 || tp1R > 20) return { ok: false, error: 'tp1R harus antara 0.5–20.' };
  return { ok: true };
}

function readSeries(name, i, candles, ind, numVal) {
  if (i < 0 || i >= candles.length) return null;
  switch (name) {
    case 'close': return candles[i].c;
    case 'open': return candles[i].o;
    case 'high': return candles[i].h;
    case 'low': return candles[i].l;
    case 'ema20': return ind.ema20[i];
    case 'ema50': return ind.ema50[i];
    case 'ema200': return ind.ema200[i];
    case 'rsi14': return ind.rsi14[i];
    case 'rsi2': return ind.rsi2[i];
    case 'adx': return ind.adx[i];
    case 'atr14': return ind.atr14[i];
    case 'bbUpper': return ind.bb.upper[i];
    case 'bbMid': return ind.bb.mid[i];
    case 'bbLower': return ind.bb.lower[i];
    case 'macdLine': return ind.macd.line[i];
    case 'macdSignal': return ind.macd.signal[i];
    case 'macdHist': return ind.macd.hist[i];
    case 'supertrend': return ind.supertrend.value[i];
    case 'vwap': return ind.vwap.vwap[i];
    case 'number': return Number(numVal);
    default: return null;
  }
}

function ruleMatchesAt(rule, i, candles, ind) {
  const lb = Math.max(1, Math.min(20, Number(rule.lookback || 1)));
  for (let idx = i - lb + 1; idx <= i; idx++) {
    const lNow = readSeries(rule.left, idx, candles, ind, rule.value);
    const rNow = readSeries(rule.right, idx, candles, ind, rule.value);
    if (!Number.isFinite(lNow) || !Number.isFinite(rNow)) continue;
    if (rule.op === '>' && lNow > rNow) return true;
    if (rule.op === '<' && lNow < rNow) return true;
    if (rule.op === '>=' && lNow >= rNow) return true;
    if (rule.op === '<=' && lNow <= rNow) return true;
    if (rule.op === 'crosses_above' || rule.op === 'crosses_below') {
      const lPrev = readSeries(rule.left, idx - 1, candles, ind, rule.value);
      const rPrev = readSeries(rule.right, idx - 1, candles, ind, rule.value);
      if (!Number.isFinite(lPrev) || !Number.isFinite(rPrev)) continue;
      if (rule.op === 'crosses_above' && lPrev <= rPrev && lNow > rNow) return true;
      if (rule.op === 'crosses_below' && lPrev >= rPrev && lNow < rNow) return true;
    }
  }
  return false;
}

export function evaluateCustomStrategy(def, ctx) {
  const check = validateCustomStrategy(def);
  if (!check.ok) return null;
  const { candles, ind, newsBlackout } = ctx;
  if (!candles || candles.length < 30 || !ind) return null;
  const i = candles.length - 1;
  const results = def.rules.map((r) => ruleMatchesAt(r, i, candles, ind));
  const matched = def.logic === 'AND' ? results.every(Boolean) : results.some(Boolean);
  if (!matched) return null;

  const c = candles[i];
  const atr = ind.atr14[i];
  if (!Number.isFinite(atr) || atr <= 0) return null;
  const isLong = def.dir === 'LONG';
  const entry = c.c;
  const risk = atr * (def.slAtrMult || 1.5);
  const sl = isLong ? entry - risk : entry + risk;
  const tp1 = isLong ? entry + risk * (def.tp1R || 2.0) : entry - risk * (def.tp1R || 2.0);
  const tp2 = isLong ? entry + risk * (def.tp2R || 3.0) : entry - risk * (def.tp2R || 3.0);
  const rr = Math.abs(tp1 - entry) / risk;
  const tfDur = TF_MS[ctx.tf] || 900_000;
  const { total, grade, breakdown } = computeChecklistScore({
    htfBias: 14, trigger: 13, displacement: 11, zoneQuality: 10, location: 8, session: 8, newsFree: !(newsBlackout?.blocked),
  }, ctx.params?.minRR ?? 1.5, rr);

  return {
    id: `CUST_${def.id || 'X'}_${ctx.symbol}_${c.t}_${def.dir}`,
    symbol: ctx.symbol, mode: ctx.mode, strategy: 'CUSTOM', model: def.name,
    dir: def.dir, entryType: 'market', entry, sl, tp: [tp1, tp2], rr,
    score: total, grade, scoreBreakdown: breakdown,
    createdAt: c.t, expiresAt: c.t + tfDur * 24,
    status: 'PENDING', source: ctx.source || 'binance', latency: ctx.latencyMs ?? null,
    reasons: def.rules.map((r) => `${r.left} ${r.op} ${r.right === 'number' ? r.value : r.right} (dalam ${r.lookback || 1} candle)`),
  };
}
