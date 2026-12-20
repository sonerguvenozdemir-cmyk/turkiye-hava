import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MODELS, parseDeterministic, parseEnsembleHourly, calibrate, buildForecast, OWN_MODEL, AVG_MODEL, ENS_MODEL, confidence, detShare } from '../www/model.js';
import { forecastJSON, ensembleJSON, historyJSON, archiveJSON } from './mock.mjs';

const IDS = MODELS.map((m) => m.id);
const fc = parseDeterministic(forecastJSON('2026-12-20'), IDS);

test('çoklu model anahtarları ayrışır, model süresi dışı boş kalır', () => {
  assert.equal(Object.keys(fc.models).length, 7);
  assert.equal(fc.time.length, 16);
  assert.equal(fc.models.icon_seamless.temperature_2m_max[8], null);
  assert.ok(typeof fc.models.ecmwf_ifs.temperature_2m_max[14] === 'number');
});

test('tek model (eksiz anahtar) ayrışır', () => {
  const j = forecastJSON('2026-12-20', false);
  const one = parseDeterministic({ daily: { time: j.daily.time, temperature_2m_max: [1, 2], precipitation_sum: [0, 1] } }, ['ecmwf_ifs']);
  assert.deepEqual(one.models.ecmwf_ifs.temperature_2m_max, [1, 2]);
});

for (const newNames of [true, false]) {
  test(`topluluk verisi günlüğe çevrilir (yeni adlar: ${newNames})`, () => {
    const ens = parseEnsembleHourly(ensembleJSON('2026-12-20', newNames), fc.time);
    assert.equal(ens.ecmwf_ens.length, 51);
    assert.equal(ens.gefs_ens.length, 31);
    assert.equal(ens.ecmwf_ens[0].tmax[15], null); // ECMWF 15 gün
    assert.ok(ens.gefs_ens[0].tmax[15] != null);
    assert.ok(ens.ecmwf_ens[0].tmax[0] > ens.ecmwf_ens[0].tmin[0]);
  });
}

const hist = parseDeterministic(historyJSON('2026-11-15'), IDS);
const cal = calibrate(hist, archiveJSON('2026-11-15'));

test('kalibrasyon sapmayı bulur ve iyi modele çok ağırlık verir', () => {
  const g = cal.stats.gfs_seamless.tmax;
  assert.ok(Math.abs(g.rawBias - 3.0) < 0.5, `GFS ham sapma ${g.rawBias}`);
  assert.ok(Math.abs(g.bias - 3.0 * 30 / 40) < 0.5, `GFS küçültülmüş sapma ${g.bias}`);
  assert.ok(cal.weights.tmax.ecmwf_ifs > cal.weights.tmax.gem_seamless);
  const sum = Object.values(cal.weights.tmax).reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(sum - 1) < 1e-9);
  assert.ok(cal.stats.gfs_seamless.precip.factor > 1); // az yağış tahmin ediyor
});

test('kendi modelim düzeltilmiş tahmini gerçeğe ortalamadan daha yakın verir', () => {
  const data = { ...fc, ens: parseEnsembleHourly(ensembleJSON('2026-12-20'), fc.time) };
  const own = buildForecast(data, OWN_MODEL, cal);
  const avg = buildForecast(data, AVG_MODEL, cal);
  const truth = (i) => 10 + 4 * Math.sin(i / 4);
  const err = (f) => f.slice(0, 7).reduce((s, d, i) => s + Math.abs(d.tmax - truth(i)), 0) / 7;
  assert.equal(own.length, 15);
  assert.ok(err(own) < err(avg), `kendi ${err(own)} ortalama ${err(avg)}`);
  for (const d of own) {
    assert.ok(d.tmax != null && d.tmin != null && d.tmin <= d.tmax);
    assert.ok(d.prob >= 0 && d.prob <= 100);
    assert.ok(d.band && d.band.tmaxLo <= d.band.tmaxHi);
  }
  assert.ok(own.slice(0, 15).every((d) => d.code != null));
});

test('topluluk ve tek model seçenekleri çalışır', () => {
  const data = { ...fc, ens: parseEnsembleHourly(ensembleJSON('2026-12-20'), fc.time) };
  const e = buildForecast(data, ENS_MODEL, cal);
  assert.ok(e[14].tmax != null && e[14].band.tmaxHi >= e[14].band.tmaxLo);
  const icon = buildForecast(data, 'icon_seamless', cal);
  assert.ok(icon[0].tmax != null && icon[10].tmax == null);
});

test('topluluk yoksa da kendi modelim çalışır', () => {
  const own = buildForecast({ ...fc, ens: {} }, OWN_MODEL, cal);
  assert.ok(own.every((d) => d.tmax != null));
});

test('yardımcılar', () => {
  assert.equal(detShare(0), 0.85);
  assert.equal(detShare(14), 0.15);
  assert.equal(confidence({ band: { tmaxLo: 10, tmaxHi: 12 } }).seviye, 'yuksek');
  assert.equal(confidence({ band: { tmaxLo: 10, tmaxHi: 20 } }).seviye, 'dusuk');
});
