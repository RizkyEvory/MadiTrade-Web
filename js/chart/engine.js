import { heikinAshi } from '../engine/indicators.js';
import { formatShortAxisTime, formatTime, getActiveSessionNY } from '../util/time.js';
import { fmtPrice, fmtCountdown } from '../util/format.js';
import { TF_MS } from '../constants.js';
import { renderDrawings, snapToOhlc } from './drawings.js';

function readThemeColors() {
  const cs = getComputedStyle(document.documentElement);
  const g = (v, fb) => (cs.getPropertyValue(v) || fb).trim() || fb;
  return {
    bg: g('--chart-bg', '#080a0e'),
    grid: g('--chart-grid', 'rgba(255,255,255,0.05)'),
    axis: g('--chart-axis', '#98a1b0'),
    text: g('--text-primary', '#ece6d8'),
    gold: g('--gold', '#e9c56a'),
    goldSoft: g('--gold-soft', 'rgba(233,197,106,0.13)'),
    up: g('--up', '#2ebd85'),
    upSoft: g('--up-soft', 'rgba(46,189,133,0.15)'),
    down: g('--down', '#f6465d'),
    downSoft: g('--down-soft', 'rgba(246,70,93,0.15)'),
    info: g('--info', '#4da3ff'),
    liq: g('--liq', '#a78bfa'),
    cross: g('--chart-cross', 'rgba(233,197,106,0.55)'),
  };
}

export class ChartEngine {
  constructor(canvas, opts = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.candles = [];
    this.haCandles = [];
    this.analysis = null;
    this.activeSignal = null;
    this.mt5Positions = [];
    this.drawings = [];
    this.draftDrawing = null;
    this.tool = 'cursor';
    this.magnet = true;
    this.chartType = 'candles'; // candles | ha | line | area
    this.scaleMode = 'linear'; // linear | log
    this.subPane = 'rsi'; // none | rsi | macd | adx | atr
    this.overlays = {
      ema: true,
      bb: false,
      vwap: false,
      smc: true,
      sessions: true,
      volume: true,
      signalBox: true,
      mt5Pos: true,
    };
    this.tf = opts.tf || 'M15';
    this.digits = opts.digits ?? 2;
    this.pipSize = opts.pipSize ?? 0.0001;
    this.timezone = opts.timezone || 'Asia/Jakarta';
    this.onDrawingsChange = opts.onDrawingsChange || null;
    this.onCrosshair = opts.onCrosshair || null;
    this.onRequestText = opts.onRequestText || null;

    this.viewCount = 110;
    this.rightOffset = 0; // jumlah candle dari ujung kanan (0 = paling baru)
    this.crossX = null;
    this.crossY = null;
    this.dragging = false;
    this.dragStartX = 0;
    this.dragStartOffset = 0;
    this.pinchDist = 0;
    this.dirty = true;
    this.rafId = null;
    this.w = 0;
    this.h = 0;
    this.dpr = 1;
    this.destroyed = false;

    this._bindEvents();
    this.resize();
    this._loop();
    // Refresh countdown setiap detik
    this.countdownTimer = setInterval(() => {
      if (!this.destroyed && document.visibilityState !== 'hidden') this.markDirty();
    }, 1000);
  }

  markDirty() { this.dirty = true; }

  setData(candles, opts = {}) {
    this.candles = Array.isArray(candles) ? candles : [];
    this.haCandles = this.chartType === 'ha' ? heikinAshi(this.candles) : [];
    if (opts.tf) this.tf = opts.tf;
    if (opts.digits !== undefined) this.digits = opts.digits;
    if (opts.pipSize !== undefined) this.pipSize = opts.pipSize;
    if (opts.timezone) this.timezone = opts.timezone;
    if (opts.resetView) { this.rightOffset = 0; this.viewCount = Math.min(130, Math.max(40, this.candles.length)); }
    this.markDirty();
  }

