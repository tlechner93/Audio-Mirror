import { fileURLToPath } from 'node:url';
import { createApp } from './lib/app.js';

const env = process.env;
let server;
try {
  server = createApp({
    password: env.APP_PASSWORD,
    secret: env.APP_SECRET,
    dbPath: env.DB_PATH || fileURLToPath(new URL('./data/budget.db', import.meta.url)),
    plaid: { clientId: env.PLAID_CLIENT_ID, secret: env.PLAID_SECRET, env: env.PLAID_ENV },
    redirectUri: env.PLAID_REDIRECT_URI,
  });
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
const port = Number(env.PORT) || 3000;
const host = env.HOST || '127.0.0.1';
server.listen(port, host, () => console.log(`Budget app on http://${host}:${port}`));
