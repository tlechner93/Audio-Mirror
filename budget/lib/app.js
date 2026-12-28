import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomBytes, randomUUID, timingSafeEqual, createHash } from 'node:crypto';
import { openDb, transaction } from './db.js';
import { box } from './secrets.js';
import { plaidClient, saveAccounts, syncItem, cents } from './plaid.js';
import { CATEGORIES, NOT_SPENDING } from './categories.js';
import { readStatement, isoDate } from './csv.js';
import { loadSample } from './sample.js';
import { recurringBills } from './recurring.js';

const STATIC = {
  '/': ['index.html', 'text/html'],
  '/app.js': ['app.js', 'text/javascript'],
  '/style.css': ['style.css', 'text/css'],
  '/manifest.webmanifest': ['manifest.webmanifest', 'application/manifest+json'],
  '/icon.svg': ['icon.svg', 'image/svg+xml'],
  '/icon-180.png': ['icon-180.png', 'image/png'],
  '/icon-512.png': ['icon-512.png', 'image/png'],
};
const CSP = [
  "default-src 'self'",
  "script-src 'self' https://cdn.plaid.com",
  'frame-src https://cdn.plaid.com',
  "connect-src 'self' https://production.plaid.com https://sandbox.plaid.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "frame-ancestors 'none'",
].join('; ');
const SESSION_MS = 12 * 60 * 60 * 1000;

const fail = (status, message) => Object.assign(new Error(message), { status, expose: true });
const same = (a, b) => timingSafeEqual(
  createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());

