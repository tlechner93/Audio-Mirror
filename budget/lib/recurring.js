// A bill is something charged about once a month, for a similar amount, in at
// least 3 of the 6 months ending with `month`.
export function recurringBills(db, month) {
  const [y, m] = month.split('-').map(Number);
  const from = new Date(Date.UTC(y, m - 6, 1)).toISOString().slice(0, 7);
  const rows = db.prepare(`
    SELECT name, date, amount, COALESCE(user_category, category) AS category FROM transactions
    WHERE amount > 0 AND pending = 0 AND substr(date,1,7) BETWEEN ? AND ?
      AND COALESCE(user_category, category) NOT IN ('Income','Transfer')
    ORDER BY date`).all(from, month);
  const byName = Map.groupBy(rows, (r) => r.name);
  const bills = [];
  for (const [name, list] of byName) {
    const months = new Set(list.map((r) => r.date.slice(0, 7))).size;
    if (months < 3 || list.length > months * 1.5) continue;
    const sorted = list.map((r) => r.amount).sort((a, b) => a - b);
    const typical = sorted[Math.floor(sorted.length / 2)];
    if (list.filter((r) => Math.abs(r.amount - typical) <= typical * 0.2).length < list.length * 0.8) continue;
    const last = list.at(-1);
    bills.push({ name, amount: typical, day: Number(last.date.slice(8)), category: last.category, last: last.date });
  }
  return bills.sort((a, b) => b.amount - a.amount);
}
