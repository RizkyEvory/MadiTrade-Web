import { HIT_DAILY_LIMIT, HIT_WARN_RATIO } from '../constants.js';

/**
 * Token bucket per kunci (batas menit & hari) + penghitung hit situs harian.
 */
export class TokenBucket {
  constructor({ perMinute = 8, perDay = 800 } = {}) {
    this.perMinute = perMinute;
    this.perDay = perDay;
    this.minHits = [];
    this.dayKey = todayKey();
    this.dayCount = 0;
  }

  _prune(now = Date.now()) {
    const cutoff = now - 60_000;
    while (this.minHits.length && this.minHits[0] < cutoff) this.minHits.shift();
    const dk = todayKey(now);
    if (this.dayKey !== dk) {
      this.dayKey = dk;
      this.dayCount = 0;
    }
  }

  remaining(now = Date.now()) {
    this._prune(now);
    return {
      minute: Math.max(0, this.perMinute - this.minHits.length),
      day: Math.max(0, this.perDay - this.dayCount),
    };
  }

  canConsume(cost = 1, now = Date.now()) {
    const rem = this.remaining(now);
    return rem.minute >= cost && rem.day >= cost;
  }

  consume(cost = 1, now = Date.now()) {
    if (!this.canConsume(cost, now)) return false;
    for (let i = 0; i < cost; i++) this.minHits.push(now);
    this.dayCount += cost;
    return true;
  }
}

export function todayKey(now = Date.now()) {
  return new Date(now).toISOString().slice(0, 10);
}

const buckets = new Map();

export function getBucket(id, limits) {
  if (!buckets.has(id)) buckets.set(id, new TokenBucket(limits));
  return buckets.get(id);
}

export function pickKeyBudget(keyRec, limits) {
  const b = getBucket(keyRec.id, limits);
  const rem = b.remaining();
  return Math.min(rem.minute, rem.day);
}

// Penghitung hit ke domain sendiri (InfinityFree 50.000/hari)
const HIT_KEY = 'maditrade_site_hits_v1';

export function getSiteHitStats() {
  const dk = todayKey();
  try {
    const raw = JSON.parse(localStorage.getItem(HIT_KEY) || '{}');
    if (raw.day !== dk) return { day: dk, count: 0, limit: HIT_DAILY_LIMIT, warn: false };
    return {
      day: dk,
      count: Number(raw.count) || 0,
      limit: HIT_DAILY_LIMIT,
      warn: (Number(raw.count) || 0) >= HIT_DAILY_LIMIT * HIT_WARN_RATIO,
      ratio: (Number(raw.count) || 0) / HIT_DAILY_LIMIT,
    };
  } catch {
    return { day: dk, count: 0, limit: HIT_DAILY_LIMIT, warn: false, ratio: 0 };
  }
}

export function recordSiteHit(delta = 1) {
  const cur = getSiteHitStats();
  const next = { day: cur.day, count: cur.count + delta };
  try {
    localStorage.setItem(HIT_KEY, JSON.stringify(next));
  } catch {
    // Abaikan jika storage penuh
  }
  return { ...next, limit: HIT_DAILY_LIMIT, warn: next.count >= HIT_DAILY_LIMIT * HIT_WARN_RATIO, ratio: next.count / HIT_DAILY_LIMIT };
}

/**
 * Pilih kunci dari array dengan anggaran terbesar (untuk uji unit & runtime).
 */
export function selectBestKey(keys, getRemainingFn, rotationEnabled = false, now = Date.now()) {
  if (!Array.isArray(keys) || !keys.length) return null;
  if (!rotationEnabled) {
    const first = keys[0];
    return (first.cooldownUntil || 0) > now ? null : first;
  }
  const active = keys.filter((k) => (k.cooldownUntil || 0) <= now && getRemainingFn(k) > 0);
  if (!active.length) return null;
  active.sort((a, b) => getRemainingFn(b) - getRemainingFn(a));
  return active[0];
}