export function createApp(config) {
  const { password, secret, dbPath, plaid, redirectUri } = config;
  if (!password || password.length < 12) throw new Error('Set APP_PASSWORD to at least 12 characters.');
  if (!secret || secret.length < 32) throw new Error('Set APP_SECRET to at least 32 characters.');

  const db = openDb(dbPath);
  const secrets = box(secret);
  const call = plaid?.clientId && plaid?.secret ? plaidClient(plaid) : null;
  const sessions = new Map();
  const failures = [];
  const needPlaid = () => {
    if (!call) throw fail(400, 'Bank linking is not set up: add your Plaid keys to .env and restart.');
    return call;
  };
  const getItem = (id) => db.prepare('SELECT * FROM items WHERE id=?').get(id) ?? (() => { throw fail(404, 'Unknown bank.'); })();

  let queue = Promise.resolve();
  function syncAll() {
    const run = queue.then(async () => {
      const results = [];
      for (const item of db.prepare('SELECT * FROM items').all()) results.push(await syncOne(item));
      return results;
    });
    queue = run.catch(() => {});
    return run;
  }

  function exportCsv() {
    // A leading =, +, - or @ would be run as a formula by spreadsheet apps.
    const text = (v) => `"${String(v).replace(/^[=+\-@\t\r]/, "'$&").replaceAll('"', '""')}"`;
    const rows = db.prepare(`
      SELECT t.date, t.name, t.amount, COALESCE(t.user_category, t.category) AS category, a.name AS account
      FROM transactions t JOIN accounts a ON a.id = t.account_id ORDER BY t.date`).all();
    return ['Date,Description,Amount,Category,Account', ...rows.map((r) =>
      [r.date, text(r.name), (-r.amount / 100).toFixed(2), text(r.category), text(r.account)].join(','))]
      .join('\r\n') + '\r\n';
  }

  async function syncOne(item) {
    try {
      return { institution: item.institution, ...(await syncItem(db, needPlaid(), secrets, item)) };
    } catch (e) {
      db.prepare('UPDATE items SET error=? WHERE id=?').run(e.code || 'SYNC_FAILED', item.id);
      return { institution: item.institution, error: e.expose ? e.message : 'Sync failed.' };
    }
  }

  function summary(month) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw fail(400, 'Month must look like 2026-01.');
    const transactions = db.prepare(`
      SELECT t.id, t.date, t.name, t.amount, t.pending, t.account_id, a.name AS account,
             COALESCE(t.user_category, t.category) AS category
      FROM transactions t JOIN accounts a ON a.id = t.account_id
      WHERE substr(t.date,1,7) = ? ORDER BY t.date DESC, t.name`).all(month);
    const spent = {};
    let spending = 0, income = 0;
    for (const t of transactions) {
      if (t.category === 'Income') income -= t.amount;
      if (NOT_SPENDING.includes(t.category)) continue;
      // Refunds are negative and reduce the category they came from.
      spent[t.category] = (spent[t.category] ?? 0) + t.amount;
      spending += t.amount;
    }
    const budgets = Object.fromEntries(
      db.prepare('SELECT * FROM budgets').all().map((b) => [b.category, b.amount]));
    const categories = CATEGORIES.filter((c) => !NOT_SPENDING.includes(c) && (spent[c] || budgets[c]))
      .map((c) => ({ category: c, spent: spent[c] ?? 0, budget: budgets[c] ?? null }))
      .sort((a, b) => b.spent - a.spent);
    return {
      month, spending, income, categories, transactions,
      budgeted: Object.values(budgets).reduce((a, b) => a + b, 0),
      accounts: db.prepare('SELECT id, name, mask, type, balance, credit_limit, source, item_id FROM accounts ORDER BY name').all(),
      history: history(month),
      bills: recurringBills(db, month),
      scores: db.prepare('SELECT * FROM scores ORDER BY date, source').all(),
      items: db.prepare('SELECT id, institution, error, synced_at FROM items').all(),
      allCategories: CATEGORIES,
      plaidReady: Boolean(call),
      redirectUri: redirectUri || null,
    };
  }

  // The 12 months ending with the chosen one, oldest first.
  function history(month) {
    const [y, m] = month.split('-').map(Number);
    const months = Array.from({ length: 12 }, (_, i) =>
      new Date(Date.UTC(y, m - 12 + i, 1)).toISOString().slice(0, 7));
    const totals = db.prepare(`
      SELECT substr(date,1,7) AS month,
        SUM(CASE WHEN COALESCE(user_category, category) NOT IN ('Income','Transfer') THEN amount ELSE 0 END) AS spending,
        -SUM(CASE WHEN COALESCE(user_category, category) = 'Income' THEN amount ELSE 0 END) AS income
      FROM transactions WHERE substr(date,1,7) BETWEEN ? AND ? GROUP BY 1`).all(months[0], month);
    return months.map((key) => ({ month: key, spending: 0, income: 0, ...totals.find((t) => t.month === key) }));
  }

  const routes = {
    'GET /api/summary': (_body, url) => summary(url.searchParams.get('month') ?? ''),

    'POST /api/link-token': async ({ itemId }) => {
      const request = {
        client_name: 'My Budget', language: 'en', country_codes: ['US'],
        user: { client_user_id: 'owner' },
        ...(redirectUri && { redirect_uri: redirectUri }),
      };
      // With an access token, Plaid Link repairs an expired bank login instead of adding one.
      if (itemId) request.access_token = secrets.open(getItem(itemId).token);
      else Object.assign(request, { products: ['transactions'], transactions: { days_requested: 730 } });
      const { link_token } = await needPlaid()('/link/token/create', request);
      return { link_token };
    },

    'POST /api/exchange': async ({ publicToken, institution }) => {
      const p = needPlaid();
      const got = await p('/item/public_token/exchange', { public_token: String(publicToken) });
      db.prepare('INSERT INTO items (id, institution, token) VALUES (?,?,?)')
        .run(got.item_id, String(institution || 'Bank').slice(0, 80), secrets.seal(got.access_token));
      const { accounts } = await p('/accounts/get', { access_token: got.access_token });
      saveAccounts(db, got.item_id, accounts);
      return syncOne(getItem(got.item_id));
    },

    'POST /api/sync': async () => ({ results: await syncAll() }),

    'POST /api/unlink': async ({ itemId }) => {
      const item = getItem(itemId);
      // Revoke at Plaid first: if that fails, keep the token so you can try again.
      await needPlaid()('/item/remove', { access_token: secrets.open(item.token) });
      db.prepare('DELETE FROM items WHERE id=?').run(item.id);
      return { ok: true };
    },

    'POST /api/category': ({ id, category, always }) => {
      if (!CATEGORIES.includes(category)) throw fail(400, 'Unknown category.');
      const t = db.prepare('SELECT name FROM transactions WHERE id=?').get(String(id));
      if (!t) throw fail(404, 'Unknown transaction.');
      transaction(db, () => {
        if (always) {
          db.prepare(`INSERT INTO rules VALUES (?,?)
            ON CONFLICT(name) DO UPDATE SET category=excluded.category`).run(t.name, category);
          db.prepare('UPDATE transactions SET user_category=? WHERE name=?').run(category, t.name);
        } else {
          db.prepare('UPDATE transactions SET user_category=? WHERE id=?').run(category, String(id));
        }
      });
      return { ok: true };
    },

    'POST /api/budget': ({ category, amount }) => {
      if (!CATEGORIES.includes(category) || NOT_SPENDING.includes(category)) throw fail(400, 'Unknown category.');
      const value = cents(Number(amount));
      if (!Number.isFinite(value) || value < 0) throw fail(400, 'Enter an amount of 0 or more.');
      if (value === 0) db.prepare('DELETE FROM budgets WHERE category=?').run(category);
      else db.prepare(`INSERT INTO budgets VALUES (?,?)
        ON CONFLICT(category) DO UPDATE SET amount=excluded.amount`).run(category, value);
      return { ok: true };
    },

    'POST /api/expense': ({ date, name, amount, category }) => {
      const day = isoDate(String(date ?? ''));
      const label = String(name ?? '').trim().slice(0, 120);
      const value = cents(Number(amount));
      if (!day || !label || !(value > 0)) throw fail(400, 'Enter a date, a description and an amount above 0.');
      if (!CATEGORIES.includes(category)) throw fail(400, 'Unknown category.');
      transaction(db, () => {
        db.prepare(`INSERT OR IGNORE INTO accounts (id, name, type, source)
          VALUES ('manual', 'Cash & manual', 'other', 'manual')`).run();
        db.prepare(`INSERT INTO transactions (id, account_id, date, name, amount, category)
          VALUES (?, 'manual', ?, ?, ?, ?)`).run(`manual_${randomUUID()}`, day, label, value, category);
      });
      return { ok: true };
    },

    // Only hand-entered rows can be deleted: bank rows would just come back.
    'POST /api/expense/delete': ({ id }) => {
      db.prepare("DELETE FROM transactions WHERE id=? AND account_id='manual'").run(String(id));
      return { ok: true };
    },

    'POST /api/score': ({ date, source, score, remove }) => {
      const day = isoDate(String(date ?? ''));
      const from = String(source ?? '').trim().slice(0, 40);
      if (!day || !from) throw fail(400, 'Enter a date and where the score came from.');
      if (remove) {
        db.prepare('DELETE FROM scores WHERE date=? AND source=?').run(day, from);
        return { ok: true };
      }
      const value = Number(score);
      if (!Number.isInteger(value) || value < 300 || value > 850) throw fail(400, 'Scores run from 300 to 850.');
      db.prepare(`INSERT INTO scores VALUES (?,?,?)
        ON CONFLICT(date, source) DO UPDATE SET score=excluded.score`).run(day, from, value);
      return { ok: true };
    },

    'POST /api/import': ({ csv, accountName, accountType, spendingSign }) => {
      const name = String(accountName || '').trim().slice(0, 80);
      if (!name) throw fail(400, 'Name the account this file came from.');
      const type = accountType === 'credit' ? 'credit' : 'depository';
      const accountId = 'csv_' + createHash('sha256').update(name.toLowerCase()).digest('hex').slice(0, 16);
      const { rows, skipped } = readStatement(String(csv || ''), accountId, spendingSign);
      let added = 0;
      transaction(db, () => {
        db.prepare(`INSERT OR IGNORE INTO accounts (id, name, type, source) VALUES (?,?,?,'csv')`)
          .run(accountId, name, type);
        const rule = db.prepare('SELECT category FROM rules WHERE name=?');
        const ins = db.prepare(`INSERT OR IGNORE INTO transactions
          (id, account_id, date, name, amount, category, user_category) VALUES (?,?,?,?,?,?,?)`);
        for (const r of rows) {
          added += Number(ins.run(r.id, accountId, r.date, r.name, r.amount, r.category,
            rule.get(r.name)?.category ?? null).changes);
        }
      });
      return { added, duplicates: rows.length - added, skipped };
    },

    'POST /api/sample': ({ remove }) => {
      if (remove) db.exec("DELETE FROM accounts WHERE source='sample'");
      else loadSample(db);
      return { ok: true };
    },
  };

  async function readJson(req) {
    if (!req.headers['content-type']?.startsWith('application/json')) throw fail(415, 'JSON only.');
    const chunks = [];
    let size = 0;
    for await (const c of req) {
      if ((size += c.length) > 5_000_000) throw fail(413, 'File too large (5 MB limit).');
      chunks.push(c);
    }
    try {
      const body = JSON.parse(Buffer.concat(chunks).toString() || '{}');
      if (body && typeof body === 'object') return body;
    } catch { /* reported below */ }
    throw fail(400, 'Bad request.');
  }

  const sessionOf = (req) => /(?:^|;\s*)session=([a-f0-9]{64})/.exec(req.headers.cookie ?? '')?.[1];
  const cookie = (req, value, seconds) =>
    `session=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${seconds}` +
    (req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '');

  async function handle(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const json = (status, data, headers = {}) => {
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers });
      res.end(JSON.stringify(data));
    };
    if (req.method === 'GET' && STATIC[url.pathname]) {
      const [file, type] = STATIC[url.pathname];
      const body = await readFile(new URL(`../public/${file}`, import.meta.url));
      res.writeHead(200, {
        'Content-Type': type === 'image/png' ? type : `${type}; charset=utf-8`, 'Content-Security-Policy': CSP,
        'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
      });
      return res.end(body);
    }
    if (req.method === 'POST' && url.pathname === '/api/login') {
      const { password: given } = await readJson(req);
      while (failures.length && failures[0] < Date.now() - 15 * 60_000) failures.shift();
      if (failures.length >= 10) throw fail(429, 'Too many tries. Wait 15 minutes.');
      if (!same(String(given ?? ''), password)) {
        failures.push(Date.now());
        throw fail(401, 'Wrong password.');
      }
      const id = randomBytes(32).toString('hex');
      sessions.set(id, Date.now() + SESSION_MS);
      return json(200, { ok: true }, { 'Set-Cookie': cookie(req, id, SESSION_MS / 1000) });
    }
    const id = sessionOf(req);
    if (!(sessions.get(id) > Date.now())) throw fail(401, 'Please sign in.');
    if (req.method === 'POST' && url.pathname === '/api/logout') {
      sessions.delete(id);
      return json(200, { ok: true }, { 'Set-Cookie': cookie(req, '', 0) });
    }
    if (req.method === 'GET' && url.pathname === '/api/export') {
      res.writeHead(200, {
        'Content-Type': 'text/csv; charset=utf-8', 'Cache-Control': 'no-store',
        'Content-Disposition': 'attachment; filename="budget-transactions.csv"',
      });
      return res.end(exportCsv());
    }
    const route = routes[`${req.method} ${url.pathname}`];
    if (!route) throw fail(404, 'Not found.');
    const body = req.method === 'POST' ? await readJson(req) : {};
    return json(200, await route(body, url));
  }

  const server = createServer((req, res) => {
    handle(req, res).catch((e) => {
      if (!e.expose) console.error(e);
      if (res.headersSent) return res.end();
      res.writeHead(e.status ?? (e.expose ? 400 : 500), { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: e.expose ? e.message : 'Something went wrong.' }));
    });
  });
  let timer;
  if (call) {
    const refresh = () => syncAll().catch((e) => console.error('Automatic refresh failed:', e.message));
    server.once('listening', () => {
      refresh();
      timer = setInterval(refresh, 6 * 60 * 60 * 1000);
    });
  }
  server.on('close', () => { clearInterval(timer); db.close(); });
  return server;
}
