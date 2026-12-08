# "Yakında" dönemi ve şifreli demo

| Adres | Kim ne görür |
| --- | --- |
| `herotaksi.com.tr` (ve `www`) | Herkes: **Yakında** sayfası (TR / EN / AR). Yasal sayfalar (`/gizlilik`, `/kullanim-kosullari`, `/mesafeli-sozlesme`, `/iptal-iade`) açık. Diğer her adres ana sayfaya döner. |
| `herotaksi.com.tr/admin.html` | **Gerçek** yönetim paneli. Önce demo şifresi, sonra panelin kendi yönetici şifresi. |
| `herotaksi.com.tr/indir-te6au9` | **Gizli indirme sayfası**: yolcu ve sürücü uygulaması, Android (APK) ve iPhone (Safari › Ana Ekrana Ekle). Yalnızca bağlantıyı bilen açar, arama motorlarına kapalı. Adres: `cloudflare/site.toml` › `DOWNLOAD_PATH`. İndirmeler panelde "indir" kaynağıyla sayılır. |
| `demo.herotaksi.com.tr` | **Herkese açık**, şifresiz ön tanıtım sayfası (`marketing/demo/index.html`): kahraman sahnesi, ipuçları, yolcu ve sürücü uygulamasının adım adım **canlı akışı** (`marketing/demo/akis/`, *Demo akış ekranları* iş akışı gerçek uygulamadan üretir: `tools/demo-akis.mjs`), yol haritası; indirme düğmesi yok. `/admin.html` → **demo** yönetim paneli (`tools/demo-panel.mjs` üretir; giriş `demo@herotaksi.com.tr` · `demo-hero`). Arama motorlarına kapalı (`noindex`). |
| `demo-app.herotaksi.com.tr` | Demo sunucu: canlıyla aynı kod, ayrı veritabanı (`herotaksi-demo-db`) ve **uydurma** örnek veriler. Demo yolcu (`/`) ve sürücü (`/sofor`) uygulamaları da burada çalışır. |
| `app.herotaksi.com.tr` | Android/iOS uygulamaları ve API eskisi gibi çalışır. Tarayıcıdan açılan yolcu/sürücü ekranları ana sayfaya yönlenir (demo şifresiyle girmiş tarayıcı hariç). Yasal sayfalar, şifre yenileme, hesap silme, APK indirme açık. iPhone kurulumu indirme sayfasındaki bağlantıyla (`?kur=1`) yapılır; ana ekran simgesi de bu adresle açıldığı için engellenmez. Bu düzenlemeden önce ana ekrana eklenmiş iPhone simgeleri "Yakında" sayfasına düşerse indirme sayfasından yeniden eklenmeli. Kapatmak: `cloudflare/app.toml` › `WEB_GATE = "0"`. |

## Giriş

- Demo kapısı (yalnızca gerçek panel ve tarayıcıdan app.herotaksi.com.tr için): `https://herotaksi.com.tr/_giris` → şifre. Giriş 30 gün hatırlanır, tüm `*.herotaksi.com.tr` adreslerinde geçerlidir. Çıkış: `/_cikis`.
- Demo sunucuda (`DEMO = "1"`) yönetici şifresi, e-posta/SMS/ödeme ayarları ve demo hesaplarının şifre/profil/silme işlemleri kapalıdır; herkese açık demoyu kimse kilitleyemez. Diğer her işlem yalnızca demo veritabanını değiştirir.
- İlk güvenilir Cloudflare dağıtımında mevcut `GATE_HASH` Git geçmişinden Worker Secret'a otomatik taşınır. Demo kapı şifresi daha sonra değiştirilirse isteğe bağlı GitHub Actions Secret `GATE_HASH` ile yeni özet verilir. Demo yönetici ve hesap şifre özetleri `tools/demo-seed.mjs` içinde güncellenir; yayın akışı bunları demo veritabanına aktarır.
- Demo yönetim paneli, tanıtım hesapları **`surucu@herotaksi.com.tr`** (sürücü) ve **`yolcu@herotaksi.com.tr`** (yolcu) — diğer örnek hesaplar `surucu2@demo.herotaksi.com.tr` … ve `yolcu2@demo.herotaksi.com.tr` … **aynı demo şifresiyle** girer.
- Demo panel ekranın sol altında "DEMO · örnek veriler" etiketi taşır; gerçek panelde bu etiket yoktur.

## Demo verileri

`tools/demo-seed.mjs` üretir: 8 sürücü (araç, IBAN/Papara, vergi bilgisi), 16 yolcu (biri engelli, bazılarında Hero Cüzdan bakiyesi),
son 3 haftada ~180 yolculuk, şikâyetler, kayıp eşya, sürücü başvuruları ve 30 günlük site ziyaret/indirme istatistiği. Hepsi uydurmadır.

- Yayın akışı demo veritabanı **boşsa** verileri yükler.
- Demoda yapılan değişiklikleri silip baştan yüklemek: GitHub › Actions › *Cloudflare'e yayınla* › **Run workflow** › "Demo veritabanını sil…" kutusunu işaretle.
- Demo sunucuya e-posta/SMS/ödeme anahtarı verilmez: demoda gerçek e-posta ya da SMS gitmez, kart çekilmez.

## Demo şifresini değiştirmek

Düz şifre depoda tutulmaz; yalnızca PBKDF2 özetleri vardır. Yeni şifre için:

```bash
node -e 'const c=require("crypto"),pw=process.argv[1];
const h=i=>{const s=c.randomBytes(16).toString("hex");return "pbkdf2$"+i+"$"+s+"$"+c.pbkdf2Sync(pw,Buffer.from(s,"hex"),i,32,"sha256").toString("hex")};
console.log("GATE_HASH (site.toml + app.toml):", h(100000)); console.log("ADMIN_HASH/USER_HASH (tools/demo-seed.mjs):", h(100000))' 'YeniŞifre'
```

`GATE_HASH` ilk geçişte güvenilir Git geçmişinden otomatik alınır; sonraki parola değişikliklerinde isteğe bağlı GitHub Actions Secret olarak güncellenebilir (Cloudflare dağıtım iş akışı bunu hem app hem site Worker'ına aktarır). Demo panel ve demo hesapları için `tools/demo-seed.mjs` içindeki özetler değiştirilir; yayın akışı demo veritabanındaki özetleri yeniler. Şifre değişince açık demo oturumları kapanır.

## Lansmanda

`cloudflare/site.toml` › `SITE_MODE = "acik"` (ana adreste tam site) ve `cloudflare/app.toml` › `WEB_GATE = "0"` yeterli. Demo adresleri olduğu gibi kalır.
