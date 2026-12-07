# Giriş bilgileri ve adresler

> Bu depo **gizli (private)**. Bu dosya yalnızca demo ve tanıtım girişlerini içerir; demo verileri uydurmadır.
> Gerçek yönetici şifresi, Cloudflare / Natro / iyzico / Sipay anahtarları buraya **yazılmaz**.
> Depo başkasına devredilir ya da herkese açılırsa önce bu şifreyi değiştir (bkz. `docs/demo.md` › Demo şifresini değiştirmek).

## Demo şifresi

**`demo-hero`** (hepsi küçük harf)

Demo panel ve demo uygulama girişlerinde küçük harfle yazılır. Gerçek panelin ilk kapısında (herotaksi.com.tr/_giris) büyük/küçük harf fark etmez.

## Adresler

| Ne | Adres | Giriş |
| --- | --- | --- |
| Herkese açık ana sayfa ("Yakında") | https://herotaksi.com.tr | — |
| Gizli indirme sayfası (yolcu + sürücü, Android + iPhone) | https://herotaksi.com.tr/indir-te6au9 | — (bağlantıyı bilen açar) |
| Demo ön tanıtım sayfası (canlı akış, yol haritası) | https://demo.herotaksi.com.tr | şifresiz, herkese açık |
| Demo yönetim paneli (örnek veriler) | https://demo.herotaksi.com.tr/admin.html | `demo@herotaksi.com.tr` · `demo-hero` |
| Demo yolcu uygulaması | https://demo-app.herotaksi.com.tr | `yolcu@herotaksi.com.tr` · `demo-hero` |
| Demo sürücü uygulaması | https://demo-app.herotaksi.com.tr/sofor | `surucu@herotaksi.com.tr` · `demo-hero` |
| **Gerçek** yönetim paneli | https://herotaksi.com.tr/admin.html | önce `demo-hero`, sonra kendi yönetici şifren (burada yazılı değil) |
| Gerçek uygulama + API | https://app.herotaksi.com.tr | Android/iOS uygulamaları |

## Diğer demo hesapları

Panelde listeyi dolu göstermek için duran örnek hesaplar; hepsinin şifresi `demo-hero`:

- Sürücüler: `surucu2@demo.herotaksi.com.tr` … `surucu8@demo.herotaksi.com.tr`
- Yolcular: `yolcu2@demo.herotaksi.com.tr` … `yolcu16@demo.herotaksi.com.tr`

## Demoyu sıfırlamak

GitHub › Actions › *Cloudflare'e yayınla* › **Run workflow** › "Demo veritabanını sil…" kutusunu işaretle › Run.
Demoda yapılan tüm değişiklikler silinir, örnek veriler baştan yüklenir.
