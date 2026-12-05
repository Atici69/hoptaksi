# E-posta gönderimi (Natro Kurumsal E-posta · SMTP)

Şifre yenileme ("Şifremi unuttum") ve bildirim e-postaları, yönetim panelinden girilen bir posta kutusundan SMTP ile gönderilir.
herotaksi.com.tr'nin e-postası Natro **Kurumsal E-posta**'da (MX: `mx-01.kurumsaleposta.com`).

## Açmak için

1. Natro panelinde **Kurumsal E-posta**'dan bir posta kutusu aç: örneğin `noreply@herotaksi.com.tr` (ya da var olan birini kullan).
2. Natro panelinde bu posta kutusunun **giden posta (SMTP) sunucusu** adresine bak. Genellikle `mail.kurumsaleposta.com`,
   port **465 (SSL)**; olmazsa **587 (STARTTLS)**.
3. Yönetim paneli › **Ayarlar › E-posta gönderimi**: sunucu, port, posta kutusu adresi ve şifresi → **Dene ve kaydet**.
   Önce deneme e-postası gönderilir (boş bırakılırsa kurtarma e-postasına); ulaşmazsa ayar kaydedilmez ve hata gösterilir.
4. Şifre veritabanında saklanır, panele bir daha gönderilmez. Değiştirmek için yeni şifreyi yazıp yeniden kaydet;
   şifre alanı boş bırakılırsa kayıtlı şifre kullanılır.

Teknik: Cloudflare Worker `cloudflare:sockets` ile TCP bağlantısı kurar (465 → TLS, 587 → STARTTLS; 25 Cloudflare'de kapalı),
`AUTH LOGIN` ile girer, UTF-8 konu ve düz metin + HTML (multipart/alternative) gönderir. SMTP ayarı varsa önce o, yoksa
`RESEND_API_KEY` kullanılır. SPF kaydı (`include:_spfcls.natrohost.com`) Natro'nun sunucularını zaten kapsıyor.

Test: `node tests/mail.mjs` (sahte SMTP sunucusuyla, 17 kontrol).

## SMS

Natro SMS hizmeti vermez. SMS ile giriş için ayrı bir sağlayıcı (kod şu an Netgsm'e göre yazılı) ve BTK onaylı gönderici başlığı gerekir;
`NETGSM_USER`, `NETGSM_PASS`, `NETGSM_HEADER` eklenip panelden "SMS ile giriş" açılana kadar SMS kapalıdır.
