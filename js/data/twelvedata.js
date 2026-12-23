import { TWELVEDATA_INTERVAL_MAP, TF_MS } from '../constants.js';
import { getActiveKey, markKeyStatus } from './keys.js';
import { getBucket, pickKeyBudget } from './scheduler.js';

const TD_LIMITS = { perMinute: 8, perDay: 800 };
let lastLatencyMs = null;
let lastError = null;

export function getTwelveDataStatus() {
  return { source: 'twelvedata', latencyMs: lastLatencyMs, lastError, limits: TD_LIMITS };
}

/**
 * Parser respons time_series Twelve Data → array candle UTC asc.
 */
export function parseTwelveDataSeries(json, tf = 'M15', nowMs = Date.now()) {
  if (!json || typeof json !== 'object') throw new Error('Respons Twelve Data tidak valid.');
  if (json.status === 'error') {
    const err = new Error(json.message || 'Galat Twelve Data');
    err.code = json.code;
    throw err;
  }
  const values = Array.isArray(json.values) ? json.values : [];
  const dur = TF_MS[tf] || 60_000;
  return values.map((r) => {
    const dtStr = String(r.datetime || '').replace(' ', 'T');
    const iso = /Z|[+-]\d{2}:?\d{2}$/.test(dtStr) ? dtStr : dtStr + 'Z';
    const t = Date.parse(iso);
    const o = parseFloat(r.open);
    const h = parseFloat(r.high);
    const l = parseFloat(r.low);
    const c = parseFloat(r.close);
    const v = r.volume !== undefined ? parseFloat(r.volume) || 0 : 0;
    if (![t, o, h, l, c].every(Number.isFinite)) return null;
    return { t, o, h, l, c, v, s: 0, closed: nowMs >= t + dur };
  }).filter(Boolean).sort((a, b) => a.t - b.t);
}

export async function fetchTwelveDataCandles(symbol, tf = 'M15', outputsize = 300) {
  const interval = TWELVEDATA_INTERVAL_MAP[tf];
  if (!interval) throw new Error(`Interval ${tf} tidak didukung paket dasar Twelve Data.`);
  const keyRec = getActiveKey('twelvedata', (k) => pickKeyBudget(k, TD_LIMITS));
  if (!keyRec) {
    lastError = 'Tidak ada kunci API Twelve Data aktif (tambahkan di Pengaturan → Kunci).';
    throw new Error(lastError);
  }
  const bucket = getBucket(keyRec.id, TD_LIMITS);
  if (!bucket.canConsume(1)) {
    lastError = 'Anggaran kuota Twelve Data habis sementara (8/mnt, 800/hr).';
    throw new Error(lastError);
  }
  const q = new URLSearchParams({
    symbol,
    interval,
    outputsize: String(Math.min(500, outputsize)),
    timezone: 'UTC',
    order: 'ASC',
  });
  const url = `https://api.twelvedata.com/time_series?${q}`;
  const t0 = performance.now();
  bucket.consume(1);
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: { Authorization: `apikey ${keyRec.value}` },
      cache: 'no-store',
    });
    lastLatencyMs = Math.round(performance.now() - t0);
    const json = await res.json();
    if (res.status === 429 || json.code === 429) {
      markKeyStatus(keyRec.id, { ok: false, error: 'Kuota 429', cooldownMs: 65_000 });
      lastError = 'Twelve Data 429: batas kuota tercapai.';
      throw new Error(lastError);
    }
    if (res.status === 400 || res.status === 403 || json.code === 400 || json.code === 403) {
      const msg = json.message || 'Simbol atau paket tidak didukung.';
      markKeyStatus(keyRec.id, { ok: false, error: msg });
      lastError = `Twelve Data ${res.status || json.code}: ${msg}`;
      throw new Error(lastError);
    }
    const candles = parseTwelveDataSeries(json, tf);
    markKeyStatus(keyRec.id, { ok: true });
    lastError = null;
    return candles;
  } catch (err) {
    lastError = err.message;
    throw err;
  }
}

export async function testTwelveDataKey(apiKey) {
  const res = await fetch('https://api.twelvedata.com/time_series?symbol=EUR/USD&interval=1day&outputsize=1&timezone=UTC', {
    headers: { Authorization: `apikey ${apiKey}` },
    cache: 'no-store',
  });
  const json = await res.json();
  if (json.status === 'error' || !res.ok) throw new Error(json.message || `HTTP ${res.status}`);
  return { ok: true, symbol: json.meta?.symbol || 'EUR/USD' };
}
