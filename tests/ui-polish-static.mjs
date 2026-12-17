import { readFileSync } from 'node:fs';
import { check, summary } from './lib.mjs';
const driver=readFileSync(new URL('../sofor.html',import.meta.url),'utf8');
const passenger=readFileSync(new URL('../index.html',import.meta.url),'utf8');
const invite=readFileSync(new URL('../brand/hero-davet.js',import.meta.url),'utf8');
console.log('— Sürücü / yolcu arayüz okunabilirlik ve yerleşim');
check('Sürücü ana sayfasında çevrimiçi ve çevrimdışı seçenekleri profil altındaki yatay panelde sunulur',
  driver.includes('return driverStatusPanel() + mapHtml(null, null, \'Konumun\')') &&
  driver.includes('grid-template-columns:1fr 1fr') &&
  driver.includes('width:min(270px,78vw)'));
check('Eski üst bar çevrimiçi anahtarı gizlidir; yinelenen kontrol görünmez',
  driver.includes("el('onlineBox').hidden = true;"));
check('Sürücü kampanya başlığı Davet Et, Kazan olarak güncellenmiştir',
  invite.includes("side === 'd' ? 'Davet Et, Kazan' : 'Arkadaşını gezdir'") &&
  invite.includes("side === 'd' ? 'Davet Et, Kazan · davet kodun' : 'Davet kodun'"));
check('Sürücü hesap ekranı için başlık, kart, metin ve form kontrastı tanımlıdır',
  driver.includes('driver-account-title') &&
  driver.includes('#FFFEFB!important;color:#34332F!important') &&
  driver.includes('input::placeholder'));
check('Her iki uygulamanın mevcut vektör logosu keskinleştirilmiş; yeni logo ile değiştirilmemiştir',
  driver.includes('shape-rendering:geometricPrecision') &&
  passenger.includes('shape-rendering:geometricPrecision') &&
  driver.includes('class="hiro-mark"') && passenger.includes('class="hiro-mark"'));
check('Yolcu tarafındaki ortak açık tema ve okunabilir tipografi düzenlemeleri korunur',
  passenger.includes('herotaksi-passenger-typography-contrast-v1') &&
  passenger.includes('herotaksi-20261217-soft-passenger-ui'));
process.exit(summary() ? 1 : 0);
