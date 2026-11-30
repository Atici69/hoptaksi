# HeroTaksi

Türkçe taksi uygulaması: yolcu tarafı, şoför tarafı ve ikisini birbirine bağlayan bir sunucu.

## Yayın

- **Uygulama:** https://hop-yozlcr.freebuff.site
- **Android APK:** https://hop-yozlcr.freebuff.site/hoptaksi.apk

## Depo yapısı

| Yol | İçerik |
| --- | --- |
| `index.html` | Uygulamanın tamamı (HTML + CSS + JS, tek dosya) — yayındaki sürümle birebir aynı |
| `server/worker.js` | Sunucu: statik dosya servisi + yolcu/şoför eşleştirme API'si (D1) |
| `android/` | APK kaynak kodu (Java + manifest + derleme betiği) |
| `brand/` | Logo, ikonlar, açılış ekranı görseli |
| `docs/` | İki taraflı akış ve yayın notları |
| `manifest.webmanifest`, `sw.js` | Ana ekrana ekleme / çevrimdışı kabuk |

## İki taraflı akış (kısa)

Yolcu çağrı oluşturur → çalışma kodu görünür → şoför panelinde çağrı belirir → şoför kabul eder →
durum adımları (`arriving → arrived → riding → done`) iki cihazda anında yansır → yolcu bahşiş + yıldız
verir, ödeme sunucuya işlenir. Ayrıntı: `docs/iki-tarafli-akis.md`.

## Sınırlar

Hesap/giriş yok, gerçek GPS yok, gerçek ödeme yok. Sürücü kimliği sabit. Bu bir demodur.
