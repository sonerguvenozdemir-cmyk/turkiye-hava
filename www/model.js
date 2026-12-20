// Hava durumu: veri ayrıştırma ve tahmin modelleri.
// Bu dosya tarayıcıya ve testlere bağımsız, saf fonksiyonlar içerir.

// Deterministik modeller (Open-Meteo kimlikleri). gun: modelin yaklaşık tahmin uzunluğu.
export const MODELS = [
  { id: 'ecmwf_ifs', ad: 'ECMWF IFS 9 km', kurum: 'ECMWF (Avrupa)', gun: 15 },
  { id: 'ecmwf_aifs025_single', ad: 'ECMWF AIFS (yapay zekâ)', kurum: 'ECMWF (Avrupa)', gun: 15 },
  { id: 'icon_seamless', ad: 'DWD ICON', kurum: 'Alman Meteoroloji Servisi', gun: 7 },
  { id: 'gfs_seamless', ad: 'NOAA GFS', kurum: 'ABD Ulusal Hava Servisi', gun: 16 },
  { id: 'ukmo_seamless', ad: 'UK Met Office', kurum: 'İngiltere Meteoroloji Ofisi', gun: 7 },
  { id: 'meteofrance_seamless', ad: 'Météo-France ARPEGE', kurum: 'Fransa Meteoroloji', gun: 4 },
  { id: 'gem_seamless', ad: 'GEM (Kanada)', kurum: 'Kanada Çevre Bakanlığı', gun: 10 },
];

// Topluluk (ensemble) grupları: hangi deterministik modelin sapma düzeltmesini kullanır.
export const ENSEMBLES = [
  { id: 'ecmwf_ifs025', grup: 'ecmwf_ens', ad: 'ECMWF Topluluk (51 üye)', ebeveyn: 'ecmwf_ifs' },
  { id: 'gfs_seamless', grup: 'gefs_ens', ad: 'NOAA GEFS Topluluk (31 üye)', ebeveyn: 'gfs_seamless' },
];

export const DAILY_VARS = [
  'weather_code', 'temperature_2m_max', 'temperature_2m_min', 'precipitation_sum',
  'precipitation_probability_max', 'wind_speed_10m_max', 'wind_gusts_10m_max',
  'wind_direction_10m_dominant',
];

export const OWN_MODEL = 'yerel';
export const AVG_MODEL = 'ortalama';
export const ENS_MODEL = 'ecmwf_ens';

const YAGIS_ESIGI = 0.5; // mm/gün: "yağışlı gün" sayılan en az miktar

// ---------- yardımcılar ----------
const ok = (v) => typeof v === 'number' && Number.isFinite(v);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
export function quantile(arr, q) {
  const a = arr.filter(ok).sort((x, y) => x - y);
  if (!a.length) return null;
  const pos = (a.length - 1) * q;
  const lo = Math.floor(pos), hi = Math.ceil(pos);
  return a[lo] + (a[hi] - a[lo]) * (pos - lo);
}
const r1 = (v) => (ok(v) ? Math.round(v * 10) / 10 : null);

// ---------- ayrıştırma ----------

// Çoklu model yanıtında Open-Meteo anahtarları "<değişken>_<model>" biçimindedir.
// Tek model istendiğinde ek yoktur. İkisini de kabul eder.
export function parseDeterministic(json, modelIds) {
  const d = json.daily || {};
  const time = d.time || [];
  const out = {};
  for (const id of modelIds) {
    const s = {};
    let any = false;
    for (const v of DAILY_VARS) {
      const arr = d[`${v}_${id}`] ?? (modelIds.length === 1 ? d[v] : undefined);
      s[v] = Array.isArray(arr) ? arr.map((x) => (ok(x) ? x : null)) : time.map(() => null);
      if (v === 'temperature_2m_max' && s[v].some(ok)) any = true;
    }
    if (any) out[id] = s;
  }
  return { time, models: out };
}

