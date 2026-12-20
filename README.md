# Türkiye Hava – 15 günlük tahmin

Türkiye odaklı, 7 hava modelini ve 2 topluluk (ensemble) tahminini birleştiren mobil hava durumu uygulaması.

## Özellikler
- 15 günlük tahmin: en yüksek/en düşük sıcaklık, yağış miktarı ve ihtimali, rüzgâr ve hamle.
- Her gün için **güven seviyesi** ve olası sıcaklık aralığı (%10–%90).
- Anlık durum ve 24 saatlik görünüm.
- Model seçici: **Kendi modelim**, modellerin ortalaması, ECMWF Topluluk ya da tek tek ECMWF IFS 9 km, ECMWF AIFS, DWD ICON, NOAA GFS, UK Met Office, Météo-France, GEM.
- Bir güne dokununca o gün için tüm modellerin ham değerleri.
- "Bu konumda modellerin isabeti" tablosu: hangi modelin bu konumda ne kadar şaştığı.
- Şehir/ilçe arama (önce Türkiye), GPS ile konum, kayıtlı konumlar, karanlık tema, çevrimdışıyken son tahmin.

## Kendi modelim: "Yerel Ayarlı Karma"
Her konum için ayrı ayrı çalışır:
1. **Sınama:** Son 30 günde her modelin bir gün önceki tahminini, gözleme dayalı yeniden analizle (ERA5) karşılaştırır.
2. **Sapma düzeltmesi:** Bir model o konumda sürekli sıcak ya da soğuk tahmin ediyorsa (ör. GFS +2 °C), bu sistematik sapma çıkarılır. Az veri varsa düzeltme küçültülür ki aşırı düzeltme olmasın.
3. **Ağırlık:** Az hata yapan model daha çok söz sahibi olur (ağırlık = 1 / (hata² + 0,25)).
4. **Uzak günler:** İlk günlerde düzeltilmiş modeller ağır basar (%85); 11. günden sonra ağırlık, düzeltilmiş topluluk tahminine (%85) kayar. Uzak vadede topluluk ortancası tek tek modellerden daha az hata yapar.
5. **Yağış:** Model başına yağış oranı düzeltilir; yağış ihtimali, düzeltilmiş modellerin ve topluluk üyelerinin kaçının 0,5 mm üstü yağış verdiğinden hesaplanır.
6. **Güven:** Topluluk üyelerinin dağılımı bandı ve güven seviyesini verir.

Sınırlar: Sınama bir günlük tahminler ve ERA5 ile yapılır (istasyon ölçümü değil). Yine de modellerin yerel sistematik sapmasını yakalar; 3–5 gün sonraki hatayı da ağırlıkla daha iyi tahmin etmeyi sağlar.

Kod: `www/model.js` (saf fonksiyonlar), testler: `test/model.test.mjs`.

## Telefona kurulum

### Yol 1: Android APK (önerilen)
GitHub'a yüklendiğinde `.github/workflows/apk.yml` otomatik olarak APK derler. APK'yı telefona indirip açman yeterli; Android "bilinmeyen kaynaklardan yüklemeye izin ver" diye sorar.

### Yol 2: Kendi bilgisayarında derleme
1. Node.js 22 ve Android Studio kur.
2. Bu klasörde: `npm ci` ve `npx cap sync android`
3. `npx cap open android` ile Android Studio'da aç, telefonu USB ile bağla ve ▶ Çalıştır.

### Yol 3: Web uygulaması olarak
`www` klasörü tek başına çalışan bir web uygulamasıdır (PWA). Herhangi bir HTTPS sunucusuna (ör. GitHub Pages, Netlify) koyup telefonda Chrome ile açtıktan sonra menüden **Ana ekrana ekle** denebilir.

## Ticari kullanım
Ücretsiz Open-Meteo katmanı yalnızca ticari olmayan kullanım içindir. Play'de reklamlı/ücretli yayın için Open-Meteo'nun ücretli planı gerekir. Ayrıntı: `KAYNAKLAR.md`.

## Testler
- `npm test` model ve ayrıştırma testleri (sahte Open-Meteo verisiyle).
- `test/ui.test.mjs` arayüzü sahte veriyle tarayıcıda açıp ekran görüntüsü alır.

Veri: Open-Meteo.com (CC BY 4.0), ECMWF, DWD, NOAA, UK Met Office, Météo-France, ECCC.
