export const APP_NAME = 'MadiTrade';
export const APP_VERSION = '1.0.0';
export const APP_AUTHOR = 'M4DI~UciH4';
export const APP_REPO = 'https://github.com/RizkyEvory';
export const HIT_DAILY_LIMIT = 50000;
export const HIT_WARN_RATIO = 0.7;

export const TF_MS = {
  M1: 60_000,
  M3: 180_000,
  M5: 300_000,
  M15: 900_000,
  M30: 1_800_000,
  H1: 3_600_000,
  H4: 14_400_000,
  D1: 86_400_000,
  W1: 604_800_000,
};

export const TF_LIST = ['M1', 'M3', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1', 'W1'];

export const TF_RETENTION = {
  M1: 5000,
  M3: 5000,
  M5: 5000,
  M15: 3000,
  M30: 2500,
  H1: 2000,
  H4: 1000,
  D1: 1000,
  W1: 1000,
};

export const BINANCE_INTERVAL_MAP = {
  M1: '1m', M3: '3m', M5: '5m', M15: '15m', M30: '30m',
  H1: '1h', H4: '4h', D1: '1d', W1: '1w',
};

export const TWELVEDATA_INTERVAL_MAP = {
  M1: '1min', M5: '5min', M15: '15min', M30: '30min',
  H1: '1h', H4: '4h', D1: '1day', W1: '1week',
};

export const DEFAULT_INSTRUMENTS = [
  { symbol: 'BTCUSDT', label: 'BTC/USDT', assetClass: 'crypto', digits: 2, pipSize: 1, contractSize: 1, base: 'BTC', quote: 'USDT', defaultSource: 'binance', binanceSymbol: 'BTCUSDT', tdSymbol: 'BTC/USD' },
  { symbol: 'ETHUSDT', label: 'ETH/USDT', assetClass: 'crypto', digits: 2, pipSize: 0.1, contractSize: 1, base: 'ETH', quote: 'USDT', defaultSource: 'binance', binanceSymbol: 'ETHUSDT', tdSymbol: 'ETH/USD' },
  { symbol: 'SOLUSDT', label: 'SOL/USDT', assetClass: 'crypto', digits: 2, pipSize: 0.01, contractSize: 1, base: 'SOL', quote: 'USDT', defaultSource: 'binance', binanceSymbol: 'SOLUSDT', tdSymbol: 'SOL/USD' },
  { symbol: 'BNBUSDT', label: 'BNB/USDT', assetClass: 'crypto', digits: 2, pipSize: 0.1, contractSize: 1, base: 'BNB', quote: 'USDT', defaultSource: 'binance', binanceSymbol: 'BNBUSDT', tdSymbol: 'BNB/USD' },
  { symbol: 'XRPUSDT', label: 'XRP/USDT', assetClass: 'crypto', digits: 4, pipSize: 0.0001, contractSize: 1, base: 'XRP', quote: 'USDT', defaultSource: 'binance', binanceSymbol: 'XRPUSDT', tdSymbol: 'XRP/USD' },
  { symbol: 'EURUSD', label: 'EUR/USD', assetClass: 'forex', digits: 5, pipSize: 0.0001, contractSize: 100000, base: 'EUR', quote: 'USD', defaultSource: 'twelvedata', tdSymbol: 'EUR/USD', mt5Alias: 'EURUSD' },
  { symbol: 'GBPUSD', label: 'GBP/USD', assetClass: 'forex', digits: 5, pipSize: 0.0001, contractSize: 100000, base: 'GBP', quote: 'USD', defaultSource: 'twelvedata', tdSymbol: 'GBP/USD', mt5Alias: 'GBPUSD' },
  { symbol: 'USDJPY', label: 'USD/JPY', assetClass: 'forex', digits: 3, pipSize: 0.01, contractSize: 100000, base: 'USD', quote: 'JPY', defaultSource: 'twelvedata', tdSymbol: 'USD/JPY', mt5Alias: 'USDJPY' },
  { symbol: 'XAUUSD', label: 'XAU/USD', assetClass: 'metal', digits: 2, pipSize: 0.1, contractSize: 100, base: 'XAU', quote: 'USD', defaultSource: 'twelvedata', tdSymbol: 'XAU/USD', mt5Alias: 'XAUUSD' },
  { symbol: 'SPY', label: 'SPY (Proksi S&P500)', assetClass: 'etf', digits: 2, pipSize: 0.01, contractSize: 1, base: 'USD', quote: 'USD', defaultSource: 'twelvedata', tdSymbol: 'SPY', mt5Alias: 'US500' },
];

export const STRATEGY_META_LIST = [
  { id: 'S1_SMC', short: 'SMC', name: 'Smart Money Concept', modes: ['scalping', 'intraday', 'swing'], regimes: ['trend_up', 'trend_down'] },
  { id: 'S2_TREND', short: 'EMA', name: 'Trend Pullback (EMA + ADX)', modes: ['scalping', 'intraday', 'swing'], regimes: ['trend_up', 'trend_down', 'expansion'] },
  { id: 'S3_BREAK', short: 'BRK', name: 'Breakout (Donchian / ORB)', modes: ['scalping', 'intraday', 'swing'], regimes: ['compression', 'expansion', 'trend_up', 'trend_down'] },
  { id: 'S4_MR', short: 'MR', name: 'Mean Reversion (BB + RSI)', modes: ['scalping', 'intraday'], regimes: ['range'] },
  { id: 'S5_SND', short: 'S&D', name: 'Supply & Demand', modes: ['intraday', 'swing'], regimes: ['range', 'trend_up', 'trend_down'] },
  { id: 'S6_PA', short: 'PA', name: 'Price Action Level Kunci', modes: ['scalping', 'intraday', 'swing'], regimes: ['range'] },
  { id: 'S7_FIB', short: 'FIB', name: 'Fibonacci Golden Pocket', modes: ['intraday', 'swing'], regimes: ['trend_up', 'trend_down'] },
  { id: 'S8_VWAP', short: 'VWAP', name: 'VWAP & Sesi', modes: ['scalping', 'intraday'], regimes: ['trend_up', 'trend_down', 'range'] },
];

export const DEFAULT_NEWS_KEYWORDS = {
  HIGH: ['fomc', 'rate decision', 'interest rate', 'cpi', 'nfp', 'non-farm', 'nonfarm', 'payroll', 'inflation', 'gdp', 'tariff', 'sanction', 'war', 'opec', 'intervention', 'default', 'etf approval', 'hack', 'fed', 'ecb', 'boj', 'boe', 'powell', 'lagarde', 'suku bunga', 'inflasi'],
  MEDIUM: ['pmi', 'retail sales', 'unemployment', 'yield', 'treasury', 'bond', 'dollar', 'dxy', 'gold', 'oil', 'bitcoin', 'ethereum', 'sec', 'binance', 'earnings', 'forecast', 'stimulus'],
};

export const DEFAULT_RSS_FEEDS = [
  { id: 'fed', name: 'Federal Reserve Press Releases', url: 'https://www.federalreserve.gov/feeds/press_all.xml', enabled: true },
];

export const FRED_SERIES = [
  { id: 'FEDFUNDS', label: 'Fed Funds Rate', unit: '%', note: 'Kenaikan cenderung menguatkan USD & menekan aset berisiko (indikatif).' },
  { id: 'CPIAUCSL', label: 'CPI YoY (dihitung)', unit: '%', calc: 'yoy', note: 'Inflasi tinggi berpotensi menjaga suku bunga ketat (indikatif).' },
  { id: 'UNRATE', label: 'Tingkat Pengangguran AS', unit: '%', note: 'Lonjakan cepat dapat memicu sentimen risk-off (indikatif).' },
  { id: 'DGS10', label: 'US Treasury 10Y', unit: '%', note: 'Imbal hasil tinggi menekan valuasi emas & teknologi (indikatif).' },
  { id: 'DGS2', label: 'US Treasury 2Y', unit: '%', note: 'Sensitif terhadap ekspektasi kebijakan Fed jangka pendek (indikatif).' },
  { id: 'T10Y2Y', label: 'Spread 10Y − 2Y', unit: '%', note: 'Negatif (inversi) secara historis mengindikasikan perlambatan (indikatif).' },
  { id: 'VIXCLS', label: 'Indeks Volatilitas VIX', unit: 'pts', note: 'Di atas 25 menandakan kegelisahan pasar meningkat (indikatif).' },
  { id: 'DTWEXBGS', label: 'Indeks USD Luas', unit: 'idx', note: 'Penguatan USD umumnya berlawanan dengan EUR/USD & XAU/USD (indikatif).' },
];

export const DEFAULT_SESSIONS_NY = {
  asia: { start: 20, end: 24, label: 'Asia (20:00–00:00 NY)' },
  london: { start: 2, end: 5, label: 'London Killzone (02:00–05:00 NY)' },
  nyAm: { start: 7, end: 10, label: 'NY AM Killzone (07:00–10:00 NY)' },
  silverBullet: [
    { start: 3, end: 4, label: 'SB London 03–04 NY' },
    { start: 10, end: 11, label: 'SB NY AM 10–11 NY' },
    { start: 14, end: 15, label: 'SB NY PM 14–15 NY' },
  ],
};

export const REGIME_LABEL = {
  trend_up: { id: 'Trending Naik', en: 'Trending Up', rec: ['S2_TREND', 'S1_SMC', 'S3_BREAK', 'S7_FIB'], avoid: ['S4_MR'] },
  trend_down: { id: 'Trending Turun', en: 'Trending Down', rec: ['S2_TREND', 'S1_SMC', 'S3_BREAK', 'S7_FIB'], avoid: ['S4_MR'] },
  range: { id: 'Range / Sideways', en: 'Range / Sideways', rec: ['S4_MR', 'S6_PA', 'S5_SND'], avoid: ['S2_TREND', 'S7_FIB'] },
  compression: { id: 'Kompresi (Squeeze)', en: 'Compression (Squeeze)', rec: ['S3_BREAK'], avoid: ['S2_TREND', 'S7_FIB'] },
  expansion: { id: 'Ekspansi / Volatil', en: 'Expansion / Volatile', rec: ['S3_BREAK', 'S2_TREND'], avoid: ['S4_MR'] },
  unknown: { id: 'Data Belum Cukup', en: 'Insufficient Data', rec: [], avoid: [] },
};
