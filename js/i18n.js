const DICT = {
  id: {
    nav_terminal: 'Terminal',
    nav_strategies: 'Strategi',
    nav_backtest: 'Backtest',
    nav_news: 'Berita',
    nav_journal: 'Jurnal',
    nav_settings: 'Pengaturan',
    nav_about: 'Tentang',
    mode_scalping: 'Scalping',
    mode_intraday: 'Intraday',
    mode_swing: 'Swing',
    lbl_watchlist: 'Watchlist & Pemindai',
    lbl_signals: 'Sinyal Aktif',
    lbl_confluence: 'Konfluensi',
    lbl_regime: 'Rezim Pasar',
    lbl_news_cal: 'Berita & Kalender',
    lbl_backtest: 'Backtest',
    lbl_journal: 'Jurnal',
    lbl_mt5_pos: 'Posisi MT5',
    lbl_mt5_acc: 'Akun MT5',
    lbl_data_status: 'Status Data',
    lbl_disclaimer_short: 'Untuk analisa & edukasi saja. Tanpa eksekusi order. Skor bukan probabilitas.',
    btn_connect_mt5: 'Hubungkan MT5',
    btn_disconnect_mt5: 'Putus MT5',
    btn_view_chart: 'Lihat di chart',
    btn_export: 'Ekspor',
    btn_import: 'Impor',
    btn_reset: 'Reset',
    btn_save: 'Simpan',
    btn_cancel: 'Batal',
    btn_search: 'Cari simbol (Ctrl+K)',
    status_realtime: 'Realtime (WebSocket)',
    status_stream: 'Realtime (Stream)',
    status_polling: 'Polling',
    status_delayed: 'Tertunda',
    status_offline: 'Offline',
    status_demo: 'DEMO (Simulasi)',
    no_signals: 'Belum ada sinyal yang lolos filter saat ini.',
  },
  en: {
    nav_terminal: 'Terminal',
    nav_strategies: 'Strategies',
    nav_backtest: 'Backtest',
    nav_news: 'News',
    nav_journal: 'Journal',
    nav_settings: 'Settings',
    nav_about: 'About',
    mode_scalping: 'Scalping',
    mode_intraday: 'Intraday',
    mode_swing: 'Swing',
    lbl_watchlist: 'Watchlist & Scanner',
    lbl_signals: 'Active Signals',
    lbl_confluence: 'Confluence',
    lbl_regime: 'Market Regime',
    lbl_news_cal: 'News & Calendar',
    lbl_backtest: 'Backtest',
    lbl_journal: 'Journal',
    lbl_mt5_pos: 'MT5 Positions',
    lbl_mt5_acc: 'MT5 Account',
    lbl_data_status: 'Data Status',
    lbl_disclaimer_short: 'For analysis & education only. No order execution. Scores are not probabilities.',
    btn_connect_mt5: 'Connect MT5',
    btn_disconnect_mt5: 'Disconnect MT5',
    btn_view_chart: 'View on chart',
    btn_export: 'Export',
    btn_import: 'Import',
    btn_reset: 'Reset',
    btn_save: 'Save',
    btn_cancel: 'Cancel',
    btn_search: 'Search symbol (Ctrl+K)',
    status_realtime: 'Realtime (WebSocket)',
    status_stream: 'Realtime (Stream)',
    status_polling: 'Polling',
    status_delayed: 'Delayed',
    status_offline: 'Offline',
    status_demo: 'DEMO (Simulated)',
    no_signals: 'No signals currently pass the active filters.',
  },
};

let currentLang = 'id';

export function setLang(lang) {
  currentLang = DICT[lang] ? lang : 'id';
  document.documentElement.lang = currentLang;
}

export function getLang() {
  return currentLang;
}

export function t(key, fallback) {
  return (DICT[currentLang] && DICT[currentLang][key]) || DICT.id[key] || fallback || key;
}
