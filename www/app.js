import {
  MODELS, ENSEMBLES, DAILY_VARS, OWN_MODEL, AVG_MODEL, ENS_MODEL,
  parseDeterministic, parseEnsembleHourly, calibrate, neutralCalibration,
  buildForecast, confidence, codeCategory, codeText,
} from './model.js';

{
  const $ = (id) => document.getElementById(id);
  // Ticari kullanım için Open-Meteo'nun ücretli planından alınan anahtar buraya yazılır.
  // Boşken ücretsiz (ticari olmayan) sunucular kullanılır.
  const OPEN_METEO_API_KEY = '';
  const host = (h) => `https://${OPEN_METEO_API_KEY ? 'customer-' : ''}${h}.open-meteo.com`;
  const API = {
    forecast: `${host('api')}/v1/forecast`,
    ensemble: `${host('ensemble-api')}/v1/ensemble`,
    history: `${host('historical-forecast-api')}/v1/forecast`,
    archive: `${host('archive-api')}/v1/archive`,
    geo: 'https://geocoding-api.open-meteo.com/v1/search',
  };
  const MODEL_IDS = MODELS.map((m) => m.id);
  const DEFAULT_PLACE = { name: 'Ankara', admin: 'Ankara', lat: 39.9208, lon: 32.8541 };

  const store = {
    get(k, def) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : def; } catch { return def; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* yer yoksa önemsiz */ } },
  };

  const state = {
    place: store.get('place', DEFAULT_PLACE),
    favs: store.get('favs', []),
    choice: store.get('choice', OWN_MODEL),
    data: null, calib: null, current: null, open: -1,
  };

  // ---------- ağ ----------
  const qs = (o) => Object.entries(OPEN_METEO_API_KEY ? { ...o, apikey: OPEN_METEO_API_KEY } : o).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
  async function getJSON(url, params, timeout = 20000) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeout);
    try {
      const res = await fetch(`${url}?${qs(params)}`, { signal: ctl.signal });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || j.error) throw new Error(j.reason || `HTTP ${res.status}`);
      return j;
    } finally { clearTimeout(t); }
  }
  const loc = (p) => ({ latitude: p.lat.toFixed(4), longitude: p.lon.toFixed(4), timezone: 'auto' });
  const key = (p) => `${p.lat.toFixed(2)},${p.lon.toFixed(2)}`;

  function addDays(ymd, n) {
    const d = new Date(`${ymd}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  }

  async function loadForecast(p) {
    const det = await getJSON(API.forecast, {
      ...loc(p), daily: DAILY_VARS.join(','), models: MODEL_IDS.join(','),
      forecast_days: 16, wind_speed_unit: 'kmh',
    });
    const parsed = parseDeterministic(det, MODEL_IDS);
    let ens = {};
    try {
      const e = await getJSON(API.ensemble, {
        ...loc(p), hourly: 'temperature_2m,precipitation',
        models: ENSEMBLES.map((x) => x.id).join(','), forecast_days: 16,
      }, 30000);
      ens = parseEnsembleHourly(e, parsed.time);
    } catch (err) { console.warn('Topluluk verisi alınamadı', err); }
    return { ...parsed, ens, at: Date.now() };
  }

  async function loadCurrent(p) {
    return getJSON(API.forecast, {
      ...loc(p), forecast_days: 2, wind_speed_unit: 'kmh',
      current: 'temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m,wind_direction_10m,is_day',
      hourly: 'temperature_2m,precipitation_probability,weather_code,is_day',
    });
  }

  // Kendi modelimin kalibrasyonu: son 30 günün geçmiş tahminleri ile arşivi karşılaştırır.
  // Arşiv (ERA5) birkaç gün geriden geldiği için pencere 6 gün önce biter.
  async function loadCalibration(p, today) {
    const end = addDays(today, -6), start = addDays(end, -29);
    const vars = 'temperature_2m_max,temperature_2m_min,precipitation_sum';
    const [hist, truth] = await Promise.all([
      getJSON(API.history, { ...loc(p), start_date: start, end_date: end, daily: vars, models: MODEL_IDS.join(',') }, 30000),
      getJSON(API.archive, { ...loc(p), start_date: start, end_date: end, daily: vars }, 30000),
    ]);
    const c = calibrate(parseDeterministic(hist, MODEL_IDS), truth);
    c.window = { start, end };
    return c;
  }

  // ---------- akış ----------
  async function refresh(force = false) {
    const p = state.place;
    const k = key(p);
    $('place').textContent = p.name;
    $('placeSub').textContent = p.admin && p.admin !== p.name ? p.admin : (p.country || 'Türkiye');
    const cached = store.get(`fc:${k}`);
    if (cached) { state.data = cached.data; state.current = cached.current; state.calib = store.get(`cal:${k}`); render(); }
    const fresh = cached && Date.now() - cached.data.at < 30 * 60 * 1000;
    if (fresh && !force) return;
    setBusy(true, 'Modeller indiriliyor…');
    try {
      const [data, current] = await Promise.all([loadForecast(p), loadCurrent(p).catch(() => null)]);
      if (key(state.place) !== k) return; // bu arada konum değişti
      state.data = data; state.current = current;
      store.set(`fc:${k}`, { data, current });
      render();
      const cal = store.get(`cal:${k}`);
      if (!cal || Date.now() - cal.created > 12 * 3600 * 1000 || force) {
        setBusy(true, 'Bu konum için modellerin geçmiş isabeti ölçülüyor…');
        try {
          state.calib = await loadCalibration(p, data.time[0]);
          store.set(`cal:${k}`, state.calib);
        } catch (err) {
          console.warn('Kalibrasyon yapılamadı', err);
          state.calib = cal || null;
          toast('Geçmiş isabet ölçülemedi; kendi modelim şimdilik düzeltmesiz çalışıyor.');
        }
        render();
      }
      setBusy(false);
    } catch (err) {
      setBusy(false);
      toast(cached ? `Güncellenemedi, son kayıtlı tahmin gösteriliyor (${err.message}).` : `Tahmin alınamadı: ${err.message}`);
    }
  }

  // ---------- görünüm ----------
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const deg = (v) => (v == null ? '–' : `${Math.round(v)}°`);
  const GUN = ['Paz', 'Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt'];
  const AY = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'];
  function dayLabel(ymd, i) {
    const d = new Date(`${ymd}T12:00:00Z`);
    const name = i === 0 ? 'Bugün' : i === 1 ? 'Yarın' : GUN[d.getUTCDay()];
    return { name, date: `${d.getUTCDate()} ${AY[d.getUTCMonth()]}` };
  }
  const YON = ['K', 'KD', 'D', 'GD', 'G', 'GB', 'B', 'KB'];
  const dir = (a) => (a == null ? '' : YON[Math.round(a / 45) % 8]);

  function modelName(id) {
    if (id === OWN_MODEL) return 'Kendi modelim (yerel ayarlı)';
    if (id === AVG_MODEL) return 'Modellerin ortalaması';
    if (id === ENS_MODEL) return 'ECMWF Topluluk (51 üye)';
    return MODELS.find((m) => m.id === id)?.ad || id;
  }

  function fillModelSelect() {
    const sel = $('model');
    const opt = (id, extra = '') => `<option value="${id}"${state.choice === id ? ' selected' : ''}>${esc(modelName(id))}${extra}</option>`;
    sel.innerHTML = `<optgroup label="Birleşik tahmin">${opt(OWN_MODEL)}${opt(AVG_MODEL)}${opt(ENS_MODEL)}</optgroup>`
      + `<optgroup label="Tek model">${MODELS.map((m) => opt(m.id, ` · ${m.gun} gün`)).join('')}</optgroup>`;
  }

  function render() {
    renderCurrent();
    const box = $('days');
    if (!state.data) { box.innerHTML = ''; return; }
    const fc = buildForecast(state.data, state.choice, state.calib || neutralCalibration(Object.keys(state.data.models)));
    const valid = fc.filter((d) => d.tmax != null && d.tmin != null);
    const lo = Math.min(...valid.map((d) => d.band?.tminLo ?? d.tmin), ...valid.map((d) => d.tmin));
    const hi = Math.max(...valid.map((d) => d.band?.tmaxHi ?? d.tmax), ...valid.map((d) => d.tmax));
    const span = Math.max(1, hi - lo);
    const pct = (v) => ((v - lo) / span) * 100;

    box.innerHTML = fc.map((d, i) => {
      const L = dayLabel(d.date, i);
      if (d.tmax == null) {
        return `<li class="day empty"><div class="dname"><b>${L.name}</b><span>${L.date}</span></div><div class="nodata">Bu model bu güne kadar tahmin vermiyor</div></li>`;
      }
      const c = confidence(d);
      const cat = codeCategory(d.code);
      const bar = `<div class="bar"><i style="left:${pct(d.tmin)}%;width:${Math.max(2, pct(d.tmax) - pct(d.tmin))}%"></i></div>`;
      return `<li class="day${state.open === i ? ' open' : ''}" data-i="${i}">
        <button class="row" aria-expanded="${state.open === i}">
          <div class="dname"><b>${L.name}</b><span>${L.date}</span></div>
          <div class="ic" title="${esc(codeText(d.code))}">${icon(cat, true)}</div>
          <div class="prob">${d.prob != null && d.prob >= 10 ? `${d.prob}%` : ''}</div>
          <div class="temps"><span class="lo">${deg(d.tmin)}</span>${bar}<span class="hi">${deg(d.tmax)}</span></div>
          <div class="conf ${c ? c.seviye : ''}" title="${c ? c.etiket : ''}"></div>
        </button>
        ${state.open === i ? detail(d, i, c) : ''}
      </li>`;
    }).join('');
    drawChart(fc);
    renderAccuracy();
    $('modelNote').textContent = noteFor(state.choice);
  }

  function noteFor(choice) {
    if (choice === OWN_MODEL) {
      const c = state.calib;
      if (!c || c.neutral) return 'Bu uygulamanın kendi modeli. Geçmiş isabet ölçümü bekleniyor; şimdilik modeller eşit ağırlıkta.';
      return 'Bu uygulamanın kendi modeli: her modelin bu konumdaki son 30 günlük sapması düzeltilir, az hata yapan modele daha çok ağırlık verilir, uzak günlerde topluluk tahmini öne çıkar.';
    }
    if (choice === AVG_MODEL) return 'Tüm modellerin düzeltmesiz, eşit ağırlıklı ortalaması.';
    if (choice === ENS_MODEL) return 'ECMWF’nin 51 farklı başlangıçla çalıştırdığı tahminlerin ortancası. Bant, olası aralığı gösterir.';
    const m = MODELS.find((x) => x.id === choice);
    return m ? `${m.kurum}. Bu model yaklaşık ${m.gun} güne kadar tahmin verir.` : '';
  }

  function detail(d, i, c) {
    const rows = [];
    rows.push(`<div><span>Durum</span><b>${esc(codeText(d.code))}</b></div>`);
    rows.push(`<div><span>Yağış</span><b>${d.precip != null ? `${d.precip} mm` : '–'}${d.prob != null ? ` · %${d.prob} ihtimal` : ''}</b></div>`);
    rows.push(`<div><span>Rüzgâr</span><b>${d.wind != null ? `${Math.round(d.wind)} km/sa ${dir(d.windDir)}` : '–'}${d.gust != null ? ` · hamle ${Math.round(d.gust)}` : ''}</b></div>`);
    if (d.band?.tmaxLo != null) rows.push(`<div><span>Olası en yüksek</span><b>${deg(d.band.tmaxLo)} – ${deg(d.band.tmaxHi)}</b></div>`);
    if (c) rows.push(`<div><span>Güven</span><b>${c.etiket}</b></div>`);
    const models = Object.entries(state.data.models).filter(([, s]) => s.temperature_2m_max[i] != null);
    const table = models.length ? `<table class="mt"><thead><tr><th>Model</th><th>En yüksek</th><th>En düşük</th><th>Yağış</th></tr></thead><tbody>${models.map(([id, s]) =>
      `<tr><td>${esc(modelName(id))}</td><td>${deg(s.temperature_2m_max[i])}</td><td>${deg(s.temperature_2m_min[i])}</td><td>${s.precipitation_sum[i] != null ? s.precipitation_sum[i].toFixed(1) : '–'}</td></tr>`).join('')}</tbody></table>` : '';
    return `<div class="detail"><div class="kv">${rows.join('')}</div>${table ? `<p class="small">Bu gün için modellerin ham değerleri:</p>${table}` : ''}</div>`;
  }

  function renderCurrent() {
    const cur = state.current?.current;
    if (!cur) { $('now').hidden = true; return; }
    $('now').hidden = false;
    $('nowTemp').textContent = deg(cur.temperature_2m);
    $('nowText').textContent = codeText(cur.weather_code);
    $('nowIcon').innerHTML = icon(codeCategory(cur.weather_code), cur.is_day !== 0);
    $('nowMeta').textContent = `Hissedilen ${deg(cur.apparent_temperature)} · Nem %${Math.round(cur.relative_humidity_2m)} · Rüzgâr ${Math.round(cur.wind_speed_10m)} km/sa ${dir(cur.wind_direction_10m)}`;
    const h = state.current.hourly;
    if (h?.time) {
      const nowIdx = Math.max(0, h.time.findIndex((t) => t >= cur.time.slice(0, 13)));
      const hrs = h.time.slice(nowIdx, nowIdx + 24).map((t, j) => {
        const i = nowIdx + j;
        return `<div class="hr"><span>${j === 0 ? 'Şimdi' : t.slice(11, 13)}</span>${icon(codeCategory(h.weather_code[i]), h.is_day?.[i] !== 0)}<b>${deg(h.temperature_2m[i])}</b><em>${h.precipitation_probability?.[i] >= 10 ? `%${h.precipitation_probability[i]}` : ''}</em></div>`;
      }).join('');
      $('hours').innerHTML = hrs;
    }
    const at = state.data?.at ? new Date(state.data.at) : null;
    $('updated').textContent = at ? `Güncellendi ${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}` : '';
  }

  function renderAccuracy() {
    const c = state.calib;
    const box = $('acc');
    if (!c || c.neutral || !c.stats) { box.innerHTML = '<p class="small">Bu konum için geçmiş isabet ölçümü henüz yok.</p>'; return; }
    const ids = Object.keys(c.stats).sort((a, b) => (c.weights.tmax[b] || 0) - (c.weights.tmax[a] || 0));
    const f = (v) => (v == null ? '–' : `${v.toFixed(1)}°`);
    const mean2 = (a, b) => (a == null ? b : b == null ? a : (a + b) / 2);
    const sgn = (v) => (v == null ? '–' : `${v > 0 ? '+' : ''}${v.toFixed(1)}°`);
    box.innerHTML = `<p class="small">${esc(c.window?.start || '')} – ${esc(c.window?.end || '')} arası, her modelin bir gün önceki tahmini, gözleme dayalı yeniden analizle (ERA5) karşılaştırıldı.</p>
      <div class="scroll"><table class="mt"><thead><tr><th>Model</th><th>Hata</th><th>Sapma</th><th>Ağırlık</th></tr></thead><tbody>
      ${ids.map((id) => { const s = c.stats[id]; return `<tr><td>${esc(modelName(id))}</td><td>${f(mean2(s.tmax.maeRaw, s.tmin.maeRaw))}</td><td>${sgn(s.tmax.rawBias)}</td><td><span class="w" style="--w:${Math.round((c.weights.tmax[id] || 0) * 100)}%"></span>${Math.round((c.weights.tmax[id] || 0) * 100)}%</td></tr>`; }).join('')}
      </tbody></table></div>
      <p class="small">Hata: en yüksek ve en düşük sıcaklıkta ortalama kaç derece şaştığı. Sapma: sistematik olarak sıcak (+) ya da soğuk (−) tahmin etme eğilimi; kendi modelim bunu düzeltir.</p>`;
  }

  // 15 günlük sıcaklık grafiği (SVG)
  function drawChart(fc) {
    const svg = $('chart');
    const W = svg.clientWidth || 340, H = 170, pl = 30, pr = 8, pt = 12, pb = 22;
    const pts = fc.map((d, i) => ({ i, ...d })).filter((d) => d.tmax != null);
    if (pts.length < 2) { svg.innerHTML = ''; return; }
    const vals = pts.flatMap((d) => [d.tmax, d.tmin, d.band?.tmaxHi, d.band?.tmaxLo, d.band?.tminLo, d.band?.tminHi]).filter((v) => v != null);
    const lo = Math.floor(Math.min(...vals) - 1), hi = Math.ceil(Math.max(...vals) + 1);
    const n = fc.length;
    const x = (i) => pl + (i * (W - pl - pr)) / (n - 1);
    const y = (v) => pt + ((hi - v) * (H - pt - pb)) / (hi - lo);
    const line = (k) => pts.map((d, j) => `${j ? 'L' : 'M'}${x(d.i).toFixed(1)},${y(d[k]).toFixed(1)}`).join('');
    const bandPts = pts.filter((d) => d.band?.tmaxLo != null);
    const band = (a, b) => (bandPts.length > 1 ? `M${bandPts.map((d) => `${x(d.i).toFixed(1)},${y(d.band[b]).toFixed(1)}`).join('L')}L${bandPts.slice().reverse().map((d) => `${x(d.i).toFixed(1)},${y(d.band[a]).toFixed(1)}`).join('L')}Z` : '');
    const step = Math.max(2, Math.ceil((hi - lo) / 4));
    let grid = '';
    for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) grid += `<line x1="${pl}" x2="${W - pr}" y1="${y(v)}" y2="${y(v)}" class="g"/><text x="${pl - 5}" y="${y(v) + 4}" class="yl">${v}°</text>`;
    const labels = fc.map((d, i) => (i % 2 === 0 ? `<text x="${x(i)}" y="${H - 5}" class="xl">${new Date(`${d.date}T12:00:00Z`).getUTCDate()}</text>` : '')).join('');
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.innerHTML = `${grid}<path d="${band('tmaxLo', 'tmaxHi')}" class="bhi"/>${bandPts.some((d) => d.band.tminLo != null) ? `<path d="${band('tminLo', 'tminHi')}" class="blo"/>` : ''}
      <path d="${line('tmax')}" class="lhi"/><path d="${line('tmin')}" class="llo"/>${labels}`;
  }

  // Basit hava simgeleri
  function icon(cat, day = true) {
    const sun = '<circle cx="12" cy="12" r="5" class="sun"/><g class="ray">' + [0, 45, 90, 135, 180, 225, 270, 315].map((a) => `<line x1="12" y1="2.5" x2="12" y2="5" transform="rotate(${a} 12 12)"/>`).join('') + '</g>';
    const moon = '<path d="M15 3a8 8 0 1 0 6 13A7 7 0 0 1 15 3z" class="moon"/>';
    const cloud = (dx = 0, dy = 0, cls = 'cloud') => `<path transform="translate(${dx} ${dy})" class="${cls}" d="M7 19h10a4 4 0 0 0 .5-8 5.5 5.5 0 0 0-10.6 1.5A3.3 3.3 0 0 0 7 19z"/>`;
    const drops = (n, cls = 'drop') => Array.from({ length: n }, (_, k) => `<line class="${cls}" x1="${8 + k * 4}" y1="20.5" x2="${7 + k * 4}" y2="23"/>`).join('');
    let g = '';
    switch (cat) {
      case 'acik': g = day ? sun : moon; break;
      case 'parcali': g = `<g transform="translate(-3 -3) scale(.8)">${day ? sun : moon}</g>${cloud(1, 1)}`; break;
      case 'sis': g = `${cloud(0, -3)}<g class="fog"><line x1="4" y1="19" x2="20" y2="19"/><line x1="6" y1="22" x2="18" y2="22"/></g>`; break;
      case 'ciseleme': g = `${cloud(0, -3)}${drops(3, 'drop thin')}`; break;
      case 'yagmur': g = `${cloud(0, -3)}${drops(3)}`; break;
      case 'kar': g = `${cloud(0, -3)}<g class="snow"><circle cx="8" cy="21" r="1.2"/><circle cx="12" cy="22.5" r="1.2"/><circle cx="16" cy="21" r="1.2"/></g>`; break;
      case 'firtina': g = `${cloud(0, -3, 'cloud dark')}<path class="bolt" d="M12 15l-2 5h3l-1 4 4-6h-3l1-3z"/>`; break;
      case 'kapali': g = cloud(0, -1, 'cloud dark'); break;
      default: g = cloud(0, -1);
    }
    return `<svg viewBox="0 0 24 24" aria-hidden="true">${g}</svg>`;
  }

  function setBusy(on, text = '') { $('busy').hidden = !on; $('busyText').textContent = text; }
  let toastT;
  function toast(msg) { const t = $('toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, 6000); }

  // ---------- konum arama ----------
  function openSheet() { $('sheet').hidden = false; $('q').value = ''; $('results').innerHTML = ''; renderFavs(); setTimeout(() => $('q').focus(), 50); }
  function closeSheet() { $('sheet').hidden = true; }
  function renderFavs() {
    $('favs').innerHTML = state.favs.length ? state.favs.map((p, i) => `<li><button class="pick" data-fav="${i}">${esc(p.name)}<small>${esc(p.admin || '')}</small></button><button class="del" data-del="${i}" aria-label="Kaldır">×</button></li>`).join('') : '<li class="small">Kayıtlı konum yok. Aradığın yeri ☆ ile kaydedebilirsin.</li>';
  }
  function choose(p) {
    state.place = p; store.set('place', p); state.open = -1;
    state.data = null; state.current = null; state.calib = null;
    closeSheet(); render(); refresh();
  }
  let searchT;
  async function search(q) {
    if (q.trim().length < 2) { $('results').innerHTML = ''; return; }
    try {
      let j = await getJSON(API.geo, { name: q.trim(), count: 10, language: 'tr', format: 'json', countryCode: 'TR' });
      if (!j.results?.length) j = await getJSON(API.geo, { name: q.trim(), count: 10, language: 'tr', format: 'json' });
      const list = (j.results || []).map((r) => ({ name: r.name, admin: [r.admin2, r.admin1].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(', '), country: r.country, lat: r.latitude, lon: r.longitude }));
      state.results = list;
      $('results').innerHTML = list.length ? list.map((p, i) => `<li><button class="pick" data-res="${i}">${esc(p.name)}<small>${esc([p.admin, p.country].filter(Boolean).join(' · '))}</small></button><button class="star" data-star="${i}" aria-label="Kaydet">☆</button></li>`).join('') : '<li class="small">Sonuç yok.</li>';
    } catch (e) { $('results').innerHTML = `<li class="small">Arama yapılamadı: ${esc(e.message)}</li>`; }
  }
  function locate() {
    if (!navigator.geolocation) { toast('Bu cihaz konum vermiyor.'); return; }
    $('gps').disabled = true;
    navigator.geolocation.getCurrentPosition((pos) => {
      $('gps').disabled = false;
      choose({ name: 'Konumum', admin: `${pos.coords.latitude.toFixed(3)}, ${pos.coords.longitude.toFixed(3)}`, lat: pos.coords.latitude, lon: pos.coords.longitude });
    }, (err) => { $('gps').disabled = false; toast(`Konum alınamadı: ${err.message}`); }, { enableHighAccuracy: false, timeout: 15000, maximumAge: 600000 });
  }

  // ---------- olaylar ----------
  fillModelSelect();
  $('model').addEventListener('change', (e) => { state.choice = e.target.value; store.set('choice', state.choice); render(); });
  $('days').addEventListener('click', (e) => {
    const li = e.target.closest('.day[data-i]');
    if (!li || e.target.closest('.detail')) return;
    const i = Number(li.dataset.i);
    state.open = state.open === i ? -1 : i;
    render();
  });
  $('placeBtn').addEventListener('click', openSheet);
  $('close').addEventListener('click', closeSheet);
  $('sheet').addEventListener('click', (e) => {
    if (e.target === $('sheet')) return closeSheet();
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.res) choose(state.results[Number(b.dataset.res)]);
    else if (b.dataset.fav) choose(state.favs[Number(b.dataset.fav)]);
    else if (b.dataset.del) { state.favs.splice(Number(b.dataset.del), 1); store.set('favs', state.favs); renderFavs(); }
    else if (b.dataset.star) {
      const p = state.results[Number(b.dataset.star)];
      if (!state.favs.some((f) => key(f) === key(p))) { state.favs.push(p); store.set('favs', state.favs); renderFavs(); }
      b.textContent = '★';
    }
  });
  $('q').addEventListener('input', (e) => { clearTimeout(searchT); searchT = setTimeout(() => search(e.target.value), 350); });
  $('gps').addEventListener('click', locate);
  $('reload').addEventListener('click', () => refresh(true));
  const ro = new ResizeObserver(() => state.data && render());
  ro.observe($('chart'));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSheet(); });

  if ('serviceWorker' in navigator && location.protocol === 'https:' && !window.Capacitor) navigator.serviceWorker.register('sw.js').catch(() => {});
  render();
  refresh();
}