  setAnalysis(analysis) { this.analysis = analysis; this.markDirty(); }
  setActiveSignal(sig) { this.activeSignal = sig; this.markDirty(); }
  setMt5Positions(pos) { this.mt5Positions = Array.isArray(pos) ? pos : []; this.markDirty(); }
  setDrawings(items) { this.drawings = Array.isArray(items) ? items : []; this.markDirty(); }
  setTool(tool) { this.tool = tool; this.draftDrawing = null; this.markDirty(); }
  setChartType(t) { this.chartType = t; if (t === 'ha') this.haCandles = heikinAshi(this.candles); this.markDirty(); }
  setScaleMode(m) { this.scaleMode = m; this.markDirty(); }
  setSubPane(p) { this.subPane = p; this.markDirty(); }
  setOverlays(ov) { this.overlays = { ...this.overlays, ...ov }; this.markDirty(); }

  syncCrosshairTime(utcMs) {
    if (utcMs === null) { this.crossX = null; this.markDirty(); return; }
    const m = this._layoutMetrics();
    const x = this._timeToX(utcMs, m);
    this.crossX = Number.isFinite(x) ? x : null;
    this.markDirty();
  }

  resetView() {
    this.rightOffset = 0;
    this.viewCount = Math.min(130, Math.max(40, this.candles.length || 110));
    this.markDirty();
  }

  exportPng() {
    return this.canvas.toDataURL('image/png');
  }

