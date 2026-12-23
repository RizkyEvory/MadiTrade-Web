import { el, clear } from '../util/dom.js';
import { state, getInstrument, currentCandles } from '../state.js';
import { STRATEGY_META_LIST, APP_NAME, APP_VERSION, APP_AUTHOR, APP_REPO } from '../constants.js';
import { DEFAULT_MODES } from '../engine/modes.js';
import { validateCustomStrategy } from '../engine/strategies/custom.js';
import { renderEquityCurve } from '../chart/equity.js';
import { fmtPrice, fmtAge, toCSV, downloadFile } from '../util/format.js';
import { formatTime } from '../util/time.js';
import { calculatePositionSize } from '../util/risk.js';
import { buildCorrelationMatrix } from '../util/stats.js';
import {
  getVaultMeta, rememberSessionUnlock, destroyVault, listKeysMasked,
  addApiKey, removeApiKey, getRotationEnabled, setRotationEnabled,
  getVaultConfig, saveVaultConfig,
} from '../data/keys.js';
import { getSiteHitStats } from '../data/scheduler.js';
import { testTwelveDataKey } from '../data/twelvedata.js';
import { testFinnhubKey } from '../data/finnhub.js';
import { requestNotificationPermission, notificationSupport, toggleWakeLock } from '../util/notify.js';
import { exportAllData, importAllData } from '../store/db.js';
import { toast } from './components.js';
import { ChartEngine } from '../chart/engine.js';

let replayEngine = null;
let replayTimer = null;

export function cleanupSecondaryViews() {
  if (replayTimer) { clearInterval(replayTimer); replayTimer = null; }
  if (replayEngine) { replayEngine.destroy(); replayEngine = null; }
}

/* ───────────── STRATEGIES & NO-CODE JSON BUILDER ───────────── */
export function renderStrategiesView(actions) {
  const wrap = el('div', { class: 'page-wrap' });
  wrap.appendChild(el('div', { class: 'row-between' }, [
    el('h2', { text: 'Strategi & Pembuat Aturan JSON' }),
    el('span', { class: 'muted', style: { fontSize: '12px' }, text: 'Semua strategi deterministik, hanya candle tertutup, tanpa repaint.' }),
  ]));

  const listPanel = el('div', { class: 'panel' }, [
    el('div', { class: 'panel-head' }, el('div', { class: 'panel-title', text: 'Strategi Bawaan (S1–S8)' })),
    el('div', { class: 'panel-body' }, [
      ...STRATEGY_META_LIST.map((m) => {
        const enabled = state.enabledStrategies.includes(m.id);
        return el('div', { class: 'toggle-row', style: { borderBottom: '1px solid var(--border)' } }, [
          el('div', null, [
            el('div', { style: { fontWeight: '600' }, text: `${m.short} · ${m.name}` }),
            el('div', { class: 'muted', style: { fontSize: '11.5px' }, text: `Mode: ${m.modes.join(', ')} · Rezim cocok: ${m.regimes.join(', ')}` }),
          ]),
          el('input', {
            type: 'checkbox',
            checked: enabled,
            onChange: (e) => actions.toggleStrategy(m.id, e.target.checked),
          }),
        ]);
      }),
      el('div', { class: 'form-grid', style: { marginTop: '12px' } }, [
        el('div', { class: 'field' }, [
          el('label', { class: 'field-label', text: 'Ambang Skor Tampil (50–90)' }),
          el('input', {
            class: 'input num', type: 'number', min: '40', max: '95', value: String(state.minScore),
            onChange: (e) => actions.setMinScore(Math.max(40, Math.min(95, parseInt(e.target.value, 10) || 65))),
          }),
        ]),
        el('div', { class: 'field' }, [
          el('label', { class: 'field-label', text: 'SMC Model 3 (Silver Bullet, eksperimental)' }),
          el('div', { class: 'toggle-row' }, [
            el('span', { class: 'muted', style: { fontSize: '12px' }, text: 'Bawaan mati' }),
            el('input', {
              type: 'checkbox',
              checked: Boolean(state.modeOverrides?.[state.mode]?.silverBullet),
              onChange: (e) => actions.setModeOverride(state.mode, 'silverBullet', e.target.checked),
            }),
          ]),
        ]),
      ]),
    ]),
  ]);

  // JSON Strategy Builder
  const jsonArea = el('textarea', {
    class: 'textarea',
    style: { minHeight: '220px' },
    value: JSON.stringify(state.customStrategies[0], null, 2),
  });
  const valMsg = el('div', { class: 'muted', style: { fontSize: '12px' }, text: 'Interpreter JSON ketat — tanpa eval(), tanpa new Function().' });

  const builderPanel = el('div', { class: 'panel' }, [
    el('div', { class: 'panel-head' }, [
      el('div', { class: 'panel-title', text: 'Pembuat Strategi Tanpa Kode (JSON)' }),
      el('div', { class: 'row', style: { gap: '4px' } },
        state.customStrategies.slice(0, 3).map((p) =>
          el('button', {
            class: 'btn btn-sm',
            text: p.name.split(' ')[0],
            onClick: () => { jsonArea.value = JSON.stringify(p, null, 2); },
          })
        )
      ),
    ]),
    el('div', { class: 'panel-body stack' }, [
      jsonArea,
      valMsg,
      el('div', { class: 'row' }, [
        el('button', {
          class: 'btn btn-primary',
          text: 'Validasi & Simpan',
          onClick: () => {
            try {
              const parsed = JSON.parse(jsonArea.value);
              const check = validateCustomStrategy(parsed);
              if (!check.ok) {
                valMsg.className = 'down';
                valMsg.textContent = `Ditolak: ${check.error}`;
                return;
              }
              const saved = { ...parsed, id: parsed.id || `cust_${Date.now()}` };
              actions.saveCustomStrategy(saved);
              valMsg.className = 'up';
              valMsg.textContent = `Valid & tersimpan: "${saved.name}".`;
              toast('Strategi kustom tersimpan.', 'ok');
            } catch (err) {
              valMsg.className = 'down';
              valMsg.textContent = `JSON tidak valid: ${err.message}`;
            }
          },
        }),
        el('button', {
          class: 'btn',
          text: 'Ekspor JSON',
          onClick: () => downloadFile('maditrade-custom-strategy.json', jsonArea.value),
        }),
      ]),
    ]),
  ]);

  wrap.appendChild(el('div', { class: 'two-col' }, [listPanel, builderPanel]));

  // Mode parameter table
  const m = DEFAULT_MODES[state.mode];
  wrap.appendChild(el('div', { class: 'panel' }, [
    el('div', { class: 'panel-head' }, el('div', { class: 'panel-title', text: `Ringkasan Parameter Mode (${m.label})` })),
    el('div', { class: 'panel-body table-wrap' }, [
      el('table', { class: 'dt' }, [
        el('tbody', null, [
          ['Interval Bias HTF', m.htfBias.join(' & ')],
          ['Interval Struktur / Entry', `${m.structureTf} / ${m.entryTf}`],
          ['Fraktal Internal / Swing', `${m.fractalInternal} / ${m.fractalSwing}`],
          ['Displacement (×ATR) / FVG min (×ATR)', `${m.displacementAtr} / ${m.minFvgAtr}`],
          ['Minimal R:R', `${m.minRR}`],
          ['Blackout Berita High', `-${m.newsBlackoutBefore} / +${m.newsBlackoutAfter} mnt (${m.newsAction})`],
          ['Maks Sinyal / Simbol / Hari', `${m.maxSignalsPerDay}`],
          ['Filter Killzone', m.killzoneMode],
        ].map(([k, v]) => el('tr', null, [el('td', { class: 'muted', text: k }), el('td', { class: 'num', text: v })]))),
      ]),
    ]),
  ]));
  return wrap;
}

