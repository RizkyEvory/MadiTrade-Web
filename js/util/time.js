import { TF_MS, DEFAULT_SESSIONS_NY } from '../constants.js';

export function formatTime(utcMs, tz = 'Asia/Jakarta', withDate = true) {
  if (!Number.isFinite(utcMs)) return '—';
  try {
    const opts = withDate
      ? { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }
      : { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false };
    return new Intl.DateTimeFormat('id-ID', opts).format(new Date(utcMs));
  } catch {
    return new Date(utcMs).toISOString().slice(0, 16).replace('T', ' ');
  }
}

export function formatShortAxisTime(utcMs, tz = 'Asia/Jakarta', tf = 'M15') {
  if (!Number.isFinite(utcMs)) return '';
  try {
    const isMacro = tf === 'D1' || tf === 'W1';
    const opts = isMacro
      ? { timeZone: tz, day: '2-digit', month: 'short' }
      : { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false };
    return new Intl.DateTimeFormat('en-GB', opts).format(new Date(utcMs));
  } catch {
    return new Date(utcMs).toISOString().slice(11, 16);
  }
}

/**
 * Mengembalikan jam & menit lokal di zona waktu tertentu (DST-aware lewat Intl).
 */
export function getZonedParts(utcMs, timeZone = 'America/New_York') {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    weekday: 'short',
    hour12: false,
  });
  const parts = {};
  for (const p of fmt.formatToParts(new Date(utcMs))) {
    parts[p.type] = p.value;
  }
  const hour = parseInt(parts.hour, 10) % 24;
  return {
    year: parseInt(parts.year, 10),
    month: parseInt(parts.month, 10),
    day: parseInt(parts.day, 10),
    hour,
    minute: parseInt(parts.minute, 10),
    second: parseInt(parts.second, 10),
    weekday: parts.weekday,
    dateKey: `${parts.year}-${parts.month}-${parts.day}`,
  };
}

export function getActiveSessionNY(utcMs, cfg = DEFAULT_SESSIONS_NY) {
  const { hour, minute } = getZonedParts(utcMs, 'America/New_York');
  const h = hour + minute / 60;
  const inRange = (s, e) => (s < e ? h >= s && h < e : h >= s || h < e);
  const inAsia = inRange(cfg.asia.start, cfg.asia.end);
  const inLondon = inRange(cfg.london.start, cfg.london.end);
  const inNyAm = inRange(cfg.nyAm.start, cfg.nyAm.end);
  const sb = (cfg.silverBullet || []).find((w) => inRange(w.start, w.end)) || null;
  let name = 'off';
  if (inLondon) name = 'london';
  else if (inNyAm) name = 'nyAm';
  else if (inAsia) name = 'asia';
  return {
    name,
    isKillzone: inLondon || inNyAm,
    inAsia,
    inLondon,
    inNyAm,
    silverBullet: sb ? sb.label : null,
    nyHour: hour,
    nyMinute: minute,
  };
}

export function getNyDateOffsetMs(utcMs) {
  // Mengembalikan offset America/New_York dalam ms (negatif, mis. -4h EDT / -5h EST)
  const p = getZonedParts(utcMs, 'America/New_York');
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  const roundedUtc = Math.floor(utcMs / 1000) * 1000;
  return asUtc - roundedUtc;
}

/**
 * Jangkar awal bucket candle dalam UTC ms.
 * Kripto D1: 00:00 UTC. Forex D1: 17:00 America/New_York (DST-aware).
 */
export function getBucketStart(utcMs, tf, assetClass = 'crypto', forexD1AnchorHourNY = 17) {
  const dur = TF_MS[tf] || 60_000;
  if (tf === 'D1' && assetClass !== 'crypto') {
    const nyOffset = getNyDateOffsetMs(utcMs);
    const localMs = utcMs + nyOffset;
    const shift = forexD1AnchorHourNY * 3_600_000;
    const dayIdx = Math.floor((localMs - shift) / 86_400_000);
    const approxStart = dayIdx * 86_400_000 + shift - nyOffset;
    // Koreksi halus bila melewati batas DST
    const corrOffset = getNyDateOffsetMs(approxStart);
    return dayIdx * 86_400_000 + shift - corrOffset;
  }
  if (tf === 'W1') {
    // Senin 00:00 UTC
    const d = new Date(utcMs);
    const day = d.getUTCDay();
    const diff = (day + 6) % 7;
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - diff);
  }
  return Math.floor(utcMs / dur) * dur;
}

export function resampleCandles(candles, targetTf, assetClass = 'crypto', forexD1AnchorHourNY = 17) {
  if (!Array.isArray(candles) || candles.length === 0) return [];
  const out = [];
  let cur = null;
  let curKey = null;
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const key = getBucketStart(c.t, targetTf, assetClass, forexD1AnchorHourNY);
    if (curKey !== key) {
      if (cur) out.push(cur);
      curKey = key;
      cur = {
        t: key,
        o: c.o,
        h: c.h,
        l: c.l,
        c: c.c,
        v: c.v || 0,
        s: c.s ?? 0,
        closed: Boolean(c.closed),
      };
    } else {
      if (c.h > cur.h) cur.h = c.h;
      if (c.l < cur.l) cur.l = c.l;
      cur.c = c.c;
      cur.v += c.v || 0;
      if (c.s !== undefined) cur.s = c.s;
      cur.closed = Boolean(c.closed);
    }
  }
  if (cur) out.push(cur);
  // Pastikan candle terakhir hanya dianggap tutup jika durasinya sudah berlalu atau sumber sudah tutup
  const dur = TF_MS[targetTf] || 60_000;
  const lastSrc = candles[candles.length - 1];
  if (out.length && lastSrc && !lastSrc.closed && Date.now() < out[out.length - 1].t + dur) {
    out[out.length - 1].closed = false;
  }
  return out;
}

export function nextCandleCloseDelayMs(tf, bufferMs = 2000, nowMs = Date.now()) {
  const dur = TF_MS[tf] || 60_000;
  const next = (Math.floor(nowMs / dur) + 1) * dur;
  return Math.max(bufferMs, next - nowMs + bufferMs);
}
