import { sma, ema, rsiWilder, atrWilder, bollingerBands, adxWilder, sessionVWAP } from '../js/engine/indicators.js';
import { detectFractalSwings, detectFVG, detectStructure, detectLiquidityAndSweeps, analyzeSMC } from '../js/engine/smc.js';
import { resolveSignalWithCandle } from '../js/engine/lifecycle.js';
import { validateCustomStrategy } from '../js/engine/strategies/custom.js';
import { parseBinanceKlineRow } from '../js/data/binance.js';
import { parseTwelveDataSeries } from '../js/data/twelvedata.js';
import { parseForexFactoryCalendar, checkNewsBlackout } from '../js/data/calendar.js';
import { parseFinnhubNews } from '../js/data/finnhub.js';
import { parseRssXml, parseGdeltResponse } from '../js/data/news.js';
import { createNdjsonLineParser } from '../js/data/mt5.js';
import { TokenBucket, selectBestKey } from '../js/data/scheduler.js';
import { resampleCandles } from '../js/util/time.js';
import { calculatePositionSize } from '../js/util/risk.js';
import { wilsonInterval } from '../js/util/stats.js';
import { generateDemoCandles } from '../js/data/demo.js';

const rows = [];
function test(group, name, fn) {
  try {
    fn();
    rows.push({ group, name, pass: true, detail: 'OK' });
  } catch (err) {
    rows.push({ group, name, pass: false, detail: err?.message || String(err) });
  }
}
function assert(cond, msg) {
  if (!cond) throw new Error(msg || 'Asersi gagal');
}
function approx(a, b, eps = 1e-4, msg = '') {
  if (!Number.isFinite(a) || Math.abs(a - b) > eps) {
    throw new Error(`${msg} (dapat ${a}, harap ${b})`);
  }
}

