import { DEFAULT_NEWS_KEYWORDS, DEFAULT_RSS_FEEDS } from '../constants.js';
import { normalizeTitle, hashString } from '../util/format.js';
import { getVaultConfig } from './keys.js';
import { recordSiteHit } from './scheduler.js';
import { fetchFinnhubNews } from './finnhub.js';

let lastGdeltAt = 0;

export function scoreNewsImpact(item, dict = DEFAULT_NEWS_KEYWORDS) {
  const txt = `${item.title || ''} ${item.summary || ''}`.toLowerCase();
  const highs = dict.HIGH || [];
  const meds = dict.MEDIUM || [];
  for (const kw of highs) {
    if (kw && txt.includes(kw.toLowerCase())) return 'HIGH';
  }
  for (const kw of meds) {
    if (kw && txt.includes(kw.toLowerCase())) return 'MEDIUM';
  }
  return 'LOW';
}

export function parseRssXml(xmlText, sourceName = 'RSS') {
  if (!xmlText || typeof xmlText !== 'string') return [];
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'application/xml');
  if (doc.querySelector('parsererror')) return [];
  const items = [];
  // RSS 2.0
  doc.querySelectorAll('item').forEach((node) => {
    const title = node.querySelector('title')?.textContent?.trim() || '';
    const link = node.querySelector('link')?.textContent?.trim() || '#';
    const desc = (node.querySelector('description')?.textContent || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 220);
    const pub = node.querySelector('pubDate')?.textContent?.trim() || '';
    const ts = Date.parse(pub) || Date.now();
    if (title) items.push({ title, summary: desc, url: link, ts, source: sourceName, provider: 'RSS' });
  });
  // Atom
  if (!items.length) {
    doc.querySelectorAll('entry').forEach((node) => {
      const title = node.querySelector('title')?.textContent?.trim() || '';
      const link = node.querySelector('link')?.getAttribute('href') || '#';
      const desc = (node.querySelector('summary, content')?.textContent || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 220);
      const pub = node.querySelector('updated, published')?.textContent?.trim() || '';
      const ts = Date.parse(pub) || Date.now();
      if (title) items.push({ title, summary: desc, url: link, ts, source: sourceName, provider: 'RSS' });
    });
  }
  return items;
}

export function parseGdeltResponse(json) {
  const articles = json && Array.isArray(json.articles) ? json.articles : [];
  return articles.map((a) => {
    const seen = String(a.seendate || '');
    let ts = Date.now();
    const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z?$/.exec(seen);
    if (m) ts = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
    return {
      title: String(a.title || '').trim(),
      summary: '',
      url: String(a.url || '#'),
      source: String(a.domain || 'GDELT'),
      ts,
      provider: 'GDELT',
    };
  }).filter((x) => x.title.length > 0);
}

export function dedupAndEnrichNews(items, dict = DEFAULT_NEWS_KEYWORDS, nowMs = Date.now()) {
  const seen = new Set();
  const out = [];
  for (const it of items) {
    const norm = normalizeTitle(it.title);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    const impact = scoreNewsImpact(it, dict);
    const ageMin = (nowMs - (it.ts || nowMs)) / 60_000;
    out.push({
      ...it,
      hash: hashString(norm),
      impact,
      breaking: impact === 'HIGH' && ageMin >= -5 && ageMin <= 15,
    });
  }
  return out.sort((a, b) => (b.ts || 0) - (a.ts || 0));
}

export async function fetchGdeltNews(query = 'forex OR bitcoin OR federal reserve') {
  if (Date.now() - lastGdeltAt < 5000) return { items: [], error: null };
  lastGdeltAt = Date.now();
  const q = new URLSearchParams({
    query,
    mode: 'ArtList',
    format: 'json',
    maxrecords: '40',
    sort: 'datedesc',
    timespan: '1h',
  });
  try {
    const res = await fetch(`https://api.gdeltproject.org/api/v2/doc/doc?${q}`, { cache: 'no-store' });
    if (!res.ok) throw new Error(`GDELT HTTP ${res.status}`);
    const json = await res.json();
    return { items: parseGdeltResponse(json), error: null };
  } catch (err) {
    return { items: [], error: `GDELT: ${err.message}` };
  }
}

export async function fetchRssFeedsViaProxy(feeds = DEFAULT_RSS_FEEDS) {
  const { proxyToken } = getVaultConfig();
  if (!proxyToken) return { items: [], error: 'Token Proxy PHP belum diatur untuk RSS.' };
  const all = [];
  const errors = [];
  for (const f of feeds.filter((x) => x.enabled !== false)) {
    try {
      recordSiteHit(1);
      const q = new URLSearchParams({ source: 'rss', url: f.url });
      const res = await fetch(`./api/proxy.php?${q}`, { headers: { 'X-MT-Token': proxyToken }, cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const xml = await res.text();
      all.push(...parseRssXml(xml, f.name));
    } catch (err) {
      errors.push(`${f.name}: ${err.message}`);
    }
  }
  return { items: all, error: errors.length ? errors.join('; ') : null };
}

export async function aggregateAllNews({ feeds = DEFAULT_RSS_FEEDS, keywords = DEFAULT_NEWS_KEYWORDS, category = 'general' } = {}) {
  const [fh, gd, rss] = await Promise.all([
    fetchFinnhubNews(category),
    fetchGdeltNews('forex OR gold OR bitcoin OR inflation OR fed'),
    fetchRssFeedsViaProxy(feeds),
  ]);
  const combined = [...fh.items, ...gd.items, ...rss.items];
  const enriched = dedupAndEnrichNews(combined, keywords);
  return {
    items: enriched,
    errors: [fh.error, gd.error, rss.error].filter(Boolean),
    updatedAt: Date.now(),
  };
}
