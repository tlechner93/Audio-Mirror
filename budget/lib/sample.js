import { transaction } from './db.js';

const PLAN = [
  // [day, name, cents, category, account]
  [1, 'Sample: Paycheck', -240000, 'Income', 'chk'], [15, 'Sample: Paycheck', -240000, 'Income', 'chk'],
  [1, 'Sample: Rent', 145000, 'Bills & Utilities', 'chk'], [5, 'Sample: Electric Co', 8450, 'Bills & Utilities', 'chk'],
  [3, 'Sample: Grocery Store', 11230, 'Groceries', 'card'], [10, 'Sample: Grocery Store', 9715, 'Groceries', 'card'],
  [19, 'Sample: Grocery Store', 13480, 'Groceries', 'card'], [6, 'Sample: Coffee Shop', 675, 'Dining', 'card'],
  [12, 'Sample: Pizza Place', 3240, 'Dining', 'card'], [21, 'Sample: Restaurant', 6890, 'Dining', 'card'],
  [8, 'Sample: Gas Station', 4820, 'Transportation', 'card'], [14, 'Sample: Streaming', 1599, 'Entertainment', 'card'],
  [17, 'Sample: Online Store', 7599, 'Shopping', 'card'], [23, 'Sample: Card payment', 45000, 'Transfer', 'chk'],
];

export function loadSample(db, today = new Date()) {
  transaction(db, () => {
    const acct = db.prepare(`INSERT OR IGNORE INTO accounts (id, name, mask, type, balance, credit_limit, source)
      VALUES (?,?,?,?,?,?,'sample')`);
    acct.run('sample_chk', 'Sample Checking', '0000', 'depository', 325000, null);
    acct.run('sample_card', 'Sample Credit Card', '1111', 'credit', 48230, 300000);
    const tx = db.prepare(`INSERT OR IGNORE INTO transactions
      (id, account_id, date, name, amount, category) VALUES (?,?,?,?,?,?)`);
    for (let back = 0; back < 3; back++) {
      const first = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - back, 1));
      PLAN.forEach(([day, name, amount, category, a], i) => {
        if (back === 0 && day > today.getUTCDate()) return;
        const date = `${first.toISOString().slice(0, 8)}${String(day).padStart(2, '0')}`;
        tx.run(`sample_${date}_${i}`, `sample_${a}`, date, name, amount, category);
      });
    }
    const budget = db.prepare('INSERT OR IGNORE INTO budgets VALUES (?,?)');
    for (const [c, a] of [['Groceries', 40000], ['Dining', 15000], ['Transportation', 12000],
      ['Bills & Utilities', 160000], ['Shopping', 10000]]) budget.run(c, a);
  });
}
