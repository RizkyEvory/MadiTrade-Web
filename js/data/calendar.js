import { getVaultConfig } from './keys.js';
import { recordSiteHit } from './scheduler.js';
import { dbGet, dbPut } from '../store/db.js';

const FF_URL = 'https://nfs.faireconomy.media/ff_calendar_thisweek.json';
const CACHE_TTL_MS = 30 * 60_000;

export function parseForexFactoryCalendar(items) {
  if (!Array.isArray(items)) return [];
  return items.map((it) => {
    const ts = Date.parse(String(it.date || ''));
    if (!Number.isFinite(ts)) return null;
    return {
      title: String(it.title || '').trim(),
      country: String(it.country || '').toUpperCase().trim(),
      ts,
      impact: String(it.impact || 'Low').trim(),
      forecast: it.forecast !== undefined && it.forecast !== '' ? String(it.forecast) : '—',
      previous: it.previous !== undefined && it.previous !== '' ? String(it.previous) : '—',
      // Catatan jujur: feed publik tidak menyediakan nilai aktual — jangan mengarang
      source: 'Forex Factory (tidak resmi)',
    };
  }).filter(Boolean).sort((a, b) => a.ts - b.ts);
}

export async function fetchEconomicCalendar(force = false) {
  if (!force) {
    try {
      const cached = await dbGet('calendar', 'ff_thisweek');
      if (cached && Date.now() - cached.updatedAt < CACHE_TTL_MS) {
        return { events: cached.events || [], updatedAt: cached.updatedAt, fromCache: true, error: null };
      }
    } catch {}
  }
  const { proxyToken } = getVaultConfig();
  if (!proxyToken) {
    return {
      events: [],
      updatedAt: null,
      fromCache: false,
      error: 'Token Proxy PHP belum diatur di Pengaturan → Kunci (kalender diambil lewat api/proxy.php agar lolos CORS).',
    };
  }
  try {
    recordSiteHit(1);
    const res = await fetch(`./api/proxy.php?source=calendar`, {
      headers: { 'X-MT-Token': proxyToken },
      cache: 'no-store',
    });
    if (!res.ok) throw new Error(`Proxy HTTP ${res.status}`);
    const json = await res.json();
    const events = parseForexFactoryCalendar(json);
    const updatedAt = Date.now();
    await dbPut('calendar', { id: 'ff_thisweek', events, updatedAt });
    return { events, updatedAt, fromCache: false, error: null, url: FF_URL };
  } catch (err) {
    return { events: [], updatedAt: null, fromCache: false, error: `Gagal memuat kalender: ${err.message}` };
  }
}

/**
 * Cek apakah sedang dalam jendela blackout berita High untuk mata uang terkait simbol.
 */
export function checkNewsBlackout(events, baseCur, quoteCur, nowMs, beforeMin = 30, afterMin = 60) {
  if (!Array.isArray(events) || !events.length) return { blocked: false, event: null };
  const currencies = new Set([baseCur, quoteCur].filter(Boolean).map((c) => c.toUpperCase()));
  for (const ev of events) {
    if (String(ev.impact).toLowerCase() !== 'high') continue;
    if (currencies.size && !currencies.has(String(ev.country).toUpperCase())) continue;
    const diffMin = (nowMs - ev.ts) / 60_000;
    if (diffMin >= -beforeMin && diffMin <= afterMin) {
      return { blocked: true, event: ev, diffMin };
    }
  }
  return { blocked: false, event: null };
}
