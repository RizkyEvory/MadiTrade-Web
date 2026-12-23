import { TF_RETENTION } from '../constants.js';

const DB_NAME = 'maditrade_db';
const DB_VERSION = 1;

const STORES = [
  'candles',
  'signals',
  'journal',
  'news',
  'calendar',
  'watchlist',
  'layouts',
  'settings',
  'strategyProfiles',
  'drawings',
  'keys',
];

let dbPromise = null;

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) {
      reject(new Error('IndexedDB tidak tersedia di browser ini.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const name of STORES) {
        if (!db.objectStoreNames.contains(name)) {
          if (name === 'candles') {
            const st = db.createObjectStore(name, { keyPath: 'id' });
            st.createIndex('series', 'seriesKey', { unique: false });
          } else if (name === 'news') {
            db.createObjectStore(name, { keyPath: 'hash' });
          } else if (name === 'watchlist') {
            db.createObjectStore(name, { keyPath: 'symbol' });
          } else if (name === 'drawings') {
            db.createObjectStore(name, { keyPath: 'symbol' });
          } else {
            db.createObjectStore(name, { keyPath: 'id' });
          }
        }
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function withStore(storeName, mode, fn) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const store = tx.objectStore(storeName);
    let result;
    try {
      result = fn(store);
    } catch (err) {
      reject(err);
      return;
    }
    tx.oncomplete = () => resolve(result && 'result' in result ? result.result : result);
    tx.onerror = () => reject(tx.error);
  });
}

export async function dbGet(store, key) {
  return withStore(store, 'readonly', (s) => s.get(key));
}

export async function dbGetAll(store) {
  return withStore(store, 'readonly', (s) => s.getAll());
}

export async function dbPut(store, val) {
  return withStore(store, 'readwrite', (s) => s.put(val));
}

export async function dbDelete(store, key) {
  return withStore(store, 'readwrite', (s) => s.delete(key));
}

export async function dbClear(store) {
  return withStore(store, 'readwrite', (s) => s.clear());
}

export async function saveSetting(key, value) {
  return dbPut('settings', { id: key, value, updatedAt: Date.now() });
}

export async function loadSetting(key, fallback = null) {
  try {
    const rec = await dbGet('settings', key);
    return rec ? rec.value : fallback;
  } catch {
    return fallback;
  }
}

export async function saveCandles(symbol, source, tf, candles) {
  if (!candles || !candles.length) return;
  const maxKeep = TF_RETENTION[tf] || 1000;
  const trimmed = candles.slice(-maxKeep);
  const seriesKey = `${symbol}|${source}|${tf}`;
  await withStore('candles', 'readwrite', (s) => {
    s.put({
      id: seriesKey,
      seriesKey,
      symbol,
      source,
      tf,
      candles: trimmed,
      updatedAt: Date.now(),
    });
  });
}

export async function loadCandles(symbol, source, tf) {
  const seriesKey = `${symbol}|${source}|${tf}`;
  try {
    const rec = await dbGet('candles', seriesKey);
    return rec && Array.isArray(rec.candles) ? rec.candles : [];
  } catch {
    return [];
  }
}

export async function saveDrawings(symbol, items) {
  return dbPut('drawings', { symbol, items, updatedAt: Date.now() });
}

export async function loadDrawings(symbol) {
  try {
    const rec = await dbGet('drawings', symbol);
    return rec && Array.isArray(rec.items) ? rec.items : [];
  } catch {
    return [];
  }
}

/**
 * Ekspor seluruh data pengguna sebagai JSON — TIDAK PERNAH menyertakan kunci API atau token MT5.
 */
export async function exportAllData() {
  const out = { version: 1, exportedAt: new Date().toISOString(), app: 'MadiTrade' };
  const safeStores = ['signals', 'journal', 'watchlist', 'layouts', 'settings', 'strategyProfiles', 'drawings'];
  for (const name of safeStores) {
    try {
      const items = await dbGetAll(name);
      if (name === 'settings') {
        out[name] = items.filter((it) => !/token|key|secret|vault|mt5Token/i.test(it.id));
      } else {
        out[name] = items;
      }
    } catch {
      out[name] = [];
    }
  }
  return out;
}

export async function importAllData(payload) {
  if (!payload || typeof payload !== 'object' || payload.app !== 'MadiTrade') {
    throw new Error('Format berkas ekspor tidak valid.');
  }
  const safeStores = ['signals', 'journal', 'watchlist', 'layouts', 'settings', 'strategyProfiles', 'drawings'];
  for (const name of safeStores) {
    const items = payload[name];
    if (!Array.isArray(items)) continue;
    for (const item of items) {
      if (name === 'settings' && /token|key|secret|vault|mt5Token/i.test(String(item.id || ''))) continue;
      await dbPut(name, item);
    }
  }
  return true;
}