/* ───────────── BACKTEST, OPTIMIZE, MONTE CARLO & REPLAY ───────────── */
export function renderBacktestView(actions) {
  cleanupSecondaryViews();
  const wrap = el('div', { class: 'page-wrap' });
  const stratSel = el('select', { class: 'select', style: { width: 'auto' } },
    STRATEGY_META_LIST.map((m) => el('option', { value: m.id, text: `${m.short} — ${m.name}` }))
  );
  const spreadInp = el('input', { class: 'input num', type: 'number', step: '0.00001', value: '0', style: { width: '110px' } });
  const commInp = el('input', { class: 'input num', type: 'number', step: '0.01', value: '0.02', style: { width: '80px' } });
  const slipInp = el('input', { class: 'input num', type: 'number', step: '0.01', value: '0.02', style: { width: '80px' } });

  wrap.appendChild(el('div', { class: 'row-between' }, [
    el('h2', { text: 'Backtest, Optimasi, Monte Carlo & Replay' }),
    el('span', { class: 'muted num', style: { fontSize: '12px' }, text: `${state.symbol} · ${state.tf} · ${currentCandles().length} candle` }),
  ]));

  wrap.appendChild(el('div', { class: 'panel' }, [
    el('div', { class: 'panel-body row' }, [
      el('div', { class: 'field', style: { width: 'auto' } }, [el('label', { class: 'field-label', text: 'Strategi' }), stratSel]),
      el('div', { class: 'field', style: { width: 'auto' } }, [el('label', { class: 'field-label', text: 'Spread (harga)' }), spreadInp]),
      el('div', { class: 'field', style: { width: 'auto' } }, [el('label', { class: 'field-label', text: 'Komisi (R)' }), commInp]),
      el('div', { class: 'field', style: { width: 'auto' } }, [el('label', { class: 'field-label', text: 'Slippage (R)' }), slipInp]),
      el('button', {
        class: 'btn btn-primary',
        style: { marginTop: '18px' },
        text: 'Jalankan Backtest',
        onClick: () => actions.runBacktest({
          strategyId: stratSel.value,
          spread: parseFloat(spreadInp.value) || 0,
          commissionR: parseFloat(commInp.value) || 0,
          slippageR: parseFloat(slipInp.value) || 0,
        }),
      }),
      el('button', {
        class: 'btn',
        style: { marginTop: '18px' },
        text: 'Bandingkan Semua',
        onClick: () => actions.compareStrategies(),
      }),
      el('button', {
        class: 'btn',
        style: { marginTop: '18px' },
        text: state.optimizeRunning ? `Optimasi ${Math.round(state.optimizeProgress * 100)}%` : 'Optimasi IS/OOS',
        onClick: () => actions.runOptimize(stratSel.value),
      }),
      state.backtestResult ? el('button', {
        class: 'btn',
        style: { marginTop: '18px' },
        text: 'Uji Monte Carlo',
        onClick: () => actions.runMonteCarlo(),
      }) : null,
    ]),
  ]));

  const bt = state.backtestResult;
  if (bt) {
    const m = bt.metrics;
    const eqCanvas = el('canvas', { class: 'equity-canvas' });
    wrap.appendChild(el('div', { class: 'panel' }, [
      el('div', { class: 'panel-head' }, [
        el('div', { class: 'panel-title', text: 'Laporan Backtest (Tanpa Look-Ahead)' }),
        el('div', { class: 'row', style: { gap: '6px' } }, [
          el('button', {
            class: 'btn btn-sm', text: 'CSV',
            onClick: () => downloadFile(`backtest-${state.symbol}.csv`, toCSV(bt.trades.map((tr) => ({
              time: new Date(tr.createdAt).toISOString(), dir: tr.dir, entry: tr.entry, sl: tr.sl, tp1: tr.tp?.[0], status: tr.status, netR: tr.netR.toFixed(3),
            }))), 'text/csv'),
          }),
          el('button', {
            class: 'btn btn-sm', text: 'JSON',
            onClick: () => downloadFile(`backtest-${state.symbol}.json`, JSON.stringify(bt, null, 2)),
          }),
        ]),
      ]),
      el('div', { class: 'panel-body stack' }, [
        bt.warning ? el('div', { class: 'banner warn', text: bt.warning }) : null,
        el('div', { class: 'kpi-grid' }, [
          ['Transaksi', String(m.filled)],
          ['Win Rate (Sampel)', `${m.winRate.toFixed(1)}%`],
          ['Interval Wilson 95%', `${m.wilsonLow.toFixed(1)}%–${m.wilsonHigh.toFixed(1)}%`],
          ['Total R', `${m.totalR >= 0 ? '+' : ''}${m.totalR.toFixed(2)}R`],
          ['Expectancy', `${m.expectancy.toFixed(3)}R`],
          ['Profit Factor', m.profitFactor.toFixed(2)],
          ['Drawdown Maks', `${m.maxDrawdownR.toFixed(2)}R`],
          ['Rentetan Rugi Maks', String(m.maxLossStreak)],
        ].map(([k, v]) => el('div', { class: 'kpi-item' }, [el('div', { class: 'kpi-label', text: k }), el('div', { class: 'kpi-value num', text: v })]))),
        eqCanvas,
        el('div', { class: 'subtle', style: { fontSize: '11px' }, text: 'Aturan konservatif: limit terisi saat tersentuh; SL diutamakan bila SL dan TP tercapai pada candle yang sama. Kinerja historis tidak menjamin hasil masa depan.' }),
      ]),
    ]));
    requestAnimationFrame(() => renderEquityCurve(eqCanvas, bt.equity));
  }

  // Monte Carlo result
  if (state.monteCarloResult) {
    const mc = state.monteCarloResult;
    wrap.appendChild(el('div', { class: 'panel' }, [
      el('div', { class: 'panel-head' }, el('div', { class: 'panel-title', text: 'Sebaran Uji Monte Carlo' })),
      el('div', { class: 'panel-body' }, mc.ok
        ? el('div', { class: 'kpi-grid' }, [
            ['Iterasi', String(mc.iterations)],
            ['DD Median (P50)', `${mc.ddP50.toFixed(2)}R`],
            ['DD Buruk (P95)', `${mc.ddP95.toFixed(2)}R`],
            ['DD Maks', `${mc.ddMax.toFixed(2)}R`],
            ['Hasil P5', `${mc.finalP5.toFixed(2)}R`],
            ['Hasil P50', `${mc.finalP50.toFixed(2)}R`],
            ['Hasil P95', `${mc.finalP95.toFixed(2)}R`],
          ].map(([k, v]) => el('div', { class: 'kpi-item' }, [el('div', { class: 'kpi-label', text: k }), el('div', { class: 'kpi-value num', text: v })])))
        : el('div', { class: 'muted', text: mc.reason })),
    ]));
  }

  // Optimization IS/OOS Heatmap
  if (state.optimizeResult) {
    const opt = state.optimizeResult;
    const hm = el('div', { class: 'heatmap', style: { gridTemplateColumns: `repeat(${opt.minScores.length}, 1fr)` } });
    for (const g of opt.grid) {
      const col = g.isTotalR > 2 ? 'rgba(46,189,133,0.75)' : g.isTotalR > 0 ? 'rgba(46,189,133,0.4)' : g.isTotalR < -2 ? 'rgba(246,70,93,0.7)' : 'rgba(246,70,93,0.35)';
      hm.appendChild(el('div', {
        class: 'hm-cell',
        style: { background: col },
        title: `RR ${g.minRR}, Skor ${g.minScore} | IS: ${g.isTotalR.toFixed(2)}R (${g.isN}) | OOS: ${g.oosTotalR.toFixed(2)}R (${g.oosN})`,
        text: `${g.isTotalR.toFixed(1)}R`,
      }));
    }
    wrap.appendChild(el('div', { class: 'panel' }, [
      el('div', { class: 'panel-head' }, el('div', { class: 'panel-title', text: 'Peta Panas Stabilitas Optimasi (IS 70% / OOS 30%)' })),
      el('div', { class: 'panel-body stack' }, [
        opt.overfitWarning ? el('div', { class: 'banner warn', text: opt.overfitWarning }) : null,
        hm,
        opt.best ? el('div', { class: 'muted num', style: { fontSize: '12px' }, text: `Titik IS tertinggi: minRR=${opt.best.minRR}, minScore=${opt.best.minScore} → IS ${opt.best.isTotalR.toFixed(2)}R (${opt.best.isN}) · OOS ${opt.best.oosTotalR.toFixed(2)}R (${opt.best.oosN})` }) : null,
      ]),
    ]));
  }

  // Strategy comparison table
  if (state.compareResult) {
    wrap.appendChild(el('div', { class: 'panel' }, [
      el('div', { class: 'panel-head' }, el('div', { class: 'panel-title', text: 'Perbandingan Seluruh Strategi pada Data yang Sama' })),
      el('div', { class: 'panel-body table-wrap' }, [
        el('table', { class: 'dt' }, [
          el('thead', null, el('tr', null, [
            el('th', { text: 'Strategi' }), el('th', { class: 'num', text: 'Sampel' }),
            el('th', { class: 'num', text: 'WR%' }), el('th', { class: 'num', text: 'Total R' }),
            el('th', { class: 'num', text: 'PF' }), el('th', { class: 'num', text: 'DD Maks' }),
          ])),
          el('tbody', null, state.compareResult.map((row) =>
            el('tr', null, [
              el('td', { text: `${row.short} — ${row.name}` }),
              el('td', { class: 'num', text: row.metrics.filled }),
              el('td', { class: 'num', text: `${row.metrics.winRate.toFixed(1)}%` }),
              el('td', { class: `num ${row.metrics.totalR >= 0 ? 'up' : 'down'}`, text: `${row.metrics.totalR.toFixed(2)}R` }),
              el('td', { class: 'num', text: row.metrics.profitFactor.toFixed(2) }),
              el('td', { class: 'num', text: `${row.metrics.maxDrawdownR.toFixed(2)}R` }),
            ])
          )),
        ]),
      ]),
    ]));
  }

  // Candle-by-Candle Replay Trainer
  const allCandles = currentCandles();
  const repCanvas = el('canvas', { class: 'chart-canvas', style: { height: '260px' } });
  const repStatus = el('span', { class: 'num muted', text: allCandles.length ? `Bar ${Math.min(state.replayIndex || 60, allCandles.length)} / ${allCandles.length}` : 'Tidak ada data' });

  const drawReplaySlice = () => {
    if (!replayEngine || !allCandles.length) return;
    const idx = Math.max(30, Math.min(allCandles.length, state.replayIndex || Math.min(80, allCandles.length)));
    state.replayIndex = idx;
    const ins = getInstrument();
    replayEngine.setData(allCandles.slice(0, idx), { tf: state.tf, digits: ins.digits, pipSize: ins.pipSize, timezone: state.timezone });
    repStatus.textContent = `Bar ${idx} / ${allCandles.length}`;
  };

  wrap.appendChild(el('div', { class: 'panel' }, [
    el('div', { class: 'panel-head' }, [
      el('div', { class: 'panel-title', text: 'Replay Histori (Latihan Tanpa Look-Ahead)' }),
      el('div', { class: 'row', style: { gap: '6px' } }, [
        repStatus,
        el('button', {
          class: 'btn btn-sm', text: 'Putar / Jeda',
          onClick: () => {
            if (replayTimer) { clearInterval(replayTimer); replayTimer = null; return; }
            replayTimer = setInterval(() => {
              if (state.replayIndex >= allCandles.length) { clearInterval(replayTimer); replayTimer = null; return; }
              state.replayIndex++;
              drawReplaySlice();
            }, 350);
          },
        }),
        el('button', {
          class: 'btn btn-sm', text: 'Langkah +1',
          onClick: () => { state.replayIndex = Math.min(allCandles.length, (state.replayIndex || 80) + 1); drawReplaySlice(); },
        }),
        el('button', {
          class: 'btn btn-sm', text: 'Catat ke Jurnal',
          onClick: () => {
            const c = allCandles[Math.max(0, (state.replayIndex || 80) - 1)];
            if (!c) return;
            actions.addJournal({ symbol: state.symbol, dir: 'LONG', r: 0, note: `Latihan replay @ ${c.c}` });
            toast('Entry hipotetis dicatat ke jurnal.', 'ok');
          },
        }),
      ]),
    ]),
    el('div', { style: { height: '260px', background: 'var(--chart-bg)' } }, repCanvas),
  ]));

  requestAnimationFrame(() => {
    const ins = getInstrument();
    replayEngine = new ChartEngine(repCanvas, { tf: state.tf, digits: ins.digits, pipSize: ins.pipSize, timezone: state.timezone });
    replayEngine.subPane = 'none';
    drawReplaySlice();
  });

  return wrap;
}

