import { APP_NAME, BINANCE_INTERVAL_MAP, TF_MS } from './constants.js';
import { el, clear } from './util/dom.js';
import { t, setLang } from './i18n.js';
import { getRoute, navigate, onRouteChange } from './router.js';
import { state, getInstrument, currentCandles } from './state.js';
import { icon } from './ui/icons.js';
import { toast, openCommandPalette, showDisclaimerModal, closeModal } from './ui/components.js';
import { renderTerminalView, destroyTerminalCharts, pushLiveDataToCharts } from './ui/view-terminal.js';
import {
  renderStrategiesView, renderBacktestView, renderNewsView,
  renderJournalView, renderSettingsView, renderAboutView, cleanupSecondaryViews,
} from './ui/view-pages.js';
import {
  loadSetting, saveSetting, saveCandles, loadCandles, loadDrawings,
  dbGetAll, dbPut, dbDelete,
} from './store/db.js';
import { initVaultStatus, getVaultConfig, saveVaultConfig, getProviderKeyRecords } from './data/keys.js';
import { fetchBinanceKlines, BinanceStream, fetchFearAndGreed, fetchFundingRate, getBinanceStatus } from './data/binance.js';
import { fetchTwelveDataCandles } from './data/twelvedata.js';
import { Mt5Client } from './data/mt5.js';
import { fetchEconomicCalendar, checkNewsBlackout } from './data/calendar.js';
import { aggregateAllNews } from './data/news.js';
import { fetchFredMacro } from './data/fred.js';
import { generateDemoCandles } from './data/demo.js';
import { resolveSignalWithCandle } from './engine/lifecycle.js';
import { notifyUser } from './util/notify.js';
import { resampleCandles } from './util/time.js';

const mt5 = new Mt5Client();
const binanceStream = new BinanceStream({
  onKline: handleBinanceKline,
  onMiniTicker: handleMiniTicker,
  onStatus: (st) => {
    state.sourceStatus.binance = {
      mode: st.state === 'realtime' ? 'realtime' : 'offline',
      label: st.state === 'realtime' ? `Binance · Realtime (WS)` : `Binance · Offline`,
      latencyMs: getBinanceStatus().latencyMs,
      error: st.detail,
    };
    if (getInstrument().defaultSource === 'binance' && !state.demoMode) {
      state.activeFeedInfo = {
        source: 'binance',
        mode: st.state === 'realtime' ? 'realtime' : 'offline',
        updatedAt: Date.now(),
        latencyMs: getBinanceStatus().latencyMs,
      };
    }
  },
});

let worker = null;
let workerSeq = 0;
const workerCallbacks = new Map();
let lastRenderAt = 0;
let renderTimer = null;
let lastNotifiedSigIds = new Set();

