const $ = (id) => document.getElementById(id);
const money = (c) => (c / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
let data;

// Bank-supplied text is only ever set as textContent, never parsed as HTML.
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function say(text) {
  $('message').textContent = text;
  clearTimeout(say.timer);
  say.timer = setTimeout(() => ($('message').textContent = ''), 8000);
}

async function api(path, body) {
  const res = await fetch('/api/' + path, body && {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const out = await res.json();
  if (res.status === 401 && path !== 'login') showLogin();
  if (!res.ok) throw new Error(out.error);
  return out;
}

const run = (fn) => async (event) => {
  event?.preventDefault?.();
  try { await fn(event); } catch (e) { say(e.message); }
};

function showLogin() {
  $('login').hidden = false;
  $('app').hidden = true;
}

async function refresh() {
  data = await api('summary?month=' + $('month').value);
  $('login').hidden = true;
  $('app').hidden = false;
  $('spending').textContent = money(data.spending);
  $('income').textContent = money(data.income);
  $('budgeted').textContent = money(data.budgeted);

  $('categories').replaceChildren(...data.categories.map((c) => {
    const over = c.budget != null && c.spent > c.budget;
    const status = c.budget == null ? 'no budget'
      : over ? `over by ${money(c.spent - c.budget)}` : `${money(c.budget - c.spent)} left`;
    const li = el('li', { className: over ? 'over' : '' },
      el('div', { className: 'line' }, el('b', {}, c.category),
        el('span', {}, c.budget == null ? money(c.spent) : `${money(c.spent)} of ${money(c.budget)}`)),
      el('small', {}, status));
    if (c.budget != null) li.append(el('progress', { max: c.budget, value: Math.max(0, c.spent) }));
    return li;
  }));
  if (!data.categories.length) $('categories').append(el('li', {}, 'No spending or budgets for this month yet.'));

  for (const form of ['budget', 'expense']) {
    const select = $(form).elements.category;
    if (!select.options.length) {
      select.append(...data.allCategories.filter((c) => c !== 'Income' && c !== 'Transfer')
        .map((c) => el('option', {}, c)));
    }
  }
  drawHistory();
  drawBills();
  drawScores();

  $('accounts').replaceChildren(...data.accounts.map((a) => el('li', { className: 'line' },
    el('span', {}, a.mask ? `${a.name} ··${a.mask}` : a.name),
    el('span', {}, a.balance == null ? '' : `${money(a.balance)}${a.type === 'credit' || a.type === 'loan' ? ' owed' : ''}`))));
  for (const item of data.items) {
    const li = el('li', { className: 'line' }, el('small', {},
      item.error ? `${item.institution}: needs attention (${item.error})`
        : `${item.institution}: updated ${item.synced_at ? new Date(item.synced_at).toLocaleString() : 'never'}`));
    const buttons = el('span');
    if (item.error === 'ITEM_LOGIN_REQUIRED') {
      buttons.append(el('button', { onclick: run(() => openLink(item.id)) }, 'Sign in again'));
    }
    buttons.append(el('button', { className: 'quiet', onclick: run(async () => {
      if (!confirm(`Unlink ${item.institution}? Its accounts and transactions will be deleted from this app.`)) return;
      await api('unlink', { itemId: item.id });
      await refresh();
    }) }, 'Unlink'));
    li.append(buttons);
    $('accounts').append(li);
  }
  if (!data.accounts.length) $('accounts').append(el('li', {}, 'No accounts yet. Link one, import a CSV, or try sample data.'));

  $('sample').textContent = data.accounts.some((a) => a.source === 'sample') ? 'Remove sample data' : 'Try sample data';
  drawTransactions();
}

function drawBills() {
  const total = data.bills.reduce((sum, b) => sum + b.amount, 0);
  $('bills-total').textContent = data.bills.length
    ? `About ${money(total)} a month in repeating charges.`
    : 'Charges that repeat for 3 months or more will show up here.';
  $('bills').replaceChildren(...data.bills.map((b) => el('li', {},
    el('div', { className: 'line' }, el('b', {}, b.name), el('span', {}, money(b.amount))),
    el('small', {}, `${b.category} · around day ${b.day} · last charged ${b.last}`))));
}

function drawHistory() {
  const top = Math.max(1, ...data.history.map((m) => m.spending));
  $('history').replaceChildren(...data.history.filter((m) => m.spending || m.income).reverse().map((m) => {
    const label = new Date(m.month + '-15T12:00:00').toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
    return el('li', {},
      el('div', { className: 'line' }, el('button', { className: 'quiet', onclick: run(async () => {
        $('month').value = m.month;
        await refresh();
      }) }, label), el('span', {}, `${money(m.spending)} spent · ${money(m.income)} in`)),
      el('progress', { max: top, value: Math.max(0, m.spending) }));
  }));
  if (!$('history').children.length) $('history').append(el('li', {}, 'Nothing recorded yet.'));
}

function drawScores() {
  const cards = data.accounts.filter((a) => a.type === 'credit' && a.credit_limit > 0 && a.balance != null);
  const used = cards.reduce((sum, a) => sum + a.balance, 0);
  const limit = cards.reduce((sum, a) => sum + a.credit_limit, 0);
  $('utilization').textContent = cards.length
    ? `Card limits in use: ${Math.round((used / limit) * 100)}% (${money(used)} of ${money(limit)}). Lower is better for your score.`
    : 'Link a card that reports its limit to see how much of it you are using.';
  const previous = {};
  const rows = data.scores.map((s) => {
    const change = previous[s.source] == null ? null : s.score - previous[s.source];
    previous[s.source] = s.score;
    return el('li', {},
      el('div', { className: 'line' },
        el('span', {}, el('b', {}, String(s.score)), ` ${s.source}`),
        el('small', {}, `${s.date}${change == null ? '' : ` · ${change > 0 ? '+' : ''}${change}`}`),
        el('button', { className: 'quiet', onclick: run(async () => {
          if (!confirm(`Delete the ${s.date} ${s.source} score?`)) return;
          await api('score', { ...s, remove: true });
          await refresh();
        }) }, 'Delete')),
      el('progress', { max: 550, value: s.score - 300 }));
  });
  $('scores').replaceChildren(...rows.reverse());
  if (!rows.length) $('scores').append(el('li', {}, 'No scores saved yet.'));
}

function drawTransactions() {
  const q = $('search').value.toLowerCase();
  const list = data.transactions.filter((t) => `${t.name} ${t.category} ${t.account}`.toLowerCase().includes(q));
  $('transactions').replaceChildren(...list.map((t) => {
    const pick = el('select', { ariaLabel: `Category for ${t.name}` },
      ...data.allCategories.map((c) => el('option', { selected: c === t.category }, c)));
    pick.onchange = run(async () => {
      const always = confirm(`Use "${pick.value}" for every "${t.name}" transaction, including future ones?\n\nOK = all of them. Cancel = only this one.`);
      await api('category', { id: t.id, category: pick.value, always });
      await refresh();
    });
    const li = el('li', {},
      el('div', { className: 'line' }, el('b', {}, t.name),
        el('span', { className: t.amount < 0 ? 'in' : '' }, (t.amount < 0 ? '+' : '') + money(Math.abs(t.amount)))),
      el('div', { className: 'line' },
        el('small', {}, `${t.date} · ${t.account}${t.pending ? ' · pending' : ''}`), pick));
    if (t.account_id === 'manual') {
      li.append(el('button', { className: 'quiet', onclick: run(async () => {
        if (!confirm(`Delete "${t.name}"?`)) return;
        await api('expense/delete', { id: t.id });
        await refresh();
      }) }, 'Delete'));
    }
    return li;
  }));
}

// Plaid's script is only loaded when you actually link a bank.
function loadPlaid() {
  if (window.Plaid) return Promise.resolve();
  return new Promise((resolve, reject) => {
    document.head.append(el('script', {
      src: 'https://cdn.plaid.com/link/v2/stable/link-initialize.js',
      onload: resolve, onerror: () => reject(new Error('Could not load the bank sign-in window.')),
    }));
  });
}

async function startLink(token, itemId, receivedRedirectUri) {
  await loadPlaid();
  window.Plaid.create({
    token,
    receivedRedirectUri,
    onSuccess: run(async (publicToken, meta) => {
      say('Fetching your transactions…');
      if (itemId) await api('sync', {});
      else {
        const r = await api('exchange', { publicToken, institution: meta.institution?.name });
        if (r.error) throw new Error(r.error);
        say('Linked. Older history can take a few minutes: press Refresh shortly.');
      }
      sessionStorage.removeItem('link');
      history.replaceState(null, '', '/');
      await refresh();
    }),
    onExit: (err) => { if (err) say(err.display_message || 'Bank sign-in was not completed.'); },
  }).open();
}

async function openLink(itemId) {
  const { link_token } = await api('link-token', itemId ? { itemId } : {});
  // Some banks send the whole page away to sign in; remember the token for the return.
  sessionStorage.setItem('link', JSON.stringify({ token: link_token, itemId }));
  await startLink(link_token, itemId);
}

$('login').onsubmit = run(async () => {
  await api('login', { password: $('login').elements.password.value });
  $('login').reset();
  await start();
});
$('logout').onclick = run(async () => { await api('logout', {}); showLogin(); });
$('month').onchange = run(refresh);
$('search').oninput = () => drawTransactions();
$('link').onclick = run(() => openLink());
$('sync').onclick = run(async () => {
  say('Refreshing…');
  const { results } = await api('sync', {});
  say(results.length ? results.map((r) => `${r.institution}: ${r.error ?? `${r.added} new`}`).join(', ') : 'No linked banks yet.');
  await refresh();
});
$('sample').onclick = run(async () => {
  await api('sample', { remove: $('sample').textContent.startsWith('Remove') });
  await refresh();
});
$('budget').onsubmit = run(async () => {
  const f = $('budget').elements;
  await api('budget', { category: f.category.value, amount: f.amount.value });
  f.amount.value = '';
  await refresh();
});
$('expense').onsubmit = run(async () => {
  const fields = Object.fromEntries(new FormData($('expense')));
  await api('expense', fields);
  $('month').value = fields.date.slice(0, 7);
  $('expense').elements.name.value = '';
  $('expense').elements.amount.value = '';
  await refresh();
});
$('score').onsubmit = run(async () => {
  await api('score', Object.fromEntries(new FormData($('score'))));
  $('score').elements.score.value = '';
  await refresh();
});
$('import').onsubmit = run(async () => {
  const f = $('import').elements;
  const r = await api('import', {
    csv: await f.file.files[0].text(), accountName: f.accountName.value,
    accountType: f.accountType.value, spendingSign: f.spendingSign.value,
  });
  say(`Imported ${r.added}. Already there: ${r.duplicates}. Unreadable rows: ${r.skipped}.`);
  $('import').reset();
  await refresh();
});

async function start() {
  await refresh();
  const saved = sessionStorage.getItem('link');
  if (saved && location.search.includes('oauth_state_id')) {
    const { token, itemId } = JSON.parse(saved);
    await startLink(token, itemId, location.href);
  }
}

const now = new Date();
$('month').value = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
const today = `${$('month').value}-${String(now.getDate()).padStart(2, '0')}`;
$('expense').elements.date.value = today;
$('score').elements.date.value = today;
start().catch((e) => { if (e.message !== 'Please sign in.') say(e.message); });
