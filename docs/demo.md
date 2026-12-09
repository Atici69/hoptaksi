# "Yakında" dönemi ve şifreli demo

| Adres | Kim ne görür |
| --- | --- |
| `herotaksi.com.tr` (ve `www`) | Herkes: **Yakında** sayfası (TR / EN / AR). Yasal sayfalar (`/gizlilik`, `/kullanim-kosullari`, `/mesafeli-sozlesme`, `/iptal-iade`) açık. Diğer her adres ana sayfaya döner. |
| `herotaksi.com.tr/admin.html` | **Gerçek** yönetim paneli. Önce demo şifresi, sonra panelin kendi yönetici şifresi. |
| `herotaksi.com.tr/indir-te6au9` | **Gizli indirme sayfası**: yolcu ve sürücü uygulaması, Android (APK) ve iPhone (Safari › Ana Ekrana Ekle). Yalnızca bağlantıyı bilen açar, arama motorlarına kapalı. Adres: `cloudflare/site.toml` › `DOWNLOAD_PATH`. İndirmeler panelde "indir" kaynağıyla sayılır. |
| `demo.herotaksi.com.tr` | **Herkese açık**, şifresiz ön tanıtım sayfası (`marketing/demo/index.html`): kahraman sahnesi, ipuçları, yolcu ve sürücü uygulamasının adım adım **canlı akışı** (`marketing/demo/akis/`, *Demo akış ekranları* iş akışı gerçek uygulamadan üretir: `tools/demo-akis.mjs`), yol haritası; indirme düğmesi yok. `/admin.html` → **demo** yönetim paneli (`tools/demo-panel.mjs` üretir; giriş bilgileri yalnızca yetkili demo ekibine özel olarak verilir). Arama motorlarına kapalı (`noindex`). |
| `demo-app.herotaksi.com.tr` | Demo sunucu: canlıyla aynı kod, ayrı veritabanı (`herotaksi-demo-db`) ve **uydurma** örnek veriler. Demo yolcu (`/`) ve sürücü (`/sofor`) uygulamaları da burada çalışır. |
| `app.herotaksi.com.tr` | Android/iOS uygulamaları ve API eskisi gibi çalışır. Tarayıcıdan açılan yolcu/sürücü ekranları ana sayfaya yönlenir (demo şifresiyle girmiş tarayıcı hariç). Yasal sayfalar, şifre yenileme, hesap silme, APK indirme açık. iPhone kurulumu indirme sayfasındaki bağlantıyla (`?kur=1`) yapılır; ana ekran simgesi de bu adresle açıldığı için engellenmez. Bu düzenlemeden önce ana ekrana eklenmiş iPhone simgeleri "Yakında" sayfasına düşerse indirme sayfasından yeniden eklenmeli. Kapatmak: `cloudflare/app.toml` › `WEB_GATE = "0"`. |

## Giriş

- Demo kapısı (yalnızca gerçek panel ve tarayıcıdan app.herotaksi.com.tr için): `https://herotaksi.com.tr/_giris` → yetkili parolayı girin. Giriş 30 gün hatırlanır, tüm `*.herotaksi.com.tr` adreslerinde geçerlidir. Çıkış: `/_cikis`.
- Demo sunucuda (`DEMO = "1"`) yönetici şifresi, e-posta/SMS/ödeme ayarları ve demo hesaplarının şifre/profil/silme işlemleri kapalıdır; herkese açık demoyu kimse kilitleyemez. Diğer her işlem yalnızca demo veritabanını değiştirir.
- Dağıtımın güvenli biçimde tamamlanması için `GATE_HASH` Actions Secret olarak tanımlanmalı (ya da aynı sır hem app hem site Worker'da önceden bulunmalı). Demo ortamının da açık kalması için ayrıca `DEMO_ADMIN_HASH` ve `DEMO_USER_HASH` Actions Secrets tanımlanmalıdır. Bu iki demo özeti yoksa dağıtım tümden durmaz; iş akışı demo sunucusu ve demo alan adı dağıtımını atlar. Demo korunacaksa bu iki özeti eksik bırakmayın. Üçü de yeni, birbirinden farklı parolaların PBKDF2 özetleri olmalıdır.
- Demo yönetim paneli ve tanıtım hesapları yalnızca demo ortamı için ayrılmış e-posta adresleri kullanır. Her hesabın parolası gizli tutulur ve gerektiğinde yenilenir.
- Demo panel ekranın sol altında "DEMO · örnek veriler" etiketi taşır; gerçek panelde bu etiket yoktur.

## Demo verileri

`tools/demo-seed.mjs` üretir: 8 sürücü (araç, IBAN/Papara, vergi bilgisi), 16 yolcu (biri engelli, bazılarında Hero Cüzdan bakiyesi),
son 3 haftada ~180 yolculuk, şikâyetler, kayıp eşya, sürücü başvuruları ve 30 günlük site ziyaret/indirme istatistiği. Hepsi uydurmadır.

- Yayın akışı demo veritabanı **boşsa** verileri yükler.
- Demoda yapılan değişiklikleri silip baştan yüklemek: GitHub › Actions › *Cloudflare'e yayınla* › **Run workflow** › "Demo veritabanını sil…" kutusunu işaretle.
- Demo sunucuya e-posta/SMS/ödeme anahtarı verilmez: demoda gerçek e-posta ya da SMS gitmez, kart çekilmez.

## Demo şifresini değiştirmek

Düz şifre veya parola özeti depoda tutulmaz. Yeni ve birbirinden farklı parolalar için PBKDF2 özetleri üretin ve ilgili GitHub Actions Secrets alanlarına kaydedin:

```bash
node -e 'const c=require("crypto"); const h=pw=>{const s=c.randomBytes(16).toString("hex");return "pbkdf2$100000$"+s+"$"+c.pbkdf2Sync(pw,Buffer.from(s,"hex"),100000,32,"sha256").toString("hex")}; console.log("GATE_HASH:",h(process.argv[1])); console.log("DEMO_ADMIN_HASH:",h(process.argv[2])); console.log("DEMO_USER_HASH:",h(process.argv[3]));' 'KapıParolası' 'DemoYöneticiParolası' 'DemoKullanıcıParolası'
```

`GATE_HASH` Actions Secret yoksa iş akışı app ve site Worker'daki mevcut `GATE_HASH` sırlarını kontrol eder; ikisinde de yoksa dağıtım durur. `DEMO_ADMIN_HASH` veya `DEMO_USER_HASH` eksik/geçersizse tüm dağıtım durmaz, ancak demo alt alanları o dağıtımda yayınlanmaz. Demo sürekliliği için üç özeti de Actions Secrets içinde geçerli tutun. Demo parolaları kaynak kodda sabitlenmez. Demo şifreleri değişince demo hesaplarının parolaları yeni değerlere geçer.

## Lansmanda

`cloudflare/site.toml` › `SITE_MODE = "acik"` (ana adreste tam site) ve `cloudflare/app.toml` › `WEB_GATE = "0"` yeterli. Demo adresleri olduğu gibi kalır.
