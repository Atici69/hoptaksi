# İki taraflı akış: yolcu ↔ sürücü

HeroTaksi artık tek cihazda simülasyon değil: yolcunun çağrısı sunucuya düşüyor, sürücü panelinde görünüyor,
sürücü kabul edince yolcunun ekranı anında değişiyor.

## Nasıl denenir (iki telefon ya da iki sekme)

1. **Yolcu:** uygulamayı aç, adres seç, araç sınıfını seç, **HeroTaksi Çağır**'a bas.
   Ekranda 4 haneli **çalışma kodu** görünür ve "Sürücü aranıyor…" yazar.
2. **Sürücü:** Hesap → **Sürücü modu**nu aç (ya da "Sürücü panelini aç"). Panelde çağrı kartı görünür
   (yolcu adı, güzergâh, mesafe, kazanç). **Kabul et**'e bas.
3. Sürücü sırayla ilerletir: **Yolcuya yola çık → Yolcuya geldim → Yolculuğu başlat → Yolculuğu bitir**.
   Her adımda yolcu ekranı kendiliğinden değişir.
4. Yolcu son ekranda bahşiş ve yıldız verip **Bitir · öde** der; sürücü panelindeki kazanç sunucudan güncellenir.

## Uçlar (Worker: site/worker.js)

| Yöntem | Yol | Açıklama |
| --- | --- | --- |
| POST | `/api/ride` | Çağrı oluşturur (durum: `searching`), 4 haneli kod döner |
| GET | `/api/ride?id=` | Yolcunun yokladığı durum: `searching`, `accepted`, `arriving`, `arrived`, `riding`, `done`, `cancelled` |
| GET | `/api/driver/feed` | Sürücünün gördüğü açık çağrılar |
| POST | `/api/driver/lookup` | Kodla çağrı bulma |
| POST | `/api/ride/accept` | Sürücü kabul eder, yolcuya gösterilecek doğrulama kodunu üretir |
| POST | `/api/ride/status` | Sürücü durumu ilerletir (`arriving` → `arrived` → `riding` → `done`) |
| POST | `/api/ride/pay` | Yolcu bahşiş + yıldız verir, yolculuk `done` olur |
| POST | `/api/ride/cancel` | Çağrı iptali |
| GET | `/api/driver/stats` | Sunucudaki toplam yolculuk, kazanç ve puan |

Veri D1 veritabanındaki `rides` tablosunda; şema worker tarafından ilk istekte oluşturulur.

## Sınırlar (bilinçli olarak basit tutuldu)

- **Hesap yok**: sürücü kimliği sabit (`Mehmet Y. · 34 HTK 212`). Gerçek sürücü hesapları, giriş ve doğrulama eklenmedi.
- **Konum yok**: araç hareketi haritada animasyonla gösteriliyor; gerçek GPS akışı yok.
- **Ödeme yok**: makbuz ve cüzdan simülasyon; gerçek tahsilat için bir ödeme sağlayıcısı gerekir.
- **Kod tahmini**: çağrı kodları 4 haneli; herkese açık bir demodan fazlası için giriş/doğrulama şart.
