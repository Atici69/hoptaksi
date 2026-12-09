import { spawnSync } from 'node:child_process';
import { pbkdf2Sync } from 'node:crypto';
import { check, summary } from './lib.mjs';

console.log('— Yerel PBKDF2 secret üreticisi');
const password = 'HeroTaksi-Test-2026!';
const run = spawnSync(process.execPath, ['tools/hash-password.mjs'], { input: password + '\n', encoding: 'utf8' });
const hashMatch = String(run.stdout || '').match(/(pbkdf2\$100000\$[a-f0-9]{32}\$[a-f0-9]{64})/);
const hash = hashMatch ? hashMatch[1] : '';
const parts = hash.split('
const valid = run.status === 0 && parts.length === 4 && parts[0] === 'pbkdf2' &&
  parts[1] === '100000' && /^[a-f0-9]{32}$/.test(parts[2]) &&
  pbkdf2Sync(password, parts[2], 100000, 32, 'sha256').toString('hex') === parts[3];
check('Üretilen hash Worker PBKDF2 formatıyla doğrulanır', valid, String(run.stderr || '').slice(0, 200));
const short = spawnSync(process.execPath, ['tools/hash-password.mjs'], { input: 'short\n', encoding: 'utf8' });
check('Zayıf kısa parola reddedilir', short.status !== 0);
process.exit(summary() ? 1 : 0);
);
const valid = run.status === 0 && parts.length === 4 && parts[0] === 'pbkdf2' &&
  parts[1] === '100000' && /^[a-f0-9]{32}$/.test(parts[2]) &&
  pbkdf2Sync(password, parts[2], 100000, 32, 'sha256').toString('hex') === parts[3];
check('Üretilen hash Worker PBKDF2 formatıyla doğrulanır', valid, String(run.stderr || '').slice(0, 200));
const short = spawnSync(process.execPath, ['tools/hash-password.mjs'], { input: 'short\n', encoding: 'utf8' });
check('Zayıf kısa parola reddedilir', short.status !== 0);
process.exit(summary() ? 1 : 0);
