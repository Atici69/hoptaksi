import { readFileSync, existsSync } from 'node:fs';
import { check, summary } from './lib.mjs';

const html = readFileSync(new URL('../marketing/public/index.html', import.meta.url), 'utf8');
const siteToml = readFileSync(new URL('../cloudflare/site.toml', import.meta.url), 'utf8');
const workflow = readFileSync(new URL('../.github/workflows/cloudflare.yml', import.meta.url), 'utf8');

console.log('— HeroTaksi kurumsal site');
check('Ana sayfa kurumsal HeroTaksi başlığı ve açıklaması içerir',
  /<title>HeroTaksi \| Güvenilir taksi yolculuğu<\/title>/.test(html) &&
  /name="description"/.test(html));
check('Eski kahraman mottosu ve pelerinli çizgi film dili kaldırılmıştır',
  !/kahraman|pelerin|VIIIN|vscene|vcar|Baloo 2/i.test(html));
check('Ana sayfada gerçek dışı ekran maketleri ve eski simülasyonlar bulunmaz',
  !/HeroSimFill|simP|simD|#ekranlar|#izle|CANLI TAKİP/.test(html) &&
  !/viewBox="0 0 560 300"/.test(html));
check('Yolcu ve sürücü uygulaması için resmî indirme adresleri korunur',
  html.includes('https://app.herotaksi.com.tr/herotaksi.apk?k=site') &&
  html.includes('https://app.herotaksi.com.tr/herotaksi-surucu.apk?k=site'));
check('Sürücü başvuru bağlantısı ve yasal sayfalar korunur',
  html.includes('href="/surucu-ol"') &&
  html.includes('https://app.herotaksi.com.tr/gizlilik') &&
  html.includes('https://app.herotaksi.com.tr/kullanim-kosullari'));
check('Kurumsal ana sayfa mobil kırılımlar ve erişilebilir gezinme içerir',
  /@media\(max-width:600px\)/.test(html) &&
  /aria-label="Ana menü"/.test(html) &&
  /prefers-reduced-motion/.test(html));
check('Ana sayfa yalnız mevcut marka varlıklarını kullanır; harici stok fotoğraf URLsi içermez',
  !/https?:\/\/(?!((app\.)?herotaksi\.com\.tr))[^"' ]+\.(?:jpg|jpeg|png|webp)/i.test(html) &&
  html.includes('/brand/herotaksi-logo.svg'));
check('Uygulama akışı slaytı gerçek ekran görüntülerini kullanır ve dosyaların hepsi depodadır',
  (() => { const files = [...html.matchAll(/f:'([0-9a-z-]+)'/g)].map(m => m[1]);
    return files.length >= 10 && files.every(f => existsSync(new URL('../marketing/public/assets/akis/' + f + '.jpg', import.meta.url))); })());
check('Ücret aralığı hesabı yolcu uygulamasıyla aynı formülü kullanır',
  html.includes('k * 1.05 * t.km') && html.includes('Math.round(m * 0.5) * t.perMin') && html.includes('standart: { open:71.94, km:47.92, min:230, perMin:9.98 }'));
check('Cloudflare yayın paketi yenilenen marketing/public içeriğini site köküne kopyalar',
  workflow.includes('cp -r marketing/public/. _cf/site/'));
check('Kurumsal site Worker alan adı ve açık site modu korunur',
  siteToml.includes('SITE_MODE = "acik"') &&
  siteToml.includes('name = "herotaksi-site"'));

let parseOk = true;
for (const match of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) {
  try { new Function(match[1]); } catch (error) {
    parseOk = false;
    console.error('Ana sayfa JavaScript syntax:', error.message);
  }
}
check('Ana sayfa inline JavaScript sözdizimi geçerli', parseOk);
process.exit(summary() ? 1 : 0);
