# HopTaksi 🚕

Taksi çağırma uygulamasının **çalışan web prototipi**. Kurulum yok: `index.html` tarayıcıda açılır, telefonda "Ana ekrana ekle" ile uygulama gibi çalışır.

> Bu bir tanıtım prototipidir. Gerçek çağrı göndermez, ödeme almaz, sürücü verisi içermez.

## Neler var

- Gerçek harita (OpenStreetMap / CARTO koyu tema), sabit konum
- Adres arama, kayıtlı yerler (Ev, İş), popüler noktalar
- Güzergâh çizimi, mesafe / süre / ücret hesabı (açılış + km + dakika)
- Üç araç sınıfı: HopTaksi, HopKonfor, HopXL
- Çağrı akışı: sürücü aranıyor → atandı → araç yaklaşıyor → geldi → yolculuk → makbuz
- Sürücü kartı: isim, puan, araç, plaka, 4 haneli doğrulama kodu
- Canlı ücret sayacı, bahşiş, 5 yıldız puanlama
- Ödeme yöntemleri: kayıtlı kart, nakit, HopCüzdan (bakiye yükleme)
- Yolculuk geçmişi ve cüzdan tarayıcıda saklanır (`localStorage`)
- Sürücü modu: açık/kapalı, çağrı kabul etme, kazanç takibi
- PWA: manifest, servis çalışanı, uygulama ikonları, ana ekrana ekleme

## Ne gerçek, ne simülasyon

| Gerçek | Simülasyon |
|---|---|
| Harita ve güzergâh çizimi | Sürücü ve konum verisi |
| Ücret hesabı | Ödeme alma |
| Ekran akışlarının tamamı | Çağrı / SMS / bildirim gönderimi |
| Yerel kayıtlar | Sunucu ve hesaplar |

## Çalıştırma

```bash
# depo kökünde
python3 -m http.server 3000
# tarayıcıda: http://localhost:3000/
```

Telefonda denemek için aynı ağdan bilgisayarın IP'sine bağlan ya da GitHub Pages'i açıp telefonda aç, sonra **Ana ekrana ekle**'ye dokun.

## Dosyalar

```
index.html              uygulama (tek dosya, harici tek bağımlılık Leaflet CDN)
manifest.webmanifest    PWA manifesti
sw.js                   servis çalışanı (uygulama kabuğu önbelleği)
brand/
  hoptaksi-logo.svg     kelime logosu (vektör)
  icon-192.png          uygulama ikonu
  icon-512.png          uygulama ikonu (maskable dahil)
  favicon-32.png        sekme simgesi
  hoptaksi-icon-source.jpg  ikon kaynak görseli
```

## Ücret tarifesi (prototipte kullanılan)

Açılış 45 ₺ · 18 ₺/km · 2,5 ₺/dk · minimum 70 ₺ · araç katsayısı 1,0 / 1,35 / 1,6

## Sonraki adım

Gerçek Android uygulaması (APK/AAB) için gereken her şey ayrı bir tarif dokümanında: ekran ekran özellikler, mimari, yasal notlar ve yol haritası.