/* ───────────── NEWS, CALENDAR, MACRO & CORRELATION ───────────── */
export function renderNewsView(actions) {
  const wrap = el('div', { class: 'page-wrap' });
  wrap.appendChild(el('div', { class: 'row-between' }, [
    el('h2', { text: 'Berita, Kalender Ekonomi, Makro & Korelasi' }),
    el('button', { class: 'btn btn-primary', text: 'Muat Ulang Semua Feed', onClick: () => actions.refreshFundamentals(true) }),
  ]));

  const calPanel = el('div', { class: 'panel' }, [
    el('div', { class: 'panel-head' }, [
      el('div', { class: 'panel-title', text: 'Kalender Ekonomi Pekan Ini' }),
      el('span', { class: 'subtle', style: { fontSize: '11px' }, text: 'Sumber: Forex Factory (tidak resmi) · tanpa nilai aktual' }),
    ]),
    el('div', { class: 'panel-body table-wrap' },
      state.calendarEvents.length
        ? el('table', { class: 'dt' }, [
            el('thead', null, el('tr', null, [
              el('th', { text: 'Waktu' }), el('th', { text: 'Mata Uang' }), el('th', { text: 'Dampak' }),
              el('th', { text: 'Event' }), el('th', { class: 'num', text: 'Prakiraan' }), el('th', { class: 'num', text: 'Sebelumnya' }),
            ])),
            el('tbody', null, state.calendarEvents.map((ev) =>
              el('tr', null, [
                el('td', { class: 'num', text: formatTime(ev.ts, state.timezone) }),
                el('td', { text: ev.country }),
                el('td', { class: ev.impact === 'High' ? 'impact-high' : ev.impact === 'Medium' ? 'impact-medium' : 'impact-low', text: ev.impact }),
                el('td', { text: ev.title }),
                el('td', { class: 'num', text: ev.forecast }),
                el('td', { class: 'num', text: ev.previous }),
              ])
            )),
          ])
        : el('div', { class: 'state-box', text: state.calendarError || 'Belum ada data kalender. Atur Token Proxy PHP di Pengaturan → Kunci.' })
    ),
  ]);

  const newsPanel = el('div', { class: 'panel' }, [
    el('div', { class: 'panel-head' }, el('div', { class: 'panel-title', text: `Aliran Berita Terpadu (${state.news.length})` })),
    el('div', { class: 'panel-body' },
      state.news.length
        ? state.news.slice(0, 40).map((n) =>
            el('div', { class: 'news-item' }, [
              el('a', { class: 'news-title', href: n.url, target: '_blank', rel: 'noopener noreferrer', text: n.title }),
              n.summary ? el('div', { class: 'news-summary', text: n.summary }) : null,
              el('div', { class: 'meta-row' }, [
                el('span', { text: `${n.provider} · ${n.source}` }),
                el('span', { class: 'meta-sep', text: '·' }),
                el('span', { class: n.impact === 'HIGH' ? 'impact-high' : n.impact === 'MEDIUM' ? 'impact-medium' : '', text: n.breaking ? 'BREAKING' : n.impact }),
                el('span', { class: 'meta-sep', text: '·' }),
                el('span', { text: fmtAge(n.ts) }),
              ]),
            ])
          )
        : el('div', { class: 'state-box', text: state.newsErrors.join(' · ') || 'Klik "Muat Ulang Semua Feed" untuk mengambil Finnhub, RSS, dan GDELT.' })
    ),
  ]);

  wrap.appendChild(el('div', { class: 'two-col' }, [calPanel, newsPanel]));

  // Makro FRED
  wrap.appendChild(el('div', { class: 'panel' }, [
    el('div', { class: 'panel-head' }, el('div', { class: 'panel-title', text: 'Makro AS (FRED — Indikatif)' })),
    el('div', { class: 'panel-body' },
      state.fredSeries.length
        ? el('div', { class: 'kpi-grid' }, state.fredSeries.map((s) =>
            el('div', { class: 'kpi-item' }, [
              el('div', { class: 'kpi-label', text: `${s.label} (${s.id})` }),
              el('div', { class: 'kpi-value num', text: s.value !== null ? `${s.value.toFixed(2)} ${s.unit}` : '—' }),
              el('div', { class: 'subtle', style: { fontSize: '10.5px' }, text: `${s.date} · ${s.trend}` }),
            ])
          ))
        : el('div', { class: 'muted', style: { fontSize: '12px' }, text: state.fredError || 'Tambahkan kunci API FRED & Token Proxy PHP di Pengaturan untuk memuat data makro.' })
    ),
  ]));

  // Matriks Korelasi Lokal
  const seriesMap = {};
  for (const ins of state.instruments) {
    const cs = currentCandles(ins.symbol, state.tf);
    if (cs.length >= 20) seriesMap[ins.symbol] = cs.map((c) => c.c);
  }
  if (Object.keys(seriesMap).length >= 2) {
    const corr = buildCorrelationMatrix(seriesMap);
    wrap.appendChild(el('div', { class: 'panel' }, [
      el('div', { class: 'panel-head' }, el('div', { class: 'panel-title', text: 'Matriks Korelasi Lokal (Log-Return)' })),
      el('div', { class: 'panel-body table-wrap' }, [
        el('table', { class: 'dt' }, [
          el('thead', null, el('tr', null, [el('th', { text: '' }), ...corr.symbols.map((s) => el('th', { class: 'num', text: s }))])),
          el('tbody', null, corr.symbols.map((a) =>
            el('tr', null, [
              el('td', { style: { fontWeight: '600' }, text: a }),
              ...corr.symbols.map((b) => {
                const v = corr.matrix[a][b];
                return el('td', {
                  class: `num ${v > 0.6 ? 'up' : v < -0.6 ? 'down' : 'muted'}`,
                  text: v === null ? '—' : v.toFixed(2),
                });
              }),
            ])
          )),
        ]),
      ]),
    ]));
  }
  return wrap;
}

