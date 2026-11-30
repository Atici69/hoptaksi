# Üyelik, şifre yenileme ve SMS

## Yolcu üyeliği

- Yolcu **e-posta + şifre** ile üye olur: ad soyad, e-posta, cep telefonu, şifre (en az 8 karakter) ve gizlilik onayı.
- Bir e-posta ve bir telefon numarası yalnızca bir üyelikte kullanılabilir (ilk yolculuk kampanyasının tekrar tekrar kullanılmasını önler).
- **Taksi çağırmak için giriş gerekir.** Sürücünün gördüğü ad ve telefon üyelikten gelir; uygulamadan gönderilen değerler kullanılmaz.
- Oturum cihazda 90 gün açık kalır. Şifre değişince ya da sıfırlanınca diğer cihazlardaki oturumlar kapanır.
- Yolculuklar üyeliğe bağlanır (`rides.passenger_id`); yönetim panelindeki "Üye yolcu" kartı kayıtlı yolcu sayısını gösterir.

## Şifremi unuttum (yolcu · sürücü · yönetici)

1. Giriş ekranında **Şifremi unuttum** → e-posta yazılır.
2. Kayıtlıysa o adrese **30 dakika geçerli, tek kullanımlık** bağlantı gider: `https://app.herotaksi.com.tr/sifre-yenile?t=…`
3. Bağlantıdan yeni şifre belirlenir; eski oturumlar kapanır, o hesabın açıktaki diğer bağlantıları geçersiz olur.

- Hesap var mı yok mu belli olmasın diye yanıt her zaman aynıdır.
- Aynı hesaba saatte en fazla 3 bağlantı, aynı IP'den 15 dakikada en fazla 8 istek.
- Veritabanında bağlantının kendisi değil yalnızca özeti (SHA-256) tutulur.
- **Yönetici** için e-posta, panelde **Ayarlar › Şifre kurtarma e-postası** alanına yazılan adrestir (yoksa `ADMIN_EMAIL` gizli değişkeni).
- Sürücünün şifresini yönetici panelden değiştirirse sürücünün eski oturumları da kapanır.

## E-posta gönderimi (Resend) — kurulması gerekiyor

Cloudflare Workers doğrudan e-posta gönderemediği için ücretsiz planı olan Resend kullanılır.

1. resend.com'da hesap aç, **Domains** bölümüne `herotaksi.com.tr` ekle.
2. Resend'in verdiği DNS kayıtlarını (SPF/DKIM, `send` alt alanında) Cloudflare DNS'e ekle. Natro'daki mevcut e-posta (MX) kayıtlarına dokunulmaz.
3. **API Keys** bölümünden anahtar oluştur.
4. GitHub › Settings › Secrets and variables › Actions:
   - `RESEND_API_KEY` = anahtar
   - `MAIL_FROM` (isteğe bağlı) = `HeroTaksi <noreply@herotaksi.com.tr>`
   - `ADMIN_EMAIL` (isteğe bağlı) = yönetici kurtarma adresi
5. "Cloudflare'e yayınla" işini yeniden çalıştır.

Anahtar eklenene kadar her şey çalışır ama yenileme e-postaları gitmez (panelde uyarı görünür).

## SMS ile giriş — hazır, KAPALI

Kod yazıldı ama ücret çıkmaması için kapalı. Kapalıyken uçlar "SMS ile giriş şu an kapalı" yanıtı verir, hiçbir SMS gönderilmez;
yolcu uygulamasında düğme "yakında" olarak soluk görünür.

Açmak için:
1. Netgsm hesabı ve onaylı SMS başlığı al.
2. GitHub gizli değişkenleri: `NETGSM_USER`, `NETGSM_PASS`, `NETGSM_HEADER` → yayını yeniden çalıştır.
3. Yönetim paneli › Ayarlar › **SMS ile giriş** kutusunu işaretle (sağlayıcı tanımlı değilse kutu açılmaz).
4. Açmadan önce `server/worker.js` içindeki `sendSms` işlevini Netgsm'in güncel API belgesiyle doğrula.

SMS açıkken: yolcu cep numarasına 6 haneli kod gider (5 dk geçerli, 5 deneme), numara başına saatte 3 kod.
Kodla giriş yalnızca o numarayla daha önce e-postayla üye olmuş yolcular içindir.

## Uçlar

| Uç | Ne yapar |
| --- | --- |
| `POST /api/p/register` | Üye ol → anahtar |
| `POST /api/p/login` | Giriş → anahtar |
| `GET /api/p/me`, `POST /api/p/profile`, `POST /api/p/password`, `GET /api/p/trips` | Hesap (başlık: `x-passenger-token`) |
| `POST /api/auth/forgot` | `{kind: 'p'|'d'|'a', email}` yenileme bağlantısı gönderir |
| `GET/POST /api/auth/reset` | Bağlantıyı kontrol et / yeni şifreyi kaydet |
| `GET /api/auth/options` | SMS açık mı |
| `POST /api/p/sms/send`, `POST /api/p/sms/verify` | SMS kodu (kapalıyken 503) |
| `POST /api/admin/recovery`, `POST /api/admin/sms` | Kurtarma e-postası, SMS anahtarı (yönetici) |
