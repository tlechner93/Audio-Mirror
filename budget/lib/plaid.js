import { transaction } from './db.js';
import { fromPlaid } from './categories.js';

export function plaidClient({ clientId, secret, env = 'sandbox', baseUrl }) {
  const base = baseUrl ?? `https://${env === 'production' ? 'production' : 'sandbox'}.plaid.com`;
  return async function call(path, body = {}) {
    const res = await fetch(base + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_id: clientId, secret, ...body }),
      signal: AbortSignal.timeout(30_000),
    });
    const data = await res.json();
    if (!res.ok) {
      const err = new Error(data.error_message || `Plaid request failed (${res.status})`);
      err.code = data.error_code;
      err.expose = true;
      throw err;
    }
    return data;
  };
}

export const cents = (n) => (n == null ? null : Math.round(n * 100));

export function saveAccounts(db, itemId, accounts) {
  const upsert = db.prepare(`
    INSERT INTO accounts (id, item_id, name, mask, type, balance, credit_limit, source) VALUES (?,?,?,?,?,?,?,'plaid')
    ON CONFLICT(id) DO UPDATE SET name=excluded.name, balance=excluded.balance,
      credit_limit=excluded.credit_limit`);
  for (const a of accounts) {
    upsert.run(a.account_id, itemId, a.name, a.mask ?? null, a.type, cents(a.balances?.current),
      cents(a.balances?.limit));
  }
}

// Collect every page before writing anything, so a failure half way leaves the
// old cursor in place and the next sync simply retries.
async function fetchChanges(call, token, cursor) {
  for (let attempt = 0; ; attempt++) {
    const out = { added: [], modified: [], removed: [], accounts: [], cursor };
    try {
      let more = true;
      while (more) {
        const page = await call('/transactions/sync', {
          access_token: token, cursor: out.cursor || undefined, count: 500,
        });
        out.added.push(...page.added);
        out.modified.push(...page.modified);
        out.removed.push(...page.removed);
        out.accounts = page.accounts ?? out.accounts;
        out.cursor = page.next_cursor;
        more = page.has_more;
      }
      return out;
    } catch (e) {
      if (e.code !== 'TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION' || attempt >= 2) throw e;
    }
  }
}

export async function syncItem(db, call, secrets, item) {
  const changes = await fetchChanges(call, secrets.open(item.token), item.cursor);
  return transaction(db, () => {
    saveAccounts(db, item.id, changes.accounts);
    const previous = db.prepare('SELECT user_category FROM transactions WHERE id=?');
    const rule = db.prepare('SELECT category FROM rules WHERE name=?');
    const upsert = db.prepare(`
      INSERT INTO transactions (id, account_id, date, name, amount, category, user_category, pending)
      VALUES (?,?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET date=excluded.date, name=excluded.name,
        amount=excluded.amount, category=excluded.category, pending=excluded.pending`);
    for (const t of [...changes.added, ...changes.modified]) {
      const name = t.merchant_name || t.name;
      // A posted transaction replaces its pending one: keep your category choice.
      const carried = t.pending_transaction_id && previous.get(t.pending_transaction_id)?.user_category;
      upsert.run(t.transaction_id, t.account_id, t.date, name, cents(t.amount),
        fromPlaid(t.personal_finance_category), carried || rule.get(name)?.category || null,
        t.pending ? 1 : 0);
    }
    const del = db.prepare('DELETE FROM transactions WHERE id=?');
    for (const r of changes.removed) del.run(r.transaction_id);
    db.prepare('UPDATE items SET cursor=?, error=NULL, synced_at=? WHERE id=?')
      .run(changes.cursor, new Date().toISOString(), item.id);
    return { added: changes.added.length, modified: changes.modified.length, removed: changes.removed.length };
  });
}