/* ───────────── JOURNAL & RISK CALCULATOR ───────────── */
export function renderJournalView(actions) {
  const wrap = el('div', { class: 'page-wrap' });
  wrap.appendChild(el('h2', { text: 'Jurnal Analisa & Kalkulator Risiko' }));

  const ins = getInstrument();
  const balInp = el('input', { class: 'input num', type: 'number', value: String(state.riskBalance) });
  const rPctInp = el('input', { class: 'input num', type: 'number', step: '0.1', value: String(state.riskPct) });
  const entInp = el('input', { class: 'input num', type: 'number', step: String(ins.pipSize), value: String(currentCandles().slice(-1)[0]?.c || 100) });
  const slInp = el('input', { class: 'input num', type: 'number', step: String(ins.pipSize), value: String((currentCandles().slice(-1)[0]?.c || 100) * 0.99) });
  const tpInp = el('input', { class: 'input num', type: 'number', step: String(ins.pipSize), value: String((currentCandles().slice(-1)[0]?.c || 100) * 1.02) });
  const outDiv = el('div', { class: 'kpi-grid' });

  const recalc = () => {
    const res = calculatePositionSize({
      balance: parseFloat(balInp.value) || 0,
      riskPct: parseFloat(rPctInp.value) || 0,
      entry: parseFloat(entInp.value) || 0,
      sl: parseFloat(slInp.value) || 0,
      tp: parseFloat(tpInp.value) || 0,
      pipSize: ins.pipSize,
      contractSize: ins.contractSize,
      assetClass: ins.assetClass,
    });
    state.riskBalance = parseFloat(balInp.value) || 10000;
    state.riskPct = parseFloat(rPctInp.value) || 1;
    clear(outDiv);
    for (const [k, v] of [
      ['Risiko Uang', fmtPrice(res.riskMoney, 2)],
      ['Jarak SL', `${res.slPips.toFixed(1)} pips`],
      ['Ukuran Posisi', res.valid ? `${res.lots.toFixed(ins.assetClass === 'crypto' ? 4 : 2)} ${res.unitLabel}` : '—'],
      ['R:R', res.rr ? `${res.rr.toFixed(2)}` : '—'],
    ]) {
      outDiv.appendChild(el('div', { class: 'kpi-item' }, [el('div', { class: 'kpi-label', text: k }), el('div', { class: 'kpi-value num gold', text: v })]));
    }
  };
  [balInp, rPctInp, entInp, slInp, tpInp].forEach((x) => x.addEventListener('input', recalc));
  recalc();

  const calcPanel = el('div', { class: 'panel' }, [
    el('div', { class: 'panel-head' }, el('div', { class: 'panel-title', text: `Kalkulator Posisi (${ins.label})` })),
    el('div', { class: 'panel-body stack' }, [
      el('div', { class: 'form-grid' }, [
        el('div', { class: 'field' }, [el('label', { class: 'field-label', text: 'Saldo Akun' }), balInp]),
        el('div', { class: 'field' }, [el('label', { class: 'field-label', text: 'Risiko (%)' }), rPctInp]),
        el('div', { class: 'field' }, [el('label', { class: 'field-label', text: 'Entry' }), entInp]),
        el('div', { class: 'field' }, [el('label', { class: 'field-label', text: 'Stop Loss' }), slInp]),
        el('div', { class: 'field' }, [el('label', { class: 'field-label', text: 'Take Profit' }), tpInp]),
      ]),
      outDiv,
      el('div', { class: 'subtle', style: { fontSize: '11px' }, text: `Ukuran kontrak bawaan: ${ins.contractSize}, pipSize: ${ins.pipSize} — selalu verifikasi dengan spesifikasi broker.` }),
    ]),
  ]);

  const jSym = el('input', { class: 'input', value: state.symbol });
  const jDir = el('select', { class: 'select' }, [el('option', { value: 'LONG', text: 'LONG' }), el('option', { value: 'SHORT', text: 'SHORT' })]);
  const jR = el('input', { class: 'input num', type: 'number', step: '0.1', value: '0' });
  const jNote = el('input', { class: 'input', placeholder: 'Catatan setup & evaluasi emosi…' });

  const jPanel = el('div', { class: 'panel' }, [
    el('div', { class: 'panel-head' }, [
      el('div', { class: 'panel-title', text: `Jurnal Trading (${state.journal.length})` }),
      el('button', {
        class: 'btn btn-sm', text: 'Ekspor CSV',
        onClick: () => downloadFile('maditrade-journal.csv', toCSV(state.journal), 'text/csv'),
      }),
    ]),
    el('div', { class: 'panel-body stack' }, [
      el('div', { class: 'form-grid' }, [
        el('div', { class: 'field' }, [el('label', { class: 'field-label', text: 'Simbol' }), jSym]),
        el('div', { class: 'field' }, [el('label', { class: 'field-label', text: 'Arah' }), jDir]),
        el('div', { class: 'field' }, [el('label', { class: 'field-label', text: 'Hasil (R)' }), jR]),
        el('div', { class: 'field' }, [el('label', { class: 'field-label', text: 'Catatan' }), jNote]),
      ]),
      el('button', {
        class: 'btn btn-primary', text: 'Simpan Entri Jurnal',
        onClick: () => {
          actions.addJournal({ symbol: jSym.value.trim().toUpperCase(), dir: jDir.value, r: parseFloat(jR.value) || 0, note: jNote.value.trim() });
          jNote.value = '';
          toast('Entri jurnal tersimpan.', 'ok');
        },
      }),
      el('div', { class: 'table-wrap' }, [
        el('table', { class: 'dt' }, [
          el('thead', null, el('tr', null, [
            el('th', { text: 'Waktu' }), el('th', { text: 'Simbol' }), el('th', { text: 'Arah' }),
            el('th', { class: 'num', text: 'R' }), el('th', { text: 'Catatan' }), el('th', { text: '' }),
          ])),
          el('tbody', null, state.journal.map((j) =>
            el('tr', null, [
              el('td', { class: 'num muted', text: formatTime(j.createdAt, state.timezone) }),
              el('td', { text: j.symbol }),
              el('td', { class: j.dir === 'LONG' ? 'up' : 'down', text: j.dir }),
              el('td', { class: `num ${j.r >= 0 ? 'up' : 'down'}`, text: `${Number(j.r).toFixed(2)}R` }),
              el('td', { text: j.note || '' }),
              el('td', null, el('button', { class: 'btn btn-sm btn-ghost', text: 'Hapus', onClick: () => actions.deleteJournal(j.id) })),
            ])
          )),
        ]),
      ]),
    ]),
  ]);

  wrap.appendChild(el('div', { class: 'two-col' }, [calcPanel, jPanel]));
  return wrap;
}

