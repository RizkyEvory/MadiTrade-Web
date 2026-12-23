/**
 * Klien baca-saja untuk jembatan Python lokal `maditrade_mt5_bridge.py`.
 * Tidak ada endpoint untuk membuka/mengubah/menutup order.
 */

export function detectAddressSpace(baseUrl) {
  try {
    const u = new URL(baseUrl);
    const h = u.hostname.toLowerCase();
    if (h === '127.0.0.1' || h === 'localhost' || h === '::1') return 'loopback';
    return 'local';
  } catch {
    return 'loopback';
  }
}

export function buildMt5FetchOptions(baseUrl, token, signal) {
  const opts = {
    method: 'GET',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    cache: 'no-store',
  };
  if (signal) opts.signal = signal;
  // Chrome 142+ local network access hint (diabaikan aman oleh browser lain)
  try {
    opts.targetAddressSpace = detectAddressSpace(baseUrl);
  } catch {
    // ignore
  }
  return opts;
}

/**
 * Parser NDJSON inkremental untuk stream tick MT5 — aman terhadap baris terpotong antar potongan data.
 */
export function createNdjsonLineParser(onObject) {
  let buffer = '';
  return {
    push(chunkText) {
      buffer += chunkText;
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const raw of lines) {
        const line = raw.trim();
        if (!line) continue;
        try {
          const obj = JSON.parse(line);
          onObject(obj);
        } catch {
          // Lewati baris rusak tanpa menjatuhkan stream
        }
      }
    },
    flush() {
      const line = buffer.trim();
      buffer = '';
      if (!line) return;
      try {
        onObject(JSON.parse(line));
      } catch {
        // ignore
      }
    },
    pending() {
      return buffer;
    },
  };
}

export function explainMt5Error(err, status = 0, baseUrl = '') {
  if (status === 401) return 'Token jembatan MT5 salah (401). Periksa token di Pengaturan.';
  if (status === 403) return 'Origin situs ini tidak diizinkan oleh jembatan MT5 (403). Tambahkan domain ke daftar origin jembatan.';
  if (status === 400) return `Parameter MT5 tidak valid (400): ${err?.message || 'periksa nama simbol/timeframe'}.`;
  const isHttps = window.location.protocol === 'https:';
  const isHttpBridge = /^http:\/\//i.test(baseUrl);
  const isSafari = /^((?!chrome|android).)*safari/i.test(navigator.userAgent);
  if (isSafari && isHttps && isHttpBridge) {
    return 'Safari memblokir akses dari HTTPS ke HTTP lokal. Gunakan Chrome/Edge atau jalankan jembatan dengan HTTPS lokal.';
  }
  const msg = String(err?.message || err || '');
  if (/Failed to fetch|NetworkError|TypeError/i.test(msg)) {
    return 'Gagal terhubung ke jembatan MT5. Pastikan maditrade_mt5_bridge.py berjalan, dan izinkan prompt "Akses jaringan lokal" di browser (Chrome 142+).';
  }
  return msg || 'Galat koneksi MT5.';
}

export class Mt5Client {
  constructor() {
    this.baseUrl = 'http://127.0.0.1:8765';
    this.token = '';
    this.connected = false;
    this.health = null;
    this.account = null;
    this.positions = [];
    this.symbols = [];
    this.lastLatencyMs = null;
    this.lastError = null;
    this.streamAbort = null;
    this.reconnectTimer = null;
    this.retryMs = 1500;
    this.lastHeartbeatAt = 0;
  }

  configure(baseUrl, token) {
    this.baseUrl = String(baseUrl || 'http://127.0.0.1:8765').trim().replace(/\/+$/, '');
    this.token = String(token || '').trim();
  }

  async _getJson(path) {
    const url = this.baseUrl + path;
    const t0 = performance.now();
    let res;
    try {
      res = await fetch(url, buildMt5FetchOptions(this.baseUrl, this.token));
    } catch (err) {
      const msg = explainMt5Error(err, 0, this.baseUrl);
      this.lastError = msg;
      throw new Error(msg);
    }
    this.lastLatencyMs = Math.round(performance.now() - t0);
    if (!res.ok) {
      let detail = '';
      try {
        const j = await res.json();
        detail = j.error || j.message || '';
      } catch {}
      const msg = explainMt5Error(new Error(detail), res.status, this.baseUrl);
      this.lastError = msg;
      throw new Error(msg);
    }
    this.lastError = null;
    return res.json();
  }