// Topluluk anahtarı: "<değişken>[_memberNN][_<model etiketi>]".
// Model etiketi API sürümüne göre "ecmwf_ifs025" ya da "ecmwf_ifs025_ensemble",
// GFS için "gfs_seamless" ya da "ncep_gefs_seamless" olabilir.
function ensGroupOf(tag, requested) {
  if (!tag) return requested.length === 1 ? requested[0].grup : null;
  if (/ecmwf/.test(tag)) return 'ecmwf_ens';
  if (/gfs|gefs|ncep/.test(tag)) return 'gefs_ens';
  return null;
}

// Saatlik topluluk verisini yerel güne göre günlük en yüksek/en düşük/toplam yağışa çevirir.
export function parseEnsembleHourly(json, dayList, requested = ENSEMBLES) {
  const h = json.hourly || {};
  const time = h.time || [];
  const dayIdx = new Map(dayList.map((d, i) => [d, i]));
  // grup -> üye -> {t:[], p:[]}
  const groups = {};
  for (const key of Object.keys(h)) {
    const m = key.match(/^(temperature_2m|precipitation)(?:_member(\d+))?(?:_(.+))?$/);
    if (!m) continue;
    const [, varName, member = '0', tag] = m;
    const g = ensGroupOf(tag, requested);
    if (!g) continue;
    groups[g] ??= {};
    groups[g][member] ??= {};
    groups[g][member][varName] = h[key];
  }
  const res = {};
  for (const [g, members] of Object.entries(groups)) {
    const list = [];
    for (const mem of Object.values(members)) {
      const t = mem.temperature_2m, p = mem.precipitation;
      if (!t) continue;
      const days = dayList.map(() => ({ t: [], p: [] }));
      time.forEach((ts, i) => {
        const di = dayIdx.get(String(ts).slice(0, 10));
        if (di === undefined) return;
        if (ok(t[i])) days[di].t.push(t[i]);
        if (p && ok(p[i])) days[di].p.push(p[i]);
      });
      // Günün en az 20 saati yoksa o gün o üye için eksik sayılır.
      list.push({
        tmax: days.map((x) => (x.t.length >= 20 ? Math.max(...x.t) : null)),
        tmin: days.map((x) => (x.t.length >= 20 ? Math.min(...x.t) : null)),
        precip: days.map((x) => (x.p.length >= 20 ? x.p.reduce((s, v) => s + v, 0) : null)),
      });
    }
    if (list.length) res[g] = list;
  }
  return res;
}

// ---------- kendi modelim: yerel kalibrasyon ----------

// hist: parseDeterministic çıktısı (geçmiş tahminler), truth: arşiv (gözleme dayalı yeniden analiz).
// Her model için, bu konumda son günlerdeki sistematik sapmayı (bias) ve
// düzeltme sonrası ortalama mutlak hatayı (MAE) ölçer.
export function calibrate(hist, truth) {
  const obs = {
    tmax: truth.daily?.temperature_2m_max || [],
    tmin: truth.daily?.temperature_2m_min || [],
    precip: truth.daily?.precipitation_sum || [],
  };
  const tIndex = new Map((truth.daily?.time || []).map((d, i) => [d, i]));
  const stats = {};
  for (const [id, s] of Object.entries(hist.models)) {
    const st = {};
    for (const [k, v] of [['tmax', 'temperature_2m_max'], ['tmin', 'temperature_2m_min'], ['precip', 'precipitation_sum']]) {
      const f = [], o = [];
      hist.time.forEach((day, i) => {
        const j = tIndex.get(day);
        if (j === undefined) return;
        if (ok(s[v][i]) && ok(obs[k][j])) { f.push(s[v][i]); o.push(obs[k][j]); }
      });
      const n = f.length;
      if (n < 7) { st[k] = { n, bias: 0, factor: 1, mae: null, maeRaw: null }; continue; }
      if (k === 'precip') {
        const sf = f.reduce((a, b) => a + b, 0), so = o.reduce((a, b) => a + b, 0);
        // Toplam yağış az ise oran güvenilmez: düzeltme yapma.
        let factor = sf > 5 && so > 5 ? so / sf : 1;
        factor = 1 + (Math.min(1.6, Math.max(0.6, factor)) - 1) * (n / (n + 10));
        const mae = mean(f.map((x, i) => Math.abs(x * factor - o[i])));
        const maeRaw = mean(f.map((x, i) => Math.abs(x - o[i])));
        st[k] = { n, bias: 0, factor, mae, maeRaw };
      } else {
        const rawBias = mean(f.map((x, i) => x - o[i]));
        // Az gün varsa sapmayı sıfıra doğru küçült (aşırı düzeltmeyi önler).
        const bias = rawBias * (n / (n + 10));
        const mae = mean(f.map((x, i) => Math.abs(x - bias - o[i])));
        const maeRaw = mean(f.map((x, i) => Math.abs(x - o[i])));
        st[k] = { n, bias, factor: 1, mae, maeRaw, rawBias };
      }
    }
    stats[id] = st;
  }
  // Ağırlık: 1 / (MAE² + 0.25). Ölçülemeyen model ortalama hatayla katılır.
  const weights = {};
  for (const k of ['tmax', 'tmin', 'precip']) {
    const maes = Object.values(stats).map((s) => s[k].mae).filter(ok);
    const fallback = maes.length ? mean(maes) * 1.15 : (k === 'precip' ? 1.5 : 1.8);
    const w = {};
    let sum = 0;
    for (const [id, s] of Object.entries(stats)) {
      const m = ok(s[k].mae) ? s[k].mae : fallback;
      w[id] = 1 / (m * m + 0.25);
      sum += w[id];
    }
    for (const id of Object.keys(w)) w[id] /= sum;
    weights[k] = w;
  }
  return { stats, weights, created: Date.now() };
}

