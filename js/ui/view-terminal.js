import { el, clear } from '../util/dom.js';
import { icon } from './icons.js';
import { t } from '../i18n.js';
import { state, getInstrument, currentCandles } from '../state.js';
import { STRATEGY_META_LIST, TF_LIST } from '../constants.js';
import { fmtPrice, fmtPct, fmtAge, fmtCompact } from '../util/format.js';
import { formatTime } from '../util/time.js';
import { calculatePositionSize } from '../util/risk.js';
import { DRAW_TOOLS } from '../chart/drawings.js';
import { ChartEngine } from '../chart/engine.js';
import { openTextPrompt } from './components.js';
import { saveDrawings } from '../store/db.js';
import { renderEquityCurve } from '../chart/equity.js';

let chartEngines = [];
let resizeCleanup = [];

export function destroyTerminalCharts() {
  for (const eng of chartEngines) eng.destroy();
  chartEngines = [];
  for (const fn of resizeCleanup) fn();
  resizeCleanup = [];
}

export function renderTerminalView(actions) {
  destroyTerminalCharts();
  const ins = getInstrument();
  const root = el('div', { class: 'terminal-root' });

  // Mode & Interval toolbar
  const modeSeg = el('div', { class: 'seg', role: 'tablist', 'aria-label': 'Mode analisa' },
    ['scalping', 'intraday', 'swing'].map((m) =>
      el('button', {
        class: `seg-btn ${state.mode === m ? 'active' : ''}`,
        text: t(`mode_${m}`),
        onClick: () => actions.setMode(m),
      })
    )
  );

  const tfSeg = el('div', { class: 'seg', role: 'tablist', 'aria-label': 'Interval' },
    TF_LIST.map((tf) =>
      el('button', {
        class: `seg-btn ${state.tf === tf ? 'active' : ''}`,
        text: tf,
        onClick: () => actions.setTf(tf),
      })
    )
  );

  const feed = state.activeFeedInfo;
  const feedModeCls = feed.mode === 'realtime' || feed.mode === 'stream' ? 'realtime' : feed.mode === 'polling' ? 'polling' : feed.mode === 'demo' ? 'demo' : 'offline';
  const feedLabel =
    feed.mode === 'demo' ? 'DEMO (Simulasi)' :
    feed.mode === 'realtime' ? 'Realtime (WebSocket)' :
    feed.mode === 'stream' ? 'Realtime (Stream MT5)' :
    feed.mode === 'polling' ? 'Polling' : 'Offline';

  const statusMeta = el('div', { class: 'status-line' }, [
    el('span', { class: `live-dot ${feedModeCls}` }),
    el('span', { text: `${feed.source.toUpperCase()} · ${feedLabel}` }),
    feed.latencyMs !== null ? el('span', { class: 'meta-sep', text: '·' }) : null,
    feed.latencyMs !== null ? el('span', { class: 'num', text: `${feed.latencyMs} ms` }) : null,
    feed.updatedAt ? el('span', { class: 'meta-sep', text: '·' }) : null,
    feed.updatedAt ? el('span', { text: fmtAge(feed.updatedAt) }) : null,
  ]);

  const controlsBar = el('div', { class: 'terminal-controls-bar' }, [
    el('div', { class: 'row' }, [
      el('button', {
        class: 'btn btn-sm hide-desktop',
        style: { display: window.innerWidth < 1200 ? 'inline-flex' : 'none' },
        onClick: () => actions.toggleDrawer(),
      }, [icon('menu', 14), el('span', { text: 'Watchlist' })]),
      modeSeg,
      tfSeg,
    ]),
    statusMeta,
  ]);

  // Terminal 3-column + bottom dock grid
  const grid = el('div', {
    class: 'terminal-grid',
    style: {
      '--col-left': `${state.layoutSizes.left}px`,
      '--col-right': `${state.layoutSizes.right}px`,
      '--row-bottom': `${state.layoutSizes.bottom}px`,
    },
  });

  // ── Left: Watchlist & Scanner ──
  const wlSearch = el('input', { class: 'input', type: 'search', placeholder: 'Filter simbol…', style: { padding: '5px 8px', fontSize: '12px' } });
  const wlList = el('div', { class: 'stack', style: { gap: '2px' } });

  const renderWl = () => {
    clear(wlList);
    const q = wlSearch.value.trim().toLowerCase();
    const list = state.instruments.filter((x) => !q || x.symbol.toLowerCase().includes(q) || x.label.toLowerCase().includes(q));
    for (const item of list) {
      const tk = state.tickers[item.symbol];
      const cs = currentCandles(item.symbol, state.tf);
      const lastC = cs.length ? cs[cs.length - 1] : null;
      const price = tk?.price ?? lastC?.c;
      const chg = tk?.changePct;
      const row = el('button', {
        class: `wl-row ${item.symbol === state.symbol ? 'active' : ''}`,
        onClick: () => actions.setSymbol(item.symbol),
      }, [
        el('div', { class: 'wl-sym', text: item.label }),
        el('div', { class: 'wl-price num', text: price !== undefined ? fmtPrice(price, item.digits) : '—' }),
        el('div', { class: 'wl-sub', text: `${item.assetClass.toUpperCase()} · ${item.defaultSource}` }),
        el('div', {
          class: `wl-chg num ${chg > 0 ? 'up' : chg < 0 ? 'down' : 'muted'}`,
          text: chg !== undefined ? fmtPct(chg) : '—',
        }),
      ]);
      wlList.appendChild(row);
    }
  };
  wlSearch.addEventListener('input', renderWl);
  renderWl();

  const leftPanel = el('aside', { class: `panel col-left ${state.drawerOpen ? 'open' : ''}` }, [
    el('div', { class: 'panel-head' }, [
      el('div', { class: 'panel-title', text: t('lbl_watchlist') }),
      el('button', { class: 'btn btn-sm btn-ghost', text: '+ Pair', onClick: () => actions.navigate('settings') }),
    ]),
    el('div', { style: { padding: '8px 10px 4px' } }, wlSearch),
    el('div', { class: 'panel-body tight' }, wlList),
    state.fearGreed ? el('div', { style: { padding: '8px 12px', borderTop: '1px solid var(--border)', fontSize: '11.5px' } }, [
      el('div', { class: 'row-between' }, [
        el('span', { class: 'muted', text: 'Fear & Greed' }),
        el('span', { class: 'num gold', text: `${state.fearGreed.value} · ${state.fearGreed.classification}` }),
      ]),
    ]) : null,
    state.fundingRate ? el('div', { style: { padding: '6px 12px 9px', fontSize: '11.5px' } }, [
      el('div', { class: 'row-between' }, [
        el('span', { class: 'muted', text: 'Funding BTC' }),
        el('span', { class: `num ${state.fundingRate.fundingRate >= 0 ? 'up' : 'down'}`, text: `${(state.fundingRate.fundingRate * 100).toFixed(4)}%` }),
      ]),
    ]) : null,
  ]);

  // ── Center: Chart + Strategy Chips + Regime Banner ──
  const allSigs = state.analysis?.allSignals || [];
  const countByStrat = {};
  const dirByStrat = {};
  for (const s of allSigs) {
    countByStrat[s.strategy] = (countByStrat[s.strategy] || 0) + 1;
    dirByStrat[s.strategy] = s.dir;
  }

  const stratBar = el('div', { class: 'strat-bar' }, [
    el('button', {
      class: `strat-chip ${state.selectedStratFilter === 'ALL' ? 'active' : ''}`,
      onClick: () => actions.setStratFilter('ALL'),
      text: `Semua (${allSigs.length})`,
    }),
    ...STRATEGY_META_LIST.map((m) => {
      const cnt = countByStrat[m.id] || 0;
      const d = dirByStrat[m.id];
      const active = state.selectedStratFilter === m.id;
      return el('button', {
        class: `strat-chip ${active ? 'active' : ''}`,
        onClick: () => actions.setStratFilter(active ? 'ALL' : m.id),
      }, [
        el('span', { text: m.short }),
        d ? el('span', { class: d === 'LONG' ? 'up' : 'down', text: d === 'LONG' ? '▲' : '▼' }) : null,
        cnt > 0 ? el('span', { class: 'num muted', text: String(cnt) }) : null,
      ]);
    }),
  ]);

  const reg = state.analysis?.regime;
  const regimeBar = el('div', { class: 'chart-regime-bar' }, [
    el('div', { class: 'meta-row' }, [
      el('strong', { text: 'Rezim:' }),
      el('span', { class: 'gold', text: reg ? reg.id : 'Menunggu data…' }),
      reg && reg.adx !== null ? el('span', { class: 'meta-sep', text: '·' }) : null,
      reg && reg.adx !== null ? el('span', { class: 'num', text: `ADX ${reg.adx.toFixed(1)}` }) : null,
      reg ? el('span', { class: 'meta-sep', text: '·' }) : null,
      reg ? el('span', { class: 'num', text: `ATR p${reg.atrPct}` }) : null,
      reg && reg.rec?.length ? el('span', { class: 'meta-sep', text: '·' }) : null,
      reg && reg.rec?.length ? el('span', { class: 'muted', text: `Cocok: ${reg.rec.map((r) => r.split('_')[1] || r).join(', ')}` }) : null,
    ]),
    state.analysis?.stale
      ? el('span', { class: 'down', style: { fontWeight: '600' }, text: 'Data basi — sinyal ditahan' })
      : el('span', { class: 'muted num', text: state.analysis?.ms !== undefined ? `${state.analysis.ms} ms · ${state.analysis.zone || ''}` : '' }),
  ]);

  // Chart Toolbar
  const chartToolbar = el('div', { class: 'chart-toolbar' }, [
    el('div', { class: 'row', style: { gap: '6px' } }, [
      el('select', {
        class: 'select',
        style: { width: 'auto', padding: '4px 8px', fontSize: '11.5px' },
        onChange: (e) => actions.setChartType(e.target.value),
      }, [
        ['candles', 'Candle'], ['ha', 'Heikin-Ashi'], ['line', 'Garis'], ['area', 'Area'],
      ].map(([v, l]) => el('option', { value: v, text: l, selected: state.chartType === v }))),
      el('select', {
        class: 'select',
        style: { width: 'auto', padding: '4px 8px', fontSize: '11.5px' },
        onChange: (e) => actions.setSubPane(e.target.value),
      }, [
        ['rsi', 'RSI(14)'], ['macd', 'MACD'], ['adx', 'ADX(14)'], ['atr', 'ATR(14)'], ['none', 'Tanpa Panel'],
      ].map(([v, l]) => el('option', { value: v, text: l, selected: state.subPane === v }))),
      ...[['ema', 'EMA'], ['smc', 'SMC'], ['bb', 'BB'], ['vwap', 'VWAP'], ['sessions', 'Sesi']].map(([k, l]) =>
        el('button', {
          class: `btn btn-sm ${state.overlays[k] ? 'btn-primary' : ''}`,
          text: l,
          onClick: () => actions.toggleOverlay(k),
        })
      ),
    ]),
    el('div', { class: 'row', style: { gap: '5px' } }, [
      el('button', {
        class: `btn btn-sm ${state.scaleMode === 'log' ? 'btn-primary' : ''}`,
        text: state.scaleMode === 'log' ? 'Log' : 'Lin',
        title: 'Toggle skala linear / log',
        onClick: () => actions.toggleScale(),
      }),
      el('div', { class: 'seg' }, [1, 2, 4].map((n) =>
        el('button', {
          class: `seg-btn ${state.chartLayout === n ? 'active' : ''}`,
          style: { height: '22px', padding: '0 7px', fontSize: '11px' },
          text: `${n}`,
          title: `Tata letak ${n} chart`,
          onClick: () => actions.setChartLayout(n),
        })
      )),
      el('button', {
        class: 'btn btn-sm btn-icon',
        title: 'Ekspor PNG',
        onClick: () => {
          const eng = chartEngines[state.focusedPane] || chartEngines[0];
          if (!eng) return;
          const a = document.createElement('a');
          a.href = eng.exportPng();
          a.download = `maditrade-${state.symbol}-${state.tf}.png`;
          a.click();
        },
      }, icon('camera', 14)),
      el('button', {
        class: 'btn btn-sm btn-icon',
        title: 'Segarkan data',
        onClick: () => actions.refreshActive(),
      }, icon('refresh', 14)),
    ]),
  ]);

  // Drawing rail
  const drawRail = el('div', { class: 'draw-rail' }, [
    ...DRAW_TOOLS.map((dt) =>
      el('button', {
        class: `draw-btn ${state.tool === dt.id ? 'active' : ''}`,
        title: dt.label,
        'aria-label': dt.label,
        onClick: (e) => {
          state.tool = dt.id;
          for (const eng of chartEngines) eng.setTool(dt.id);
          drawRail.querySelectorAll('.draw-btn').forEach((b) => b.classList.remove('active'));
          e.currentTarget?.classList?.add('active');
          actions.refreshUi();
        },
      }, icon(dt.id, 14))
    ),
    el('button', {
      class: `draw-btn ${state.magnet ? 'active' : ''}`,
      title: 'Magnet ke OHLC',
      onClick: () => {
        state.magnet = !state.magnet;
        for (const eng of chartEngines) eng.magnet = state.magnet;
        actions.refreshUi();
      },
    }, icon('magnet', 14)),
    el('button', {
      class: 'draw-btn',
      title: 'Hapus semua gambar simbol ini',
      onClick: () => actions.clearDrawings(),
    }, icon('trash', 14)),
  ]);

  // Multi-chart grid
  const paneTfs =
    state.chartLayout === 1 ? [state.tf] :
    state.chartLayout === 2 ? [state.tf, state.tf === 'H1' ? 'H4' : 'H1'] :
    ['M5', 'M15', 'H1', 'H4'];

  const chartGrid = el('div', { class: `chart-grid layout-${state.chartLayout}` });
  const activeSig = (state.analysis?.signals || []).find((s) => s.id === state.activeChartSignalId) || (state.analysis?.signals || [])[0] || null;

  paneTfs.forEach((ptf, idx) => {
    const hudOhlc = el('div', { class: 'chart-ohlc', text: 'Arahkan kursor untuk detail OHLC' });
    const hud = el('div', { class: 'chart-hud' }, [
      el('div', { class: 'meta-row', style: { fontWeight: '600', color: 'var(--text-primary)' } }, [
        el('span', { text: `${ins.label}` }),
        el('span', { class: 'meta-sep', text: '·' }),
        el('span', { class: 'gold', text: ptf }),
      ]),
      hudOhlc,
    ]);
    const canvas = el('canvas', { class: 'chart-canvas' });
    const cell = el('div', {
      class: `chart-cell ${idx === state.focusedPane ? 'focused' : ''}`,
      onClick: () => { state.focusedPane = idx; },
    }, [hud, canvas]);
    chartGrid.appendChild(cell);

    const eng = new ChartEngine(canvas, {
      tf: ptf,
      digits: ins.digits,
      pipSize: ins.pipSize,
      timezone: state.timezone,
      onCrosshair: (info) => {
        if (!info) {
          hudOhlc.textContent = '';
          return;
        }
        const c = info.candle;
        hudOhlc.textContent = `${info.timeText}  O ${fmtPrice(c.o, ins.digits)}  H ${fmtPrice(c.h, ins.digits)}  L ${fmtPrice(c.l, ins.digits)}  C ${fmtPrice(c.c, ins.digits)}  V ${fmtCompact(c.v)}`;
        if (chartEngines.length > 1) {
          for (const other of chartEngines) {
            if (other !== eng) other.syncCrosshairTime(c.t);
          }
        }
      },
      onDrawingsChange: (items) => {
        state.drawingsBySymbol[state.symbol] = items;
        saveDrawings(state.symbol, items).catch(() => {});
      },
      onRequestText: (cb) => openTextPrompt('Teks Anotasi Chart', 'Contoh: Zona Demand kuat', cb),
    });
    eng.chartType = state.chartType;
    eng.scaleMode = state.scaleMode;
    eng.subPane = state.chartLayout === 4 ? 'none' : state.subPane;
    eng.overlays = { ...state.overlays };
    eng.tool = state.tool;
    eng.magnet = state.magnet;
    const cs = currentCandles(state.symbol, ptf).length ? currentCandles(state.symbol, ptf) : currentCandles(state.symbol, state.tf);
    eng.setData(cs, { tf: ptf, digits: ins.digits, pipSize: ins.pipSize, timezone: state.timezone, resetView: true });
    if (ptf === state.tf) eng.setAnalysis(state.analysis);
    eng.setActiveSignal(activeSig);
    eng.setMt5Positions(state.mt5Positions.filter((p) => p.symbol.toUpperCase().includes(state.symbol.replace('/', ''))));
    eng.setDrawings(state.drawingsBySymbol[state.symbol] || []);
    chartEngines.push(eng);
  });

  const centerPanel = el('section', { class: 'panel col-center' }, [
    stratBar,
    regimeBar,
    chartToolbar,
    el('div', { class: 'chart-stage' }, [drawRail, chartGrid]),
  ]);

  // ── Right: Signal Card, Confluence, News/Calendar Summary ──
  const rightTabs = el('div', { class: 'tabs' }, [
    ['signal', 'Sinyal & Konfluensi'],
    ['news', 'Berita & Kal'],
  ].map(([k, l]) =>
    el('button', {
      class: `tab-btn ${state.rightTab === k ? 'active' : ''}`,
      text: l,
      onClick: () => { state.rightTab = k; actions.refreshUi(); },
    })
  ));

  const rightBody = el('div', { class: 'panel-body' });
  if (state.rightTab === 'signal') {
    const visibleSigs = (state.analysis?.signals || []).filter(
      (s) => state.selectedStratFilter === 'ALL' || s.strategy === state.selectedStratFilter
    );
    const ens = state.analysis?.ensemble;
    if (ens && ens.total > 0) {
      rightBody.appendChild(el('div', { style: { marginBottom: '12px', paddingBottom: '10px', borderBottom: '1px solid var(--border)' } }, [
        el('div', { class: 'row-between', style: { marginBottom: '6px' } }, [
          el('strong', { text: 'Konfluensi Strategi', style: { fontSize: '12px' } }),
          el('span', {
            class: ens.consensus === 'LONG' ? 'up' : ens.consensus === 'SHORT' ? 'down' : 'muted',
            style: { fontSize: '11.5px', fontWeight: '600' },
            text: ens.consensus ? `${ens.agreed}/${ens.total} sepakat ${ens.consensus}` : `${ens.agreed}/${ens.total} belum konsensus`,
          }),
        ]),
        ...ens.rows.map((r) =>
          el('div', { class: 'conf-row' }, [
            el('span', { class: 'muted', text: r.strategy.replace(/^S\d+_/, '') }),
            el('div', { class: 'conf-track' }, [
              el('div', { class: `conf-fill ${r.dir === 'LONG' ? 'long' : 'short'}`, style: { width: `${Math.min(100, r.score)}%` } }),
            ]),
            el('span', { class: `num ${r.dir === 'LONG' ? 'up' : 'down'}`, style: { textAlign: 'right' }, text: `${r.score}` }),
          ])
        ),
        el('div', { class: 'subtle', style: { fontSize: '10.5px', marginTop: '4px' }, text: 'Skor daftar periksa berbasis aturan, bukan probabilitas.' }),
      ]));
    }

    if (!visibleSigs.length) {
      rightBody.appendChild(el('div', { class: 'state-box' }, [
        el('div', { text: t('no_signals') }),
        el('div', { class: 'subtle', style: { fontSize: '11.5px' }, text: `Ambang skor saat ini: ${state.minScore}. Ubah filter atau strategi di halaman Strategi.` }),
        (state.analysis?.rejected || []).length
          ? el('div', { class: 'muted', style: { fontSize: '11px', marginTop: '6px' }, text: `${state.analysis.rejected.length} kandidat ditolak filter: ${state.analysis.rejected[0].rejectReasons?.[0] || ''}` })
          : null,
      ]));
    } else {
      for (const sig of visibleSigs) {
        const calc = calculatePositionSize({
          balance: state.riskBalance,
          riskPct: state.riskPct,
          entry: sig.entry,
          sl: sig.sl,
          tp: sig.tp?.[0],
          pipSize: ins.pipSize,
          contractSize: ins.contractSize,
          assetClass: ins.assetClass,
        });
        rightBody.appendChild(el('article', { class: 'sig-item' }, [
          el('div', { class: 'sig-top' }, [
            el('div', { class: 'row', style: { gap: '6px' } }, [
              el('strong', { class: sig.dir === 'LONG' ? 'up' : 'down', text: sig.dir }),
              el('span', { style: { fontWeight: '600' }, text: sig.symbol }),
              el('span', { class: 'meta-sep', text: '·' }),
              el('span', { class: 'muted', style: { fontSize: '11.5px' }, text: sig.strategy }),
            ]),
            el('span', { class: `num ${sig.grade === 'A' ? 'grade-a' : sig.grade === 'B' ? 'grade-b' : 'grade-c'}`, text: `Grade ${sig.grade} · ${sig.score}` }),
          ]),
          el('div', { class: 'meta-row' }, [
            el('span', { text: sig.model }),
            el('span', { class: 'meta-sep', text: '·' }),
            el('span', { text: sig.mode }),
            el('span', { class: 'meta-sep', text: '·' }),
            el('span', { text: sig.entryType }),
          ]),
          el('div', { class: 'sig-levels' }, [
            el('div', null, [el('div', { class: 'sig-kv-label', text: 'Entry' }), el('div', { class: 'sig-kv-val num gold', text: fmtPrice(sig.entry, ins.digits) })]),
            el('div', null, [el('div', { class: 'sig-kv-label', text: 'SL' }), el('div', { class: 'sig-kv-val num down', text: fmtPrice(sig.sl, ins.digits) })]),
            el('div', null, [el('div', { class: 'sig-kv-label', text: `TP1 (${sig.rr.toFixed(2)}R)` }), el('div', { class: 'sig-kv-val num up', text: fmtPrice(sig.tp?.[0], ins.digits) })]),
          ]),
          el('div', { class: 'meta-row num', style: { fontSize: '11px' } }, [
            el('span', { text: `SL: ${calc.slPips.toFixed(1)} pips` }),
            el('span', { class: 'meta-sep', text: '·' }),
            el('span', { text: `Est. ${calc.lots.toFixed(ins.assetClass === 'crypto' ? 4 : 2)} ${calc.unitLabel}` }),
            el('span', { class: 'meta-sep', text: '·' }),
            el('span', { text: `Sumber: ${sig.source}` }),
          ]),
          el('ul', { class: 'sig-reasons' }, (sig.reasons || []).map((r) => el('li', { text: r }))),
          el('div', { class: 'row-between' }, [
            el('span', { class: 'subtle', style: { fontSize: '10.5px' }, text: `Terbit ${formatTime(sig.createdAt, state.timezone, false)}` }),
            el('button', {
              class: 'btn btn-sm',
              text: t('btn_view_chart'),
              onClick: () => {
                state.activeChartSignalId = sig.id;
                for (const eng of chartEngines) eng.setActiveSignal(sig);
              },
            }),
          ]),
        ]));
      }
    }
  } else {
    // News & Calendar quick view
    rightBody.appendChild(el('div', { class: 'stack' }, [
      el('div', null, [
        el('div', { class: 'row-between', style: { marginBottom: '6px' } }, [
          el('strong', { style: { fontSize: '12px' }, text: 'Kalender Ekonomi Pekan Ini' }),
          el('button', { class: 'btn btn-sm btn-ghost', text: 'Semua', onClick: () => actions.navigate('news') }),
        ]),
        state.calendarEvents.length
          ? el('div', { class: 'stack', style: { gap: '6px' } }, state.calendarEvents.slice(0, 6).map((ev) =>
              el('div', { style: { paddingBottom: '6px', borderBottom: '1px solid var(--border)' } }, [
                el('div', { class: 'row-between', style: { fontSize: '11.5px' } }, [
                  el('span', { class: ev.impact === 'High' ? 'impact-high' : ev.impact === 'Medium' ? 'impact-medium' : 'impact-low', text: `${ev.country} · ${ev.impact}` }),
                  el('span', { class: 'num muted', text: formatTime(ev.ts, state.timezone, false) }),
                ]),
                el('div', { style: { fontSize: '12px' }, text: ev.title }),
              ])
            ))
          : el('div', { class: 'muted', style: { fontSize: '11.5px' }, text: state.calendarError || 'Kalender belum dimuat.' }),
      ]),
      el('div', { class: 'divider' }),
      el('div', null, [
        el('strong', { style: { fontSize: '12px', display: 'block', marginBottom: '6px' }, text: 'Berita Terbaru' }),
        state.news.length
          ? el('div', null, state.news.slice(0, 6).map((n) =>
              el('div', { class: 'news-item' }, [
                el('a', { class: 'news-title', href: n.url, target: '_blank', rel: 'noopener noreferrer', text: n.title }),
                el('div', { class: 'meta-row' }, [
                  el('span', { text: n.source }),
                  el('span', { class: 'meta-sep', text: '·' }),
                  el('span', { class: n.impact === 'HIGH' ? 'impact-high' : '', text: n.breaking ? 'BREAKING' : n.impact }),
                  el('span', { class: 'meta-sep', text: '·' }),
                  el('span', { text: fmtAge(n.ts) }),
                ]),
              ])
            ))
          : el('div', { class: 'muted', style: { fontSize: '11.5px' }, text: 'Belum ada berita dimuat.' }),
      ]),
    ]));
  }

  const rightPanel = el('aside', { class: 'panel col-right' }, [
    el('div', { class: 'panel-head', style: { padding: '4px 12px' } }, rightTabs),
    rightBody,
  ]);

  // ── Bottom Dock Panel ──
  const bottomTabs = el('div', { class: 'tabs' }, [
    ['signals', `Sinyal (${state.signalHistory.length})`],
    ['mt5', `Posisi MT5 (${state.mt5Positions.length})`],
    ['backtest', 'Ringkasan Backtest'],
    ['journal', `Jurnal (${state.journal.length})`],
    ['news', 'Berita'],
  ].map(([k, l]) =>
    el('button', {
      class: `tab-btn ${state.bottomTab === k ? 'active' : ''}`,
      text: l,
      onClick: () => { state.bottomTab = k; actions.refreshUi(); },
    })
  ));

  const bottomBody = el('div', { class: 'panel-body tight' });
  if (state.bottomTab === 'signals') {
    if (!state.signalHistory.length) {
      bottomBody.appendChild(el('div', { class: 'state-box', text: 'Riwayat forward-test sinyal masih kosong. Sinyal baru yang terbit otomatis diselesaikan oleh candle berikutnya.' }));
    } else {
      bottomBody.appendChild(el('div', { class: 'table-wrap' }, [
        el('table', { class: 'dt' }, [
          el('thead', null, el('tr', null, [
            el('th', { text: 'Waktu' }), el('th', { text: 'Simbol' }), el('th', { text: 'Strategi' }),
            el('th', { text: 'Arah' }), el('th', { class: 'num', text: 'Entry' }), el('th', { class: 'num', text: 'SL' }),
            el('th', { class: 'num', text: 'TP1' }), el('th', { class: 'num', text: 'Skor' }), el('th', { text: 'Status' }),
          ])),
          el('tbody', null, state.signalHistory.slice(0, 40).map((s) =>
            el('tr', null, [
              el('td', { class: 'num muted', text: formatTime(s.createdAt, state.timezone, false) }),
              el('td', { text: s.symbol }),
              el('td', { text: s.strategy }),
              el('td', { class: s.dir === 'LONG' ? 'up' : 'down', text: s.dir }),
              el('td', { class: 'num', text: fmtPrice(s.entry, ins.digits) }),
              el('td', { class: 'num', text: fmtPrice(s.sl, ins.digits) }),
              el('td', { class: 'num', text: fmtPrice(s.tp?.[0], ins.digits) }),
              el('td', { class: 'num', text: `${s.grade} ${s.score}` }),
              el('td', { text: s.status }),
            ])
          )),
        ]),
      ]));
    }
  } else if (state.bottomTab === 'mt5') {
    const acc = state.mt5Account;
    const headerNote = acc
      ? el('div', { class: `banner ${acc.mode === 'real' ? 'danger' : 'info'}`, style: { marginBottom: '6px' } }, [
          el('span', { text: `AKUN MT5 ${String(acc.mode || '').toUpperCase()} (${acc.login || '—'}) · Saldo ${fmtPrice(acc.balance, 2)} ${acc.currency || ''} · Ekuitas ${fmtPrice(acc.equity, 2)} · Margin Bebas ${fmtPrice(acc.freeMargin, 2)}` }),
          acc.mode === 'real' ? el('strong', { text: 'PERINGATAN: Akun Real (baca-saja)' }) : null,
        ])
      : null;
    if (headerNote) bottomBody.appendChild(headerNote);
    if (!state.mt5Positions.length) {
      bottomBody.appendChild(el('div', { class: 'state-box' }, [
        el('div', { text: state.mt5Account ? 'Tidak ada posisi terbuka pada akun MT5.' : 'Jembatan MT5 lokal belum terhubung (baca-saja).' }),
        !state.mt5Account ? el('button', { class: 'btn btn-sm btn-primary', text: t('btn_connect_mt5'), onClick: () => actions.connectMt5() }) : null,
      ]));
    } else {
      bottomBody.appendChild(el('div', { class: 'table-wrap' }, [
        el('table', { class: 'dt' }, [
          el('thead', null, el('tr', null, [
            el('th', { text: 'Ticket' }), el('th', { text: 'Simbol' }), el('th', { text: 'Tipe' }),
            el('th', { class: 'num', text: 'Volume' }), el('th', { class: 'num', text: 'Buka' }),
            el('th', { class: 'num', text: 'SL' }), el('th', { class: 'num', text: 'TP' }), el('th', { class: 'num', text: 'Profit' }),
          ])),
          el('tbody', null, state.mt5Positions.map((p) =>
            el('tr', null, [
              el('td', { class: 'num', text: p.ticket }),
              el('td', { text: p.symbol }),
              el('td', { class: p.type === 'BUY' ? 'up' : 'down', text: p.type }),
              el('td', { class: 'num', text: p.volume }),
              el('td', { class: 'num', text: p.open }),
              el('td', { class: 'num', text: p.sl || '—' }),
              el('td', { class: 'num', text: p.tp || '—' }),
              el('td', { class: `num ${p.profit >= 0 ? 'up' : 'down'}`, text: fmtPrice(p.profit, 2) }),
            ])
          )),
        ]),
      ]));
    }
  } else if (state.bottomTab === 'backtest') {
    const bt = state.backtestResult;
    if (!bt) {
      bottomBody.appendChild(el('div', { class: 'state-box' }, [
        el('div', { text: 'Belum ada hasil backtest pada sesi ini.' }),
        el('button', { class: 'btn btn-sm btn-primary', text: 'Buka Backtest & Replay', onClick: () => actions.navigate('backtest') }),
      ]));
    } else {
      const m = bt.metrics;
      const cv = el('canvas', { class: 'equity-canvas', style: { height: '120px' } });
      bottomBody.appendChild(el('div', { style: { padding: '6px 10px' } }, [
        el('div', { class: 'meta-row num', style: { marginBottom: '6px' } }, [
          el('span', { text: `Sampel: ${m.filled}` }),
          el('span', { class: 'meta-sep', text: '·' }),
          el('span', { text: `Total: ${m.totalR.toFixed(2)}R` }),
          el('span', { class: 'meta-sep', text: '·' }),
          el('span', { text: `PF: ${m.profitFactor.toFixed(2)}` }),
          el('span', { class: 'meta-sep', text: '·' }),
          el('span', { text: `DD Maks: ${m.maxDrawdownR.toFixed(2)}R` }),
          m.smallSample ? el('span', { class: 'warn', text: ' · Sampel < 30' }) : null,
        ]),
        cv,
      ]));
      requestAnimationFrame(() => renderEquityCurve(cv, bt.equity));
    }
  } else if (state.bottomTab === 'journal') {
    if (!state.journal.length) {
      bottomBody.appendChild(el('div', { class: 'state-box' }, [
        el('div', { text: 'Jurnal masih kosong.' }),
        el('button', { class: 'btn btn-sm', text: 'Buka Jurnal & Kalkulator', onClick: () => actions.navigate('journal') }),
      ]));
    } else {
      bottomBody.appendChild(el('div', { class: 'table-wrap' }, [
        el('table', { class: 'dt' }, [
          el('thead', null, el('tr', null, [
            el('th', { text: 'Tanggal' }), el('th', { text: 'Simbol' }), el('th', { text: 'Arah' }),
            el('th', { class: 'num', text: 'Hasil (R)' }), el('th', { text: 'Catatan' }),
          ])),
          el('tbody', null, state.journal.slice(0, 20).map((j) =>
            el('tr', null, [
              el('td', { class: 'num muted', text: formatTime(j.createdAt, state.timezone, true) }),
              el('td', { text: j.symbol }),
              el('td', { class: j.dir === 'LONG' ? 'up' : 'down', text: j.dir }),
              el('td', { class: `num ${j.r >= 0 ? 'up' : 'down'}`, text: Number.isFinite(Number(j.r)) ? `${Number(j.r).toFixed(2)}R` : '—' }),
              el('td', { text: (j.note || '').slice(0, 60) }),
            ])
          )),
        ]),
      ]));
    }
  } else {
    bottomBody.appendChild(el('div', { style: { padding: '6px 10px' } },
      state.news.length
        ? state.news.slice(0, 8).map((n) =>
            el('div', { class: 'row-between', style: { padding: '4px 0', borderBottom: '1px solid var(--border)', fontSize: '12px' } }, [
              el('a', { href: n.url, target: '_blank', rel: 'noopener noreferrer', text: n.title }),
              el('span', { class: 'muted', style: { fontSize: '11px' }, text: `${n.source} · ${fmtAge(n.ts)}` }),
            ])
          )
        : [el('div', { class: 'state-box', text: 'Tidak ada berita dimuat.' })]
    ));
  }

  const bottomPanel = el('section', { class: 'panel row-bottom' }, [
    el('div', { class: 'panel-head', style: { padding: '4px 12px' } }, [
      bottomTabs,
      el('span', { class: 'subtle', style: { fontSize: '11px' }, text: state.mt5Account ? `Ekuitas ${fmtPrice(state.mt5Account.equity, 2)}` : 'Mode baca-saja' }),
    ]),
    bottomBody,
  ]);

  // Splitters (resizable & persisted)
  const splitLeft = el('div', { class: 'splitter split-left', title: 'Geser lebar panel kiri' });
  const splitRight = el('div', { class: 'splitter split-right', title: 'Geser lebar panel kanan' });
  const splitBottom = el('div', { class: 'splitter split-bottom', title: 'Geser tinggi panel bawah' });

  const bindSplit = (handle, axis, prop, min, max, invert = false) => {
    const down = (e) => {
      e.preventDefault();
      handle.classList.add('dragging');
      const start = axis === 'x' ? e.clientX : e.clientY;
      const startVal = state.layoutSizes[prop];
      const move = (ev) => {
        const cur = axis === 'x' ? ev.clientX : ev.clientY;
        const delta = invert ? start - cur : cur - start;
        state.layoutSizes[prop] = Math.max(min, Math.min(max, startVal + delta));
        grid.style.setProperty(prop === 'left' ? '--col-left' : prop === 'right' ? '--col-right' : '--row-bottom', `${state.layoutSizes[prop]}px`);
      };
      const up = () => {
        handle.classList.remove('dragging');
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        actions.saveLayoutSizes();
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    };
    handle.addEventListener('pointerdown', down);
    resizeCleanup.push(() => handle.removeEventListener('pointerdown', down));
  };
  bindSplit(splitLeft, 'x', 'left', 190, 380, false);
  bindSplit(splitRight, 'x', 'right', 250, 440, true);
  bindSplit(splitBottom, 'y', 'bottom', 130, 360, true);

  const backdrop = el('div', {
    class: `drawer-backdrop ${state.drawerOpen ? 'open' : ''}`,
    onClick: () => actions.toggleDrawer(false),
  });

  grid.append(leftPanel, splitLeft, centerPanel, splitRight, rightPanel, splitBottom, bottomPanel);
  root.append(controlsBar, grid, backdrop);

  // News ticker tape (only when real news is loaded)
  if (state.news.length) {
    const items = state.news.slice(0, 12);
    const track = el('div', { class: 'ticker-track' },
      [...items, ...items].map((n) =>
        el('span', null, [
          n.impact === 'HIGH' ? el('strong', { class: 'down', text: '[HIGH] ' }) : null,
          document.createTextNode(`${n.title} (${n.source})`),
        ])
      )
    );
    root.appendChild(el('div', { class: 'news-ticker' }, track));
  }

  return root;
}

export function pushLiveDataToCharts() {
  const ins = getInstrument();
  const activeSig = (state.analysis?.signals || []).find((s) => s.id === state.activeChartSignalId) || (state.analysis?.signals || [])[0] || null;
  for (const eng of chartEngines) {
    const cs = currentCandles(state.symbol, eng.tf).length ? currentCandles(state.symbol, eng.tf) : currentCandles(state.symbol, state.tf);
    eng.setData(cs, { digits: ins.digits, pipSize: ins.pipSize, timezone: state.timezone });
    if (eng.tf === state.tf) eng.setAnalysis(state.analysis);
    eng.setActiveSignal(activeSig);
    eng.setMt5Positions(state.mt5Positions.filter((p) => p.symbol.toUpperCase().includes(state.symbol.replace('/', ''))));
  }
}
