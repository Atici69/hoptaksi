# Dil seçeneği: Türkçe · English · العربية

Yolcu uygulaması, sürücü uygulaması, kampanyalar, hesap silme, şifre yenileme ve tanıtım sitesi (ana sayfa, sürücü ol, taksi ücreti hesaplama) üç dilde açılır. Uygulamanın kodu Türkçe kalır; seçilen dil Türkçe değilse ekrandaki metinler tarayıcıda çevrilir.

## Nasıl çalışır

- `brand/i18n.js` her sayfanın başında yüklenir.
- Türkçe seçiliyse hiçbir şey yapmaz, sayfa eskisi gibi çalışır.
- English ya da العربية seçiliyse `brand/i18n-en.js` / `brand/i18n-ar.js` sözlüğünü yükler, ekrandaki metinleri, `placeholder` / `title` yazılarını, sayfa başlığını ve `alert` / `confirm` iletilerini çevirir. Sonradan çizilen ekranlar da çevrilir.
- Arapçada sayfa sağdan sola (`dir="rtl"`) döner; harita, logo, telefon ve e-posta kutuları soldan sağa kalır.
- Android uygulamaları bildirimlerini (yeni çağrı, sürücün yolda…) aynı dilde gösterir: web tarafı seçimi `HopNative.setLang` ile bildirir, seçim yoksa telefonun dili kullanılır.

## Dil nasıl seçilir

1. Adreste `?lang=en`, `?lang=ar` ya da `?lang=tr` varsa o dil (seçim hatırlanır).
2. Daha önce seçilen dil.
3. Telefonun dili: Türkçe telefonda Türkçe, Arapça telefonda Arapça, diğerlerinde İngilizce.

Seçici yerleri: yolcu uygulamasında giriş ekranı ve **Hesap** sekmesi; sürücü uygulamasında giriş ekranı ve **Hesap** sekmesi; tanıtım sitesinde üst menü; kampanyalar, hesap silme ve şifre yenileme sayfalarının üstü.

## Yeni metin eklerken

Türkçe yeni bir metin eklediğinde iki sözlüğe de aynı Türkçe anahtarla çevirisini ekle:

```js
"Yeni metin": "New text",      // brand/i18n-en.js
"Yeni metin": "نص جديد",        // brand/i18n-ar.js
```

Sayı içeren metinler için dosyaların sonundaki `HERO_I18N_RX` kalıplarını kullan (`$1`, `$2` yakalanan değerdir). Çevrilmemesi gereken bir alana `translate="no"` ya da `class="notranslate"` ver. Sözlükte olmayan metin Türkçe görünür; uygulama bozulmaz.

`tests/i18n.mjs` sözlüklerin tutarlılığını ve üç dilde açılışı sınar.

## Çevrilmeyenler

- Yönetim paneli (yalnız Türkçe).
- Hukuki sayfalar (gizlilik, kullanım koşulları, mesafeli sözleşme, iptal-iade): Türk hukukuna göre bağlayıcı metin Türkçedir.
- Sunucunun gönderdiği SMS ve e-postalar.
- Yer adları ve kişi adları.
