# HeroTaksi

Türkçe taksi uygulaması: yolcu tarafı, sürücü tarafı ve ikisini birbirine bağlayan bir sunucu.

## Yayın

- **Uygulama:** https://app.herotaksi.com.tr
- **Android APK:** https://app.herotaksi.com.tr/herotaksi.apk

## Depo yapısı

| Yol | İçerik |
| --- | --- |
| `index.html` | Uygulamanın tamamı (HTML + CSS + JS, tek dosya) — yayındaki sürümle birebir aynı |
| `server/worker.js` | Sunucu: statik dosya servisi + yolcu/sürücü eşleştirme API'si (D1) |
| `android/` | APK kaynak kodu (Java + manifest + derleme betiği) |
| `brand/` | Logo, ikonlar, açılış ekranı görseli |
| `sifre-yenile.html` | E-postadaki bağlantının açtığı şifre yenileme sayfası (yolcu · sürücü · yönetici) |
| `docs/` | İki taraflı akış, üyelik ve yayın notları |
| `manifest.webmanifest`, `sw.js` | Ana ekrana ekleme / çevrimdışı kabuk |

## İki taraflı akış (kısa)

Yolcu çağrı oluşturur → çalışma kodu görünür → sürücü panelinde çağrı belirir → sürücü kabul eder →
durum adımları (`arriving → arrived → riding → done`) iki cihazda anında yansır → yolcu bahşiş + yıldız
verir, ödeme sunucuya işlenir. Ayrıntı: `docs/iki-tarafli-akis.md`.

## Sınırlar

Yolcular e-posta + şifreyle üye olur; sürücü, yolcu ve yönetici "Şifremi unuttum" ile e-postadan şifre yeniler
(ayrıntı: `docs/uyelik.md`). SMS ile giriş hazır ama kapalı. Ödeme nakit ya da uygulamadan kredi kartıyla (iyzico); kart ödemesi iyzico anahtarları eklenince açılır (ayrıntı: `docs/odeme.md`).
