// Creates .env by asking a few questions. Run: npm run setup
import { createInterface } from 'node:readline/promises';
import { existsSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const file = fileURLToPath(new URL('./.env', import.meta.url));
if (existsSync(file)) {
  console.log('.env already exists. Edit it in a text editor to change settings.');
  process.exit(0);
}
const rl = createInterface({ input: process.stdin, output: process.stdout });
const lines = rl[Symbol.asyncIterator]();
async function ask(question) {
  process.stdout.write(question);
  const { value, done } = await lines.next();
  if (done) process.exit(1);
  return value.trim();
}

let password = '';
while (password.length < 12 || /["\r\n]/.test(password)) {
  password = await ask('Choose an app password (12+ characters, no double quotes): ');
}
console.log('\nPlaid keys let the app link your bank. Press Enter to skip for now.');
const clientId = await ask('Plaid client ID: ');
const secret = clientId ? await ask('Plaid secret: ') : '';
const env = clientId && (await ask('Are these production (real bank) keys? (y/N): ')).toLowerCase() === 'y'
  ? 'production' : 'sandbox';
rl.close();

writeFileSync(file, `APP_PASSWORD="${password}"
APP_SECRET=${randomBytes(32).toString('hex')}
PLAID_CLIENT_ID=${clientId}
PLAID_SECRET=${secret}
PLAID_ENV=${env}
PLAID_REDIRECT_URI=
PORT=3000
HOST=127.0.0.1
`, { mode: 0o600 });
console.log('\nSaved .env. Keep a copy somewhere safe. Now run: npm start');
