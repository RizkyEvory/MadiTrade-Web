import { BINANCE_INTERVAL_MAP } from '../constants.js';

const REST_HOSTS = ['https://api.binance.com', 'https://data-api.binance.vision'];
const WS_HOSTS = ['wss://stream.binance.com:9443', 'wss://data-stream.binance.vision'];

let restHostIdx = 0;
let wsHostIdx = 0;
let usedWeight1m = 0;
let cooldownUntil = 0;
let lastLatencyMs = null;
let lastError = null;
let exchangeSymbolsCache = null;
let exchangeCacheAt = 0;

export function getBinanceStatus() {
  return {
    source: 'binance',
    restHost: REST_HOSTS[restHostIdx],
    wsHost: WS_HOSTS[wsHostIdx],
    usedWeight1m,
    cooldownUntil,
    latencyMs: lastLatencyMs,
    lastError,
  };
}

/**
 * Parser baris kline REST Binance → {t, o, h, l, c, v, closeTime, closed}.
 */
export function parseBinanceKlineRow(row, nowMs = Date.now()) {
  if (!Array.isArray(row) || row.length < 7) return null;
  const t = Number(row[0]);
  const o = parseFloat(row[1]);
  const h = parseFloat(row[2]);
  const l = parseFloat(row[3]);
  const c = parseFloat(row[4]);
  const v = parseFloat(row[5]);
  const closeTime = Number(row[6]);
  if (![t, o, h, l, c, v, closeTime].every(Number.isFinite)) return null;
  return {
    t, o, h, l, c, v, s: 0, closeTime,
    closed: nowMs >= closeTime,
  };
}

export async function binanceFetchJson(path) {
  if (Date.now() < cooldownUntil) {
    const wait = Math.ceil((cooldownUntil - Date.now()) / 1000);
    throw new Error(`Binance sedang pendinginan batas laju (${wait} dtk lagi).`);
  }
  let attemptErr = null;
  for (let i = 0; i < REST_HOSTS.length; i++) {
    const idx = (restHostIdx + i) % REST_HOSTS.length;
    const url = REST_HOSTS[idx] + path;
    const t0 = performance.now();
    try {
      const res = await fetch(url, { method: 'GET', cache: 'no-store' });
      const w = res.headers.get('X-MBX-USED-WEIGHT-1M');
      if (w) usedWeight1m = parseInt(w, 10) || usedWeight1m;
      if (res.status === 429 || res.status === 418) {
        const retry = parseInt(res.headers.get('Retry-After') || '60', 10);
        cooldownUntil = Date.now() + Math.max(5, retry) * 1000;
        lastError = `HTTP ${res.status}: Batas laju Binance (tunggu ${retry} dtk).`;
        throw new Error(lastError);
      }
      if (!res.ok) {
        throw new Error(`Binance HTTP ${res.status}`);
      }
      const data = await res.json();
      lastLatencyMs = Math.round(performance.now() - t0);
      restHostIdx = idx;
      lastError = null;
      return data;
    } catch (err) {
      attemptErr = err;
      lastError = err.message || 'Gagal menghubungi Binance';
      if (cooldownUntil > Date.now()) throw err;
    }
  }
  throw attemptErr || new Error('Gagal menghubungi Binance dan cadangannya.');
}

export async function fetchBinanceKlines(symbol, tf = 'M15', limit = 500) {
  const interval = BINANCE_INTERVAL_MAP[tf];
  if (!interval) throw new Error(`Interval tidak didukung Binance: ${tf}`);
  const cleanSym = String(symbol).toUpperCase().replace(/[^A-Z0-9]/g, '');
  const capped = Math.min(1000, Math.max(1, limit));
  const raw = await binanceFetchJson(`/api/v3/klines?symbol=${encodeURIComponent(cleanSym)}&interval=${interval}&limit=${capped}`);
  if (!Array.isArray(raw)) throw new Error('Format kline Binance tidak sesuai.');
  const now = Date.now();
  return raw.map((r) => parseBinanceKlineRow(r, now)).filter(Boolean);
}

export async function fetchBinanceExchangeInfo(force = false) {
  if (!force && exchangeSymbolsCache && Date.now() - exchangeCacheAt < 6 * 3600_000) {
    return exchangeSymbolsCache;
  }
  const data = await binanceFetchJson('/api/v3/exchangeInfo');
  const syms = (data && Array.isArray(data.symbols) ? data.symbols : [])
    .filter((s) => s.status === 'TRADING')
    .map((s) => ({
      symbol: s.symbol,
      base: s.baseAsset,
      quote: s.quoteAsset,
      filters: s.filters || [],
    }));
  exchangeSymbolsCache = syms;
  exchangeCacheAt = Date.now();
  return syms;
}