  resize() {
    if (this.destroyed) return;
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(120, Math.floor(rect.width));
    const h = Math.max(120, Math.floor(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (w === this.w && h === this.h && dpr === this.dpr) return;
    this.w = w; this.h = h; this.dpr = dpr;
    this.canvas.width = Math.floor(w * dpr);
    this.canvas.height = Math.floor(h * dpr);
    this.markDirty();
  }

  _loop() {
    if (this.destroyed) return;
    if (this.dirty) {
      this.dirty = false;
      this._render();
    }
    this.rafId = requestAnimationFrame(() => this._loop());
  }

  _layoutMetrics() {
    const padRight = 72;
    const padBottom = 22;
    const padTop = 10;
    const padLeft = 4;
    const subH = this.subPane !== 'none' ? Math.max(58, Math.min(96, Math.floor(this.h * 0.22))) : 0;
    const mainBottom = this.h - padBottom - subH - (subH ? 8 : 0);
    const plotW = Math.max(40, this.w - padLeft - padRight);
    const plotH = Math.max(60, mainBottom - padTop);
    const src = this.chartType === 'ha' && this.haCandles.length === this.candles.length ? this.haCandles : this.candles;
    const total = src.length;
    const count = Math.min(Math.max(20, this.viewCount), Math.max(20, total || 20));
    const endIdx = Math.max(count - 1, total - 1 - Math.round(this.rightOffset));
    const startIdx = Math.max(0, endIdx - count + 1);
    const visCount = Math.max(1, endIdx - startIdx + 1);
    const stepX = plotW / Math.max(10, this.viewCount);
    const barW = Math.max(1.5, Math.min(18, stepX * 0.68));
    return {
      left: padLeft, right: this.w - padRight, top: padTop, bottom: mainBottom,
      subTop: mainBottom + 8, subBottom: this.h - padBottom, subH,
      plotW, plotH, src, total, startIdx, endIdx, visCount, stepX, barW,
    };
  }

  _timeToX(t, m) {
    if (!m.src.length || !Number.isFinite(t)) return NaN;
    const dur = TF_MS[this.tf] || 900_000;
    const firstT = m.src[m.startIdx]?.t ?? t;
    const idxApprox = m.startIdx + (t - firstT) / dur;
    // Cari paling dekat jika ada gap akhir pekan
    let lo = 0, hi = m.src.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (m.src[mid].t < t) lo = mid + 1; else hi = mid;
    }
    const idx = Math.abs(m.src[lo].t - t) <= dur * 2 ? lo : idxApprox;
    return m.left + (idx - m.startIdx + 0.5) * m.stepX;
  }

  _xToCandleIndex(x, m) {
    const raw = m.startIdx + Math.floor((x - m.left) / m.stepX);
    return Math.max(0, Math.min(m.src.length - 1, raw));
  }

  _render() {
    const ctx = this.ctx;
    if (!ctx || !this.w || !this.h) return;
    const theme = readThemeColors();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = theme.bg;
    ctx.fillRect(0, 0, this.w, this.h);

    const m = this._layoutMetrics();
    if (!m.src.length) {
      ctx.fillStyle = theme.axis;
      ctx.font = '13px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Menunggu data pasar… (Aktifkan Binance/MT5 atau Mode Demo di Pengaturan)', this.w / 2, this.h / 2);
      ctx.textAlign = 'left';
      return;
    }

    // Rentang harga terlihat
    let pMin = Infinity, pMax = -Infinity, vMax = 0;
    for (let i = m.startIdx; i <= m.endIdx; i++) {
      const c = m.src[i];
      if (!c) continue;
      if (c.l < pMin) pMin = c.l;
      if (c.h > pMax) pMax = c.h;
      if ((c.v || 0) > vMax) vMax = c.v;
    }
    if (this.overlays.signalBox && this.activeSignal) {
      const sig = this.activeSignal;
      for (const p of [sig.entry, sig.sl, ...(sig.tp || [])]) {
        if (Number.isFinite(p)) { pMin = Math.min(pMin, p); pMax = Math.max(pMax, p); }
      }
    }
    if (!Number.isFinite(pMin) || !Number.isFinite(pMax) || pMax <= pMin) {
      pMin = (m.src[m.endIdx]?.c || 1) * 0.99;
      pMax = (m.src[m.endIdx]?.c || 1) * 1.01;
    }
    const pad = (pMax - pMin) * 0.1;
    pMin -= pad; pMax += pad;
    if (this.scaleMode === 'log' && pMin <= 0) pMin = 0.0001;

    const toT = (p) => (this.scaleMode === 'log' ? Math.log(Math.max(1e-9, p)) : p);
    const fromT = (v) => (this.scaleMode === 'log' ? Math.exp(v) : v);
    const tMin = toT(pMin), tMax = toT(pMax);
    const tSpan = Math.max(1e-9, tMax - tMin);
    const priceToY = (p) => m.top + (1 - (toT(p) - tMin) / tSpan) * m.plotH;
    const yToPrice = (y) => fromT(tMin + (1 - (y - m.top) / m.plotH) * tSpan);
    this._lastCoords = { m, priceToY, yToPrice, timeToX: (t) => this._timeToX(t, m) };

    // Grid horizontal + label harga
    ctx.strokeStyle = theme.grid;
    ctx.lineWidth = 1;
    ctx.font = '10.5px ui-monospace, monospace';
    ctx.fillStyle = theme.axis;
    const rows = 5;
    for (let r = 0; r <= rows; r++) {
      const py = m.top + (r / rows) * m.plotH;
      const pv = yToPrice(py);
      ctx.beginPath();
      ctx.moveTo(m.left, py);
      ctx.lineTo(m.right, py);
      ctx.stroke();
      ctx.fillText(fmtPrice(pv, this.digits), m.right + 6, py + 3);
    }

    // Session Killzone Shading (subtle)
    if (this.overlays.sessions && (this.tf === 'M1' || this.tf === 'M3' || this.tf === 'M5' || this.tf === 'M15' || this.tf === 'M30' || this.tf === 'H1')) {
      for (let i = m.startIdx; i <= m.endIdx; i++) {
        const s = getActiveSessionNY(m.src[i].t);
        if (!s.inLondon && !s.inNyAm) continue;
        const x = m.left + (i - m.startIdx) * m.stepX;
        ctx.fillStyle = s.inLondon ? 'rgba(77,163,255,0.045)' : 'rgba(233,197,106,0.05)';
        ctx.fillRect(x, m.top, m.stepX + 0.5, m.plotH);
      }
    }

    // Grid vertikal & waktu
    const tickEvery = Math.max(4, Math.floor(m.visCount / 6));
    for (let i = m.startIdx; i <= m.endIdx; i += tickEvery) {
      const x = m.left + (i - m.startIdx + 0.5) * m.stepX;
      ctx.strokeStyle = theme.grid;
      ctx.beginPath();
      ctx.moveTo(x, m.top);
      ctx.lineTo(x, m.subH ? m.subBottom : m.bottom);
      ctx.stroke();
      ctx.fillStyle = theme.axis;
      ctx.fillText(formatShortAxisTime(m.src[i].t, this.timezone, this.tf), x - 16, this.h - 6);
    }

    // Clip area chart utama
    ctx.save();
    ctx.beginPath();
    ctx.rect(m.left, m.top, m.right - m.left, m.plotH);
    ctx.clip();

    // SMC Overlays (OB, FVG, Liquidity, Dealing Range)
    if (this.overlays.smc && this.analysis?.smc) {
      const smc = this.analysis.smc;
      // FVG
      for (const f of smc.fvgs || []) {
        const fx = Math.max(m.left, this._timeToX(f.t, m));
        const yHi = priceToY(f.high), yLo = priceToY(f.low);
        ctx.fillStyle = f.dir === 'BULL' ? 'rgba(46,189,133,0.11)' : 'rgba(246,70,93,0.11)';
        ctx.fillRect(fx, Math.min(yHi, yLo), m.right - fx, Math.max(2, Math.abs(yLo - yHi)));
      }
      // Order Blocks
      for (const ob of smc.obs || []) {
        const ox = Math.max(m.left, this._timeToX(ob.t, m));
        const yHi = priceToY(ob.high), yLo = priceToY(ob.low);
        ctx.fillStyle = ob.dir === 'BULL' ? 'rgba(77,163,255,0.12)' : 'rgba(246,70,93,0.14)';
        ctx.fillRect(ox, Math.min(yHi, yLo), m.right - ox, Math.max(3, Math.abs(yLo - yHi)));
        ctx.strokeStyle = ob.dir === 'BULL' ? 'rgba(77,163,255,0.45)' : 'rgba(246,70,93,0.45)';
        ctx.lineWidth = 1;
        ctx.strokeRect(ox, Math.min(yHi, yLo), m.right - ox, Math.max(3, Math.abs(yLo - yHi)));
      }
      // EQH / EQL / PDH / PDL
      ctx.font = '10px ui-monospace, monospace';
      for (const lv of (smc.levels || []).slice(-6)) {
        const ly = priceToY(lv.price);
        if (ly < m.top || ly > m.bottom) continue;
        ctx.setLineDash([3, 3]);
        ctx.strokeStyle = 'rgba(167,139,250,0.45)';
        ctx.beginPath();
        ctx.moveTo(m.left, ly);
        ctx.lineTo(m.right, ly);
        ctx.stroke();
        ctx.fillStyle = theme.liq;
        ctx.fillText(lv.kind, m.right - 44, ly - 3);
      }
      ctx.setLineDash([]);
      // Dealing Range Equilibrium
      if (smc.dealing) {
        const eqY = priceToY(smc.dealing.eq);
        if (eqY >= m.top && eqY <= m.bottom) {
          ctx.setLineDash([5, 5]);
          ctx.strokeStyle = 'rgba(233,197,106,0.35)';
          ctx.beginPath(); ctx.moveTo(m.left, eqY); ctx.lineTo(m.right, eqY); ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = theme.gold;
          ctx.fillText('EQ 50%', m.left + 6, eqY - 3);
        }
      }
    }

    // Volume histogram
    if (this.overlays.volume && vMax > 0) {
      const volH = m.plotH * 0.18;
      for (let i = m.startIdx; i <= m.endIdx; i++) {
        const c = m.src[i];
        const x = m.left + (i - m.startIdx + 0.5) * m.stepX;
        const h = ((c.v || 0) / vMax) * volH;
        ctx.fillStyle = c.c >= c.o ? 'rgba(46,189,133,0.18)' : 'rgba(246,70,93,0.18)';
        ctx.fillRect(x - m.barW / 2, m.bottom - h, m.barW, h);
      }
    }

    // Main Series
    if (this.chartType === 'line' || this.chartType === 'area') {
      ctx.beginPath();
      let started = false;
      for (let i = m.startIdx; i <= m.endIdx; i++) {
        const x = m.left + (i - m.startIdx + 0.5) * m.stepX;
        const y = priceToY(m.src[i].c);
        if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = theme.gold;
      ctx.lineWidth = 1.8;
      ctx.stroke();
      if (this.chartType === 'area' && started) {
        const endX = m.left + (m.endIdx - m.startIdx + 0.5) * m.stepX;
        ctx.lineTo(endX, m.bottom);
        ctx.lineTo(m.left + 0.5 * m.stepX, m.bottom);
        ctx.closePath();
        const grad = ctx.createLinearGradient(0, m.top, 0, m.bottom);
        grad.addColorStop(0, 'rgba(233,197,106,0.22)');
        grad.addColorStop(1, 'rgba(233,197,106,0.0)');
        ctx.fillStyle = grad;
        ctx.fill();
      }
    } else {
      for (let i = m.startIdx; i <= m.endIdx; i++) {
        const c = m.src[i];
        const x = m.left + (i - m.startIdx + 0.5) * m.stepX;
        const up = c.c >= c.o;
        const col = up ? theme.up : theme.down;
        ctx.strokeStyle = col;
        ctx.fillStyle = col;
        ctx.lineWidth = 1;
        // Wick
        ctx.beginPath();
        ctx.moveTo(x, priceToY(c.h));
        ctx.lineTo(x, priceToY(c.l));
        ctx.stroke();
        // Body
        const yO = priceToY(c.o), yC = priceToY(c.c);
        const topY = Math.min(yO, yC);
        const bh = Math.max(1.2, Math.abs(yC - yO));
        ctx.fillRect(x - m.barW / 2, topY, m.barW, bh);
      }
    }

    // Indicator Line Overlays
    const ind = this.analysis?.ind;
    const drawLine = (arr, color, width = 1.2, dash = []) => {
      if (!Array.isArray(arr)) return;
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.setLineDash(dash);
      ctx.beginPath();
      let started = false;
      for (let i = m.startIdx; i <= m.endIdx; i++) {
        const v = arr[i];
        if (!Number.isFinite(v)) { started = false; continue; }
        const x = m.left + (i - m.startIdx + 0.5) * m.stepX;
        const y = priceToY(v);
        if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.restore();
    };
    if (ind) {
      if (this.overlays.ema) {
        drawLine(ind.ema20, '#4da3ff', 1.2);
        drawLine(ind.ema50, '#e9c56a', 1.3);
        drawLine(ind.ema200, '#a78bfa', 1.4, [4, 3]);
      }
      if (this.overlays.bb && ind.bb) {
        drawLine(ind.bb.upper, 'rgba(152,161,176,0.65)', 1);
        drawLine(ind.bb.mid, 'rgba(152,161,176,0.45)', 1, [3, 3]);
        drawLine(ind.bb.lower, 'rgba(152,161,176,0.65)', 1);
      }
      if (this.overlays.vwap && ind.vwap?.hasVolume) {
        drawLine(ind.vwap.vwap, '#f5b747', 1.4);
        drawLine(ind.vwap.up1, 'rgba(245,183,71,0.35)', 1, [2, 3]);
        drawLine(ind.vwap.dn1, 'rgba(245,183,71,0.35)', 1, [2, 3]);
      }
    }

    // SMC BOS/CHoCH Labels (terbatas agar tidak menumpuk)
    if (this.overlays.smc && this.analysis?.smc?.events) {
      ctx.font = 'bold 10px Inter, sans-serif';
      for (const e of this.analysis.smc.events.slice(-8)) {
        const x = this._timeToX(e.t, m);
        const y = priceToY(e.level);
        if (!Number.isFinite(x) || x < m.left || x > m.right || y < m.top || y > m.bottom) continue;
        const col = e.dir === 'BULL' ? theme.up : theme.down;
        ctx.fillStyle = col;
        ctx.fillText(e.type, x - 14, y + (e.dir === 'BULL' ? -5 : 11));
      }
    }

    // Kotak Entry / SL / TP dengan R:R
    if (this.overlays.signalBox && this.activeSignal) {
      const s = this.activeSignal;
      const boxLeft = Math.max(m.left, m.right - Math.min(180, m.plotW * 0.32));
      const yE = priceToY(s.entry), ySL = priceToY(s.sl), yTP = priceToY(s.tp?.[0] ?? s.entry);
      ctx.fillStyle = 'rgba(46,189,133,0.14)';
      ctx.fillRect(boxLeft, Math.min(yE, yTP), m.right - boxLeft, Math.abs(yTP - yE));
      ctx.fillStyle = 'rgba(246,70,93,0.14)';
      ctx.fillRect(boxLeft, Math.min(yE, ySL), m.right - boxLeft, Math.abs(ySL - yE));
      ctx.font = 'bold 10px ui-monospace, monospace';
      ctx.strokeStyle = theme.gold; ctx.beginPath(); ctx.moveTo(boxLeft, yE); ctx.lineTo(m.right, yE); ctx.stroke();
      ctx.fillStyle = theme.gold; ctx.fillText(`Entry ${fmtPrice(s.entry, this.digits)}`, boxLeft + 5, yE - 3);
      ctx.fillStyle = theme.up; ctx.fillText(`TP1 (${s.rr.toFixed(2)}R)`, boxLeft + 5, yTP + (s.dir === 'LONG' ? 12 : -4));
      ctx.fillStyle = theme.down; ctx.fillText(`SL`, boxLeft + 5, ySL + (s.dir === 'LONG' ? -4 : 12));
    }

    // Posisi MT5 (garis baca-saja)
    if (this.overlays.mt5Pos && this.mt5Positions.length) {
      ctx.font = '10px ui-monospace, monospace';
      for (const p of this.mt5Positions) {
        const py = priceToY(p.open);
        if (py < m.top || py > m.bottom) continue;
        ctx.setLineDash([6, 4]);
        ctx.strokeStyle = p.type === 'BUY' ? theme.up : theme.down;
        ctx.beginPath(); ctx.moveTo(m.left, py); ctx.lineTo(m.right, py); ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = p.type === 'BUY' ? theme.up : theme.down;
        ctx.fillText(`MT5 ${p.type} ${p.volume}`, m.left + 8, py - 3);
      }
    }

    ctx.restore();

    // User drawings
    const drawList = this.draftDrawing ? [...this.drawings, this.draftDrawing] : this.drawings;
    renderDrawings(ctx, drawList, { ...this._lastCoords, left: m.left, right: m.right, top: m.top, bottom: m.bottom }, theme, this.digits, this.pipSize);

    // Garis harga terakhir + hitung mundur penutupan candle
    const last = m.src[m.src.length - 1];
    if (last) {
      const ly = priceToY(last.c);
      const col = last.c >= last.o ? theme.up : theme.down;
      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = col;
      ctx.beginPath(); ctx.moveTo(m.left, ly); ctx.lineTo(m.right, ly); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = col;
      ctx.fillRect(m.right + 1, ly - 10, 70, 20);
      ctx.fillStyle = '#07080a';
      ctx.font = 'bold 10.5px ui-monospace, monospace';
      ctx.fillText(fmtPrice(last.c, this.digits), m.right + 5, ly + 3);
      const dur = TF_MS[this.tf] || 900_000;
      const rem = (Math.floor(Date.now() / dur) + 1) * dur - Date.now();
      ctx.fillStyle = theme.axis;
      ctx.font = '9.5px ui-monospace, monospace';
      ctx.fillText(fmtCountdown(rem), m.right + 5, ly + 19);
      ctx.restore();
    }

    // Sub-pane indicator (RSI / MACD / ADX / ATR)
    if (m.subH > 0 && ind) {
      this._renderSubPane(ctx, m, ind, theme);
    }

    // Border pemisah sumbu harga
    ctx.strokeStyle = theme.grid;
    ctx.beginPath(); ctx.moveTo(m.right, 0); ctx.lineTo(m.right, this.h); ctx.stroke();

    // Crosshair
    if (this.crossX !== null && this.crossX >= m.left && this.crossX <= m.right) {
      ctx.save();
      ctx.strokeStyle = theme.cross;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(this.crossX, m.top);
      ctx.lineTo(this.crossX, m.subH ? m.subBottom : m.bottom);
      ctx.stroke();
      if (this.crossY !== null && this.crossY >= m.top && this.crossY <= m.bottom) {
        ctx.beginPath();
        ctx.moveTo(m.left, this.crossY);
        ctx.lineTo(m.right, this.crossY);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = theme.gold;
        ctx.fillRect(m.right + 1, this.crossY - 9, 70, 18);
        ctx.fillStyle = '#07080a';
        ctx.font = 'bold 10px ui-monospace, monospace';
        ctx.fillText(fmtPrice(yToPrice(this.crossY), this.digits), m.right + 5, this.crossY + 3);
      }
      ctx.restore();
    }
  }

  _renderSubPane(ctx, m, ind, theme) {
    ctx.save();
    ctx.strokeStyle = theme.grid;
    ctx.beginPath(); ctx.moveTo(m.left, m.subTop); ctx.lineTo(m.right, m.subTop); ctx.stroke();
    let arr = null, label = '', min = 0, max = 100;
    if (this.subPane === 'rsi') { arr = ind.rsi14; label = 'RSI(14)'; min = 0; max = 100; }
    else if (this.subPane === 'adx') { arr = ind.adx; label = 'ADX(14)'; min = 0; max = 65; }
    else if (this.subPane === 'atr') {
      arr = ind.atr14; label = 'ATR(14)';
      const vis = arr.slice(m.startIdx, m.endIdx + 1).filter(Number.isFinite);
      min = vis.length ? Math.min(...vis) * 0.9 : 0;
      max = vis.length ? Math.max(...vis) * 1.1 : 1;
    } else if (this.subPane === 'macd') {
      arr = ind.macd.line; label = 'MACD';
      const vis = [...ind.macd.line.slice(m.startIdx, m.endIdx + 1), ...ind.macd.signal.slice(m.startIdx, m.endIdx + 1)].filter(Number.isFinite);
      const ext = vis.length ? Math.max(...vis.map(Math.abs)) * 1.15 : 1;
      min = -ext; max = ext;
    }
    const span = Math.max(1e-9, max - min);
    const toY = (v) => m.subTop + 14 + (1 - (v - min) / span) * (m.subH - 18);

    if (this.subPane === 'rsi') {
      ctx.setLineDash([2, 3]);
      ctx.strokeStyle = 'rgba(152,161,176,0.3)';
      for (const lv of [30, 50, 70]) {
        const y = toY(lv);
        ctx.beginPath(); ctx.moveTo(m.left, y); ctx.lineTo(m.right, y); ctx.stroke();
      }
      ctx.setLineDash([]);
    }
    if (this.subPane === 'macd' && ind.macd.hist) {
      const y0 = toY(0);
      for (let i = m.startIdx; i <= m.endIdx; i++) {
        const h = ind.macd.hist[i];
        if (!Number.isFinite(h)) continue;
        const x = m.left + (i - m.startIdx + 0.5) * m.stepX;
        const y = toY(h);
        ctx.fillStyle = h >= 0 ? 'rgba(46,189,133,0.45)' : 'rgba(246,70,93,0.45)';
        ctx.fillRect(x - m.barW / 2, Math.min(y, y0), m.barW, Math.max(1, Math.abs(y - y0)));
      }
    }
    if (arr) {
      ctx.strokeStyle = theme.gold;
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      let started = false;
      for (let i = m.startIdx; i <= m.endIdx; i++) {
        const v = arr[i];
        if (!Number.isFinite(v)) { started = false; continue; }
        const x = m.left + (i - m.startIdx + 0.5) * m.stepX;
        const y = toY(v);
        if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
      }
      ctx.stroke();
      if (this.subPane === 'macd' && ind.macd.signal) {
        ctx.strokeStyle = theme.info;
        ctx.beginPath();
        let st = false;
        for (let i = m.startIdx; i <= m.endIdx; i++) {
          const v = ind.macd.signal[i];
          if (!Number.isFinite(v)) { st = false; continue; }
          const x = m.left + (i - m.startIdx + 0.5) * m.stepX;
          const y = toY(v);
          if (!st) { ctx.moveTo(x, y); st = true; } else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
      const lastV = arr[m.endIdx];
      ctx.fillStyle = theme.axis;
      ctx.font = '10px ui-monospace, monospace';
      ctx.fillText(`${label}: ${Number.isFinite(lastV) ? lastV.toFixed(2) : '—'}`, m.left + 6, m.subTop + 11);
    }
    ctx.restore();
  }

  _bindEvents() {
    const getPos = (e) => {
      const r = this.canvas.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };

    const onPointerDown = (e) => {
      const { x, y } = getPos(e);
      if (this.tool !== 'cursor' && this._lastCoords) {
        const { m, yToPrice } = this._lastCoords;
        const idx = this._xToCandleIndex(x, m);
        const c = m.src[idx];
        const pt = { t: c ? c.t : Date.now(), p: snapToOhlc(c, yToPrice(y), this.magnet) };
        if (this.tool === 'hline' || this.tool === 'vline') {
          this.drawings.push({ id: `d_${Date.now()}`, type: this.tool, p1: pt });
          if (this.onDrawingsChange) this.onDrawingsChange([...this.drawings]);
          this.markDirty();
          return;
        }
        if (this.tool === 'text') {
          if (this.onRequestText) {
            this.onRequestText((txt) => {
              if (!txt) return;
              this.drawings.push({ id: `d_${Date.now()}`, type: 'text', p1: pt, text: txt });
              if (this.onDrawingsChange) this.onDrawingsChange([...this.drawings]);
              this.markDirty();
            });
          }
          return;
        }
        if (!this.draftDrawing) {
          this.draftDrawing = { id: `d_${Date.now()}`, type: this.tool, p1: pt, p2: pt };
        } else {
          this.draftDrawing.p2 = pt;
          this.drawings.push(this.draftDrawing);
          this.draftDrawing = null;
          if (this.onDrawingsChange) this.onDrawingsChange([...this.drawings]);
        }
        this.markDirty();
        return;
      }
      this.dragging = true;
      this.dragStartX = x;
      this.dragStartOffset = this.rightOffset;
      this.canvas.setPointerCapture?.(e.pointerId);
    };

    const onPointerMove = (e) => {
      const { x, y } = getPos(e);
      this.crossX = x; this.crossY = y;
      if (this._lastCoords) {
        const { m, yToPrice } = this._lastCoords;
        const idx = this._xToCandleIndex(x, m);
        const c = m.src[idx];
        if (this.draftDrawing && c) {
          this.draftDrawing.p2 = { t: c.t, p: snapToOhlc(c, yToPrice(y), this.magnet) };
        }
        if (this.dragging) {
          const dx = x - this.dragStartX;
          this.rightOffset = Math.max(0, Math.min(Math.max(0, m.total - 20), this.dragStartOffset + dx / m.stepX));
        }
        if (this.onCrosshair && c) this.onCrosshair({ candle: c, timeText: formatTime(c.t, this.timezone), price: yToPrice(y) });
      }
      this.markDirty();
    };

    const onPointerUp = () => { this.dragging = false; };
    const onPointerLeave = () => { this.dragging = false; this.crossX = null; this.crossY = null; if (this.onCrosshair) this.onCrosshair(null); this.markDirty(); };
    const onWheel = (e) => {
      e.preventDefault();
      const factor = e.deltaY > 0 ? 1.15 : 0.87;
      this.viewCount = Math.max(25, Math.min(450, Math.round(this.viewCount * factor)));
      this.markDirty();
    };
    const onDblClick = () => this.resetView();

    const onTouchMove = (e) => {
      if (e.touches.length === 2) {
        e.preventDefault();
        const dist = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
        if (this.pinchDist > 0) {
          const ratio = this.pinchDist / dist;
          this.viewCount = Math.max(25, Math.min(450, Math.round(this.viewCount * ratio)));
          this.markDirty();
        }
        this.pinchDist = dist;
      }
    };
    const onTouchEnd = () => { this.pinchDist = 0; };

    this._listeners = [
      ['pointerdown', onPointerDown], ['pointermove', onPointerMove], ['pointerup', onPointerUp],
      ['pointerleave', onPointerLeave], ['wheel', onWheel, { passive: false }], ['dblclick', onDblClick],
      ['touchmove', onTouchMove, { passive: false }], ['touchend', onTouchEnd],
    ];
    for (const [ev, fn, opt] of this._listeners) this.canvas.addEventListener(ev, fn, opt);

    this._ro = new ResizeObserver(() => this.resize());
    this._ro.observe(this.canvas);
  }

  destroy() {
    this.destroyed = true;
    if (this.rafId) cancelAnimationFrame(this.rafId);
    if (this.countdownTimer) clearInterval(this.countdownTimer);
    if (this._ro) this._ro.disconnect();
    if (this._listeners) {
      for (const [ev, fn, opt] of this._listeners) this.canvas.removeEventListener(ev, fn, opt);
    }
  }
}
