# Türkiye için hava durumu veri kaynakları karşılaştırması

Tarih: 20 Aralık 2026. Amaç: Türkiye'de en tutarlı ve 15 güne kadar uzanan tahmini, ücretsiz ve yasal olarak kullanabilmek.

| Kaynak | 15 gün | Türkiye isabeti | Erişim / ücret | Karar |
|---|---|---|---|---|
| **ECMWF IFS 9 km** (Open-Meteo üzerinden) | Evet, 15 gün | Küresel modeller içinde genelde en isabetlisi kabul edilir; 1 Ekim 2025'ten beri tam 9 km çözünürlükte açık veri | Ücretsiz (ticari olmayan), CC BY 4.0 atıf | **Ana model** |
| **ECMWF AIFS** (yapay zekâ modeli) | Evet, 15 gün | Orta vadede (5–10 gün) güçlü | Aynı | Kullanılıyor |
| **ECMWF Topluluk** (51 üye) | Evet, 15 gün | Uzak günlerde tek modelden daha az hata, belirsizliği ölçer | Aynı | Uzak günler ve güven bandı |
| DWD ICON | ~7,5 gün | Avrupa/Türkiye'de kısa vadede iyi | Aynı | Kısa vade |
| NOAA GFS + GEFS (31 üye) | 16 gün | Orta; Türkiye'de sistematik sapma gösterebilir | Aynı | Kullanılıyor, sapması düzeltiliyor |
| UK Met Office | ~7 gün | Kısa vadede iyi | Aynı | Kısa vade |
| Météo-France ARPEGE | ~4 gün | Kısa vadede iyi | Aynı | Kısa vade |
| GEM (Kanada) | ~10 gün | Orta | Aynı | Kullanılıyor |
| **MGM** (Meteoroloji Genel Müdürlüğü) | Hayır (sitede 5 günlük tahmin) | Resmî kaynak, yerel istasyon bilgisi | Herkese açık API yok; veriler ücretli ürünler / MEVBİS üzerinden satılıyor | Uygulamada kullanılmadı; resmî uyarılar için önerilir |

## Neden Open-Meteo?
- Yukarıdaki modellerin hepsini tek bir ücretsiz arayüzden, aynı biçimde veriyor; 16 güne kadar.
- Geçmiş tahmin arşivi ve gözleme dayalı yeniden analiz (ERA5) de veriyor. "Kendi modelim" bunlarla her konum için modellerin sapmasını ölçüyor.
- Ücretsiz katman: dakikada 600, günde 10.000 çağrı, yalnızca **ticari olmayan** kullanım. Tek kullanıcı için fazlasıyla yeterli.

## Dikkat: ticari kullanım
Uygulamayı Google Play'de reklamlı ya da ücretli yayınlarsan bu **ticari kullanım** sayılır ve Open-Meteo'nun ücretli planı (API anahtarı) gerekir. Kod buna hazır: `www/app.js` içindeki `OPEN_METEO_API_KEY` satırına anahtar yazılınca uygulama otomatik olarak ücretli sunuculara geçer. Atıf (CC BY 4.0) her durumda zorunlu; uygulamanın altında yazıyor.

## Ne kadar isabet beklenmeli?
Hiçbir kaynak 15 gün için "çok düşük sapma" veremez; atmosfer 10 günden sonra büyük ölçüde öngörülemez hale gelir. Genel olarak:
- 1–3. gün: en yüksek/en düşük sıcaklıkta tipik hata 1–2 °C.
- 4–7. gün: 2–3 °C.
- 8–15. gün: eğilim (ısınma/soğuma, yağışlı dönem) olarak okunmalı.

Uygulama bu yüzden her gün için olası aralık (%10–%90) ve güven seviyesi gösterir; bu, tahminin ne kadar "tutarlı" olduğunu dürüstçe ortaya koyar.

## Kaynaklar
- Open-Meteo fiyatlandırma ve kullanım koşulları: https://open-meteo.com/en/pricing
- Open-Meteo hava modelleri ve parametreler: https://open-meteo.com/en/docs
- ECMWF modelleri (9 km açık veri, 15 gün): https://open-meteo.com/en/docs/ecmwf-api
- MGM ürünler sayfası: https://mgm.gov.tr/site/urunler.aspx?u=tum
