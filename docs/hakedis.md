# Sürücü ödemeleri (hakediş)

> **Güncel model:** Yeni günlük net kazançlar İstanbul saatiyle 03:00'te yalnızca sürücü uygulamasındaki **Hero Cüzdan** bakiyesine aktarılır. Bankaya günlük otomatik ödeme yapılmaz; sürücü istediği tutarı para çekme talebiyle gönderir. Her çekim tutarının içinden 10 TL masraf kesilir. Güncel kurallar ve entegrasyon sınırı için [docs/driver-wallet.md](driver-wallet.md) belgesine bak.
>
> Aşağıdaki banka hakedişi akışı geçmiş kayıtlar ve geçiş dönemi mutabakatı içindir. Eski onaylanmış banka ödemelerini yeni cüzdan kredileriyle karıştırma; çifte ödeme riskine karşı ayrı mutabakat gerekir.

Yönetim paneli › **Sürücü ödemeleri**. BiTaksi gibi platformlardaki dönemlik ödeme düzeni esas alındı: sürücü kartla ödenen
yolculukların parasını her yolculukta değil, dönem kapanınca tek seferde alır.

## Eski banka hakedişi akışı (geçmiş kayıtlar)

1. **Dönem kapanır.** Varsayılan **günlük**: İstanbul saatiyle gece 03:00'ten ertesi gece 03:00'e 24 saatlik dilim.
   Dilimde tamamlanan yolculukların kazancı **ertesi gün** sürücünün bankasına gönderilir. Hafta sonu banka ödemesi
   yapılmadığından **cuma, cumartesi ve pazar** dilimlerinin ödemesi **pazartesi** yapılır:

   | Dilim (03:00 → 03:00) | Ödeme günü |
   | --- | --- |
   | Pazartesi → salı | Salı |
   | Salı → çarşamba | Çarşamba |
   | Çarşamba → perşembe | Perşembe |
   | Perşembe → cuma | Cuma |
   | Cuma → cumartesi | Pazartesi |
   | Cumartesi → pazar | Pazartesi |
   | Pazar → pazartesi | Pazartesi |

   **Resmî tatil:** ödeme günü resmî tatile denk gelirse tatilden sonraki **ilk iş gününe** kayar (hafta sonu da atlanır).
   Örn. 31 Aralık perşembe dilimi → 1 Ocak tatil → 4 Ocak pazartesi. Arife ve 28 Ekim yarım gün olduğundan ödeme günü sayılır.
   Tatil listesi *Sürücü ödemeleri › Resmî tatiller* bölümünde: millî bayramlar sabit, 2026–2027 Ramazan ve Kurban Bayramı
   günleri Diyanet takvimine göre hazır; sonraki yılların dinî bayramları Diyanet takvimi açıklanınca panelden eklenir (eksikse
   panel uyarır). Tatil eklenip silinince ödenmemiş hakedişlerin ödeme günü yeniden hesaplanır.

   Haftalık, iki haftalık ve aylık dönem de panelden seçilebilir; ödeme günü kuralı hepsinde geçerlidir.
2. **Taslak kesilir.** Günlük dönemde taslaklar her gün 03:05'te kendiliğinden kesilir (Cloudflare cron `5 0 * * *`; Natro'da sunucu 10 dakikada bir bakar, `PAYOUT_CRON=0` kapatır). Onay bekleyen taslağı olan sürücü atlanır, yolculukları sonraki hakedişe girer. Elle de: "Tüm sürücüler için taslak oluştur" ile her sürücüye bir hakediş açılır. Hakedişe o ana kadar tamamlanmış
   ve henüz bir hakedişe girmemiş yolculuklar girer. Kart ödemesi onay bekleyen yolculuklar bir sonraki hakedişe kalır.
   Sürücü ayrılıyorsa sürücü kartından ya da "dönem bitmeden kes" seçeneğiyle erken kesilebilir.
3. **Kontrol ve düzeltme.** Taslakta düzeltme (eksi olabilir, gerekçe zorunlu) girilebilir; sürücünün vergi ya da IBAN bilgisi
   değiştiyse "Yeniden hesapla" kullanılır.
