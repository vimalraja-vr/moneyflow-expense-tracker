// ==========================================================================
// MoneyFlow — Offline-First Expense Tracker & Money Manager Engine
// Zero dependencies • 100% localStorage + Service Worker PWA
// ==========================================================================

(function () {
  const STORE_KEY = 'moneyflow_data_v1';

  const EXPENSE_CATS = [
    { name: 'Food & Dining', icon: '🍽️', color: '#f97316' },
    { name: 'Groceries', icon: '🛒', color: '#10b981' },
    { name: 'Travel & Fuel', icon: '⛽', color: '#3b82f6' },
    { name: 'Rent & Housing', icon: '🏠', color: '#8b5cf6' },
    { name: 'Bills & Utilities', icon: '💡', color: '#eab308' },
    { name: 'Shopping', icon: '🛍️', color: '#ec4899' },
    { name: 'Health & Medical', icon: '🏥', color: '#ef4444' },
    { name: 'Education & Books', icon: '📚', color: '#06b6d4' },
    { name: 'Entertainment', icon: '🎬', color: '#a855f7' },
    { name: 'Other Expense', icon: '📦', color: '#64748b' }
  ];

  const INCOME_CATS = [
    { name: 'Salary', icon: '💼', color: '#059669' },
    { name: 'Freelance / Business', icon: '💻', color: '#0f766e' },
    { name: 'Investments / Interest', icon: '📈', color: '#2563eb' },
    { name: 'Gift / Bonus', icon: '🎁', color: '#d97706' },
    { name: 'Other Income', icon: '💰', color: '#64748b' }
  ];

  const ALL_CATS = [...EXPENSE_CATS, ...INCOME_CATS];
  const catMeta = (name) => ALL_CATS.find((c) => c.name === name) || { name, icon: '💵', color: '#64748b' };

  const defaultState = {
    theme: 'light',
    currency: '₹',
    lastView: 'dashboard',
    driveClientId: '',
    driveAutoSync: false,
    driveLastSync: '',
    transactions: [],
    budgets: {}, // { 'Food & Dining': 6000 }
    goals: []    // [{ id, name, target, saved }]
  };

  function loadState() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (!raw) return structuredClone(defaultState);
      return { ...structuredClone(defaultState), ...JSON.parse(raw) };
    } catch {
      return structuredClone(defaultState);
    }
  }

  let driveToken = null;
  let driveTokenClient = null;
  let autoSyncTimer = null;

  function saveState(triggerSync = true) {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(state));
    } catch {
      // ignore storage errors
    }
    if (triggerSync && state.driveAutoSync && driveToken && navigator.onLine) {
      clearTimeout(autoSyncTimer);
      autoSyncTimer = setTimeout(() => { syncToGoogleDrive(true); }, 1800);
    }
  }

  let state = loadState();
  const now = new Date();
  let selYear = now.getFullYear();
  let selMonth = now.getMonth(); // 0–11
  let txFormType = 'expense';
  let lastDeletedTx = null;

  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));

  function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  function money(n) {
    const val = Number(n) || 0;
    const abs = Math.abs(val).toLocaleString('en-IN', { maximumFractionDigits: 2 });
    return `${val < 0 ? '-' : ''}${state.currency}${abs}`;
  }

  function ymKey(y, m) {
    return `${y}-${String(m + 1).padStart(2, '0')}`;
  }

  function todayStr() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function monthTitle(y, m) {
    return new Date(y, m, 1).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
  }

  function showToast(msg, undoFn) {
    const t = $('#toast');
    t.innerHTML = '';
    const span = document.createElement('span');
    span.textContent = msg;
    t.appendChild(span);
    if (undoFn) {
      const btn = document.createElement('button');
      btn.textContent = 'UNDO';
      btn.onclick = () => { undoFn(); t.classList.remove('show'); };
      t.appendChild(btn);
    }
    t.classList.add('show');
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => t.classList.remove('show'), undoFn ? 4500 : 2500);
  }

  function monthTransactions(y = selYear, m = selMonth) {
    const key = ymKey(y, m);
    return state.transactions
      .filter((t) => (t.date || '').startsWith(key))
      .sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.id.localeCompare(a.id));
  }

  // ---- Sample Data (for first-time instant preview if empty) ----
  function seedSampleData() {
    const ym = ymKey(selYear, selMonth);
    const prev = new Date(selYear, selMonth - 1, 1);
    const pym = ymKey(prev.getFullYear(), prev.getMonth());
    state.transactions = [
      { id: uid(), type: 'income', amount: 45000, date: `${ym}-01`, category: 'Salary', payment: 'Bank Transfer', note: 'Monthly Salary' },
      { id: uid(), type: 'expense', amount: 9500, date: `${ym}-02`, category: 'Rent & Housing', payment: 'UPI', note: 'House Rent' },
      { id: uid(), type: 'expense', amount: 2450, date: `${ym}-04`, category: 'Groceries', payment: 'UPI', note: 'Monthly Provisions' },
      { id: uid(), type: 'expense', amount: 1200, date: `${ym}-06`, category: 'Travel & Fuel', payment: 'Debit Card', note: 'Bike Petrol' },
      { id: uid(), type: 'expense', amount: 850, date: `${ym}-09`, category: 'Food & Dining', payment: 'UPI', note: 'Weekend Dinner' },
      { id: uid(), type: 'expense', amount: 1650, date: `${ym}-12`, category: 'Bills & Utilities', payment: 'UPI', note: 'Electricity & Fiber' },
      { id: uid(), type: 'income', amount: 45000, date: `${pym}-01`, category: 'Salary', payment: 'Bank Transfer', note: 'Previous Salary' },
      { id: uid(), type: 'expense', amount: 9500, date: `${pym}-02`, category: 'Rent & Housing', payment: 'UPI', note: 'House Rent' },
      { id: uid(), type: 'expense', amount: 3100, date: `${pym}-10`, category: 'Groceries', payment: 'UPI', note: 'Supermarket' },
      { id: uid(), type: 'expense', amount: 2200, date: `${pym}-16`, category: 'Shopping', payment: 'Credit Card', note: 'Clothing' }
    ];
    state.budgets = {
      'Food & Dining': 4000,
      'Groceries': 5000,
      'Travel & Fuel': 3000,
      'Bills & Utilities': 2500
    };
    state.goals = [
      { id: uid(), name: 'Emergency Fund', target: 100000, saved: 32000 },
      { id: uid(), name: 'New Laptop', target: 60000, saved: 18000 }
    ];
    saveState();
  }

  // ---- Theme ----
  function applyTheme() {
    document.documentElement.setAttribute('data-theme', state.theme);
    $('#themeBtn').textContent = state.theme === 'dark' ? '☀️' : '🌙';
  }
  $('#themeBtn').addEventListener('click', () => {
    state.theme = state.theme === 'dark' ? 'light' : 'dark';
    saveState();
    applyTheme();
  });

  // ---- Online / Offline Status & PWA Install ----
  function updateNetStatus() {
    const el = $('#netStatus');
    const online = navigator.onLine;
    el.classList.toggle('offline', !online);
    el.innerHTML = online ? '● <span class="hide-sm">Offline Ready</span>' : '● <span class="hide-sm">Offline Mode</span>';
  }
  window.addEventListener('online', updateNetStatus);
  window.addEventListener('offline', updateNetStatus);

  let deferredPrompt = null;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    $('#installBtn').style.display = 'inline-flex';
  });
  $('#installBtn').addEventListener('click', async () => {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    await deferredPrompt.userChoice;
    deferredPrompt = null;
    $('#installBtn').style.display = 'none';
  });

  // ---- Navigation ----
  function navigate(view) {
    const valid = ['dashboard', 'transactions', 'budgets', 'goals', 'reports'];
    if (!valid.includes(view)) view = 'dashboard';
    state.lastView = view;
    saveState();
    $$('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${view}`));
    $$('[data-nav]').forEach((b) => b.classList.toggle('active', b.dataset.nav === view));
    try { history.replaceState(null, '', `#${view}`); } catch {}
    renderAll();
  }
  $$('[data-nav]').forEach((el) => el.addEventListener('click', () => navigate(el.dataset.nav)));

  // ---- Month Picker ----
  $('#prevMonthBtn').addEventListener('click', () => {
    selMonth--;
    if (selMonth < 0) { selMonth = 11; selYear--; }
    renderAll();
  });
  $('#nextMonthBtn').addEventListener('click', () => {
    selMonth++;
    if (selMonth > 11) { selMonth = 0; selYear++; }
    renderAll();
  });

  // ---- Render Helpers ----
  function txRowHtml(tx) {
    const meta = catMeta(tx.category);
    const sign = tx.type === 'income' ? '+' : '−';
    return `
      <div class="tx-row">
        <div class="tx-cat-icon" style="background:${meta.color}20;">${meta.icon}</div>
        <div class="tx-info">
          <div class="tx-title">${tx.note || tx.category}</div>
          <div class="tx-meta">
            <span>${tx.category}</span>
            <span>• ${tx.payment}</span>
            <span>• ${tx.date}</span>
          </div>
        </div>
        <div class="tx-amt ${tx.type}">${sign}${money(tx.amount)}</div>
        <div class="tx-actions no-print">
          <button title="Edit" data-edit="${tx.id}">✎</button>
          <button title="Delete" data-del="${tx.id}">🗑</button>
        </div>
      </div>
    `;
  }

  function bindTxRowEvents(container) {
    container.querySelectorAll('[data-edit]').forEach((b) => {
      b.addEventListener('click', () => openTxModal(b.dataset.edit));
    });
    container.querySelectorAll('[data-del]').forEach((b) => {
      b.addEventListener('click', () => {
        const idx = state.transactions.findIndex((t) => t.id === b.dataset.del);
        if (idx === -1) return;
        lastDeletedTx = state.transactions.splice(idx, 1)[0];
        saveState();
        renderAll();
        showToast('Transaction deleted', () => {
          if (lastDeletedTx) {
            state.transactions.push(lastDeletedTx);
            lastDeletedTx = null;
            saveState();
            renderAll();
          }
        });
      });
    });
  }

  // ---- Dashboard ----
  function renderDashboard() {
    const allInc = state.transactions.filter((t) => t.type === 'income').reduce((s, t) => s + Number(t.amount), 0);
    const allExp = state.transactions.filter((t) => t.type === 'expense').reduce((s, t) => s + Number(t.amount), 0);
    const netBalance = allInc - allExp;

    const mtx = monthTransactions();
    const mIncArr = mtx.filter((t) => t.type === 'income');
    const mExpArr = mtx.filter((t) => t.type === 'expense');
    const mInc = mIncArr.reduce((s, t) => s + Number(t.amount), 0);
    const mExp = mExpArr.reduce((s, t) => s + Number(t.amount), 0);
    const mNet = mInc - mExp;
    const rate = mInc > 0 ? Math.max(0, Math.round((mNet / mInc) * 100)) : 0;

    // Safe daily spend based on remaining days in month
    const daysInMonth = new Date(selYear, selMonth + 1, 0).getDate();
    const isCurrentMonth = selYear === now.getFullYear() && selMonth === now.getMonth();
    const daysLeft = isCurrentMonth ? Math.max(1, daysInMonth - now.getDate() + 1) : daysInMonth;
    const safeDaily = Math.max(0, mNet / daysLeft);

    $('#kpiBalance').textContent = money(netBalance);
    $('#kpiThisMonthNet').textContent = `Month net: ${money(mNet)}`;
    $('#kpiSafeDaily').textContent = `Safe/day: ${money(Math.round(safeDaily))}`;
    $('#kpiIncome').textContent = money(mInc);
    $('#kpiIncomeCount').textContent = `${mIncArr.length} income entr${mIncArr.length === 1 ? 'y' : 'ies'}`;
    $('#kpiExpense').textContent = money(mExp);
    $('#kpiExpenseCount').textContent = `${mExpArr.length} expense entr${mExpArr.length === 1 ? 'y' : 'ies'}`;
    $('#kpiSavingsRate').textContent = `${rate}%`;
    $('#kpiSavingsAmt').textContent = `Saved: ${money(mNet)}`;

    renderDonutChart(mExpArr, mExp);
    renderBarChart();

    const recent = $('#recentTxList');
    if (mtx.length === 0) {
      recent.innerHTML = `<div class="empty">No transactions in ${monthTitle(selYear, selMonth)}. Tap <strong>+ Add Entry</strong> to begin!</div>`;
    } else {
      recent.innerHTML = mtx.slice(0, 6).map(txRowHtml).join('');
      bindTxRowEvents(recent);
    }
  }

  // ---- Pure Offline SVG Donut Chart ----
  function renderDonutChart(expArr, total) {
    $('#donutTotalLbl').textContent = money(total);
    const svg = $('#donutSvg');
    const legend = $('#donutLegend');
    const map = {};
    expArr.forEach((t) => { map[t.category] = (map[t.category] || 0) + Number(t.amount); });
    const rows = Object.entries(map).sort((a, b) => b[1] - a[1]);

    if (rows.length === 0 || total === 0) {
      svg.innerHTML = `<circle cx="90" cy="90" r="64" fill="none" stroke="var(--border)" stroke-width="24"/><text x="90" y="95" text-anchor="middle" fill="var(--text-soft)" font-size="13" font-weight="700">No Expenses</text>`;
      legend.innerHTML = `<div style="color:var(--text-soft); font-size:0.84rem;">Add expenses to see your breakdown.</div>`;
      return;
    }

    const r = 64;
    const circ = 2 * Math.PI * r;
    let offset = 0;
    const circles = rows.map(([cat, amt]) => {
      const pct = amt / total;
      const dash = pct * circ;
      const meta = catMeta(cat);
      const html = `<circle cx="90" cy="90" r="${r}" fill="none" stroke="${meta.color}" stroke-width="24" stroke-dasharray="${dash} ${circ}" stroke-dashoffset="${-offset}" transform="rotate(-90 90 90)"/>`;
      offset += dash;
      return html;
    }).join('');

    svg.innerHTML = `${circles}<text x="90" y="88" text-anchor="middle" fill="var(--text-soft)" font-size="11" font-weight="600">SPENT</text><text x="90" y="106" text-anchor="middle" fill="var(--text)" font-size="14" font-weight="800">${money(total)}</text>`;

    legend.innerHTML = rows.slice(0, 6).map(([cat, amt]) => {
      const meta = catMeta(cat);
      const pct = Math.round((amt / total) * 100);
      return `
        <div class="legend-item">
          <div class="legend-left">
            <span class="legend-dot" style="background:${meta.color};"></span>
            <span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${meta.icon} ${cat}</span>
          </div>
          <span class="legend-amt">${pct}% · ${money(amt)}</span>
        </div>
      `;
    }).join('');
  }

  // ---- Pure Offline 6-Month Bar Chart ----
  function renderBarChart() {
    const data = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date(selYear, selMonth - i, 1);
      const arr = monthTransactions(d.getFullYear(), d.getMonth());
      const inc = arr.filter((t) => t.type === 'income').reduce((s, t) => s + Number(t.amount), 0);
      const exp = arr.filter((t) => t.type === 'expense').reduce((s, t) => s + Number(t.amount), 0);
      data.push({ lbl: d.toLocaleDateString('en-IN', { month: 'short' }), inc, exp });
    }
    const maxVal = Math.max(100, ...data.flatMap((d) => [d.inc, d.exp]));
    $('#barChart').innerHTML = data.map((d) => `
      <div class="bar-group" title="${d.lbl}: Income ${money(d.inc)} | Expense ${money(d.exp)}">
        <div class="bar-pair">
          <div class="bar-col inc" style="height:${Math.round((d.inc / maxVal) * 100)}%;"></div>
          <div class="bar-col exp" style="height:${Math.round((d.exp / maxVal) * 100)}%;"></div>
        </div>
        <div class="bar-lbl">${d.lbl}</div>
      </div>
    `).join('');
  }

  // ---- Transactions View ----
  function renderTransactions() {
    const catSelect = $('#txCatFilter');
    const prevCat = catSelect.value || 'all';
    catSelect.innerHTML = `<option value="all">All Categories</option>` + ALL_CATS.map((c) => `<option value="${c.name}">${c.icon} ${c.name}</option>`).join('');
    catSelect.value = prevCat;

    const q = ($('#txSearch').value || '').trim().toLowerCase();
    const typeF = $('#txTypeFilter').value;
    const catF = catSelect.value;
    const payF = $('#txPayFilter').value;
    const scopeF = $('#txScopeFilter').value;

    let list = scopeF === 'all'
      ? state.transactions.slice().sort((a, b) => (b.date || '').localeCompare(a.date || ''))
      : monthTransactions();

    list = list.filter((t) => {
      if (typeF !== 'all' && t.type !== typeF) return false;
      if (catF !== 'all' && t.category !== catF) return false;
      if (payF !== 'all' && t.payment !== payF) return false;
      if (q && !(t.note || '').toLowerCase().includes(q) && !t.category.toLowerCase().includes(q) && !t.payment.toLowerCase().includes(q)) return false;
      return true;
    });

    const el = $('#allTxList');
    if (list.length === 0) {
      el.innerHTML = `<div class="empty">No matching transactions found.</div>`;
    } else {
      el.innerHTML = list.map(txRowHtml).join('');
      bindTxRowEvents(el);
    }
  }
  ['#txSearch', '#txTypeFilter', '#txCatFilter', '#txPayFilter', '#txScopeFilter'].forEach((id) => {
    $(id).addEventListener('input', renderTransactions);
    $(id).addEventListener('change', renderTransactions);
  });

  // ---- Budgets View ----
  function renderBudgets() {
    const mtx = monthTransactions().filter((t) => t.type === 'expense');
    const entries = Object.entries(state.budgets);
    const grid = $('#budgetsGrid');
    if (entries.length === 0) {
      grid.innerHTML = `<div class="empty" style="grid-column:1/-1;">No budgets set yet. Click <strong>+ Set Budget</strong> to control spending!</div>`;
      return;
    }
    grid.innerHTML = entries.map(([cat, limit]) => {
      const spent = mtx.filter((t) => t.category === cat).reduce((s, t) => s + Number(t.amount), 0);
      const pct = Math.min(100, Math.round((spent / limit) * 100));
      const realPct = Math.round((spent / limit) * 100);
      const cls = realPct >= 100 ? 'over' : realPct >= 80 ? 'warn' : '';
      const meta = catMeta(cat);
      const remain = limit - spent;
      return `
        <div class="budget-card">
          <div style="display:flex; justify-content:space-between; align-items:center;">
            <strong>${meta.icon} ${cat}</strong>
            <button class="tx-actions" data-del-budget="${cat}" title="Remove budget">🗑</button>
          </div>
          <div class="budget-meta">
            <span>Spent: ${money(spent)}</span>
            <span>Limit: ${money(limit)}</span>
          </div>
          <div class="progress-track"><div class="progress-fill ${cls}" style="width:${pct}%;"></div></div>
          <div class="budget-meta">
            <span style="color:${remain < 0 ? 'var(--expense)' : 'var(--income)'};">
              ${remain < 0 ? `Over by ${money(Math.abs(remain))}` : `${money(remain)} left`}
            </span>
            <span>${realPct}%</span>
          </div>
        </div>
      `;
    }).join('');
    grid.querySelectorAll('[data-del-budget]').forEach((b) => {
      b.addEventListener('click', () => {
        delete state.budgets[b.dataset.delBudget];
        saveState();
        renderBudgets();
      });
    });
  }

  // ---- Goals View ----
  function renderGoals() {
    const grid = $('#goalsGrid');
    if (state.goals.length === 0) {
      grid.innerHTML = `<div class="empty" style="grid-column:1/-1;">No savings goals yet. Click <strong>+ New Goal</strong> to start saving!</div>`;
      return;
    }
    grid.innerHTML = state.goals.map((g) => {
      const pct = Math.min(100, Math.round((g.saved / g.target) * 100));
      return `
        <div class="goal-card">
          <div style="display:flex; justify-content:space-between; align-items:center;">
            <strong>🏆 ${g.name}</strong>
            <button data-del-goal="${g.id}" title="Delete goal">🗑</button>
          </div>
          <div style="font-size:1.25rem; font-weight:800; color:var(--primary);">${money(g.saved)} <span style="font-size:0.84rem; color:var(--text-soft); font-weight:600;">/ ${money(g.target)}</span></div>
          <div class="progress-track"><div class="progress-fill" style="width:${pct}%;"></div></div>
          <div class="budget-meta">
            <span>${pct}% reached</span>
            <span>${money(Math.max(0, g.target - g.saved))} to go</span>
          </div>
          <div style="display:flex; gap:6px; margin-top:4px;">
            <button class="btn btn-soft btn-sm" style="flex:1;" data-add-goal="${g.id}" data-amt="500">+ ${state.currency}500</button>
            <button class="btn btn-soft btn-sm" style="flex:1;" data-add-goal="${g.id}" data-amt="2000">+ ${state.currency}2,000</button>
          </div>
        </div>
      `;
    }).join('');
    grid.querySelectorAll('[data-add-goal]').forEach((b) => {
      b.addEventListener('click', () => {
        const g = state.goals.find((x) => x.id === b.dataset.addGoal);
        if (!g) return;
        g.saved = Number(g.saved) + Number(b.dataset.amt);
        saveState();
        renderGoals();
        showToast(`Added ${money(b.dataset.amt)} to ${g.name}! 🎉`);
      });
    });
    grid.querySelectorAll('[data-del-goal]').forEach((b) => {
      b.addEventListener('click', () => {
        state.goals = state.goals.filter((x) => x.id !== b.dataset.delGoal);
        saveState();
        renderGoals();
      });
    });
  }

  // ---- Reports View ----
  function renderReports() {
    const mtx = monthTransactions();
    const inc = mtx.filter((t) => t.type === 'income').reduce((s, t) => s + Number(t.amount), 0);
    const exp = mtx.filter((t) => t.type === 'expense').reduce((s, t) => s + Number(t.amount), 0);
    const net = inc - exp;

    $('#reportSummary').innerHTML = `
      <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(160px, 1fr)); gap:12px;">
        <div class="kpi-card"><div class="kpi-head">Month</div><div style="font-weight:800;">${monthTitle(selYear, selMonth)}</div></div>
        <div class="kpi-card"><div class="kpi-head">Total Income</div><div class="kpi-val income">${money(inc)}</div></div>
        <div class="kpi-card"><div class="kpi-head">Total Expense</div><div class="kpi-val expense">${money(exp)}</div></div>
        <div class="kpi-card"><div class="kpi-head">Net Savings</div><div class="kpi-val" style="color:${net >= 0 ? 'var(--income)' : 'var(--expense)'};">${money(net)}</div></div>
      </div>
    `;

    const pm = {};
    mtx.filter((t) => t.type === 'expense').forEach((t) => { pm[t.payment] = (pm[t.payment] || 0) + Number(t.amount); });
    const rows = Object.entries(pm).sort((a, b) => b[1] - a[1]);
    $('#paymentBreakdown').innerHTML = rows.length === 0
      ? `<div class="empty">No expenses in ${monthTitle(selYear, selMonth)}.</div>`
      : rows.map(([mode, amt]) => {
          const pct = exp ? Math.round((amt / exp) * 100) : 0;
          return `
            <div style="margin-bottom:12px;">
              <div class="budget-meta" style="margin-bottom:5px;"><strong>${mode}</strong><span>${money(amt)} (${pct}%)</span></div>
              <div class="progress-track"><div class="progress-fill" style="width:${pct}%;"></div></div>
            </div>
          `;
        }).join('');
  }

  function renderAll() {
    $('#monthLabel').textContent = monthTitle(selYear, selMonth);
    renderDashboard();
    renderTransactions();
    renderBudgets();
    renderGoals();
    renderReports();
  }

  // ---- Modals ----
  function closeModal(id) { $(`#${id}`).classList.remove('open'); }
  $$('[data-close]').forEach((b) => b.addEventListener('click', () => closeModal(b.dataset.close)));
  $$('.modal-bg').forEach((bg) => bg.addEventListener('click', (e) => { if (e.target === bg) bg.classList.remove('open'); }));

  function populateTxCategories() {
    const list = txFormType === 'income' ? INCOME_CATS : EXPENSE_CATS;
    $('#txCategory').innerHTML = list.map((c) => `<option value="${c.name}">${c.icon} ${c.name}</option>`).join('');
  }

  function setTxType(type) {
    txFormType = type;
    $$('.type-opt').forEach((b) => b.classList.toggle('active', b.dataset.type === type));
    populateTxCategories();
  }
  $$('.type-opt').forEach((b) => b.addEventListener('click', () => setTxType(b.dataset.type)));

  function openTxModal(editId) {
    $('#txForm').reset();
    $('#txEditId').value = editId || '';
    if (editId) {
      const tx = state.transactions.find((t) => t.id === editId);
      if (!tx) return;
      $('#txModalTitle').textContent = 'Edit Transaction';
      setTxType(tx.type);
      $('#txAmount').value = tx.amount;
      $('#txDate').value = tx.date;
      $('#txCategory').value = tx.category;
      $('#txPayment').value = tx.payment;
      $('#txNote').value = tx.note || '';
    } else {
      $('#txModalTitle').textContent = 'Add Transaction';
      setTxType('expense');
      $('#txDate').value = todayStr();
    }
    $('#txModal').classList.add('open');
    setTimeout(() => $('#txAmount').focus(), 80);
  }

  $('#fabAddBtn').addEventListener('click', () => openTxModal());
  $('#addTxTopBtn').addEventListener('click', () => openTxModal());

  $('#txForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const editId = $('#txEditId').value;
    const entry = {
      id: editId || uid(),
      type: txFormType,
      amount: parseFloat($('#txAmount').value),
      date: $('#txDate').value,
      category: $('#txCategory').value,
      payment: $('#txPayment').value,
      note: $('#txNote').value.trim()
    };
    if (!entry.amount || entry.amount <= 0) return;
    if (editId) {
      const i = state.transactions.findIndex((t) => t.id === editId);
      if (i !== -1) state.transactions[i] = entry;
      showToast('Transaction updated ✓');
    } else {
      state.transactions.push(entry);
      showToast('Entry saved offline ✓');
    }
    saveState();
    closeModal('txModal');
    renderAll();
  });

  // Budget Modal
  $('#addBudgetBtn').addEventListener('click', () => {
    $('#budgetCat').innerHTML = EXPENSE_CATS.map((c) => `<option value="${c.name}">${c.icon} ${c.name}</option>`).join('');
    $('#budgetLimit').value = '';
    $('#budgetModal').classList.add('open');
  });
  $('#budgetForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const cat = $('#budgetCat').value;
    const limit = parseFloat($('#budgetLimit').value);
    if (limit > 0) {
      state.budgets[cat] = limit;
      saveState();
      closeModal('budgetModal');
      renderBudgets();
      showToast(`Budget set for ${cat} ✓`);
    }
  });

  // Goal Modal
  $('#addGoalBtn').addEventListener('click', () => {
    $('#goalForm').reset();
    $('#goalModal').classList.add('open');
  });
  $('#goalForm').addEventListener('submit', (e) => {
    e.preventDefault();
    state.goals.push({
      id: uid(),
      name: $('#goalName').value.trim(),
      target: parseFloat($('#goalTarget').value),
      saved: parseFloat($('#goalSaved').value) || 0
    });
    saveState();
    closeModal('goalModal');
    renderGoals();
    showToast('Savings goal added! 🏆');
  });

  // Settings / Backup / Export
  function updateDriveUI() {
    const status = $('#driveStatusLbl');
    const connected = !!driveToken;
    if (status) {
      status.textContent = connected
        ? (state.driveLastSync ? `Connected • ${state.driveLastSync}` : 'Connected ✓')
        : (state.driveLastSync ? `Last sync: ${state.driveLastSync}` : 'Not connected');
      status.style.color = connected ? 'var(--income)' : 'var(--text-soft)';
    }
    if ($('#driveBackupBtn')) $('#driveBackupBtn').disabled = !connected;
    if ($('#driveRestoreBtn')) $('#driveRestoreBtn').disabled = !connected;
    if ($('#driveConnectBtn')) $('#driveConnectBtn').textContent = connected ? '✓ Reconnect' : '🔗 Connect Drive';
  }

  async function findDriveBackupFileId() {
    const q = encodeURIComponent("name='MoneyFlow_Backup.json' and trashed=false");
    const res = await fetch(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name,modifiedTime)`, {
      headers: { Authorization: `Bearer ${driveToken}` }
    });
    if (!res.ok) throw new Error('Drive search failed');
    const data = await res.json();
    return data.files && data.files[0] ? data.files[0].id : null;
  }

  async function syncToGoogleDrive(silent = false) {
    if (!driveToken) return;
    try {
      const fileId = await findDriveBackupFileId();
      const payload = JSON.stringify({
        app: 'MoneyFlow',
        updatedAt: new Date().toISOString(),
        theme: state.theme,
        currency: state.currency,
        transactions: state.transactions,
        budgets: state.budgets,
        goals: state.goals
      }, null, 2);

      const boundary = 'moneyflow_boundary_' + Date.now();
      const meta = JSON.stringify({ name: 'MoneyFlow_Backup.json', mimeType: 'application/json' });
      const body = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${boundary}\r\nContent-Type: application/json\r\n\r\n${payload}\r\n--${boundary}--`;

      const url = fileId
        ? `https://www.googleapis.com/upload/drive/v3/files/${fileId}?uploadType=multipart`
        : `https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart`;

      const res = await fetch(url, {
        method: fileId ? 'PATCH' : 'POST',
        headers: {
          Authorization: `Bearer ${driveToken}`,
          'Content-Type': `multipart/related; boundary=${boundary}`
        },
        body
      });
      if (!res.ok) throw new Error('Upload failed');
      state.driveLastSync = new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
      saveState(false);
      updateDriveUI();
      if (!silent) showToast('Saved to Google Drive ☁️✓');
    } catch (err) {
      if (!silent) showToast('Drive sync failed — check connection/token');
    }
  }

  async function restoreFromGoogleDrive() {
    if (!driveToken) return;
    try {
      const fileId = await findDriveBackupFileId();
      if (!fileId) {
        showToast('No MoneyFlow_Backup.json found in Drive yet.');
        return;
      }
      const res = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`, {
        headers: { Authorization: `Bearer ${driveToken}` }
      });
      if (!res.ok) throw new Error('Download failed');
      const data = await res.json();
      if (!Array.isArray(data.transactions)) throw new Error('Invalid Drive backup');
      state = {
        ...structuredClone(defaultState),
        ...state,
        theme: data.theme || state.theme,
        currency: data.currency || state.currency,
        transactions: data.transactions,
        budgets: data.budgets || {},
        goals: data.goals || [],
        driveLastSync: new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })
      };
      saveState(false);
      applyTheme();
      renderAll();
      updateDriveUI();
      showToast('Restored from Google Drive ☁️✓');
    } catch {
      showToast('Could not restore from Drive');
    }
  }

  $('#driveClientId').addEventListener('input', (e) => {
    state.driveClientId = e.target.value.trim();
    saveState(false);
  });

  $('#driveAutoSync').addEventListener('change', (e) => {
    state.driveAutoSync = e.target.checked;
    saveState(false);
  });

  $('#driveConnectBtn').addEventListener('click', () => {
    const cid = ($('#driveClientId').value || '').trim();
    if (!cid) {
      showToast('Paste your Google OAuth Client ID first');
      return;
    }
    if (!window.google || !google.accounts || !google.accounts.oauth2) {
      showToast('Google Sign-In requires an internet connection');
      return;
    }
    state.driveClientId = cid;
    saveState(false);
    driveTokenClient = google.accounts.oauth2.initTokenClient({
      client_id: cid,
      scope: 'https://www.googleapis.com/auth/drive.file',
      callback: (resp) => {
        if (resp && resp.access_token) {
          driveToken = resp.access_token;
          updateDriveUI();
          showToast('Connected to Google Drive ☁️✓');
        } else {
          showToast('Google sign-in cancelled');
        }
      }
    });
    driveTokenClient.requestAccessToken({ prompt: 'consent' });
  });

  $('#driveBackupBtn').addEventListener('click', () => syncToGoogleDrive(false));
  $('#driveRestoreBtn').addEventListener('click', restoreFromGoogleDrive);

  $('#settingsBtn').addEventListener('click', () => {
    $('#currencySelect').value = state.currency;
    $('#driveClientId').value = state.driveClientId || '';
    $('#driveAutoSync').checked = !!state.driveAutoSync;
    updateDriveUI();
    $('#settingsModal').classList.add('open');
  });

  $('#headerDriveBtn').addEventListener('click', () => {
    $('#currencySelect').value = state.currency;
    $('#driveClientId').value = state.driveClientId || '';
    $('#driveAutoSync').checked = !!state.driveAutoSync;
    updateDriveUI();
    $('#settingsModal').classList.add('open');
    setTimeout(() => $('#driveClientId').focus(), 80);
  });

  $('#topDriveSaveBtn').addEventListener('click', () => {
    if (!driveToken) {
      $('#headerDriveBtn').click();
      showToast('Connect Google Drive first (paste Client ID & tap Connect) ☁️');
      return;
    }
    syncToGoogleDrive(false);
  });

  $('#topDriveRestoreBtn').addEventListener('click', () => {
    if (!driveToken) {
      $('#headerDriveBtn').click();
      showToast('Connect Google Drive first to restore backup ☁️');
      return;
    }
    restoreFromGoogleDrive();
  });
  $('#currencySelect').addEventListener('change', (e) => {
    state.currency = e.target.value;
    saveState();
    renderAll();
  });

  function downloadFile(content, filename, mime) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  function exportCsv() {
    const rows = [['Date', 'Type', 'Category', 'Amount', 'Payment Mode', 'Note']];
    state.transactions.forEach((t) => {
      rows.push([t.date, t.type, t.category, t.amount, t.payment, `"${(t.note || '').replace(/"/g, '""')}"`]);
    });
    downloadFile(rows.map((r) => r.join(',')).join('\n'), `moneyflow-expenses-${todayStr()}.csv`, 'text/csv;charset=utf-8');
    showToast('CSV exported ✓');
  }

  $('#quickCsvBtn').addEventListener('click', exportCsv);
  $('#exportCsvSettingsBtn').addEventListener('click', exportCsv);

  $('#exportJsonBtn').addEventListener('click', () => {
    downloadFile(JSON.stringify(state, null, 2), `moneyflow-backup-${todayStr()}.json`, 'application/json');
    showToast('Backup saved ✓');
  });

  $('#importJsonInput').addEventListener('change', async (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      if (!Array.isArray(data.transactions)) throw new Error('Invalid backup');
      state = { ...structuredClone(defaultState), ...data };
      saveState();
      applyTheme();
      renderAll();
      closeModal('settingsModal');
      showToast('Backup restored! ✓');
    } catch {
      showToast('Invalid JSON backup file');
    }
    e.target.value = '';
  });

  $('#loadSampleBtn').addEventListener('click', () => {
    seedSampleData();
    renderAll();
    closeModal('settingsModal');
    showToast('Sample data loaded ✨');
  });

  $('#clearAllBtn').addEventListener('click', () => {
    if (!confirm('Delete ALL transactions, budgets, and goals? Consider downloading a JSON backup first.')) return;
    const { theme, currency } = state;
    state = { ...structuredClone(defaultState), theme, currency };
    saveState();
    renderAll();
    closeModal('settingsModal');
    showToast('All data cleared.');
  });

  // ---- Register Offline Service Worker ----
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  // ---- Init ----
  if (state.transactions.length === 0 && !localStorage.getItem(STORE_KEY)) {
    seedSampleData();
  }
  applyTheme();
  updateNetStatus();
  const hashView = (location.hash || '').replace('#', '');
  navigate(['dashboard', 'transactions', 'budgets', 'goals', 'reports'].includes(hashView) ? hashView : state.lastView);
})();
