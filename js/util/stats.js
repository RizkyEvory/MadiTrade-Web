/**
 * Interval kepercayaan Wilson 95% (z = 1.96) untuk proporsi sampel kecil.
 */
export function wilsonInterval(wins, total, z = 1.959963984540054) {
  if (!total || total <= 0) return { low: 0, high: 0, p: 0 };
  const p = wins / total;
  const z2 = z * z;
  const denom = 1 + z2 / total;
  const center = p + z2 / (2 * total);
  const margin = z * Math.sqrt((p * (1 - p) + z2 / (4 * total)) / total);
  return {
    p,
    low: Math.max(0, (center - margin) / denom),
    high: Math.min(1, (center + margin) / denom),
  };
}

export function percentile(arr, p) {
  if (!arr || !arr.length) return 0;
  const sorted = arr.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return 0;
  const idx = (sorted.length - 1) * (p / 100);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

export function percentileRank(arr, val) {
  if (!arr || !arr.length || !Number.isFinite(val)) return 50;
  let less = 0;
  let valid = 0;
  for (let i = 0; i < arr.length; i++) {
    const x = arr[i];
    if (!Number.isFinite(x)) continue;
    valid++;
    if (x <= val) less++;
  }
  return valid ? (less / valid) * 100 : 50;
}

export function pearsonCorrelation(xs, ys) {
  const n = Math.min(xs.length, ys.length);
  if (n < 5) return null;
  let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, count = 0;
  for (let i = 0; i < n; i++) {
    const x = xs[i], y = ys[i];
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    sx += x; sy += y;
    sxx += x * x; syy += y * y; sxy += x * y;
    count++;
  }
  if (count < 5) return null;
  const num = count * sxy - sx * sy;
  const den = Math.sqrt((count * sxx - sx * sx) * (count * syy - sy * sy));
  if (den <= 1e-12) return 0;
  return Math.max(-1, Math.min(1, num / den));
}

export function buildCorrelationMatrix(seriesMap) {
  const syms = Object.keys(seriesMap);
  const returns = {};
  for (const sym of syms) {
    const closes = seriesMap[sym] || [];
    const r = [];
    for (let i = 1; i < closes.length; i++) {
      if (closes[i - 1] > 0 && closes[i] > 0) r.push(Math.log(closes[i] / closes[i - 1]));
    }
    returns[sym] = r;
  }
  const matrix = {};
  for (const a of syms) {
    matrix[a] = {};
    for (const b of syms) {
      if (a === b) matrix[a][b] = 1;
      else {
        const ra = returns[a];
        const rb = returns[b];
        const len = Math.min(ra.length, rb.length, 200);
        if (len < 10) matrix[a][b] = null;
        else matrix[a][b] = pearsonCorrelation(ra.slice(-len), rb.slice(-len));
      }
    }
  }
  return { symbols: syms, matrix };
}
