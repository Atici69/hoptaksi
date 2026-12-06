# Testler

Sunucunun birebir kopyası (`natro/` Node.js sürümü, yerel SQLite) üzerinde çalışır; canlı sunucuya dokunmaz.

```bash
bash natro/build.sh /tmp/ht && cd /tmp/ht/app
TRIP_TEST=1 SIPAY_TEST=1 IYZICO_TEST=1 ADMIN_PASSWORD=testpass123 DB_PATH=/tmp/ht/t.db PORT=3911 node app.cjs &
cd - && node tests/func.mjs && node tests/dispatch.mjs && node tests/stops.mjs && node tests/meter.mjs && node tests/members.mjs && node tests/payment.mjs && node tests/wallet.mjs   # işlev, güvenlik, çağrı dağıtımı, ara durak, yolculuk ölçümü, yolcu yönetimi, nakit / kart ödeme, bakiye
node tests/e2e.mjs                                       # Chrome ile yolcu + sürücü uçtan uca
RIDE_IP_LIMIT=100000 D=60 P=500 node tests/load.mjs      # yük testi (temiz veritabanıyla)
```