export async function fetchFundingRate(symbol = 'BTCUSDT') {
  try {
    const clean = String(symbol).toUpperCase().replace(/[^A-Z0-9]/g, '');
    const res = await fetch(`https://fapi.binance.com/fapi/v1/premiumIndex?symbol=${encodeURIComponent(clean)}`, { cache: 'no-store' });
    if (!res.ok) return null;
    const d = await res.json();
    return {
      symbol: d.symbol,
      fundingRate: parseFloat(d.lastFundingRate),
      markPrice: parseFloat(d.markPrice),
      nextFundingTime: Number(d.nextFundingTime),
    };
  } catch {
    return null;
  }
}

export async function fetchFearAndGreed() {
  try {
    const res = await fetch('https://api.alternative.me/fng/?limit=1', { cache: 'no-store' });
    if (!res.ok) return null;
    const d = await res.json();
    const item = d && Array.isArray(d.data) && d.data[0];
    if (!item) return null;
    return { value: parseInt(item.value, 10), classification: item.value_classification, timestamp: Number(item.timestamp) * 1000 };
  } catch {
    return null;
  }
}

/**
 * WebSocket gabungan Binance dengan reconnect sebelum 24 jam, fallback host, dan penanganan serverShutdown.
 */
export class BinanceStream {
  constructor({ onKline, onMiniTicker, onStatus }) {
    this.onKline = onKline;
    this.onMiniTicker = onMiniTicker;
    this.onStatus = onStatus;
    this.ws = null;
    this.streams = [];
    this.retryMs = 1500;
    this.reconnectTimer = null;
    this.maxLifeTimer = null;
    this.stopped = false;
    this.connected = false;
  }

  connect(streams) {
    this.stopped = false;
    this.streams = [...new Set(streams.map((s) => String(s).toLowerCase()))].slice(0, 180);
    if (!this.streams.length) return;
    this._open();
  }

  _open() {
    this._cleanupTimers();
    if (this.ws) {
      try { this.ws.onclose = null; this.ws.close(); } catch {}
      this.ws = null;
    }
    const host = WS_HOSTS[wsHostIdx];
    const url = `${host}/stream?streams=${this.streams.join('/')}`;
    try {
      this.ws = new WebSocket(url);
    } catch (err) {
      this._emit('offline', err.message);
      this._scheduleReconnect();
      return;
    }
    this.ws.onopen = () => {
      this.connected = true;
      this.retryMs = 1500;
      this._emit('realtime', host);
      // Sambungkan ulang proaktif sebelum batas 24 jam (di 23 jam)
      this.maxLifeTimer = setTimeout(() => {
        if (!this.stopped) this._open();
      }, 23 * 3600_000);
    };
    this.ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg && msg.e === 'serverShutdown') {
          this._open();
          return;
        }
        const stream = msg.stream || '';
        const data = msg.data || msg;
        if (data && data.e === 'kline' && data.k && this.onKline) {
          const k = data.k;
          this.onKline({
            symbol: k.s,
            interval: k.i,
            candle: {
              t: Number(k.t),
              o: parseFloat(k.o),
              h: parseFloat(k.h),
              l: parseFloat(k.l),
              c: parseFloat(k.c),
              v: parseFloat(k.v),
              s: 0,
              closeTime: Number(k.T),
              closed: Boolean(k.x),
            },
            eventTime: Number(data.E) || Date.now(),
          });
        } else if (stream === '!miniTicker@arr' && Array.isArray(data) && this.onMiniTicker) {
          this.onMiniTicker(data.map((t) => ({
            symbol: t.s,
            close: parseFloat(t.c),
            open: parseFloat(t.o),
            high: parseFloat(t.h),
            low: parseFloat(t.l),
            volume: parseFloat(t.q),
            changePct: parseFloat(t.o) > 0 ? ((parseFloat(t.c) - parseFloat(t.o)) / parseFloat(t.o)) * 100 : 0,
          })));
        }
      } catch {
        // Abaikan pesan rusak
      }
    };
    this.ws.onerror = () => {
      lastError = `WebSocket gagal pada ${host}`;
      this._emit('offline', lastError);
    };
    this.ws.onclose = () => {
      this.connected = false;
      if (this.stopped) return;
      wsHostIdx = (wsHostIdx + 1) % WS_HOSTS.length;
      this._emit('offline', 'Koneksi WebSocket terputus, menyambung ulang…');
      this._scheduleReconnect();
    };
  }

  _scheduleReconnect() {
    this._cleanupTimers();
    this.reconnectTimer = setTimeout(() => {
      if (!this.stopped) this._open();
    }, this.retryMs);
    this.retryMs = Math.min(30_000, Math.round(this.retryMs * 1.8));
  }

  _cleanupTimers() {
    if (this.reconnectTimer) { clearTimeout(this.reconnectTimer); this.reconnectTimer = null; }
    if (this.maxLifeTimer) { clearTimeout(this.maxLifeTimer); this.maxLifeTimer = null; }
  }

  _emit(state, detail) {
    if (this.onStatus) this.onStatus({ state, detail, host: WS_HOSTS[wsHostIdx], ts: Date.now() });
  }

  stop() {
    this.stopped = true;
    this.connected = false;
    this._cleanupTimers();
    if (this.ws) {
      try { this.ws.onclose = null; this.ws.close(); } catch {}
      this.ws = null;
    }
  }
}
