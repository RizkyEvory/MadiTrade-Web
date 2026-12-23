/**
 * Model dan renderer alat gambar Canvas 2D (disimpan per simbol di IndexedDB).
 */
export const DRAW_TOOLS = [
  { id: 'cursor', label: 'Kursor' },
  { id: 'trend', label: 'Garis Tren' },
  { id: 'hline', label: 'Garis Horizontal' },
  { id: 'vline', label: 'Garis Vertikal' },
  { id: 'rect', label: 'Persegi / Zona' },
  { id: 'fib', label: 'Fibonacci' },
  { id: 'ruler', label: 'Penggaris' },
  { id: 'text', label: 'Teks' },
];

export function snapToOhlc(candle, price, enabled) {
  if (!enabled || !candle) return price;
  const vals = [candle.o, candle.h, candle.l, candle.c];
  let best = price;
  let minD = Infinity;
  for (const v of vals) {
    const d = Math.abs(v - price);
    if (d < minD) { minD = d; best = v; }
  }
  return best;
}

export function renderDrawings(ctx, drawings, coords, theme, digits = 2, pipSize = 0.0001) {
  if (!Array.isArray(drawings) || !drawings.length) return;
  const { timeToX, priceToY, left, right, top, bottom } = coords;
  ctx.save();
  ctx.beginPath();
  ctx.rect(left, top, right - left, bottom - top);
  ctx.clip();

  for (const d of drawings) {
    const color = d.color || theme.gold;
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = d.selected ? 2.2 : 1.4;
    ctx.setLineDash([]);

    const x1 = timeToX(d.p1?.t);
    const y1 = priceToY(d.p1?.p);
    const x2 = d.p2 ? timeToX(d.p2.t) : x1;
    const y2 = d.p2 ? priceToY(d.p2.p) : y1;

    if (d.type === 'hline' && Number.isFinite(y1)) {
      ctx.beginPath();
      ctx.moveTo(left, y1);
      ctx.lineTo(right, y1);
      ctx.stroke();
      ctx.font = '10.5px ui-monospace, monospace';
      ctx.fillText(d.p1.p.toFixed(digits), left + 6, y1 - 4);
    } else if (d.type === 'vline' && Number.isFinite(x1)) {
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(x1, top);
      ctx.lineTo(x1, bottom);
      ctx.stroke();
    } else if (d.type === 'trend' && [x1, y1, x2, y2].every(Number.isFinite)) {
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    } else if (d.type === 'rect' && [x1, y1, x2, y2].every(Number.isFinite)) {
      const rx = Math.min(x1, x2), ry = Math.min(y1, y2);
      const rw = Math.abs(x2 - x1), rh = Math.abs(y2 - y1);
      ctx.fillStyle = theme.goldSoft;
      ctx.fillRect(rx, ry, rw, rh);
      ctx.strokeRect(rx, ry, rw, rh);
    } else if (d.type === 'fib' && d.p2 && [x1, y1, x2, y2].every(Number.isFinite)) {
      const levels = [0, 0.382, 0.5, 0.618, 0.65, 0.786, 1, 1.272, 1.618];
      const pMin = d.p1.p, pMax = d.p2.p;
      const lx = Math.min(x1, x2), rx = Math.max(x1, x2, lx + 80);
      ctx.font = '10px ui-monospace, monospace';
      for (const lv of levels) {
        const pr = pMax - (pMax - pMin) * lv;
        const py = priceToY(pr);
        ctx.strokeStyle = lv === 0.618 || lv === 0.65 ? theme.gold : 'rgba(233,197,106,0.35)';
        ctx.beginPath();
        ctx.moveTo(lx, py);
        ctx.lineTo(rx, py);
        ctx.stroke();
        ctx.fillStyle = lv === 0.618 || lv === 0.65 ? theme.gold : theme.axis;
        ctx.fillText(`${lv.toFixed(3)} (${pr.toFixed(digits)})`, lx + 4, py - 2);
      }
    } else if (d.type === 'ruler' && d.p2 && [x1, y1, x2, y2].every(Number.isFinite)) {
      const rx = Math.min(x1, x2), ry = Math.min(y1, y2);
      const rw = Math.abs(x2 - x1), rh = Math.abs(y2 - y1);
      ctx.fillStyle = d.p2.p >= d.p1.p ? 'rgba(46,189,133,0.14)' : 'rgba(246,70,93,0.14)';
      ctx.fillRect(rx, ry, rw, rh);
      ctx.strokeStyle = d.p2.p >= d.p1.p ? theme.up : theme.down;
      ctx.strokeRect(rx, ry, rw, rh);
      const diff = d.p2.p - d.p1.p;
      const pct = d.p1.p > 0 ? (diff / d.p1.p) * 100 : 0;
      const pips = pipSize > 0 ? diff / pipSize : 0;
      const dtMin = Math.round(Math.abs(d.p2.t - d.p1.t) / 60_000);
      const label = `${diff >= 0 ? '+' : ''}${pips.toFixed(1)} pips (${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%) · ${dtMin} mnt`;
      ctx.fillStyle = theme.text;
      ctx.font = '11px ui-monospace, monospace';
      ctx.fillText(label, rx + 6, Math.max(top + 14, ry + 14));
    } else if (d.type === 'text' && Number.isFinite(x1) && Number.isFinite(y1)) {
      ctx.font = '12px Inter, sans-serif';
      ctx.fillStyle = theme.text;
      ctx.fillText(d.text || 'Catatan', x1, y1);
    }
  }
  ctx.restore();
}