// Kalibrasyon yoksa: tüm modeller eşit, düzeltme yok.
export function neutralCalibration(modelIds) {
  const stats = {}, weights = { tmax: {}, tmin: {}, precip: {} };
  for (const id of modelIds) {
    stats[id] = {
      tmax: { n: 0, bias: 0, factor: 1, mae: null },
      tmin: { n: 0, bias: 0, factor: 1, mae: null },
      precip: { n: 0, bias: 0, factor: 1, mae: null },
    };
    for (const k of Object.keys(weights)) weights[k][id] = 1 / modelIds.length;
  }
  return { stats, weights, created: Date.now(), neutral: true };
}

// Deterministik tahminin, topluluk ortalamasına göre payı (gün 0 = bugün).
// Kısa vadede tek tek modeller isabetli; uzun vadede topluluk ortalaması daha az hata yapar.
export function detShare(day) {
  if (day <= 2) return 0.85;
  if (day >= 11) return 0.15;
  return 0.85 - (day - 2) * (0.7 / 9);
}

// ---------- hava kodu ----------
export function codeCategory(c) {
  if (!ok(c)) return null;
  if (c <= 1) return 'acik';
  if (c === 2) return 'parcali';
  if (c === 3) return 'kapali';
  if (c === 45 || c === 48) return 'sis';
  if (c >= 51 && c <= 57) return 'ciseleme';
  if ((c >= 61 && c <= 67) || (c >= 80 && c <= 82)) return 'yagmur';
  if ((c >= 71 && c <= 77) || c === 85 || c === 86) return 'kar';
  if (c >= 95) return 'firtina';
  return 'kapali';
}
const YAGISLI = new Set(['ciseleme', 'yagmur', 'kar', 'firtina']);

function blendCode(items, prob, tmax) {
  // items: [{code, w}]
  const score = {}, best = {};
  for (const { code, w } of items) {
    const cat = codeCategory(code);
    if (!cat) continue;
    score[cat] = (score[cat] || 0) + w;
    if (!best[cat] || w > best[cat].w) best[cat] = { code, w };
  }
  let cat = Object.keys(score).sort((a, b) => score[b] - score[a])[0];
  let code = cat ? best[cat].code : null;
  if (ok(prob)) {
    if (prob < 25 && YAGISLI.has(cat)) { cat = 'kapali'; code = 3; }
    if (prob >= 60 && !YAGISLI.has(cat)) {
      code = ok(tmax) && tmax <= 1 ? 71 : 61;
      cat = codeCategory(code);
    }
  }
  return code ?? (ok(prob) ? (prob >= 50 ? 61 : 3) : null);
}

