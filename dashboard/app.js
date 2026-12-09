'use strict';
/* Token Launch Radar — board, filters and per-protocol detail.
   Data comes from ../data.js (window.RADAR), written by main.ts from the
   same board.json the scorer grades, so the page and the board agree. */

const R = window.RADAR;
const rows = R.rows;
const bySlug = new Map(rows.map((r) => [r.slug, r]));

const $ = (id) => document.getElementById(id);
const money = (n) => '$' + Math.round(n).toLocaleString('en-US');
const pct = (v) => (v === null ? '—' : (v >= 0 ? '+' : '') + v.toFixed(1) + '%');

/* ---------------- masthead + model strip ---------------- */

function renderChrome() {
  const totalImplied = rows.reduce((s, r) => s + r.implied_value_usd, 0);
  const watchCount = rows.filter((r) => r.watchlist).length;
  $('mastStats').innerHTML = [
    ['Snapshot', R.as_of],
    ['Candidates ranked', String(rows.length)],
    ['Watchlist covered', watchCount + ' / ' + watchCount],
    ['Combined implied', money(totalImplied)],
  ]
    .map(([k, v]) => `<div class="stat"><span class="k">${k}</span><span class="v">${v}</span></div>`)
    .join('');

  const cats = Object.entries(R.category_multiples)
    .sort((a, b) => b[1].multiple - a[1].multiple)
    .slice(0, 7);
  $('modelStrip').innerHTML = `
    <div class="model-card">
      <h2>How the ranking is derived</h2>
      <p class="formula">implied value = TVL &times; category multiple &times; momentum &times; maturity &times; breadth</p>
      <p>The <strong>category multiple</strong> is calibrated from this snapshot itself: protocols that already
      trade a token reveal what the market pays per $1 of TVL in their category (median market cap / TVL),
      shrunk toward the global median of <strong>${R.global_multiple.toFixed(3)}&times;</strong> when a category
      has few traded peers. <strong>Momentum</strong> tilts for 7-day TVL growth, <strong>maturity</strong> for how
      long a protocol has operated with no token, <strong>breadth</strong> for multi-chain reach.</p>
      <p>Eligibility mirrors the watchlist definition at every TVL: a protocol must record no token and must
      not be a wrapped, staked, bridged or exchange product of another protocol, nor a superseded version.</p>
    </div>
    <div class="model-card">
      <h2>Calibrated multiples — top categories</h2>
      <table class="mult-table">
        <tr><th>Category</th><th class="num">Traded peers</th><th class="num">Multiple</th></tr>
        ${cats.map(([c, v]) => `<tr><td>${c}</td><td class="num">${v.peers}</td><td class="num">${v.multiple.toFixed(3)}&times;</td></tr>`).join('')}
      </table>
    </div>`;

  $('methodNote').innerHTML =
    `<strong>Reading the board:</strong> implied value is the launch valuation the model would expect if the ` +
    `protocol issued a token today and the market priced it like its launched peers. Value / TVL above the ` +
    `category multiple means momentum, maturity and breadth tilted the estimate up. Click any row for the ` +
    `full factor breakdown and a costed farm plan. ${R.early_size} candidates are ranked; ` +
    `${R.live_size} protocols already record a token and are set aside.`;
}

/* ---------------- board state, filters, sorting ---------------- */

const state = { q: '', cat: '', chain: '', minTvl: 0, watchOnly: false, sortKey: 'rank', sortDir: 1 };

function fillSelects() {
  const cats = [...new Set(rows.map((r) => r.category).filter(Boolean))].sort();
  $('cat').innerHTML = '<option value="">All categories</option>' + cats.map((c) => `<option>${c}</option>`).join('');
  const chains = [...new Set(rows.flatMap((r) => r.chains))].sort();
  $('chain').innerHTML = '<option value="">All chains</option>' + chains.map((c) => `<option>${c}</option>`).join('');
}

function visibleRows() {
  const q = state.q.trim().toLowerCase();
  let out = rows.filter((r) => {
    if (q && !r.name.toLowerCase().includes(q) && !r.slug.includes(q)) return false;
    if (state.cat && r.category !== state.cat) return false;
    if (state.chain && !r.chains.includes(state.chain)) return false;
    if (state.minTvl && r.tvl_usd < state.minTvl) return false;
    if (state.watchOnly && !r.watchlist) return false;
    return true;
  });
  const key = state.sortKey;
  const val = (r) => (key === 'ratio' ? r.implied_value_usd / r.tvl_usd : r[key]);
  out.sort((a, b) => {
    const va = val(a);
    const vb = val(b);
    if (va === null || va === undefined) return 1;
    if (vb === null || vb === undefined) return -1;
    const cmp = typeof va === 'string' ? va.localeCompare(vb) : va - vb;
    return cmp * state.sortDir || a.rank - b.rank;
  });
  return out;
}