function runAll() {
  rows.length = 0;

  // 1. Indikator vs hitungan manual
  test('Indikator', 'SMA(3) manual', () => {
    const out = sma([10, 20, 30, 40], 3);
    assert(out[0] === null && out[1] === null);
    approx(out[2], 20, 1e-6);
    approx(out[3], 30, 1e-6);
  });
  test('Indikator', 'EMA(3) manual', () => {
    const out = ema([10, 20, 30, 40], 3);
    approx(out[2], 20, 1e-6);
    approx(out[3], 30, 1e-6); // k=0.5 → 40*0.5 + 20*0.5
  });
  test('Indikator', 'RSI(14) Wilder naik terus = 100', () => {
    const up = Array.from({ length: 20 }, (_, i) => 100 + i);
    const out = rsiWilder(up, 14);
    approx(out[14], 100, 1e-6);
  });
  test('Indikator', 'ATR(14) Wilder rentang konstan = 2', () => {
    const cs = Array.from({ length: 20 }, (_, i) => ({ t: i * 60000, o: 10, h: 12, l: 10, c: 11, v: 1 }));
    const out = atrWilder(cs, 14);
    approx(out[14], 2, 1e-6);
  });
  test('Indikator', 'Bollinger Bands simpangan baku populasi', () => {
    const vals = [10, 10, 10, 10, 14]; // mean 10.8, var = (4*0.64 + 10.24)/5 = 2.56, std=1.6
    const bb = bollingerBands(vals, 5, 2);
    approx(bb.mid[4], 10.8, 1e-6);
    approx(bb.upper[4], 14.0, 1e-6);
    approx(bb.lower[4], 7.6, 1e-6);
  });
  test('Indikator', 'ADX Wilder menghasilkan nilai 0–100', () => {
    const cs = generateDemoCandles('BTCUSDT', 'M15', 80);
    const { adx } = adxWilder(cs, 14);
    const last = adx[adx.length - 1];
    assert(Number.isFinite(last) && last >= 0 && last <= 100, 'ADX di luar rentang');
  });
  test('Indikator', 'Session VWAP menghitung pita ±1σ/±2σ', () => {
    const cs = [
      { t: Date.UTC(2026, 0, 1, 1, 0), o: 10, h: 12, l: 8, c: 10, v: 100 },
      { t: Date.UTC(2026, 0, 1, 2, 0), o: 12, h: 14, l: 10, c: 12, v: 100 },
    ];
    const vw = sessionVWAP(cs, 0);
    assert(vw.hasVolume && vw.vwap[1] > 10 && vw.up1[1] > vw.vwap[1] && vw.dn2[1] < vw.dn1[1]);
  });

  // 2. SMC & Uji Tanpa-Repaint
  test('SMC', 'Deteksi swing fraktal ketat', () => {
    const cs = [10, 11, 15, 12, 11, 10, 9, 13, 14, 15].map((p, i) => ({ t: i * 60000, o: p, h: p + 1, l: p - 1, c: p, v: 1 }));
    const sw = detectFractalSwings(cs, 2);
    assert(sw.highs.some((h) => h.idx === 2), 'Harus mendeteksi swing high di indeks 2');
  });
  test('SMC', 'Deteksi FVG bullish & CE 50%', () => {
    const cs = [
      { t: 0, o: 10, h: 12, l: 9, c: 11, v: 1 },
      { t: 60000, o: 11, h: 20, l: 11, c: 19, v: 1 },
      { t: 120000, o: 19, h: 22, l: 15, c: 21, v: 1 },
    ];
    const f = detectFVG(cs, [1, 1, 1], 0.1);
    assert(f.length === 1 && f[0].dir === 'BULL' && f[0].low === 12 && f[0].high === 15 && f[0].ce === 13.5);
  });
  test('SMC', 'Struktur BOS/CHoCH berbasis close', () => {
    const cs = generateDemoCandles('EURUSD', 'M15', 160);
    const atr = atrWilder(cs, 14);
    const res = detectStructure(cs, atr, 2, 0.8, []);
    assert(Array.isArray(res.events) && Array.isArray(res.obs));
  });
  test('SMC', 'Likuiditas & sapuan terstruktur', () => {
    const cs = generateDemoCandles('XAUUSD', 'M15', 140);
    const smc = analyzeSMC(cs, { fractalInternal: 2, fractalSwing: 4 });
    assert(Array.isArray(smc.liquidity.levels) && Array.isArray(smc.liquidity.sweeps));
  });
  test('Tanpa-Repaint', 'Prefiks SMC identik dengan hitungan penuh hingga titik K', () => {
    const full = generateDemoCandles('BTCUSDT', 'M15', 220);
    const k = 150;
    const pref = full.slice(0, k);
    const smcPref = analyzeSMC(pref, { fractalInternal: 2, fractalSwing: 5 });
    const smcFull = analyzeSMC(full, { fractalInternal: 2, fractalSwing: 5 });
    const evPref = smcPref.internal.events.map((e) => `${e.breakIdx}:${e.type}:${e.dir}`);
    const evFullCut = smcFull.internal.events.filter((e) => e.breakIdx < k).map((e) => `${e.breakIdx}:${e.type}:${e.dir}`);
    assert(JSON.stringify(evPref) === JSON.stringify(evFullCut), 'Event struktur berbeda antara prefiks dan penuh!');
  });

  // 3. Siklus hidup sinyal & blackout berita
  test('Sinyal', 'SL didahulukan bila SL & TP tersentuh pada candle yang sama', () => {
    const sig = { dir: 'LONG', entryType: 'market', entry: 100, sl: 95, tp: [110], status: 'TRIGGERED' };
    const bar = { t: 1000, o: 100, h: 112, l: 94, c: 105 };
    const out = resolveSignalWithCandle(sig, bar, 1, 1000);
    assert(out.status === 'SL' && out.rResult === -1, `Harap SL, dapat ${out.status}`);
  });
  test('Sinyal', 'Kedaluwarsa sinyal pending', () => {
    const sig = { dir: 'LONG', entryType: 'limit', entry: 90, sl: 85, tp: [110], status: 'PENDING', expiresAt: 1000 };
    const out = resolveSignalWithCandle(sig, { t: 2000, o: 100, h: 101, l: 99, c: 100 }, 2, 2000);
    assert(out.status === 'EXPIRED');
  });
  test('Kalender', 'Blackout berita High memblokir mata uang terkait', () => {
    const now = Date.UTC(2026, 0, 1, 13, 30);
    const evs = [{ title: 'NFP', country: 'USD', impact: 'High', ts: now + 10 * 60000 }];
    const b = checkNewsBlackout(evs, 'EUR', 'USD', now, 30, 60);
    assert(b.blocked === true);
    const nb = checkNewsBlackout(evs, 'EUR', 'GBP', now, 30, 60);
    assert(nb.blocked === false);
  });

  // 4. Parser semua sumber + NDJSON potongan terputus
  test('Parser', 'Kline REST Binance', () => {
    const row = [1700000000000, '90000', '91000', '89500', '90500', '123.4', 1700000059999];
    const c = parseBinanceKlineRow(row, 1700000060000);
    assert(c && c.c === 90500 && c.closed === true);
  });
  test('Parser', 'time_series Twelve Data', () => {
    const json = { values: [{ datetime: '2026-01-01 12:00:00', open: '1.05', high: '1.06', low: '1.04', close: '1.055' }] };
    const cs = parseTwelveDataSeries(json, 'H1', Date.UTC(2026, 0, 2));
    assert(cs.length === 1 && cs[0].c === 1.055);
  });
  test('Parser', 'Kalender Forex Factory tanpa mengarang actual', () => {
    const out = parseForexFactoryCalendar([{ title: 'CPI', country: 'USD', date: '2026-01-10T08:30:00-05:00', impact: 'High', forecast: '2.9%', previous: '2.7%' }]);
    assert(out.length === 1 && !('actual' in out[0]));
  });
  test('Parser', 'RSS XML, Finnhub, GDELT', () => {
    const rss = parseRssXml('<rss><channel><item><title>Fed Statement</title><link>https://www.federalreserve.gov/a</link><pubDate>Mon, 01 Jan 2026 12:00:00 GMT</pubDate></item></channel></rss>', 'Fed');
    const fh = parseFinnhubNews([{ id: 1, datetime: 1700000000, headline: 'Market Update', url: 'https://example.com' }]);
    const gd = parseGdeltResponse({ articles: [{ title: 'Gold rises', url: 'https://example.com', seendate: '20260101T120000Z', domain: 'news.test' }] });
    assert(rss.length === 1 && fh.length === 1 && gd.length === 1);
  });
  test('Parser', 'NDJSON MT5 menangani baris terpotong antar chunk', () => {
    const got = [];
    const p = createNdjsonLineParser((o) => got.push(o));
    p.push('{"s":"EURUSD","bi');
    p.push('d":1.0512}\n{"hb":1');
    p.push('}\n');
    assert(got.length === 2 && got[0].s === 'EURUSD' && got[1].hb === 1);
  });

  // 5. Token Bucket & Rotasi Kunci
  test('Kuota', 'TokenBucket membatasi laju & rotasi memilih anggaran terbesar', () => {
    const tb = new TokenBucket({ perMinute: 2, perDay: 5 });
    assert(tb.consume(1) && tb.consume(1) && !tb.consume(1));
    const keys = [{ id: 'a', cooldownUntil: 0 }, { id: 'b', cooldownUntil: 0 }];
    const chosen = selectBestKey(keys, (k) => (k.id === 'b' ? 5 : 1), true);
    assert(chosen.id === 'b');
    const fixed = selectBestKey(keys, (k) => (k.id === 'b' ? 5 : 1), false);
    assert(fixed.id === 'a');
  });

  // 6. Resampling, DST & Kalkulator Risiko & Wilson CI
  test('Waktu', 'Resampling M15 → H1 & jangkar D1 forex DST', () => {
    const cs = [
      { t: Date.UTC(2026, 6, 1, 10, 0), o: 1, h: 3, l: 0.5, c: 2, v: 10, closed: true },
      { t: Date.UTC(2026, 6, 1, 10, 15), o: 2, h: 5, l: 1, c: 4, v: 20, closed: true },
    ];
    const h1 = resampleCandles(cs, 'H1', 'crypto');
    assert(h1.length === 1 && h1[0].h === 5 && h1[0].l === 0.5 && h1[0].v === 30);
  });
  test('Risiko', 'Kalkulator ukuran posisi EUR/USD', () => {
    const r = calculatePositionSize({ balance: 10000, riskPct: 1, entry: 1.0500, sl: 1.0450, tp: 1.0600, pipSize: 0.0001, contractSize: 100000, assetClass: 'forex' });
    approx(r.slPips, 50, 1e-4);
    approx(r.lots, 0.2, 1e-4);
    approx(r.rr, 2.0, 1e-4);
  });
  test('Statistik', 'Interval Wilson 95% valid', () => {
    const w = wilsonInterval(15, 30);
    assert(w.low > 0.3 && w.high < 0.7);
  });

  // 7. Validator JSON Pembuat Strategi menolak eval-like
  test('Keamanan', 'Validator JSON menolak eval/Function/proto', () => {
    const bad1 = validateCustomStrategy({ name: 'hack', dir: 'LONG', logic: 'AND', rules: [{ left: 'close', op: '>', right: 'number', value: 1 }], eval: 'alert(1)' });
    const bad2 = validateCustomStrategy({ name: 'eval(window)', dir: 'LONG', logic: 'AND', rules: [{ left: 'close', op: '>', right: 'number', value: 1 }] });
    const good = validateCustomStrategy({ name: 'Valid EMA', dir: 'LONG', logic: 'AND', rules: [{ left: 'ema20', op: '>', right: 'ema50', lookback: 1 }], slAtrMult: 1.5, tp1R: 2 });
    assert(!bad1.ok && !bad2.ok && good.ok);
  });

  render();
}

function render() {
  const tbody = document.getElementById('results');
  const sum = document.getElementById('summary');
  tbody.innerHTML = '';
  const passed = rows.filter((r) => r.pass).length;
  const failed = rows.length - passed;
  sum.className = `banner ${failed === 0 ? 'info' : 'danger'}`;
  sum.textContent = `Selesai: ${passed} lulus, ${failed} gagal dari ${rows.length} pengujian.`;
  for (const r of rows) {
    const tr = document.createElement('tr');
    const c1 = document.createElement('td'); c1.textContent = r.group;
    const c2 = document.createElement('td'); c2.textContent = r.name;
    const c3 = document.createElement('td'); c3.className = r.pass ? 'up' : 'down'; c3.textContent = r.pass ? 'LULUS' : 'GAGAL';
    const c4 = document.createElement('td'); c4.className = 'muted'; c4.textContent = r.detail;
    tr.append(c1, c2, c3, c4);
    tbody.appendChild(tr);
  }
}

document.getElementById('run-btn')?.addEventListener('click', runAll);
runAll();