// ---------- tahmin üretimi ----------

// data: { time, models: {id: series}, ens: {grup: [üyeler]} }
// choice: OWN_MODEL | AVG_MODEL | ENS_MODEL | model id
export function buildForecast(data, choice, calib, days = 15) {
  const n = Math.min(days, data.time.length);
  const ids = Object.keys(data.models);
  const out = [];
  for (let d = 0; d < n; d++) {
    if (choice === OWN_MODEL) out.push(ownDay(data, d, calib || neutralCalibration(ids)));
    else if (choice === AVG_MODEL) out.push(avgDay(data, d));
    else if (choice === ENS_MODEL) out.push(ensDay(data, d, 'ecmwf_ens'));
    else out.push(singleDay(data, d, choice));
  }
  return out;
}

function base(data, d) {
  return { date: data.time[d], tmax: null, tmin: null, precip: null, prob: null, code: null,
    wind: null, gust: null, windDir: null, band: null, sources: 0 };
}

function windFrom(data, d, ids, w) {
  const items = ids.map((id) => ({ id, s: data.models[id] })).filter((x) => ok(x.s.wind_speed_10m_max[d]));
  if (!items.length) return {};
  const tw = items.reduce((s, x) => s + (w ? w[x.id] || 0 : 1), 0) || 1;
  const wsum = (v) => items.reduce((s, x) => s + (ok(x.s[v][d]) ? x.s[v][d] * (w ? w[x.id] || 0 : 1) : 0), 0) / tw;
  // Rüzgâr yönü: en ağırlıklı modelden al (yön ortalaması yanıltıcı olabilir).
  const top = items.slice().sort((a, b) => (w ? (w[b.id] || 0) - (w[a.id] || 0) : 0))[0];
  return { wind: r1(wsum('wind_speed_10m_max')), gust: r1(wsum('wind_gusts_10m_max')), windDir: top.s.wind_direction_10m_dominant[d] };
}

function singleDay(data, d, id) {
  const s = data.models[id];
  const r = base(data, d);
  if (!s) return r;
  r.tmax = r1(s.temperature_2m_max[d]);
  r.tmin = r1(s.temperature_2m_min[d]);
  r.precip = r1(s.precipitation_sum[d]);
  r.prob = ok(s.precipitation_probability_max[d]) ? Math.round(s.precipitation_probability_max[d]) : null;
  r.code = s.weather_code[d];
  r.wind = r1(s.wind_speed_10m_max[d]);
  r.gust = r1(s.wind_gusts_10m_max[d]);
  r.windDir = s.wind_direction_10m_dominant[d];
  r.sources = ok(r.tmax) ? 1 : 0;
  return r;
}

function avgDay(data, d) {
  const ids = Object.keys(data.models).filter((id) => ok(data.models[id].temperature_2m_max[d]));
  const r = base(data, d);
  if (!ids.length) return r;
  const v = (k) => mean(ids.map((id) => data.models[id][k][d]).filter(ok));
  r.tmax = r1(v('temperature_2m_max'));
  r.tmin = r1(v('temperature_2m_min'));
  r.precip = r1(v('precipitation_sum'));
  const wet = ids.filter((id) => (data.models[id].precipitation_sum[d] ?? 0) >= YAGIS_ESIGI).length;
  r.prob = Math.round((wet / ids.length) * 100);
  r.code = blendCode(ids.map((id) => ({ code: data.models[id].weather_code[d], w: 1 })), r.prob, r.tmax);
  Object.assign(r, windFrom(data, d, ids));
  const tx = ids.map((id) => data.models[id].temperature_2m_max[d]);
  r.band = ids.length > 1 ? { tmaxLo: r1(Math.min(...tx)), tmaxHi: r1(Math.max(...tx)) } : null;
  r.sources = ids.length;
  return r;
}

