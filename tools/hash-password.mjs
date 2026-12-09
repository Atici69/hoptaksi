#!/usr/bin/env node
// Generate the exact PBKDF2 format used by HeroTaksi's Cloudflare Workers.
// Password is read interactively (not passed as a command-line argument).
import { pbkdf2Sync, randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';

const rl = createInterface({ input: stdin, output: stdout });
try {
  const password = await rl.question('Parola (en az 12, en fazla 200 karakter): ');
  if (password.length < 12 || password.length > 200) {
    throw new Error('Parola 12–200 karakter arasında olmalı.');
  }
  const salt = randomBytes(16).toString('hex');
  const hash = pbkdf2Sync(password, salt, 100000, 32, 'sha256').toString('hex');
  stdout.write('pbkdf2$100000$' + salt + '$' + hash + '\n');
} catch (error) {
  console.error(error.message || 'Hash üretilemedi.');
  process.exitCode = 1;
} finally {
  rl.close();
}