/* ───────────── SETTINGS, KEY VAULT, MT5, HIT COUNTER ───────────── */
export function renderSettingsView(actions) {
  const wrap = el('div', { class: 'page-wrap' });
  wrap.appendChild(el('h2', { text: 'Pengaturan, Brankas Kunci & Koneksi MT5' }));

  const vMeta = getVaultMeta();
  const vCfg = getVaultConfig();
  const hits = getSiteHitStats();

  // Tampilan & Umum
  const generalPanel = el('div', { class: 'panel' }, [
    el('div', { class: 'panel-head' }, el('div', { class: 'panel-title', text: 'Tampilan, Bahasa & Mode' })),
    el('div', { class: 'panel-body stack' }, [
      el('div', { class: 'form-grid' }, [
        el('div', { class: 'field' }, [
          el('label', { class: 'field-label', text: 'Tema' }),
          el('select', { class: 'select', onChange: (e) => actions.setTheme(e.target.value) }, [
            ['obsidian', 'Obsidian Gold (Gelap)'], ['midnight', 'Midnight Blue'], ['ivory', 'Ivory (Terang)'],
          ].map(([v, l]) => el('option', { value: v, text: l, selected: state.theme === v }))),
        ]),
        el('div', { class: 'field' }, [
          el('label', { class: 'field-label', text: 'Bahasa' }),
          el('select', { class: 'select', onChange: (e) => actions.setLang(e.target.value) }, [
            ['id', 'Bahasa Indonesia'], ['en', 'English'],
          ].map(([v, l]) => el('option', { value: v, text: l, selected: state.lang === v }))),
        ]),
        el('div', { class: 'field' }, [
          el('label', { class: 'field-label', text: 'Zona Waktu Tampilan' }),
          el('select', { class: 'select', onChange: (e) => actions.setTimezone(e.target.value) }, [
            ['Asia/Jakarta', 'Asia/Jakarta (WIB)'], ['Asia/Makassar', 'Asia/Makassar (WITA)'],
            ['Asia/Jayapura', 'Asia/Jayapura (WIT)'], ['UTC', 'UTC'], ['America/New_York', 'America/New_York'],
          ].map(([v, l]) => el('option', { value: v, text: l, selected: state.timezone === v }))),
        ]),
      ]),
      el('div', { class: 'toggle-row' }, [
        el('span', { text: 'Palet Ramah Buta Warna (Biru / Oranye)' }),
        el('input', { type: 'checkbox', checked: state.cvd, onChange: (e) => actions.setCvd(e.target.checked) }),
      ]),
      el('div', { class: 'toggle-row' }, [
        el('div', null, [
          el('div', { text: 'Mode Demo (Data Simulasi)' }),
          el('div', { class: 'subtle', style: { fontSize: '11px' }, text: 'Bawaan mati. Menampilkan spanduk DEMO tetap saat aktif.' }),
        ]),
        el('input', { type: 'checkbox', checked: state.demoMode, onChange: (e) => actions.toggleDemo(e.target.checked) }),
      ]),
      el('div', { class: 'row' }, [
        el('button', {
          class: 'btn btn-sm', text: 'Izinkan Notifikasi Browser',
          onClick: async () => {
            const res = await requestNotificationPermission();
            toast(res.ok ? 'Notifikasi browser aktif.' : (res.reason || 'Izin ditolak.'), res.ok ? 'ok' : 'warn');
          },
        }),
        el('button', {
          class: 'btn btn-sm', text: state.wakeLockEnabled ? 'Matikan Wake Lock' : 'Aktifkan Wake Lock',
          onClick: async () => {
            const r = await toggleWakeLock(!state.wakeLockEnabled);
            if (r.ok) { state.wakeLockEnabled = r.active; toast(`Wake Lock ${r.active ? 'aktif' : 'mati'}.`, 'ok'); actions.refreshUi(); }
            else toast(r.reason, 'warn');
          },
        }),
      ]),
      el('div', { class: 'subtle', style: { fontSize: '11px' }, text: `Status notifikasi: ${notificationSupport().permission}. Pemantauan sinyal hanya berjalan selama tab terbuka; browser HP dapat menangguhkan tab latar belakang.` }),
    ]),
  ]);

  // MT5 Local Bridge
  const mt5UrlInp = el('input', { class: 'input num', value: vCfg.mt5Url || 'http://127.0.0.1:8765' });
  const mt5TokInp = el('input', { class: 'input num', type: 'password', placeholder: 'Token Bearer jembatan lokal (disimpan di brankas)' });
  const mt5Panel = el('div', { class: 'panel' }, [
    el('div', { class: 'panel-head' }, [
      el('div', { class: 'panel-title', text: 'Jembatan Lokal MetaTrader 5 (Baca-Saja)' }),
      el('span', { class: `status-line ${state.sourceStatus.mt5.mode === 'stream' ? 'up' : 'muted'}`, text: state.sourceStatus.mt5.label }),
    ]),
    el('div', { class: 'panel-body stack' }, [
      el('div', { class: 'form-grid' }, [
        el('div', { class: 'field' }, [el('label', { class: 'field-label', text: 'Alamat Jembatan (127.0.0.1 atau IP Wi-Fi)' }), mt5UrlInp]),
        el('div', { class: 'field' }, [el('label', { class: 'field-label', text: 'Token Bearer' }), mt5TokInp]),
      ]),
      el('div', { class: 'row' }, [
        el('button', {
          class: 'btn btn-primary', text: 'Hubungkan MT5',
          onClick: () => actions.connectMt5(mt5UrlInp.value.trim(), mt5TokInp.value.trim()),
        }),
        el('button', { class: 'btn', text: 'Putus MT5', onClick: () => actions.disconnectMt5() }),
      ]),
      state.mt5Warnings.length ? el('div', { class: 'banner warn', text: state.mt5Warnings.join(' · ') }) : null,
      el('div', { class: 'subtle', style: { fontSize: '11.5px' }, text: 'Chrome 142+ dapat meminta izin "Akses jaringan lokal". Panggilan dilakukan langsung dari klik tombol ini dan tidak pernah dikirim ke server situs. Tidak ada fungsi eksekusi order.' }),
    ]),
  ]);

  // WebCrypto Key Vault
  const vaultPanel = el('div', { class: 'panel' }, [
    el('div', { class: 'panel-head' }, [
      el('div', { class: 'panel-title', text: 'Brankas Kunci API (Lokal di Browser)' }),
      el('span', { class: 'muted', style: { fontSize: '11px' }, text: vMeta.unlocked ? (vMeta.encrypted ? 'Terbuka (AES-GCM)' : 'Terbuka (Teks biasa)') : vMeta.exists ? 'Terkunci' : 'Belum dibuat' }),
    ]),
    el('div', { class: 'panel-body stack' }, []),
  ]);
  const vb = vaultPanel.querySelector('.panel-body');

  if (!vMeta.unlocked) {
    const pwInp = el('input', { class: 'input', type: 'password', placeholder: 'Kata sandi brankas (PBKDF2 310.000 iterasi)' });
    vb.appendChild(el('div', { class: 'stack' }, [
      el('p', { class: 'muted', style: { fontSize: '12px' }, text: 'Kunci hanya disimpan di perangkat Anda. Kata sandi tidak pernah disimpan di mana pun.' }),
      pwInp,
      el('div', { class: 'row' }, [
        el('button', {
          class: 'btn btn-primary', text: vMeta.exists ? 'Buka Brankas' : 'Buat Brankas Terenkripsi',
          onClick: async () => {
            try { await rememberSessionUnlock(pwInp.value, true); toast('Brankas kunci siap.', 'ok'); actions.refreshUi(); }
            catch (e) { toast(e.message, 'err'); }
          },
        }),
        !vMeta.exists ? el('button', {
          class: 'btn', text: 'Tanpa Kata Sandi (Kurang Aman)',
          onClick: async () => {
            try { await rememberSessionUnlock('', false); toast('Mode teks biasa diaktifkan di IndexedDB.', 'warn'); actions.refreshUi(); }
            catch (e) { toast(e.message, 'err'); }
          },
        }) : null,
      ]),
    ]));
  } else {
    const pSel = el('select', { class: 'select' }, [
      ['twelvedata', 'Twelve Data'], ['finnhub', 'Finnhub'], ['fred', 'FRED'], ['mt5', 'MT5 Token'],
    ].map(([v, l]) => el('option', { value: v, text: l })));
    const lblInp = el('input', { class: 'input', placeholder: 'Label (mis. Kunci Utama)' });
    const valInp = el('input', { class: 'input num', type: 'password', placeholder: 'Masukkan kunci API' });
    const pTokInp = el('input', { class: 'input num', type: 'password', value: vCfg.proxyToken, placeholder: 'Header X-MT-Token untuk api/proxy.php' });

    vb.appendChild(el('div', { class: 'form-grid' }, [
      el('div', { class: 'field' }, [el('label', { class: 'field-label', text: 'Penyedia' }), pSel]),
      el('div', { class: 'field' }, [el('label', { class: 'field-label', text: 'Label' }), lblInp]),
      el('div', { class: 'field' }, [el('label', { class: 'field-label', text: 'Kunci' }), valInp]),
    ]));
    vb.appendChild(el('div', { class: 'row' }, [
      el('button', {
        class: 'btn btn-primary btn-sm', text: 'Tambah Kunci',
        onClick: async () => {
          try { await addApiKey({ provider: pSel.value, label: lblInp.value || pSel.value, value: valInp.value }); valInp.value = ''; toast('Kunci ditambahkan.', 'ok'); actions.refreshUi(); }
          catch (e) { toast(e.message, 'err'); }
        },
      }),
      el('button', {
        class: 'btn btn-sm btn-danger', text: 'Hapus Brankas',
        onClick: async () => { await destroyVault(); toast('Brankas dihapus.', 'warn'); actions.refreshUi(); },
      }),
    ]));
    const keys = listKeysMasked();
    if (keys.length) {
      vb.appendChild(el('div', { class: 'table-wrap' }, [
        el('table', { class: 'dt' }, [
          el('thead', null, el('tr', null, [el('th', { text: 'Penyedia' }), el('th', { text: 'Label' }), el('th', { text: 'Kunci' }), el('th', { text: 'Aksi' })])),
          el('tbody', null, keys.map((k) =>
            el('tr', null, [
              el('td', { text: k.provider }),
              el('td', { text: k.label }),
              el('td', { class: 'num muted', text: k.masked }),
              el('td', { class: 'row', style: { gap: '4px' } }, [
                (k.provider === 'twelvedata' || k.provider === 'finnhub') ? el('button', {
                  class: 'btn btn-sm', text: 'Uji',
                  onClick: async () => {
                    toast(`Menguji kunci ${k.provider}…`, 'info');
                    try {
                      const rec = (await import('../data/keys.js')).getProviderKeyRecords(k.provider).find((x) => x.id === k.id);
                      if (!rec) return;
                      if (k.provider === 'twelvedata') await testTwelveDataKey(rec.value);
                      else await testFinnhubKey(rec.value);
                      toast(`Kunci ${k.provider} valid!`, 'ok');
                    } catch (e) { toast(`Uji gagal: ${e.message}`, 'err'); }
                  },
                }) : null,
                el('button', { class: 'btn btn-sm btn-ghost', text: 'Hapus', onClick: async () => { await removeApiKey(k.id); actions.refreshUi(); } }),
              ]),
            ])
          )),
        ]),
      ]));
    }
    vb.appendChild(el('div', { class: 'toggle-row', style: { borderTop: '1px solid var(--border)', paddingTop: '8px' } }, [
      el('div', null, [
        el('div', { text: 'Rotasi Banyak Kunci (Bawaan Mati)' }),
        el('div', { class: 'subtle', style: { fontSize: '11px' }, text: 'Gunakan hanya kunci milik Anda sendiri. Sebagian penyedia melarang banyak akun/kunci untuk menghindari batas.' }),
      ]),
      el('input', { type: 'checkbox', checked: getRotationEnabled(), onChange: async (e) => { await setRotationEnabled(e.target.checked); toast('Pengaturan rotasi disimpan.', 'ok'); } }),
    ]));
    vb.appendChild(el('div', { class: 'field', style: { borderTop: '1px solid var(--border)', paddingTop: '8px' } }, [
      el('label', { class: 'field-label', text: 'Token Proxy PHP (X-MT-Token)' }),
      el('div', { class: 'row' }, [
        pTokInp,
        el('button', {
          class: 'btn btn-sm', text: 'Simpan Token Proxy',
          onClick: async () => { await saveVaultConfig({ proxyToken: pTokInp.value }); toast('Token proxy tersimpan.', 'ok'); },
        }),
      ]),
    ]));
  }

  // Hit Counter & Data Status + Custom Pair + Export/Import
  const cSym = el('input', { class: 'input', placeholder: 'Simbol (mis. AVAXUSDT atau AUD/USD)' });
  const cCls = el('select', { class: 'select' }, [
    el('option', { value: 'crypto', text: 'Kripto (Binance)' }),
    el('option', { value: 'forex', text: 'Forex (MT5 / Twelve Data)' }),
    el('option', { value: 'metal', text: 'Logam (XAU/XAG)' }),
  ]);
  const cPip = el('input', { class: 'input num', type: 'number', step: '0.0001', value: '0.0001' });
  const cContract = el('input', { class: 'input num', type: 'number', value: '100000' });

  const opsPanel = el('div', { class: 'panel' }, [
    el('div', { class: 'panel-head' }, el('div', { class: 'panel-title', text: 'Status Data, Hit Harian & Pair Kustom' })),
    el('div', { class: 'panel-body stack' }, [
      el('div', { class: `kpi-grid` }, [
        el('div', { class: 'kpi-item' }, [
          el('div', { class: 'kpi-label', text: 'Hit Situs Hari Ini (InfinityFree)' }),
          el('div', { class: `kpi-value num ${hits.warn ? 'warn' : ''}`, text: `${hits.count} / ${hits.limit}` }),
        ]),
        el('div', { class: 'kpi-item' }, [
          el('div', { class: 'kpi-label', text: 'Binance' }),
          el('div', { class: 'muted', style: { fontSize: '12px' }, text: state.sourceStatus.binance.label }),
        ]),
        el('div', { class: 'kpi-item' }, [
          el('div', { class: 'kpi-label', text: 'MT5 Lokal' }),
          el('div', { class: 'muted', style: { fontSize: '12px' }, text: state.sourceStatus.mt5.label }),
        ]),
      ]),
      el('div', { class: 'divider' }),
      el('strong', { style: { fontSize: '12px' }, text: 'Tambah Pair Kustom' }),
      el('div', { class: 'form-grid' }, [cSym, cCls, cPip, cContract]),
      el('button', {
        class: 'btn btn-sm', text: 'Tambahkan ke Watchlist',
        onClick: () => {
          const s = cSym.value.trim().toUpperCase().replace(/[^A-Z0-9/]/g, '');
          if (!s) return;
          actions.addCustomInstrument({
            symbol: s.replace('/', ''), label: s, assetClass: cCls.value,
            digits: cCls.value === 'forex' ? 5 : 2,
            pipSize: parseFloat(cPip.value) || 0.0001,
            contractSize: parseFloat(cContract.value) || 100000,
            defaultSource: cCls.value === 'crypto' ? 'binance' : 'twelvedata',
            binanceSymbol: s.replace('/', ''), tdSymbol: s,
          });
          cSym.value = '';
          toast(`${s} ditambahkan.`, 'ok');
        },
      }),
      el('div', { class: 'divider' }),
      el('div', { class: 'row' }, [
        el('button', {
          class: 'btn btn-sm', text: 'Ekspor Semua Data (Tanpa Kunci)',
          onClick: async () => {
            const data = await exportAllData();
            downloadFile('maditrade-backup.json', JSON.stringify(data, null, 2));
            toast('Backup JSON diunduh (kunci API dikecualikan).', 'ok');
          },
        }),
        el('label', { class: 'btn btn-sm' }, [
          document.createTextNode('Impor Backup JSON'),
          el('input', {
            type: 'file', accept: '.json', style: { display: 'none' },
            onChange: async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              try { await importAllData(JSON.parse(await file.text())); toast('Backup berhasil diimpor.', 'ok'); actions.refreshUi(); }
              catch (err) { toast(`Impor gagal: ${err.message}`, 'err'); }
            },
          }),
        ]),
      ]),
    ]),
  ]);

  wrap.appendChild(el('div', { class: 'two-col' }, [generalPanel, mt5Panel]));
  wrap.appendChild(el('div', { class: 'two-col' }, [vaultPanel, opsPanel]));
  return wrap;
}

