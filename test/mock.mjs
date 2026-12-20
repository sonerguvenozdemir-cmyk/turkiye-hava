// Open-Meteo yanıtlarının biçimini taklit eden sahte veri üretici (test için).
import { MODELS, DAILY_VARS } from '../www/model.js';

function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); }
export function days(start, n) { const out = []; const d = new Date(`${start}T12:00:00Z`); for (let i = 0; i < n; i++) { out.push(d.toISOString().slice(0, 10)); d.setUTCDate(d.getUTCDate() + 1); } return out; }
const BIAS = { ecmwf_ifs: 0.3, ecmwf_aifs025_single: -0.5, icon_seamless: 1.0, gfs_seamless: 3.0, ukmo_seamless: -1.0, meteofrance_seamless: 0.5, gem_seamless: 2.0 };
const NOISE = { ecmwf_ifs: 0.6, ecmwf_aifs025_single: 0.8, icon_seamless: 1.0, gfs_seamless: 1.5, ukmo_seamless: 1.0, meteofrance_seamless: 1.2, gem_seamless: 1.8 };
const truthT = (i) => 10 + 4 * Math.sin(i / 4);

export function forecastJSON(start, multi = true) {
  const time = days(start, 16), r = rng(7), daily = { time };
  for (const m of MODELS) {
    for (const v of DAILY_VARS) {
      daily[multi ? `${v}_${m.id}` : v] = time.map((_, i) => {
        if (i >= m.gun) return null;
        const t = truthT(i) + BIAS[m.id] + (r() - 0.5) * NOISE[m.id] * (1 + i / 5);
        switch (v) {
          case 'temperature_2m_max': return +t.toFixed(1);
          case 'temperature_2m_min': return +(t - 8).toFixed(1);
          case 'precipitation_sum': return i % 4 === 2 ? +(3 + r() * 4).toFixed(1) : 0;
          case 'weather_code': return i % 4 === 2 ? 61 : i % 3 ? 2 : 0;
          case 'precipitation_probability_max': return null;
          case 'wind_speed_10m_max': return +(10 + r() * 15).toFixed(1);
          case 'wind_gusts_10m_max': return +(20 + r() * 25).toFixed(1);
          case 'wind_direction_10m_dominant': return Math.round(r() * 359);
        }
      });
    }
  }
  return { latitude: 39.92, longitude: 32.85, timezone: 'Europe/Istanbul', daily };
}

export function ensembleJSON(start, newNames = true) {
  const time = [], r = rng(11);
  for (const d of days(start, 16)) for (let h = 0; h < 24; h++) time.push(`${d}T${String(h).padStart(2, '0')}:00`);
  const hourly = { time };
  const groups = [[newNames ? 'ecmwf_ifs025_ensemble' : 'ecmwf_ifs025', 51, 0.3, 15], [newNames ? 'ncep_gefs_seamless' : 'gfs_seamless', 31, 3.0, 16]];
  for (const [tag, n, bias, len] of groups) {
    for (let m = 0; m < n; m++) {
      const off = (r() - 0.5) * 2;
      const t = time.map((ts, k) => { const di = Math.floor(k / 24); if (di >= len) return null; const hr = k % 24; return +(truthT(di) + bias - 4 + 4 * Math.sin(((hr - 9) / 24) * 2 * Math.PI) + off * (di / 3)).toFixed(1); });
      const p = time.map((ts, k) => { const di = Math.floor(k / 24); if (di >= len) return null; return di % 4 === 2 && r() < 0.8 ? 0.3 : 0; });
      const mk = m === 0 ? '' : `_member${String(m).padStart(2, '0')}`;
      hourly[`temperature_2m${mk}_${tag}`] = t;
      hourly[`precipitation${mk}_${tag}`] = p;
    }
  }
  return { hourly };
}

export function historyJSON(start, n = 30) {
  const time = days(start, n), r = rng(3), daily = { time };
  for (const m of MODELS) {
    daily[`temperature_2m_max_${m.id}`] = time.map((_, i) => +(truthT(i) + BIAS[m.id] + (r() - 0.5) * NOISE[m.id] * 2).toFixed(1));
    daily[`temperature_2m_min_${m.id}`] = time.map((_, i) => +(truthT(i) - 8 + BIAS[m.id] + (r() - 0.5) * NOISE[m.id] * 2).toFixed(1));
    daily[`precipitation_sum_${m.id}`] = time.map((_, i) => (i % 5 === 0 ? 4 : 0));
  }
  return { daily };
}
export function archiveJSON(start, n = 30) {
  const time = days(start, n);
  return { daily: { time, temperature_2m_max: time.map((_, i) => +truthT(i).toFixed(1)), temperature_2m_min: time.map((_, i) => +(truthT(i) - 8).toFixed(1)), precipitation_sum: time.map((_, i) => (i % 5 === 0 ? 5 : 0)) } };
}
export function currentJSON(start) {
  const time = []; for (const d of days(start, 2)) for (let h = 0; h < 24; h++) time.push(`${d}T${String(h).padStart(2, '0')}:00`);
  return { current: { time: `${start}T19:00`, temperature_2m: 8.4, relative_humidity_2m: 71, apparent_temperature: 6.1, weather_code: 2, wind_speed_10m: 12, wind_direction_10m: 225, is_day: 0 },
    hourly: { time, temperature_2m: time.map((_, k) => +(8 + 4 * Math.sin((k - 9) / 24 * 6.28)).toFixed(1)), precipitation_probability: time.map((_, k) => (k % 7) * 10), weather_code: time.map((_, k) => [0, 2, 3, 61][k % 4]), is_day: time.map((_, k) => (k % 24 > 6 && k % 24 < 17 ? 1 : 0)) } };
}
export const geoJSON = { results: [{ name: 'İzmir', latitude: 38.4127, longitude: 27.1384, admin1: 'İzmir', country: 'Türkiye' }, { name: 'Bornova', latitude: 38.4697, longitude: 27.2211, admin1: 'İzmir', admin2: 'Bornova', country: 'Türkiye' }] };
