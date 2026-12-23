import { DEFAULT_INSTRUMENTS, STRATEGY_META_LIST, DEFAULT_RSS_FEEDS, DEFAULT_NEWS_KEYWORDS } from './constants.js';
import { CUSTOM_PRESETS } from './engine/strategies/custom.js';

export const state = {
  route: 'terminal',
  theme: 'obsidian',
  cvd: false,
  lang: 'id',
  timezone: 'Asia/Jakarta',
  demoMode: false,

  instruments: [...DEFAULT_INSTRUMENTS],
  symbol: 'BTCUSDT',
  tf: 'M15',
  mode: 'intraday',
  chartLayout: 1, // 1 | 2 | 4
  focusedPane: 0,
  chartType: 'candles',
  scaleMode: 'linear',
  subPane: 'rsi',
  tool: 'cursor',
  magnet: true,
  overlays: {
    ema: true, bb: false, vwap: false, smc: true,
    sessions: true, volume: true, signalBox: true, mt5Pos: true,
  },

  enabledStrategies: STRATEGY_META_LIST.map((s) => s.id),
  selectedStratFilter: 'ALL',
  customStrategies: [...CUSTOM_PRESETS],
  modeOverrides: {},
  minScore: 65,

  // Data pasar hidup
  candlesByKey: {}, // `${symbol}|${tf}` -> candles[]
  tickers: {}, // symbol -> {price, changePct, volume}
  sourceStatus: {
    binance: { mode: 'offline', label: 'Binance · Menghubungkan…', latencyMs: null, error: null },
    mt5: { mode: 'offline', label: 'MT5 · Terputus', latencyMs: null, error: null },
    twelvedata: { mode: 'offline', label: 'Twelve Data · Menunggu kunci', latencyMs: null, error: null },
  },
  activeFeedInfo: { source: 'binance', mode: 'offline', updatedAt: null, latencyMs: null },
  mt5Account: null,
  mt5Positions: [],
  mt5Aliases: {}, // canonical -> broker symbol
  mt5Warnings: [],

  // Analisis & sinyal
  analysis: null,
  signalHistory: [], // forward test
  activeChartSignalId: null,
  drawingsBySymbol: {},

  // Berita, kalender, makro
  news: [],
  newsErrors: [],
  newsKeywords: DEFAULT_NEWS_KEYWORDS,
  rssFeeds: DEFAULT_RSS_FEEDS,
  calendarEvents: [],
  calendarUpdatedAt: null,
  calendarError: null,
  fredSeries: [],
  fredError: null,
  fundingRate: null,
  fearGreed: null,

  // Jurnal & risiko
  journal: [],
  riskBalance: 10000,
  riskPct: 1,

  // Backtest & optimasi
  backtestResult: null,
  compareResult: null,
  optimizeResult: null,
  optimizeProgress: 0,
  optimizeRunning: false,
  monteCarloResult: null,

  // Replay
  replayActive: false,
  replayPlaying: false,
  replayIndex: 0,
  replaySpeed: 2,

  // Notifikasi & layout
  soundEnabled: true,
  browserNotify: false,
  wakeLockEnabled: false,
  bottomTab: 'signals',
  rightTab: 'signal',
  drawerOpen: false,
  layoutSizes: { left: 252, right: 326, bottom: 210 },
};

const listeners = new Set();

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function notify(topic = '*') {
  for (const fn of listeners) {
    try { fn(topic, state); } catch {}
  }
}

export function getInstrument(sym = state.symbol) {
  return state.instruments.find((i) => i.symbol === sym) || state.instruments[0];
}

export function currentCandles(sym = state.symbol, tf = state.tf) {
  return state.candlesByKey[`${sym}|${tf}`] || [];
}