/* ───────────── ABOUT, LICENSES, SHORTCUTS & TESTS ───────────── */
export function renderAboutView() {
  const wrap = el('div', { class: 'page-wrap' });
  wrap.appendChild(el('h2', { text: `Tentang ${APP_NAME} v${APP_VERSION}` }));
  wrap.appendChild(el('div', { class: 'meta-row', style: { marginTop: '-8px' } }, [
    el('span', { text: 'Dibuat oleh' }),
    el('strong', { class: 'gold', text: APP_AUTHOR }),
    el('span', { class: 'meta-sep', text: '·' }),
    el('a', { href: APP_REPO, target: '_blank', rel: 'noopener noreferrer', text: 'github.com/RizkyEvory' }),
  ]));
  wrap.appendChild(el('div', { class: 'two-col' }, [
    el('div', { class: 'panel' }, [
      el('div', { class: 'panel-head' }, el('div', { class: 'panel-title', text: 'Batasan Jujur & Risiko' })),
      el('div', { class: 'panel-body stack' }, [
        el('p', { text: `MadiTrade dikembangkan oleh ${APP_AUTHOR} untuk analisa teknikal, riset, dan edukasi penggunaan pribadi — bukan nasihat keuangan dan tidak menyediakan eksekusi order atau auto-trading.` }),
        el('ul', { class: 'sig-reasons', style: { fontSize: '12.5px', gap: '5px' } }, [
          el('li', { text: 'Trading dengan leverage memiliki risiko kerugian sangat tinggi. Selalu uji strategi pada akun demo.' }),
          el('li', { text: 'Skor 0–100 adalah daftar periksa berbasis aturan, bukan probabilitas keberhasilan.' }),
          el('li', { text: 'Twelve Data Basic & Finnhub gratis berlisensi untuk penggunaan pribadi/evaluasi.' }),
          el('li', { text: 'Feed kalender Forex Factory bersifat publik tidak resmi dan tidak memuat nilai aktual.' }),
          el('li', { text: 'PWA opsional dapat terganggu oleh pemeriksaan cookie/JS bawaan InfinityFree; browser biasa berjalan normal.' }),
        ]),
      ]),
    ]),
    el('div', { class: 'panel' }, [
      el('div', { class: 'panel-head' }, el('div', { class: 'panel-title', text: 'Pintasan Keyboard & Uji Bawaan' })),
      el('div', { class: 'panel-body stack' }, [
        el('table', { class: 'dt' }, [
          el('tbody', null, [
            ['Ctrl/Cmd + K', 'Buka Palet Perintah'],
            ['1 / 2 / 3', 'Mode Scalping / Intraday / Swing'],
            ['Escape', 'Tutup modal / dialog'],
          ].map(([k, v]) => el('tr', null, [el('td', { class: 'num gold', text: k }), el('td', { text: v })]))),
        ]),
        el('a', { class: 'btn btn-primary', href: './tests/index.html', target: '_blank', rel: 'noopener noreferrer', text: 'Buka Penguji Bawaan Browser (/tests)' }),
      ]),
    ]),
  ]));
  return wrap;
}
