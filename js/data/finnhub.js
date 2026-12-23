import { getActiveKey, markKeyStatus } from './keys.js';
import { getBucket, pickKeyBudget } from './scheduler.js';

const FH_LIMITS = { perMinute: 60, perDay: 20000 };
const lastMinIdByCat = {};

export function parseFinnhubNews(items) {
  if (!Array.isArray(items)) return [];
  return items.map((it) => ({
    id: String(it.id || ''),
    ts: (Number(it.datetime) || 0) * 1000,
    title: String(it.headline || '').trim(),
    summary: String(it.summary || '').trim().slice(0, 220),
    source: String(it.source || 'Finnhub'),
    url: String(it.url || '#'),
    related: String(it.related || ''),
    category: String(it.category || 'general'),
    provider: 'Finnhub',
  })).filter((x) => x.title.length > 0);
}

export async function fetchFinnhubNews(category = 'general') {
  const keyRec = getActiveKey('finnhub', (k) => pickKeyBudget(k, FH_LIMITS));
  if (!keyRec) return { items: [], error: 'Kunci API Finnhub belum diatur.' };
  const bucket = getBucket(keyRec.id, FH_LIMITS);
  if (!bucket.canConsume(1)) return { items: [], error: 'Batas laju Finnhub tercapai.' };
  const minId = lastMinIdByCat[category];
  const q = new URLSearchParams({ category });
  if (minId) q.set('minId', String(minId));
  bucket.consume(1);
  try {
    const res = await fetch(`https://finnhub.io/api/v1/news?${q}`, {
      headers: { 'X-Finnhub-Token': keyRec.value },
      cache: 'no-store',
    });
    if (res.status === 403) {
      markKeyStatus(keyRec.id, { ok: false, error: 'HTTP 403 (endpoint/paket terbatas)' });
      return { items: [], error: 'Finnhub 403: akses ditolak atau endpoint berbayar.' };
    }
    if (res.status === 429) {
      markKeyStatus(keyRec.id, { ok: false, error: 'HTTP 429', cooldownMs: 60_000 });
      return { items: [], error: 'Finnhub 429: batas laju.' };
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    const items = parseFinnhubNews(json);
    if (items.length) {
      const maxId = Math.max(...items.map((x) => parseInt(x.id, 10) || 0));
      if (maxId > 0) lastMinIdByCat[category] = maxId;
    }
    markKeyStatus(keyRec.id, { ok: true });
    return { items, error: null };
  } catch (err) {
    markKeyStatus(keyRec.id, { ok: false, error: err.message });
    return { items: [], error: err.message };
  }
}

export async function testFinnhubKey(apiKey) {
  const res = await fetch('https://finnhub.io/api/v1/news?category=general', {
    headers: { 'X-Finnhub-Token': apiKey },
    cache: 'no-store',
  });
  if (!res.ok) throw new Error(`Finnhub HTTP ${res.status}`);
  return { ok: true };
}
