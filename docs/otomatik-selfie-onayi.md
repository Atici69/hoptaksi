# Otomatik selfie onayı (HeroTaksi yüz motoru)

Sürücü çevrimiçi olurken canlılık testiyle selfie çeker. Selfie, yönetim panelinde kayıtlı profil fotoğrafıyla
HeroTaksi'nin kendi yüz motorunda karşılaştırılır. Eşleşme netse vardiya **yönetici beklemeden** açılır.
Net değilse selfie bugünkü gibi yönetici onayına düşer.

**Ücret yok, dış servis yok.** Model ve kütüphane depoda (`brand/yuz/`, face-api · MIT lisansı). Fotoğraflar ve yüz
verisi hiçbir dış servise gönderilmez.

## Selfie sırasında araç durmuş olmalı

Bu kural hem otomatik onayda hem yönetici onayına giden selfiede geçerlidir.

- Selfie ekranı açılınca sürücü uygulaması telefonun konumunu izlemeye başlar. Hız 5 km/sa'in üstündeyse ya da konum
  GPS hassasiyetinden fazla değişiyorsa ekranda "Araç hareket halinde" yazar. Canlılık testi başlamaz, selfie de gönderilemez.
  Test sürerken araç hareket ederse test iptal olur; araç durunca kendiliğinden yeniden başlar.
- Telefon, konumun özetini (ilk/son konum, en yüksek hız) selfieyle birlikte gönderir. Sunucu da kontrol eder:
  - Konum yoksa → `location_required`
  - Hareket varsa → `vehicle_moving`
  - 3 saniyeden kısa izlendiyse ya da son konumun hassasiyeti 100 m'den kötüyse → `location_weak`

  Bu üç durumda selfie hiç kaydedilmez.
- Panelde her kontrol için selfie anındaki en yüksek hız ve konum farkı görünür.
- Konum yalnızca bu kontrol için kullanılır, saklanmaz. Kayda sadece hız ve metre olarak fark yazılır.

## Nasıl çalışır

| Adım | Nerede | Ne olur |
| --- | --- | --- |
| Yüz referansı | Yönetim paneli (tarayıcı) | Sürücünün profil fotoğrafından 128 sayılık yüz vektörü üretilir ve sunucuya yazılır. Fotoğraf yüklenince hemen üretilir. Başvuru onayında ve *Vardiya* bölümü açıldığında eksik olanlar kendiliğinden tamamlanır. |
| Canlılık testi | Sürücü uygulaması | Kameraya bak → başını bir yana çevir → tekrar bak. Düz bir fotoğraf (eğilse bile) ya da sabit görüntü bu testi geçemez. |
| Selfie vektörü | Sürücü uygulaması | Son düz bakış karesinden vektör çıkarılır. Selfie JPEG'iyle birlikte gönderilir. |
| Karar | Sunucu (`faceDecision`) | Mesafe ≤ onay eşiği (varsayılan 0,50) → otomatik onay. Diğer durumların hepsi yönetici incelemesine düşer. |

Sürücü referansı göremez ve değiştiremez; referansı yalnızca yönetici yazabilir. Referans, hangi fotoğraftan
üretildiyse ona bağlıdır (`photo_at`). Fotoğraf değişince referans sıfırlanır.

### Panele düşme nedenleri

- `riza_yok`: Sürücü rıza kutusunu işaretlemedi.
- `referans_yok`: Profil fotoğrafının referansı yok ya da fotoğrafta yüz bulunamadı.
- `canlilik`: Canlılık testi geçilmedi.
- `fazla_benzer`: Mesafe < 0,08. Gönderilen görüntü büyük olasılıkla profil fotoğrafının kendisi.
- `tekrar`: Aynı vektör daha önce gönderilmiş (kayıttan oynatma).
- `belirsiz`: Mesafe onay eşiği ile "eşleşmedi" eşiği arasında.
- `eslesmedi`: Mesafe "eşleşmedi" eşiğinin (varsayılan 0,65) üstünde.
- `kapali`: Otomatik onay yönetimden kapatıldı.

## Yönetim paneli › Vardiya

- **Otomatik selfie onayı:** Aç/kapa, onay eşiği (0,30–0,60) ve "eşleşmedi" eşiği. Daha küçük eşik daha sıkı kontrol demek.
- **Onay bekleyenler:** Her satırda panele düşme nedeni ve ölçülen mesafe görünür.
- **Otomatik onaylananlar (son 7 gün):** Sonradan denetim içindir. *İncele* dendiğinde panel aynı iki fotoğrafı kendisi de
  yeniden ölçer, böylece kurcalanmış bir uygulamanın gönderdiği sahte ölçüm ortaya çıkar. *Otomatik onayı geri al*
  o onayla açılmış vardiyayı hemen kapatır.

## Ölçülen başarı (yerel test, Chrome)

| Durum | Mesafe | Sonuç |
| --- | --- | --- |
| Aynı kişi (kırpılmış, farklı ışık, düşük kalite) | 0,25 | Otomatik onay |
| Başka kişi | 0,88 | Eşleşmedi |
| Kameraya tutulan profil fotoğrafının aynısı | 0,08 | Panele düşer (`fazla_benzer`) |
| Sabit fotoğraf kamerası | — | Canlılık testi geçmez |
| Eğilmiş düz fotoğraf | baş dönüşü 0,01 | Baş çevirme sayılmaz |

Bu testler yalnızca birkaç fotoğrafla yapıldı. **Canlıya almadan önce** gerçek sürücülerle, farklı telefonlarda ve
ışık koşullarında deneyip eşiği panelden ayarlayın.

## Sınırlar (açıkça)

- Yüz vektörü sürücünün telefonunda çıkarılır. APK'yı kurcalayıp sahte vektör gönderen birini sunucu o anda
  ayırt edemez. Panelin yeniden ölçümü bunu ancak sonradan yakalar. Kesin çözüm, aynı modeli sunucuda çalıştırmaktır
  (Cloudflare Workers ücretli plan gerektirir).
- Canlılık testi basit bir testtir (baş çevirme). Başka bir telefonda oynatılan videoya karşı tam koruma sağlamaz.
- Model ilk kullanımda yaklaşık 7 MB indirir; sonraki açılışlarda önbellekten gelir.

## KVKK

Otomatik yüz eşleştirme **biyometrik veri işlemedir** (özel nitelikli kişisel veri). Bu modülde:

- Sürücü uygulamada açıkça işaretlediği bir kutuyla rıza verir. Rıza vermezse eski yol (yönetici onayı) aynen
  çalışır; yani rıza zorunlu bir koşul değildir.
- Selfie ve vektör şifreli/sınırlı saklanır ve 7 gün içinde silinir. Sürücü silinince hemen silinir.
- Referans vektör yönetim yanıtlarında dışarı verilmez.

**Canlıya almadan önce avukata danışın.** KVKK Kurulu'nun 29.04.2026 tarihli ve 2026/921 sayılı ilke kararı,
*mesai takibi* için biyometrik veri işlenmesini açık rıza olsa bile hukuka aykırı buldu. Burada amaç kimlik
doğrulamadır ve sürücüler çalışan değildir, ancak "vardiya başlatma" bu karara yakın düşer. Aydınlatma metni
(`gizlilik.html`) ve VERBİS kaydı da buna göre güncellenmelidir. Bu PR yasal metinleri değiştirmez.

## Test

`tests/face-auto.mjs` (sunucu kararları ve araç durma kuralı, 44 kontrol). CI'da *Otomatik selfie onayı* adımıdır.
