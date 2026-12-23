import { FRED_SERIES } from '../constants.js';
import { getActiveKey, getVaultConfig, markKeyStatus } from './keys.js';
import { recordSiteHit } from './scheduler.js';

export async function fetchFredMacro() {
  const keyRec = getActiveKey('fred');
  const { proxyToken } = getVaultConfig();
  if (!keyRec) return { series: [], error: 'Kunci API FRED belum ditambahkan di Pengaturan → Kunci.' };
  if (!proxyToken) return { series: [], error: 'Token Proxy PHP belum diatur (FRED biasanya tanpa CORS browser).' };

  const out = [];
  const errors = [];
  for (const s of FRED_SERIES) {
    try {
      recordSiteHit(1);
      const q = new URLSearchParams({ source: 'fred', series_id: s.id });
      const res = await fetch(`./api/proxy.php?${q}`, {
        headers: {
          'X-MT-Token': proxyToken,
          'X-Upstream-Key': keyRec.value,
        },
        cache: 'no-store',
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      const obs = (Array.isArray(json.observations) ? json.observations : [])
        .map((o) => ({ date: o.date, value: parseFloat(o.value) }))
        .filter((o) => Number.isFinite(o.value));
      if (!obs.length) {
        out.push({ ...s, value: null, date: '—', trend: '—' });
        continue;
      }
      let value = obs[0].value;
      let prev = obs.length > 5 ? obs[5].value : obs[obs.length - 1].value;
      if (s.calc === 'yoy' && obs.length >= 13) {
        value = ((obs[0].value / obs[12].value) - 1) * 100;
        prev = obs.length >= 18 ? ((obs[5].value / obs[17].value) - 1) * 100 : value;
      }
      const diff = value - prev;
      const trend = Math.abs(diff) < 0.02 ? 'Mendatar' : diff > 0 ? 'Naik' : 'Turun';
      out.push({ ...s, value, date: obs[0].date, trend, diff });
    } catch (err) {
      errors.push(`${s.id}: ${err.message}`);
    }
  }
  if (!errors.length) markKeyStatus(keyRec.id, { ok: true });
  return { series: out, error: errors.length ? errors.join('; ') : null, updatedAt: Date.now() };
}