  async connect() {
    const h = await this._getJson('/v1/health');
    if (!h || !h.ok) throw new Error('Jembatan MT5 merespons namun belum siap.');
    if (h.readOnly === false) throw new Error('Peringatan keamanan: jembatan melaporkan mode bukan readOnly.');
    this.health = h;
    this.connected = Boolean(h.connected);
    this.lastHeartbeatAt = Date.now();
    const warnings = [];
    if (h.utcOffsetSource && h.utcOffsetSource !== 'auto') {
      warnings.push(`Sumber offset UTC MT5 bukan "auto" (${h.utcOffsetSource}).`);
    }
    if (Number.isFinite(h.serverTimeNowUtcMs)) {
      const skewSec = Math.abs(h.serverTimeNowUtcMs - Date.now()) / 1000;
      if (skewSec > 300) {
        warnings.push(`Selisih jam server MT5 dan perangkat sekitar ${Math.round(skewSec)} dtk.`);
      }
    }
    return { health: h, warnings };
  }

  async getSymbols(filter = '', limit = 500) {
    const q = new URLSearchParams({ filter, limit: String(limit) });
    const data = await this._getJson(`/v1/symbols?${q}`);
    this.symbols = Array.isArray(data.symbols) ? data.symbols : [];
    return this.symbols;
  }

  async getCandles(symbol, tf = 'M15', count = 1000) {
    const mapTf = { M1: 'M1', M3: 'M3', M5: 'M5', M15: 'M15', M30: 'M30', H1: 'H1', H4: 'H4', D1: 'D1', W1: 'W1' };
    const bridgeTf = mapTf[tf] || tf;
    const capped = Math.min(20000, Math.max(10, count));
    const q = new URLSearchParams({ symbol, tf: bridgeTf, count: String(capped) });
    const data = await this._getJson(`/v1/candles?${q}`);
    // Semua `t` sudah UTC ms — jangan ditambah offset lagi
    const rows = Array.isArray(data.candles) ? data.candles : [];
    return rows.map((c) => ({
      t: Number(c.t),
      o: Number(c.o),
      h: Number(c.h),
      l: Number(c.l),
      c: Number(c.c),
      v: Number(c.v || 0),
      s: Number(c.s || 0),
      closed: Boolean(c.closed),
    })).filter((c) => Number.isFinite(c.t) && Number.isFinite(c.c));
  }

  async getTick(symbol) {
    return this._getJson(`/v1/tick?symbol=${encodeURIComponent(symbol)}`);
  }

  async getAccount() {
    const data = await this._getJson('/v1/account');
    this.account = data;
    return data;
  }

  async getPositions() {
    const data = await this._getJson('/v1/positions');
    this.positions = Array.isArray(data.positions) ? data.positions : [];
    return this.positions;
  }

  startStream(symbols, { onTick, onHeartbeat, onStatus, intervalMs = 250 }) {
    this.stopStream();
    if (!symbols || !symbols.length) return;
    const controller = new AbortController();
    this.streamAbort = controller;
    const q = new URLSearchParams({ symbols: symbols.join(','), interval: String(intervalMs) });
    const url = `${this.baseUrl}/v1/stream?${q}`;

    const run = async () => {
      try {
        const res = await fetch(url, buildMt5FetchOptions(this.baseUrl, this.token, controller.signal));
        if (!res.ok || !res.body) {
          throw new Error(explainMt5Error(null, res.status, this.baseUrl));
        }
        this.retryMs = 1500;
        if (onStatus) onStatus({ state: 'stream', detail: 'NDJSON stream aktif', ts: Date.now() });
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        const parser = createNdjsonLineParser((obj) => {
          if (obj && obj.hb !== undefined) {
            this.lastHeartbeatAt = Date.now();
            if (onHeartbeat) onHeartbeat(obj);
          } else if (obj && obj.s && Number.isFinite(Number(obj.bid))) {
            this.lastHeartbeatAt = Date.now();
            if (onTick) onTick({
              s: obj.s,
              t: Number(obj.t) || Date.now(),
              bid: Number(obj.bid),
              ask: Number(obj.ask || obj.bid),
              last: Number(obj.last || obj.bid),
            });
          }
        });
        while (!controller.signal.aborted) {
          const { done, value } = await reader.read();
          if (done) break;
          parser.push(decoder.decode(value, { stream: true }));
        }
        parser.flush();
      } catch (err) {
        if (controller.signal.aborted) return;
        this.lastError = explainMt5Error(err, 0, this.baseUrl);
        if (onStatus) onStatus({ state: 'offline', detail: this.lastError, ts: Date.now() });
        this.reconnectTimer = setTimeout(() => {
          if (!controller.signal.aborted) run();
        }, this.retryMs);
        this.retryMs = Math.min(20_000, Math.round(this.retryMs * 1.7));
      }
    };
    run();
  }

  stopStream() {
    if (this.reconnectTimer) { clearTimeout(this.reconnectTimer); this.reconnectTimer = null; }
    if (this.streamAbort) {
      this.streamAbort.abort();
      this.streamAbort = null;
    }
  }

  disconnect() {
    this.stopStream();
    this.connected = false;
    this.health = null;
    this.account = null;
    this.positions = [];
  }
}
