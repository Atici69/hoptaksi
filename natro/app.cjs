// HeroTaksi · Natro cPanel "Setup Node.js App" (Phusion Passenger) başlangıç dosyası.
// Passenger uygulamayı require() ile başlattığı için bu dosya CommonJS'tir; asıl sunucu
// (server.js, ES modülü) dinamik import ile yüklenir.
// cPanel'de "Application startup file" alanına: app.cjs
'use strict';

const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 13)) {
  console.error('HeroTaksi en az Node.js 22.13 ister (yerleşik SQLite için); bu sunucuda ' +
    process.versions.node + ' var. cPanel › Setup Node.js App bölümünden Node.js 22 veya üstünü seçin.');
  process.exit(1);
}
process.env.NODE_ENV = process.env.NODE_ENV || 'production';

import('./server.js')
  .then(({ start }) => start(process.env.PORT || 3000))
  .catch((e) => { console.error('HeroTaksi başlatılamadı:', e); process.exit(1); });
