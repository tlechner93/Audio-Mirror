import { createHash } from 'node:crypto';
import { guess } from './categories.js';

export function parseCsv(text) {
  const rows = [];
  let row = [], field = '', quoted = false;
  const s = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((f) => f.trim()));
}

export function isoDate(v) {
  let m = v.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  let y, mo, d;
  if (m) [, y, mo, d] = m;
  else if ((m = v.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/))) {
    [, mo, d, y] = m;
    if (y.length === 2) y = '20' + y;
  } else return null;
  const iso = `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`;
  const parsed = new Date(iso + 'T00:00:00Z');
  return !Number.isNaN(+parsed) && parsed.toISOString().startsWith(iso) ? iso : null;
}

function money(v = '') {
  const t = v.replace(/[$,\s]/g, '');
  if (!t) return null;
  const neg = /^\(.*\)$/.test(t);
  const n = Number(neg ? t.slice(1, -1) : t);
  return Number.isFinite(n) ? Math.round((neg ? -n : n) * 100) : null;
}

// spendingSign: how this bank writes a purchase in a single "Amount" column.
export function readStatement(text, accountId, spendingSign = 'negative') {
  const [head, ...rows] = parseCsv(text);
  if (!head) throw userError('The file is empty.');
  const col = (...names) => {
    const h = head.map((x) => x.trim().toLowerCase());
    for (const n of names) { const i = h.indexOf(n); if (i >= 0) return i; }
    return -1;
  };
  const date = col('date', 'transaction date', 'trans. date', 'posting date', 'posted date');
  const name = col('description', 'name', 'merchant', 'payee', 'memo');
  const amount = col('amount');
  const debit = col('debit'), credit = col('credit');
  if (date < 0 || name < 0 || (amount < 0 && debit < 0)) {
    throw userError('The first row needs Date, Description and Amount (or Debit/Credit) columns.');
  }
  const seen = new Map();
  const out = [];
  let skipped = 0;
  for (const r of rows) {
    const day = isoDate(r[date] ?? '');
    const label = (r[name] ?? '').trim();
    let value = null;
    if (amount >= 0) {
      const n = money(r[amount]);
      if (n != null) value = spendingSign === 'negative' ? -n : n;
    } else {
      const out_ = money(r[debit]), in_ = money(r[credit]);
      if (out_ != null) value = Math.abs(out_);
      else if (in_ != null) value = -Math.abs(in_);
    }
    if (!day || !label || value == null) { skipped++; continue; }
    // Identical rows are numbered, so re-importing a file adds nothing twice.
    const key = `${accountId}|${day}|${label}|${value}`;
    const nth = (seen.get(key) ?? 0) + 1;
    seen.set(key, nth);
    out.push({
      id: 'csv_' + createHash('sha256').update(`${key}|${nth}`).digest('hex').slice(0, 32),
      date: day, name: label, amount: value, category: guess(label, value),
    });
  }
  return { rows: out, skipped };
}

function userError(message) {
  return Object.assign(new Error(message), { expose: true });
}