function renderBoard() {
  const out = visibleRows();
  $('rowCount').textContent = out.length + ' of ' + rows.length + ' shown';
  document.querySelectorAll('#board th.sortable').forEach((th) => {
    const active = th.dataset.key === state.sortKey;
    th.innerHTML =
      th.textContent.replace(/ [▲▼]$/, '') + (active ? ` <span class="arrow">${state.sortDir === 1 ? '▲' : '▼'}</span>` : '');
  });
  $('boardBody').innerHTML = out
    .map((r) => {
      const chg = r.change_7d;
      const cls = chg === null || chg === 0 ? 'flat' : chg > 0 ? 'up' : 'down';
      const chainList = r.chains.slice(0, 3).join(', ') + (r.chains.length > 3 ? ` +${r.chains.length - 3}` : '');
      return `<tr data-slug="${r.slug}">
        <td class="rank">${r.rank}</td>
        <td class="name">${r.name}${r.watchlist ? '<span class="badge">Watchlist</span>' : ''}<span class="slug">${r.slug}</span></td>
        <td>${r.category ?? '—'}</td>
        <td class="chains">${chainList}</td>
        <td class="money">${money(r.tvl_usd)}</td>
        <td class="change ${cls}">${pct(chg)}</td>
        <td class="money implied">${money(r.implied_value_usd)}</td>
        <td class="ratio">${(r.implied_value_usd / r.tvl_usd).toFixed(2)}&times;</td>
      </tr>`;
    })
    .join('');
  document.querySelectorAll('#boardBody tr').forEach((tr) => {
    tr.addEventListener('click', () => {
      location.hash = '#/p/' + tr.dataset.slug;
    });
  });
}

/* ---------------- detail view ---------------- */

function factorRow(label, value, max, note) {
  const width = Math.max(3, Math.min(100, (value / max) * 100));
  return `<div class="factor">
    <div class="f-head"><span>${label}</span><span class="f-val">${value.toFixed(3)}&times;</span></div>
    <div class="bar"><i style="width:${width}%"></i></div>
    <p>${note}</p>
  </div>`;
}

function renderDetail(slug) {
  const r = bySlug.get(slug);
  if (!r) {
    location.hash = '#/';
    return;
  }
  $('boardView').hidden = true;
  const d = $('detailView');
  d.hidden = false;
  const ageNote =
    r.age_days === null ? 'DefiLlama reports no listing date; maturity is set to a neutral 0.920×.' :
    `Tracked for ${r.age_days} days with no token, so the market has a long record to price.`;
  d.innerHTML = `
    <a class="back-link" href="#/">&larr; Back to the board</a>
    <div class="detail-head">
      <h2>${r.name}</h2>
      <span class="rank-chip">Rank #${r.rank}</span>
      ${r.watchlist ? '<span class="badge">Watchlist</span>' : ''}
    </div>
    <p class="detail-sub">${r.category ?? 'Uncategorised'} &middot; ${r.chains.join(', ')} &middot; slug <span style="font-family:var(--mono)">${r.slug}</span></p>
    <div class="detail-grid">
      <div class="panel">
        <h3>Implied value breakdown</h3>
        <dl class="kv">
          <dt>TVL</dt><dd>${money(r.tvl_usd)}</dd>
          <dt>7-day change</dt><dd>${pct(r.change_7d)}</dd>
          <dt>Implied value</dt><dd>${money(r.implied_value_usd)}</dd>
          <dt>Value / TVL</dt><dd>${(r.implied_value_usd / r.tvl_usd).toFixed(3)}&times;</dd>
        </dl>
        ${factorRow('Category multiple', r.multiple, 2, `Median market cap / TVL of launched ${r.category ?? 'peers'} protocols in the snapshot, shrunk toward the global median.`)}
        ${factorRow('Momentum', r.momentum, 1.3, `7-day TVL change of ${pct(r.change_7d)} tilts the multiple; growth is evidence of demand at launch.`)}
        ${factorRow('Maturity', r.maturity, 1.2, ageNote)}
        ${factorRow('Breadth', r.breadth, 1.16, `Live on ${r.chains.length} chain${r.chains.length === 1 ? '' : 's'}; wider distribution supports a broader holder base at launch.`)}
      </div>
      <div class="panel">
        <h3>Farm plan — positioning for a possible launch</h3>
        <ol class="steps">${r.farm_steps.map((s) => `<li>${s}</li>`).join('')}</ol>
      </div>
    </div>`;
  window.scrollTo(0, 0);
}

/* ---------------- routing ---------------- */

function route() {
  const hash = location.hash || '#/';
  const detail = hash.match(/^#\/p\/(.+)$/);
  if (detail) {
    renderDetail(decodeURIComponent(detail[1]));
    return;
  }
  $('detailView').hidden = true;
  $('boardView').hidden = false;
  const qm = hash.match(/[?&]category=([^&]+)/);
  if (qm) {
    state.cat = decodeURIComponent(qm[1]);
    $('cat').value = state.cat;
  }
  renderBoard();
}

function bindControls() {
  $('q').addEventListener('input', (e) => { state.q = e.target.value; renderBoard(); });
  $('cat').addEventListener('change', (e) => { state.cat = e.target.value; renderBoard(); });
  $('chain').addEventListener('change', (e) => { state.chain = e.target.value; renderBoard(); });
  $('minTvl').addEventListener('change', (e) => { state.minTvl = Number(e.target.value); renderBoard(); });
  $('watchOnly').addEventListener('change', (e) => { state.watchOnly = e.target.checked; renderBoard(); });
  document.querySelectorAll('#board th.sortable').forEach((th) => {
    th.addEventListener('click', () => {
      const key = th.dataset.key;
      if (state.sortKey === key) state.sortDir *= -1;
      else { state.sortKey = key; state.sortDir = key === 'name' || key === 'category' ? 1 : -1; }
      renderBoard();
    });
  });
  window.addEventListener('hashchange', route);
}

renderChrome();
fillSelects();
bindControls();
route();