function ensDay(data, d, g) {
  const mem = data.ens?.[g] || [];
  const r = base(data, d);
  const tx = mem.map((m) => m.tmax[d]).filter(ok);
  if (!tx.length) return r;
  const tn = mem.map((m) => m.tmin[d]).filter(ok);
  const pr = mem.map((m) => m.precip[d]).filter(ok);
  r.tmax = r1(quantile(tx, 0.5));
  r.tmin = r1(quantile(tn, 0.5));
  r.precip = r1(mean(pr));
  r.prob = pr.length ? Math.round((pr.filter((x) => x >= YAGIS_ESIGI).length / pr.length) * 100) : null;
  r.band = { tmaxLo: r1(quantile(tx, 0.1)), tmaxHi: r1(quantile(tx, 0.9)), tminLo: r1(quantile(tn, 0.1)), tminHi: r1(quantile(tn, 0.9)) };
  const parent = data.models.ecmwf_ifs ? 'ecmwf_ifs' : Object.keys(data.models)[0];
  r.code = blendCode(parent ? [{ code: data.models[parent].weather_code[d], w: 1 }] : [], r.prob, r.tmax);
  if (parent) Object.assign(r, windFrom(data, d, [parent]));
  r.sources = tx.length;
  return r;
}

// Kendi modelim: "Yerel Ayarlı Karma".
// 1) Her modelin bu konumdaki sistematik sapması çıkarılır.
// 2) Modeller, bu konumdaki geçmiş hatalarına göre ağırlıklandırılır (az hata = çok ağırlık).
// 3) Topluluk üyeleri de ait oldukları modelin sapmasıyla düzeltilir.
// 4) Gün ilerledikçe ağırlık deterministik modellerden topluluk ortancasına kayar.
// 5) Belirsizlik bandı, düzeltilmiş topluluk üyelerinin %10–%90 aralığıdır.
function ownDay(data, d, calib) {
  const r = base(data, d);
  const ids = Object.keys(data.models).filter((id) => ok(data.models[id].temperature_2m_max[d]));
  const st = (id, k) => calib.stats[id]?.[k] || { bias: 0, factor: 1 };
  const wt = (id, k) => calib.weights[k]?.[id] ?? 0;

  const detVal = (k, v, corr) => {
    let sw = 0, sv = 0;
    for (const id of ids) {
      const x = data.models[id][v][d];
      if (!ok(x)) continue;
      const w = wt(id, k) || 1e-6;
      sw += w; sv += w * corr(x, st(id, k));
    }
    return sw ? sv / sw : null;
  };
  const tcorr = (x, s) => x - (s.bias || 0);
  const pcorr = (x, s) => x * (s.factor || 1);

  const det = {
    tmax: detVal('tmax', 'temperature_2m_max', tcorr),
    tmin: detVal('tmin', 'temperature_2m_min', tcorr),
    precip: detVal('precip', 'precipitation_sum', pcorr),
  };
  let wetW = 0, allW = 0;
  for (const id of ids) {
    const p = data.models[id].precipitation_sum[d];
    if (!ok(p)) continue;
    const w = wt(id, 'precip') || 1e-6;
    allW += w;
    if (pcorr(p, st(id, 'precip')) >= YAGIS_ESIGI) wetW += w;
  }
  const detProb = allW ? wetW / allW : null;

  // Topluluk: grup başına düzeltilmiş ortanca, gruplar ebeveyn modelin ağırlığıyla.
  const ens = { tmax: [], tmin: [], precip: [], wet: [] };
  const pooled = { tmax: [], tmin: [] };
  for (const e of ENSEMBLES) {
    const mem = data.ens?.[e.grup];
    if (!mem?.length) continue;
    const sx = st(e.ebeveyn, 'tmax'), sn = st(e.ebeveyn, 'tmin'), sp = st(e.ebeveyn, 'precip');
    const tx = mem.map((m) => m.tmax[d]).filter(ok).map((x) => tcorr(x, sx));
    const tn = mem.map((m) => m.tmin[d]).filter(ok).map((x) => tcorr(x, sn));
    const pr = mem.map((m) => m.precip[d]).filter(ok).map((x) => pcorr(x, sp));
    if (!tx.length) continue;
    const w = Math.max(wt(e.ebeveyn, 'tmax'), 0.05);
    ens.tmax.push([quantile(tx, 0.5), w]);
    if (tn.length) ens.tmin.push([quantile(tn, 0.5), w]);
    if (pr.length) {
      ens.precip.push([mean(pr), w]);
      ens.wet.push([pr.filter((x) => x >= YAGIS_ESIGI).length / pr.length, w]);
    }
    pooled.tmax.push(...tx);
    pooled.tmin.push(...tn);
  }
  const wavg = (pairs) => {
    const sw = pairs.reduce((s, p) => s + p[1], 0);
    return sw ? pairs.reduce((s, p) => s + p[0] * p[1], 0) / sw : null;
  };
  const a = detShare(d);
  const mix = (x, y) => (ok(x) && ok(y) ? a * x + (1 - a) * y : ok(x) ? x : ok(y) ? y : null);

  r.tmax = r1(mix(det.tmax, wavg(ens.tmax)));
  r.tmin = r1(mix(det.tmin, wavg(ens.tmin)));
  r.precip = r1(mix(det.precip, wavg(ens.precip)));
  const pb = mix(detProb, wavg(ens.wet));
  r.prob = ok(pb) ? Math.round(pb * 100) : null;
  if (ok(r.tmax) && ok(r.tmin) && r.tmin > r.tmax) [r.tmin, r.tmax] = [r.tmax, r.tmin];

  if (pooled.tmax.length >= 10) {
    // Bandın ortası, nihai tahmine kaydırılır ki band ile tahmin tutarlı olsun.
    const mid = quantile(pooled.tmax, 0.5), midn = quantile(pooled.tmin, 0.5);
    const sx = ok(r.tmax) && ok(mid) ? r.tmax - mid : 0;
    const sn = ok(r.tmin) && ok(midn) ? r.tmin - midn : 0;
    r.band = {
      tmaxLo: r1(quantile(pooled.tmax, 0.1) + sx), tmaxHi: r1(quantile(pooled.tmax, 0.9) + sx),
      tminLo: r1(quantile(pooled.tmin, 0.1) + sn), tminHi: r1(quantile(pooled.tmin, 0.9) + sn),
    };
  } else if (ids.length > 1) {
    const tx = ids.map((id) => tcorr(data.models[id].temperature_2m_max[d], st(id, 'tmax')));
    r.band = { tmaxLo: r1(Math.min(...tx)), tmaxHi: r1(Math.max(...tx)) };
  }
  r.code = blendCode(ids.map((id) => ({ code: data.models[id].weather_code[d], w: wt(id, 'tmax') })), r.prob, r.tmax);
  Object.assign(r, windFrom(data, d, ids, calib.weights.tmax));
  r.sources = ids.length + Object.values(data.ens || {}).reduce((s, m) => s + m.length, 0);
  return r;
}

// Güven: en yüksek sıcaklık bandının genişliği (°C).
export function confidence(day) {
  if (!day.band || !ok(day.band.tmaxLo) || !ok(day.band.tmaxHi)) return null;
  const w = day.band.tmaxHi - day.band.tmaxLo;
  if (w <= 3) return { seviye: 'yuksek', etiket: 'Yüksek güven', w };
  if (w <= 6) return { seviye: 'orta', etiket: 'Orta güven', w };
  return { seviye: 'dusuk', etiket: 'Düşük güven', w };
}

export const CODE_TEXT = {
  acik: 'Açık', parcali: 'Parçalı bulutlu', kapali: 'Bulutlu', sis: 'Sisli',
  ciseleme: 'Çisenti', yagmur: 'Yağmurlu', kar: 'Karlı', firtina: 'Gök gürültülü',
};
export function codeText(code) {
  if (code === 0) return 'Açık';
  if (code === 1) return 'Az bulutlu';
  if ([80, 81, 82].includes(code)) return 'Sağanak';
  if ([66, 67, 56, 57].includes(code)) return 'Donan yağmur';
  return CODE_TEXT[codeCategory(code)] || '—';
}