4. **Onay.** Tutar kesinleşir. Stopaj (ve KDV hariç modda komisyon KDV'si) ve düzeltme sürücünün hesap bakiyesine işlenir.
   Net tutar eksi ya da en düşük ödeme tutarının (varsayılan 100 ₺) altındaysa hakediş **devreder** ve bir sonraki hakedişe eklenir.
5. **Ödeme.** "Banka ödeme listesi (CSV)" ile onaylı hakedişlerin alıcı adı, IBAN / Papara, tutar ve açıklaması alınır.
   Ödeme yapılınca hakedişe ödeme tarihi, yolu ve dekont no girilir. Sürücü bunları uygulamada görür.
6. **Muhasebe.** "Stopaj ve komisyon dökümü" ay içinde onaylanan / ödenen hakedişleri VKN/TCKN, matrah, stopaj ve
   komisyon KDV'siyle verir (muhtasar beyanname ve komisyon faturaları için).

## Sürücüye bildirim

Hakediş **onaylanınca** (net tutar, hakediş no, ödeme tarihi; tatil kaydıysa nedeni) ve **ödendi** işaretlenince (tutar, dekont no)
sürücüye otomatik bildirim gider:

- **E-posta:** yönetim panelinde girilen Natro SMTP hesabından (*Ayarlar › E-posta*).
- **SMS:** Netgsm üzerinden, yalnız *Ayarlar*'da SMS açıksa; Türkçe karaktersiz tek SMS (~130 karakter).

*Ödeme ve vergi ayarları › Sürücüye bildirim* kutucuklarıyla kanal kanal kapatılabilir. Her bildirim hakediş başına bir kez gider
(`payouts.notified`). Devreden (en düşük tutarın altı / eksi) hakediş için bildirim gönderilmez.

## Hesap

```
Net = kartla tahsil (ücret + bahşiş)
    − komisyon (%8, yalnız ücretten; ilk 10 yolculuk komisyonsuz)
    − komisyon KDV'si (yalnız "eklenir" modunda; "dahil" modunda %8'in içindedir)
    − gelir vergisi stopajı
    ± önceki dönemden devir ± düzeltme
```

- Nakit yolculukta para sürücüdedir; yalnız komisyonu hakedişten düşülür. Yalnız nakit çalışan sürücünün hakedişi eksi çıkar
  (sürücü borçludur), devreder ya da "tahsil edildi" ile kapatılır.
- İlk yolculuk kampanya indirimini HeroTaksi karşılar; sürücüye tam ücret yazılır.
- **Stopaj:** 7524 sayılı Kanun, 9284 sayılı Cumhurbaşkanı Kararı ve 330 seri no.lu GV Genel Tebliği uyarınca aracı hizmet
  sağlayıcılar 1 Ocak 2025'ten itibaren hizmet sağlayıcılara yaptıkları ödemelerden %1 keser; matrah KDV hariç tutardır.
  Yalnız HeroTaksi'nin sürücüye aktardığı kart tahsilatına uygulanır. Matrah, sürücünün vergi durumuna göre:
  - basit usul → kartla tahsil edilen brüt tutar
  - gerçek usul / şirket → kartla tahsil ÷ (1 + ücret KDV oranı)
  - muaf → stopaj yok
- Oranlar, KDV modu ve ödeme günü **Ödeme ve vergi ayarları** panelinden değişir; yeni ayar bundan sonra kesilen ve yeniden
  hesaplanan taslaklara uygulanır. **Oranları muhasebecinle teyit et.**

## Kurallar

- Bir sürücünün aynı anda tek taslağı olur.
- Onaylanmış hakediş değiştirilemez; iptal edilip yeniden kesilir. Ödenmiş / tahsil edilmiş hakediş iptal edilemez.
- İptalde yolculuklar ve devirler serbest kalır, işlenmiş vergi kaydı silinir.
- Hakedişe bağlı hesap kayıtları *Ödeme ve hesap › Hesaplaşma* listesinden elle silinemez.
- Hakediş sistemi devreye girdiği an tamamlanmış eski yolculuklar (elle hesaplaşılmış olanlar) hakedişe girmez
  (`hakedis-baslangic` geçişi); bakiyeleri sürücünün hesap bakiyesinde kalır.

## Uçlar

| Uç | İş |
| --- | --- |
| `GET/POST /api/admin/payouts/config` | dönem, ödeme günü, en düşük tutar, stopaj, KDV ayarları |
| `GET /api/admin/payouts/holidays` · `POST …/holidays/add` · `…/holidays/delete` | resmî tatil listesi (`day`, `name`) |
| `GET /api/admin/payouts` | liste, özet, son 12 dönem |
| `POST /api/admin/payouts/generate` | taslak kes (`period_start`, `driver_id`, `early`) |
| `GET /api/admin/payout?id=` | hakediş + yolculuk satırları |
| `POST /api/admin/payout/adjust` · `/recalc` | taslak düzeltme / yeniden hesap |
| `POST /api/admin/payout/approve` | onay (`ids` ile toplu) |
| `POST /api/admin/payout/paid` · `/collected` · `/cancel` | ödendi · tahsil edildi · iptal |
| `GET /api/admin/payouts/bank.csv` · `/tax.csv?month=YYYY-AA` | banka listesi · stopaj dökümü |
| `GET /api/driver/payouts` | sürücü: açık dönem tahmini + hakedişlerim |

Test: `node tests/payouts.mjs`.
