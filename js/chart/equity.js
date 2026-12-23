/**
 * Grafik kurva ekuitas (dalam R) sederhana berbasis Canvas 2D untuk laporan backtest.
 */
export function renderEquityCurve(canvas, equity = [0]) {
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const rect = canvas.getBoundingClientRect();
  const w = Math.max(220, Math.floor(rect.width || 400));
  const h = Math.max(120, Math.floor(rect.height || 180));
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = w * dpr; canvas.height = h * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const cs = getComputedStyle(document.documentElement);
  const bg = (cs.getPropertyValue('--chart-bg') || '#080a0e').trim();
  const grid = (cs.getPropertyValue('--chart-grid') || 'rgba(255,255,255,0.06)').trim();
  const gold = (cs.getPropertyValue('--gold') || '#e9c56a').trim();
  const up = (cs.getPropertyValue('--up') || '#2ebd85').trim();
  const down = (cs.getPropertyValue('--down') || '#f6465d').trim();
  const axis = (cs.getPropertyValue('--chart-axis') || '#98a1b0').trim();

  ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);
  if (!equity.length) return;
  const min = Math.min(0, ...equity);
  const max = Math.max(1, ...equity);
  const span = Math.max(0.5, max - min);
  const padL = 42, padR = 14, padT = 16, padB = 20;
  const toX = (i) => padL + (i / Math.max(1, equity.length - 1)) * (w - padL - padR);
  const toY = (v) => padT + (1 - (v - min) / span) * (h - padT - padB);

  const y0 = toY(0);
  ctx.strokeStyle = grid; ctx.setLineDash([3, 3]);
  ctx.beginPath(); ctx.moveTo(padL, y0); ctx.lineTo(w - padR, y0); ctx.stroke();
  ctx.setLineDash([]);

  const finalR = equity[equity.length - 1];
  const col = finalR >= 0 ? up : down;
  ctx.beginPath();
  equity.forEach((v, i) => {
    const x = toX(i), y = toY(v);
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  });
  ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.stroke();

  ctx.fillStyle = axis; ctx.font = '10px ui-monospace, monospace';
  ctx.fillText(`${max.toFixed(1)}R`, 4, padT + 4);
  ctx.fillText('0.0R', 4, y0 + 3);
  ctx.fillText(`${min.toFixed(1)}R`, 4, h - padB);
  ctx.fillStyle = gold;
  ctx.fillText(`Akhir: ${finalR >= 0 ? '+' : ''}${finalR.toFixed(2)}R`, w - 110, padT);
}