function initWorker() {
  try {
    worker = new Worker(new URL('./engine/worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = (ev) => {
      const { id, type, result, value, error } = ev.data || {};
      if (type === 'progress') {
        state.optimizeProgress = value || 0;
        if (state.route === 'backtest') renderApp();
        return;
      }
      if (type === 'error') {
        toast(`Galat mesin analisa: ${error}`, 'err');
        state.optimizeRunning = false;
        return;
      }
      const cb = workerCallbacks.get(id);
      if (cb) {
        workerCallbacks.delete(id);
        cb(result);
      }
    };
  } catch (err) {
    console.warn('Web Worker module gagal dimulai:', err);
    toast('Web Worker tidak tersedia di browser ini.', 'warn');
  }
}

function callWorker(type, payload) {
  return new Promise((resolve) => {
    if (!worker) { resolve(null); return; }
    const id = ++workerSeq;
    workerCallbacks.set(id, resolve);
    worker.postMessage({ id, type, payload });
  });
}

function applyThemeAttrs() {
  document.documentElement.setAttribute('data-theme', state.theme);
  document.documentElement.setAttribute('data-cvd', state.cvd ? 'true' : 'false');
}

function scheduleChartPush() {
  if (state.route !== 'terminal') return;
  const now = performance.now();
  if (now - lastRenderAt >= 120) {
    lastRenderAt = now;
    pushLiveDataToCharts();
  } else if (!renderTimer) {
    renderTimer = setTimeout(() => {
      renderTimer = null;
      lastRenderAt = performance.now();
      pushLiveDataToCharts();
    }, 140);
  }
}

function handleMiniTicker(list) {
  for (const tk of list) {
    state.tickers[tk.symbol] = { price: tk.close, changePct: tk.changePct, volume: tk.volume };
  }
}

function handleBinanceKline({ symbol, interval, candle, eventTime }) {
  const tf = Object.keys(BINANCE_INTERVAL_MAP).find((k) => BINANCE_INTERVAL_MAP[k] === interval);
  if (!tf) return;
  const key = `${symbol}|${tf}`;
  const arr = state.candlesByKey[key] || [];
  if (arr.length && arr[arr.length - 1].t === candle.t) {
    arr[arr.length - 1] = candle;
  } else if (!arr.length || candle.t > arr[arr.length - 1].t) {
    arr.push(candle);
    if (arr.length > 1500) arr.shift();
  }
  state.candlesByKey[key] = arr;
  state.tickers[symbol] = { ...(state.tickers[symbol] || {}), price: candle.c };

  if (symbol === state.symbol && tf === state.tf && !state.demoMode) {
    state.activeFeedInfo = {
      source: 'binance',
      mode: 'realtime',
      updatedAt: Date.now(),
      latencyMs: Math.max(1, Date.now() - (eventTime || Date.now())),
    };
    scheduleChartPush();
    if (candle.closed) {
      saveCandles(symbol, 'binance', tf, arr).catch(() => {});
      updateSignalLifecycle(symbol, candle);
      runAnalysis();
    }
  }
}

function updateSignalLifecycle(symbol, closedCandle) {
  let changed = false;
  state.signalHistory = state.signalHistory.map((sig) => {
    if (sig.symbol !== symbol) return sig;
    const next = resolveSignalWithCandle(sig, closedCandle, 0, closedCandle.t);
    if (next.status !== sig.status) {
      changed = true;
      dbPut('signals', next).catch(() => {});
    }
    return next;
  });
  if (changed && state.route === 'terminal') renderApp();
}

async function runAnalysis() {
  const ins = getInstrument();
  const candles = currentCandles(state.symbol, state.tf);
  if (candles.length < 25) return;
  const htfCandles = state.tf === 'M1' || state.tf === 'M5' || state.tf === 'M15'
    ? resampleCandles(candles, state.tf === 'M15' ? 'H1' : 'M15', ins.assetClass)
    : null;
  const blackout = checkNewsBlackout(state.calendarEvents, ins.base, ins.quote, Date.now());
  const res = await callWorker('analyze', {
    candles,
    htfCandles,
    symbol: state.symbol,
    tf: state.tf,
    mode: state.mode,
    assetClass: ins.assetClass,
    source: state.activeFeedInfo.source,
    spread: candles[candles.length - 1]?.s || 0,
    latencyMs: state.activeFeedInfo.latencyMs,
    enabledStrategies: state.enabledStrategies,
    customStrategies: state.customStrategies,
    modeOverrides: state.modeOverrides,
    newsBlackout: blackout,
    minScore: state.minScore,
    demoMode: state.demoMode,
  });
  if (!res || res.insufficient) return;
  state.analysis = res;

  // Simpan sinyal baru ke riwayat forward-test + notifikasi
  for (const sig of res.signals || []) {
    if (!lastNotifiedSigIds.has(sig.id)) {
      lastNotifiedSigIds.add(sig.id);
      if (!state.signalHistory.some((x) => x.id === sig.id)) {
        state.signalHistory.unshift(sig);
        if (state.signalHistory.length > 200) state.signalHistory.pop();
        dbPut('signals', sig).catch(() => {});
        if (state.soundEnabled || state.browserNotify) {
          notifyUser({
            title: `${APP_NAME}: ${sig.dir} ${sig.symbol} (${sig.grade})`,
            body: `${sig.strategy} · ${sig.model} · Skor ${sig.score}`,
            sound: state.soundEnabled,
            browser: state.browserNotify,
          });
        }
      }
    }
  }
  if (state.route === 'terminal') {
    renderApp();
  }
}

async function loadMarketData(symbol = state.symbol, tf = state.tf) {
  const ins = getInstrument(symbol);
  const key = `${symbol}|${tf}`;

  // Mode Demo eksplisit (bawaan mati)
  if (state.demoMode) {
    const demo = generateDemoCandles(symbol, tf, 360);
    state.candlesByKey[key] = demo;
    const last = demo[demo.length - 1];
    const prev = demo[demo.length - 25] || demo[0];
    state.tickers[symbol] = { price: last.c, changePct: prev.c > 0 ? ((last.c - prev.c) / prev.c) * 100 : 0 };
    state.activeFeedInfo = { source: 'demo', mode: 'demo', updatedAt: Date.now(), latencyMs: 0 };
    renderApp();
    await runAnalysis();
    return;
  }

  // Muat cache IndexedDB dulu agar cepat tampil
  const cached = await loadCandles(symbol, ins.defaultSource, tf);
  if (cached.length && !state.candlesByKey[key]) {
    state.candlesByKey[key] = cached;
    renderApp();
  }

  // 1) MT5 lokal bila terhubung & simbol ada di broker / forex / logam
  if (mt5.connected && ins.assetClass !== 'crypto') {
    const mt5Sym = state.mt5Aliases[symbol] || ins.mt5Alias || symbol;
    try {
      const candles = await mt5.getCandles(mt5Sym, tf, 1000);
      state.candlesByKey[key] = candles;
      state.activeFeedInfo = { source: 'mt5', mode: 'stream', updatedAt: Date.now(), latencyMs: mt5.lastLatencyMs };
      saveCandles(symbol, 'mt5', tf, candles).catch(() => {});
      mt5.startStream([mt5Sym], {
        onTick: (tk) => {
          const arr = state.candlesByKey[key] || [];
          if (!arr.length) return;
          const last = arr[arr.length - 1];
          const dur = TF_MS[tf] || 900_000;
          const bucket = Math.floor(tk.t / dur) * dur;
          if (bucket > last.t) {
            last.closed = true;
            arr.push({ t: bucket, o: tk.bid, h: tk.bid, l: tk.bid, c: tk.bid, v: 1, s: tk.ask - tk.bid, closed: false });
            updateSignalLifecycle(symbol, last);
            runAnalysis();
          } else {
            last.c = tk.bid;
            if (tk.bid > last.h) last.h = tk.bid;
            if (tk.bid < last.l) last.l = tk.bid;
            last.s = tk.ask - tk.bid;
          }
          state.tickers[symbol] = { ...(state.tickers[symbol] || {}), price: tk.bid };
          scheduleChartPush();
        },
        onStatus: (st) => {
          state.sourceStatus.mt5 = { mode: st.state, label: st.state === 'stream' ? `MT5 · Stream` : `MT5 · Offline`, latencyMs: mt5.lastLatencyMs, error: st.detail };
        },
      });
      renderApp();
      await runAnalysis();
      return;
    } catch (err) {
      toast(`MT5 gagal memuat ${mt5Sym}: ${err.message}`, 'warn');
    }
  }

  // 2) Binance publik untuk kripto
  if (ins.assetClass === 'crypto') {
    const bSym = ins.binanceSymbol || symbol;
    try {
      const candles = await fetchBinanceKlines(bSym, tf, 500);
      state.candlesByKey[key] = candles;
      const last = candles[candles.length - 1];
      if (last) state.tickers[symbol] = { ...(state.tickers[symbol] || {}), price: last.c };
      state.sourceStatus.binance = { mode: 'realtime', label: 'Binance · Realtime (WS)', latencyMs: getBinanceStatus().latencyMs, error: null };
      state.activeFeedInfo = { source: 'binance', mode: 'realtime', updatedAt: Date.now(), latencyMs: getBinanceStatus().latencyMs };
      saveCandles(symbol, 'binance', tf, candles).catch(() => {});
      const interval = BINANCE_INTERVAL_MAP[tf];
      binanceStream.connect([`${bSym.toLowerCase()}@kline_${interval}`, '!miniTicker@arr']);
      renderApp();
      await runAnalysis();
      return;
    } catch (err) {
      state.sourceStatus.binance = { mode: 'offline', label: 'Binance · Offline', latencyMs: null, error: err.message };
      state.activeFeedInfo = { source: 'binance', mode: 'offline', updatedAt: null, latencyMs: null };
      toast(`Binance: ${err.message}`, 'warn');
      renderApp();
      return;
    }
  }

  // 3) Twelve Data cadangan untuk Forex / Metal / ETF
  try {
    const candles = await fetchTwelveDataCandles(ins.tdSymbol || symbol, tf, 300);
    state.candlesByKey[key] = candles;
    state.activeFeedInfo = { source: 'twelvedata', mode: 'polling', updatedAt: Date.now(), latencyMs: null };
    state.sourceStatus.twelvedata = { mode: 'polling', label: 'Twelve Data · Polling', latencyMs: null, error: null };
    saveCandles(symbol, 'twelvedata', tf, candles).catch(() => {});
    renderApp();
    await runAnalysis();
  } catch (err) {
    state.sourceStatus.twelvedata = { mode: 'offline', label: 'Twelve Data · Galat', latencyMs: null, error: err.message };
    state.activeFeedInfo = { source: 'twelvedata', mode: 'offline', updatedAt: null, latencyMs: null };
    toast(err.message, 'warn');
    renderApp();
  }
}

async function refreshFundamentals(force = false) {
  const [cal, newsRes, fred, fg, fr] = await Promise.all([
    fetchEconomicCalendar(force),
    aggregateAllNews({ feeds: state.rssFeeds, keywords: state.newsKeywords }),
    fetchFredMacro(),
    fetchFearAndGreed(),
    fetchFundingRate('BTCUSDT'),
  ]);
  state.calendarEvents = cal.events;
  state.calendarUpdatedAt = cal.updatedAt;
  state.calendarError = cal.error;
  state.news = newsRes.items;
  state.newsErrors = newsRes.errors;
  state.fredSeries = fred.series;
  state.fredError = fred.error;
  if (fg) state.fearGreed = fg;
  if (fr) state.fundingRate = fr;
  if (state.route === 'news' || state.route === 'terminal') renderApp();
}

const actions = {
  navigate: (r) => { navigate(r); },
  refreshUi: () => renderApp(),
  toggleDrawer: (val) => { state.drawerOpen = val !== undefined ? val : !state.drawerOpen; renderApp(); },
  setSymbol: async (sym) => {
    state.symbol = sym;
    state.drawerOpen = false;
    state.drawingsBySymbol[sym] = await loadDrawings(sym);
    saveSetting('symbol', sym).catch(() => {});
    await loadMarketData(sym, state.tf);
  },
  setTf: async (tf) => {
    state.tf = tf;
    saveSetting('tf', tf).catch(() => {});
    await loadMarketData(state.symbol, tf);
  },
  setMode: (mode) => {
    state.mode = mode;
    saveSetting('mode', mode).catch(() => {});
    runAnalysis();
    renderApp();
  },
  setStratFilter: (f) => { state.selectedStratFilter = f; renderApp(); },
  setChartType: (t) => { state.chartType = t; renderApp(); },
  setSubPane: (p) => { state.subPane = p; renderApp(); },
  toggleOverlay: (k) => { state.overlays[k] = !state.overlays[k]; renderApp(); },
  toggleScale: () => { state.scaleMode = state.scaleMode === 'log' ? 'linear' : 'log'; renderApp(); },
  setChartLayout: (n) => { state.chartLayout = n; renderApp(); },
  clearDrawings: () => {
    state.drawingsBySymbol[state.symbol] = [];
    import('./store/db.js').then(({ saveDrawings }) => saveDrawings(state.symbol, []).catch(() => {}));
    renderApp();
    toast('Gambar simbol dibersihkan.', 'ok');
  },
  refreshActive: () => loadMarketData(state.symbol, state.tf),
  refreshFundamentals,
  saveLayoutSizes: () => saveSetting('layoutSizes', state.layoutSizes).catch(() => {}),

  setTheme: (theme) => { state.theme = theme; applyThemeAttrs(); saveSetting('theme', theme).catch(() => {}); renderApp(); },
  setCvd: (flag) => { state.cvd = flag; applyThemeAttrs(); saveSetting('cvd', flag).catch(() => {}); renderApp(); },
  setLang: (l) => { state.lang = l; setLang(l); saveSetting('lang', l).catch(() => {}); renderApp(); },
  setTimezone: (tz) => { state.timezone = tz; saveSetting('timezone', tz).catch(() => {}); renderApp(); },
  toggleDemo: async (flag) => {
    state.demoMode = flag !== undefined ? flag : !state.demoMode;
    if (state.demoMode) binanceStream.stop();
    saveSetting('demoMode', state.demoMode).catch(() => {});
    toast(state.demoMode ? 'Mode DEMO aktif — data adalah simulasi.' : 'Mode DEMO dimatikan — kembali ke data langsung.', state.demoMode ? 'warn' : 'ok');
    await loadMarketData(state.symbol, state.tf);
  },

  toggleStrategy: (id, on) => {
    const s = new Set(state.enabledStrategies);
    if (on) s.add(id); else s.delete(id);
    state.enabledStrategies = [...s];
    saveSetting('enabledStrategies', state.enabledStrategies).catch(() => {});
    runAnalysis();
    renderApp();
  },
  setMinScore: (v) => { state.minScore = v; runAnalysis(); renderApp(); },
  setModeOverride: (modeId, key, val) => {
    state.modeOverrides[modeId] = { ...(state.modeOverrides[modeId] || {}), [key]: val };
    saveSetting('modeOverrides', state.modeOverrides).catch(() => {});
    runAnalysis();
  },
  saveCustomStrategy: (def) => {
    const idx = state.customStrategies.findIndex((x) => x.id === def.id);
    if (idx >= 0) state.customStrategies[idx] = def;
    else state.customStrategies.push(def);
    dbPut('strategyProfiles', def).catch(() => {});
    runAnalysis();
  },

  connectMt5: async (urlArg, tokenArg) => {
    const cfg = getVaultConfig();
    const url = urlArg || cfg.mt5Url || 'http://127.0.0.1:8765';
    const mt5Recs = getProviderKeyRecords('mt5');
    const token = tokenArg || (mt5Recs[0] ? mt5Recs[0].value : '');
    if (!token) {
      toast('Masukkan token Bearer jembatan MT5 terlebih dahulu.', 'warn');
      navigate('settings');
      return;
    }
    mt5.configure(url, token);
    try {
      const { health, warnings } = await mt5.connect();
      state.mt5Warnings = warnings;
      state.sourceStatus.mt5 = { mode: 'stream', label: `MT5 · ${health.server || 'Terhubung'}`, latencyMs: mt5.lastLatencyMs, error: null };
      if (urlArg) await saveVaultConfig({ mt5Url: url }).catch(() => {});
      const [acc, pos] = await Promise.all([mt5.getAccount().catch(() => null), mt5.getPositions().catch(() => [])]);
      state.mt5Account = acc;
      state.mt5Positions = pos || [];
      toast(`MT5 terhubung (baca-saja) ke ${health.company || health.server}.`, 'ok');
      renderApp();
      if (getInstrument().assetClass !== 'crypto') loadMarketData(state.symbol, state.tf);
    } catch (err) {
      state.sourceStatus.mt5 = { mode: 'offline', label: 'MT5 · Gagal', latencyMs: null, error: err.message };
      toast(err.message, 'err', 5500);
      renderApp();
    }
  },
  disconnectMt5: () => {
    mt5.disconnect();
    state.mt5Account = null;
    state.mt5Positions = [];
    state.sourceStatus.mt5 = { mode: 'offline', label: 'MT5 · Terputus', latencyMs: null, error: null };
    toast('Koneksi MT5 diputus.', 'info');
    renderApp();
  },

  addCustomInstrument: (ins) => {
    if (state.instruments.some((x) => x.symbol === ins.symbol)) return;
    state.instruments.push(ins);
    dbPut('watchlist', ins).catch(() => {});
    renderApp();
  },

  addJournal: (entry) => {
    const rec = { id: `j_${Date.now()}`, createdAt: Date.now(), ...entry };
    state.journal.unshift(rec);
    dbPut('journal', rec).catch(() => {});
    renderApp();
  },
  deleteJournal: (id) => {
    state.journal = state.journal.filter((x) => x.id !== id);
    dbDelete('journal', id).catch(() => {});
    renderApp();
  },

  runBacktest: async (opts) => {
    const candles = currentCandles();
    if (candles.length < 80) { toast('Data candle kurang dari 80 baris.', 'warn'); return; }
    toast('Menjalankan backtest di Web Worker…', 'info', 1800);
    const ins = getInstrument();
    const res = await callWorker('backtest', {
      candles, symbol: state.symbol, tf: state.tf, mode: state.mode, assetClass: ins.assetClass, ...opts,
    });
    state.backtestResult = res;
    renderApp();
  },
  compareStrategies: async () => {
    const candles = currentCandles();
    if (candles.length < 80) { toast('Data candle kurang dari 80 baris.', 'warn'); return; }
    toast('Membandingkan semua strategi…', 'info', 1800);
    const ins = getInstrument();
    const res = await callWorker('compare', { candles, symbol: state.symbol, tf: state.tf, mode: state.mode, assetClass: ins.assetClass });
    state.compareResult = res;
    renderApp();
  },
  runOptimize: async (strategyId) => {
    const candles = currentCandles();
    if (candles.length < 120) { toast('Data candle minimal 120 baris untuk optimasi IS/OOS.', 'warn'); return; }
    state.optimizeRunning = true;
    state.optimizeProgress = 0;
    renderApp();
    const res = await callWorker('optimize', { candles, strategyId, symbol: state.symbol, tf: state.tf, mode: state.mode });
    state.optimizeRunning = false;
    state.optimizeResult = res;
    renderApp();
  },
  runMonteCarlo: async () => {
    if (!state.backtestResult?.trades?.length) return;
    const res = await callWorker('montecarlo', { trades: state.backtestResult.trades, iterations: 400 });
    state.monteCarloResult = res;
    renderApp();
  },
};

function renderTopbar() {
  const ins = getInstrument();
  const navItems = [
    ['terminal', t('nav_terminal')],
    ['strategies', t('nav_strategies')],
    ['backtest', t('nav_backtest')],
    ['news', t('nav_news')],
    ['journal', t('nav_journal')],
    ['settings', t('nav_settings')],
    ['about', t('nav_about')],
  ];
  return el('header', { class: 'topbar' }, [
    el('a', { class: 'brand-link', href: '#/terminal' }, [
      el('img', { src: './assets/maditrade-icon.svg', alt: '', width: '24', height: '24' }),
      el('span', null, [document.createTextNode('Madi'), el('span', { class: 'accent', text: 'Trade' })]),
    ]),
    el('nav', { class: 'topbar-nav', 'aria-label': 'Navigasi utama' },
      navItems.map(([r, l]) =>
        el('button', {
          class: `nav-link ${state.route === r ? 'active' : ''}`,
          text: l,
          onClick: () => navigate(r),
        })
      )
    ),
    el('div', { class: 'topbar-right' }, [
      el('button', {
        class: 'sym-search-btn',
        onClick: () => openCommandPalette({
          instruments: state.instruments,
          onSelectSymbol: actions.setSymbol,
          onSelectTf: actions.setTf,
          onSelectMode: actions.setMode,
          onNavigate: navigate,
          onAction: (a) => { if (a === 'toggleDemo') actions.toggleDemo(); },
        }),
      }, [icon('search', 14), el('span', { text: ins.label }), el('span', { class: 'subtle hide-mobile', style: { fontSize: '10.5px', fontWeight: '400' }, text: 'Ctrl+K' })]),
    ]),
  ]);
}

function renderMobileNav() {
  const items = [
    ['terminal', 'Chart', 'chart'],
    ['strategies', 'Strategi', 'layers'],
    ['backtest', 'Backtest', 'signal'],
    ['news', 'Berita', 'news'],
    ['settings', 'Lainnya', 'settings'],
  ];
  return el('nav', { class: 'mobile-nav', 'aria-label': 'Navigasi bawah' },
    items.map(([r, l, ic]) =>
      el('button', {
        class: `mobile-nav-btn ${state.route === r ? 'active' : ''}`,
        onClick: () => navigate(r),
      }, [icon(ic, 18), el('span', { text: l })])
    )
  );
}

function renderApp() {
  const root = document.getElementById('app');
  if (!root) return;
  destroyTerminalCharts();
  cleanupSecondaryViews();
  clear(root);

  root.appendChild(renderTopbar());
  if (state.demoMode) {
    root.appendChild(el('div', { class: 'banner demo' }, [
      el('span', { text: 'DEMO — Anda sedang melihat data simulasi (bukan harga pasar langsung). Bukan untuk keputusan trading.' }),
      el('button', { class: 'btn btn-sm', text: 'Matikan Demo', onClick: () => actions.toggleDemo(false) }),
    ]));
  }

  let view;
  switch (state.route) {
    case 'strategies': view = renderStrategiesView(actions); break;
    case 'backtest': view = renderBacktestView(actions); break;
    case 'news': view = renderNewsView(actions); break;
    case 'journal': view = renderJournalView(actions); break;
    case 'settings': view = renderSettingsView(actions); break;
    case 'about': view = renderAboutView(actions); break;
    default: view = renderTerminalView(actions);
  }
  root.appendChild(view);
  root.appendChild(renderMobileNav());
}

async function boot() {
  // Baca preferensi tersimpan
  const sysLight = window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches;
  state.theme = (await loadSetting('theme', sysLight ? 'ivory' : 'obsidian')) || 'obsidian';
  state.cvd = Boolean(await loadSetting('cvd', false));
  state.lang = (await loadSetting('lang', 'id')) || 'id';
  state.timezone = (await loadSetting('timezone', 'Asia/Jakarta')) || 'Asia/Jakarta';
  state.demoMode = Boolean(await loadSetting('demoMode', false)); // Bawaan MATI
  state.symbol = (await loadSetting('symbol', 'BTCUSDT')) || 'BTCUSDT';
  state.tf = (await loadSetting('tf', 'M15')) || 'M15';
  state.mode = (await loadSetting('mode', 'intraday')) || 'intraday';
  const savedSizes = await loadSetting('layoutSizes', null);
  if (savedSizes) state.layoutSizes = savedSizes;
  const savedStrats = await loadSetting('enabledStrategies', null);
  if (Array.isArray(savedStrats)) state.enabledStrategies = savedStrats;
  const savedOverrides = await loadSetting('modeOverrides', null);
  if (savedOverrides) state.modeOverrides = savedOverrides;

  setLang(state.lang);
  applyThemeAttrs();

  await initVaultStatus();
  const [savedWl, savedSigs, savedJournal, savedProfiles, savedDrawings] = await Promise.all([
    dbGetAll('watchlist').catch(() => []),
    dbGetAll('signals').catch(() => []),
    dbGetAll('journal').catch(() => []),
    dbGetAll('strategyProfiles').catch(() => []),
    loadDrawings(state.symbol),
  ]);
  for (const w of savedWl || []) {
    if (!state.instruments.some((x) => x.symbol === w.symbol)) state.instruments.push(w);
  }
  state.signalHistory = (savedSigs || []).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).slice(0, 120);
  state.journal = (savedJournal || []).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  for (const p of savedProfiles || []) {
    if (!state.customStrategies.some((x) => x.id === p.id)) state.customStrategies.push(p);
  }
  state.drawingsBySymbol[state.symbol] = savedDrawings;

  state.route = getRoute();
  onRouteChange((r) => { state.route = r; renderApp(); });

  initWorker();
  renderApp();

  // Tampilkan disclaimer sekali pada kunjungan pertama
  const ack = await loadSetting('disclaimerAck', false);
  if (!ack) {
    showDisclaimerModal(() => { saveSetting('disclaimerAck', true).catch(() => {}); });
  }

  // Pintasan keyboard global
  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      openCommandPalette({
        instruments: state.instruments,
        onSelectSymbol: actions.setSymbol,
        onSelectTf: actions.setTf,
        onSelectMode: actions.setMode,
        onNavigate: navigate,
        onAction: (a) => { if (a === 'toggleDemo') actions.toggleDemo(); },
      });
    } else if (e.key === 'Escape') {
      closeModal();
    } else if (!['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) {
      if (e.key === '1') actions.setMode('scalping');
      if (e.key === '2') actions.setMode('intraday');
      if (e.key === '3') actions.setMode('swing');
    }
  });

  // Muat data pasar awal & feed publik opsional (tanpa kunci)
  loadMarketData(state.symbol, state.tf);
  refreshFundamentals(false);

  // Perbarui feed publik hemat hit saat tab terlihat (kalender 30m, berita 5m)
  setInterval(() => {
    if (document.visibilityState === 'visible') refreshFundamentals(false);
  }, 5 * 60_000);
}

boot();
