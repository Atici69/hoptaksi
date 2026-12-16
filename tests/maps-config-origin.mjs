// /api/maps-config Origin policy regression tests.
// No test API key is supplied: the expected 503 proves the request passed Origin validation.
import worker from '../server/worker.js';
import { check, summary } from './lib.mjs';

const endpoint = 'https://app.herotaksi.com.tr/api/maps-config';
async function status(headers = {}) {
  const response = await worker.fetch(new Request(endpoint, { method: 'GET', headers }), {});
  const body = await response.json();
  return { status: response.status, code: body.code || '', error: body.error || '' };
}

console.log('— Google Maps config Origin policy');
const missing = await status();
check('Origin başlığı yoksa istek Origin kontrolünden geçer', missing.status === 503 && missing.code === 'MAPS_NOT_CONFIGURED', JSON.stringify(missing));

const opaque = await status({ Origin: 'null' });
check('Origin null ise istek Origin kontrolünden geçer', opaque.status === 503 && opaque.code === 'MAPS_NOT_CONFIGURED', JSON.stringify(opaque));

const same = await status({ Origin: 'https://app.herotaksi.com.tr', 'Sec-Fetch-Site': 'same-origin' });
check('Aynı origin kabul edilir', same.status === 503 && same.code === 'MAPS_NOT_CONFIGURED', JSON.stringify(same));

const foreign = await status({ Origin: 'https://preview.example.test' });
check('Açıkça farklı origin 403 alır', foreign.status === 403, JSON.stringify(foreign));

const malformed = await status({ Origin: 'not-an-origin' });
check('Bozuk Origin başlığı 403 alır', malformed.status === 403, JSON.stringify(malformed));

const opaqueCrossSite = await status({ 'Sec-Fetch-Site': 'cross-site' });
check('Origin yoksa Sec-Fetch-Site tek başına isteği reddetmez', opaqueCrossSite.status === 503 && opaqueCrossSite.code === 'MAPS_NOT_CONFIGURED', JSON.stringify(opaqueCrossSite));

process.exit(summary() ? 1 : 0);
