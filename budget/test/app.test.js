import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../lib/app.js';
import { readStatement } from '../lib/csv.js';

const config = { password: 'correct horse battery', secret: 'x'.repeat(64), dbPath: ':memory:' };

async function listen(server) {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${server.address().port}`;
}

async function start(t, extra) {
  const app = createApp({ ...config, ...extra });
  const base = await listen(app);
  t.after(() => app.close());
  let cookie = '';
  const api = async (path, body) => {
    const res = await fetch(`${base}/api/${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { cookie, ...(body && { 'Content-Type': 'application/json' }) },
      body: body && JSON.stringify(body),
    });
    cookie = res.headers.get('set-cookie')?.split(';')[0] ?? cookie;
    return { status: res.status, ...(await res.json()) };
  };
  return { api, login: () => api('login', { password: config.password }) };
}

test('refuses weak configuration', () => {
  assert.throws(() => createApp({ ...config, password: 'short' }), /APP_PASSWORD/);
  assert.throws(() => createApp({ ...config, secret: '' }), /APP_SECRET/);
});

test('needs a password, and locks out guessing', async (t) => {
  const { api, login } = await start(t);
  assert.equal((await api('summary?month=2026-01')).status, 401);
  for (let i = 0; i < 10; i++) assert.equal((await api('login', { password: 'nope' })).status, 401);
  assert.equal((await login()).status, 429);
});

test('CSV import, refunds, card payments, budgets and re-import', async (t) => {
  const { api, login } = await start(t);
  await login();
  const csv = 'Date,Description,Amount\n01/03/2026,"Corner Market, Inc",-50.00\n01/03/2026,"Corner Market, Inc",-50.00\n'
    + '01/04/2026,Corner Market refund,10.00\n01/05/2026,Online payment thank you,500.00\nbad,row,x\n';
  const file = { csv, accountName: 'Visa', accountType: 'credit' };
  assert.deepEqual(await api('import', file), { status: 200, added: 4, duplicates: 0, skipped: 1 });
  assert.equal((await api('import', file)).added, 0);
  await api('budget', { category: 'Groceries', amount: '75' });
  const s = await api('summary?month=2026-01');
  assert.equal(s.spending, 9000);
  assert.deepEqual(s.categories, [{ category: 'Groceries', spent: 9000, budget: 7500 }]);
});

test('reads debit/credit columns and rejects impossible dates', () => {
  const { rows, skipped } = readStatement('Transaction Date,Description,Debit,Credit\n2026-02-01,Cafe,4.50,\n2026-02-02,Payroll,,100\n2026-02-30,Cafe,1,\n', 'a');
  assert.deepEqual(rows.map((r) => [r.amount, r.category]), [[450, 'Dining'], [-10000, 'Income']]);
  assert.equal(skipped, 1);
});

test('links a bank through a stand-in Plaid and syncs changes', async (t) => {
  let round = 0;
  const tx = (id, amount, extra) => ({
    transaction_id: id, account_id: 'acc1', date: '2026-01-10', name: 'CAFE 123', merchant_name: 'Cafe',
    amount, pending: false, personal_finance_category: { primary: 'FOOD_AND_DRINK', detailed: 'FOOD_AND_DRINK_COFFEE' }, ...extra,
  });
  const account = { account_id: 'acc1', name: 'Checking', mask: '1234', type: 'depository', balances: { current: 100.1 } };
  const fake = createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const replies = {
      '/item/public_token/exchange': () => ({ item_id: 'item1', access_token: 'access-secret' }),
      '/accounts/get': () => ({ accounts: [account] }),
      '/item/remove': () => ({}),
      '/transactions/sync': () => (round++ === 0
        ? { added: [tx('p1', 4.5, { pending: true })], modified: [], removed: [], accounts: [account], next_cursor: 'c1', has_more: false }
        : { added: [tx('t1', 5.25, { pending_transaction_id: 'p1' })], modified: [], removed: [{ transaction_id: 'p1' }], accounts: [account], next_cursor: 'c2', has_more: false }),
    };
    assert.equal(JSON.parse(raw).client_id, 'id');
    res.end(JSON.stringify(replies[req.url]()));
  });
  const baseUrl = await listen(fake);
  t.after(() => fake.close());
  const { api, login } = await start(t, { plaid: { clientId: 'id', secret: 's', baseUrl } });
  await login();
  assert.equal((await api('exchange', { publicToken: 'public', institution: 'Test Bank' })).added, 1);
  await api('category', { id: 'p1', category: 'Entertainment' });
  await api('sync', {});
  const s = await api('summary?month=2026-01');
  assert.deepEqual(s.transactions.map((x) => [x.id, x.amount, x.category]), [['t1', 525, 'Entertainment']]);
  assert.equal(s.accounts[0].balance, 10010);
  assert.ok(!JSON.stringify(s).includes('access-secret'));
  await api('unlink', { itemId: 'item1' });
  assert.equal((await api('summary?month=2026-01')).transactions.length, 0);
});

test('manual expenses, 12-month history and credit scores', async (t) => {
  const { api, login } = await start(t);
  await login();
  await api('expense', { date: '2025-12-20', name: 'Market', amount: '12.34', category: 'Groceries' });
  assert.equal((await api('score', { date: '2026-01-02', source: 'Experian', score: '900' })).status, 400);
  await api('score', { date: '2026-01-02', source: 'Experian', score: '712' });
  const s = await api('summary?month=2026-01');
  assert.equal(s.history.length, 12);
  assert.deepEqual(s.history[10], { month: '2025-12', spending: 1234, income: 0 });
  assert.equal(s.scores[0].score, 712);
  const dec = await api('summary?month=2025-12');
  await api('expense/delete', { id: dec.transactions[0].id });
  assert.equal((await api('summary?month=2025-12')).transactions.length, 0);
});

test('finds monthly bills and exports safely', async (t) => {
  const app = createApp(config);
  const base = await listen(app);
  t.after(() => app.close());
  const login = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: config.password }) });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const csv = 'Date,Description,Amount\n2026-01-05,Gym,-30\n2026-02-05,Gym,-30\n2026-03-05,Gym,-31\n'
    + '2026-01-02,=HYPERLINK(1),-5\n2026-02-09,Cafe,-4\n2026-03-01,Cafe,-40\n2026-03-02,Cafe,-12\n';
  await fetch(`${base}/api/import`, { method: 'POST', headers: { cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ csv, accountName: 'A' }) });
  const s = await (await fetch(`${base}/api/summary?month=2026-03`, { headers: { cookie } })).json();
  assert.deepEqual(s.bills.map((b) => [b.name, b.amount, b.day]), [['Gym', 3000, 5]]);
  assert.equal((await fetch(`${base}/api/export`)).status, 401);
  const out = await (await fetch(`${base}/api/export`, { headers: { cookie } })).text();
  assert.match(out, /"'=HYPERLINK\(1\)",-5\.00/);
});
