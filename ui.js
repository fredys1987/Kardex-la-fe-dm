/**
 * ui.js
 * ─────────────────────────────────────────
 * DOM rendering helpers: KPI cards, tables,
 * ranking, summary, product selector.
 */

// ─── KPIs ─────────────────────────────────────────────────
function renderKPIs(kpis) {
  setText('kpiTotalProducts', kpis.totalProducts);
  setText('kpiBreakProducts', kpis.breakProducts);
  setText('kpiBreakEvents', kpis.totalEvents);
  setText('kpiAvgTime', kpis.avgTime > 0 ? `${kpis.avgTime} días` : '0 días');
  setText('kpiWorstProduct', kpis.worstProduct ? truncate(kpis.worstProduct.descripcion, 16) : '—');
  setText('kpiWorstDays', kpis.worstProduct ? `${kpis.worstProduct.totalDaysOut} días sin stock` : '');
  setText('kpiTopGroup', kpis.topGroup ? truncate(kpis.topGroup[0], 16) : '—');
  setText('kpiTopSubgroup', kpis.topSubgroup ? truncate(kpis.topSubgroup[0].split(' / ')[1] || kpis.topSubgroup[0], 16) : '—');
}

// ─── EXECUTIVE SUMMARY ────────────────────────────────────
function renderExecSummary(lines) {
  const el = document.getElementById('execSummary');
  const txt = document.getElementById('execText');
  if (!lines.length) { el.style.display = 'none'; return; }
  el.style.display = 'block';
  txt.innerHTML = lines.map(l => `<div class="exec-item">▸ ${l}</div>`).join('');
}

// ─── CRITICAL RANKING ─────────────────────────────────────
function renderCriticalRanking(products) {
  const container = document.getElementById('criticalRanking');
  const top = Object.values(products)
    .filter(p => p.totalDaysOut > 0)
    .sort((a, b) => b.totalDaysOut - a.totalDaysOut)
    .slice(0, 7);

  if (!top.length) {
    container.innerHTML = '<p style="color:var(--text3);font-size:13px;padding:12px 0">No hay productos con quiebre en el periodo.</p>';
    return;
  }

  const maxDays = top[0].totalDaysOut;
  container.innerHTML = top.map((p, i) => {
    const pct = maxDays > 0 ? Math.round((p.totalDaysOut / maxDays) * 100) : 0;
    const rankClass = i === 0 ? 'rank-1' : i === 1 ? 'rank-2' : i === 2 ? 'rank-3' : '';
    return `
    <div class="ranking-item">
      <div class="rank-num ${rankClass}">${i + 1}</div>
      <div class="rank-info">
        <div class="rank-name">${escapeHtml(p.descripcion)}</div>
        <div class="rank-meta">${escapeHtml(p.codigo)} · ${escapeHtml(p.grupo)} / ${escapeHtml(p.subgrupo)} · ${p.totalBreaks} quiebre${p.totalBreaks !== 1 ? 's' : ''}</div>
      </div>
      <div class="rank-bar-wrap">
        <div class="rank-bar-track">
          <div class="rank-bar-fill" style="width:${pct}%"></div>
        </div>
      </div>
      <div class="rank-days">${p.totalDaysOut}d</div>
    </div>`;
  }).join('');
}

// ─── TABLE: Break Events ───────────────────────────────────
function renderBreakEventsTable(breakEvents) {
  const columns = [
    { key: 'codigo',       label: 'Código' },
    { key: 'descripcion',  label: 'Producto' },
    { key: 'grupo',        label: 'Grupo' },
    { key: 'subgrupo',     label: 'Subgrupo' },
    { key: 'startDate',    label: 'Inicio Quiebre',   fmt: fmtDate },
    { key: 'endDate',      label: 'Fin Quiebre',      fmt: d => d ? fmtDate(d) : '<span class="badge badge-out">Aún sin stock</span>' },
    { key: 'durationDays', label: 'Duración',         fmt: n => fmtDays(n) },
    { key: 'resurtido',    label: 'Resurtido',        fmt: v => v ? '<span class="badge badge-ok">Sí</span>' : '<span class="badge badge-danger">No</span>' },
    { key: 'restockDate',  label: 'Fecha resurtido',  fmt: fmtDate },
    { key: 'notes',        label: 'Observaciones',    fmt: v => v ? `<span style="color:var(--warning)">${escapeHtml(v)}</span>` : '' },
  ];
  renderTable('tableBreakEvents', columns, breakEvents);
}

// ─── TABLE: Product Summary ───────────────────────────────
function renderProductSummaryTable(products) {
  const rows = Object.values(products).sort((a, b) => b.totalBreaks - a.totalBreaks);
  const columns = [
    { key: 'codigo',          label: 'Código' },
    { key: 'descripcion',     label: 'Producto' },
    { key: 'grupo',           label: 'Grupo' },
    { key: 'subgrupo',        label: 'Subgrupo' },
    { key: 'totalBreaks',     label: 'Quiebres' },
    { key: 'firstBreakDate',  label: '1er Quiebre',   fmt: fmtDate },
    { key: 'lastBreakDate',   label: 'Último Quiebre',fmt: fmtDate },
    { key: 'totalDaysOut',    label: 'Total Días Sin Stock', fmt: fmtDays },
    { key: 'avgDaysOut',      label: 'Prom. Días',    fmt: v => v > 0 ? `${v}d` : '—' },
    { key: 'currentStatus',   label: 'Estado',        fmt: v => v === 'out'
        ? '<span class="badge badge-danger">Sin existencia</span>'
        : '<span class="badge badge-ok">Con stock</span>' },
    { key: 'lastRestockDate', label: 'Último Resurtido', fmt: fmtDate },
  ];
  renderTable('tableProductSummary', columns, rows);
}

// ─── TABLE: Group Summary ─────────────────────────────────
function renderGroupSummaryTable(groupSummary) {
  const columns = [
    { key: 'grupo',       label: 'Grupo' },
    { key: 'subgrupo',    label: 'Subgrupo',  fmt: v => v === '(total)' ? '<strong>TOTAL GRUPO</strong>' : escapeHtml(v) },
    { key: 'products',    label: 'Productos' },
    { key: 'totalBreaks', label: 'Quiebres' },
    { key: 'totalDaysOut',label: 'Total Días Sin Stock', fmt: fmtDays },
  ];
  renderTable('tableGroupSummary', columns, groupSummary);
}

// ─── GENERIC TABLE RENDERER ───────────────────────────────
function renderTable(tableId, columns, rows) {
  const table = document.getElementById(tableId);
  if (!table) return;

  // Header
  const thead = table.createTHead();
  const hrow = thead.insertRow();
  columns.forEach(col => {
    const th = document.createElement('th');
    th.textContent = col.label;
    th.dataset.key = col.key;
    hrow.appendChild(th);
  });

  // Body
  const tbody = table.createTBody();
  if (!rows.length) {
    const tr = tbody.insertRow();
    const td = tr.insertCell();
    td.colSpan = columns.length;
    td.style.textAlign = 'center';
    td.style.color = 'var(--text3)';
    td.style.padding = '24px';
    td.textContent = 'No hay datos para los filtros seleccionados.';
    return;
  }

  rows.forEach(row => {
    const tr = tbody.insertRow();
    columns.forEach(col => {
      const td = tr.insertCell();
      const raw = row[col.key];
      if (col.fmt) {
        td.innerHTML = col.fmt(raw);
      } else {
        td.textContent = raw !== null && raw !== undefined ? raw : '—';
      }
    });
  });

  // Make sortable
  makeSortable(table);
}

// ─── TABLE SORTING ────────────────────────────────────────
function makeSortable(table) {
  const ths = table.querySelectorAll('th');
  ths.forEach((th, colIdx) => {
    th.addEventListener('click', () => {
      const tbody = table.tBodies[0];
      const rows = Array.from(tbody.rows);
      const asc = th.classList.contains('sort-asc');

      // Clear other headers
      ths.forEach(h => h.classList.remove('sort-asc', 'sort-desc'));
      th.classList.toggle('sort-asc', !asc);
      th.classList.toggle('sort-desc', asc);

      rows.sort((a, b) => {
        const av = a.cells[colIdx]?.textContent.trim() || '';
        const bv = b.cells[colIdx]?.textContent.trim() || '';
        const an = parseFloat(av), bn = parseFloat(bv);
        if (!isNaN(an) && !isNaN(bn)) return asc ? bn - an : an - bn;
        return asc ? bv.localeCompare(av, 'es') : av.localeCompare(bv, 'es');
      });

      rows.forEach(r => tbody.appendChild(r));
    });
  });
}

// ─── PRODUCT SELECTOR (for timeline chart) ───────────────
function populateProductSelector(products) {
  const sel = document.getElementById('selectProductChart');
  sel.innerHTML = '';
  const sorted = Object.values(products).sort((a, b) => a.descripcion.localeCompare(b.descripcion, 'es'));
  sorted.forEach(p => {
    const opt = document.createElement('option');
    opt.value = p.codigo;
    opt.textContent = `${p.codigo} — ${truncate(p.descripcion, 30)}`;
    sel.appendChild(opt);
  });
}

// ─── FILTER SELECTS ───────────────────────────────────────
function populateFilterSelects(products) {
  const groups = [...new Set(Object.values(products).map(p => p.grupo))].sort();
  const subgroups = [...new Set(Object.values(products).map(p => p.subgrupo))].sort();

  const fGroup = document.getElementById('fGroup');
  const fSubgroup = document.getElementById('fSubgroup');

  fGroup.innerHTML = '<option value="">Todos</option>';
  fSubgroup.innerHTML = '<option value="">Todos</option>';

  groups.forEach(g => {
    const opt = document.createElement('option');
    opt.value = g; opt.textContent = g;
    fGroup.appendChild(opt);
  });
  subgroups.forEach(s => {
    const opt = document.createElement('option');
    opt.value = s; opt.textContent = s;
    fSubgroup.appendChild(opt);
  });
}

// ─── CLEAR TABLES ─────────────────────────────────────────
function clearTables() {
  ['tableBreakEvents', 'tableProductSummary', 'tableGroupSummary'].forEach(id => {
    const t = document.getElementById(id);
    if (t) { t.innerHTML = ''; }
  });
}

// ─── EXPORT TABLE TO CSV ──────────────────────────────────
function exportTable(tableId, filename) {
  const table = document.getElementById(tableId);
  if (!table) return;
  const rows = Array.from(table.rows);
  const csv = rows.map(row =>
    Array.from(row.cells).map(cell => `"${cell.textContent.replace(/"/g, '""').trim()}"`).join(',')
  ).join('\n');

  const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = `${filename}_${new Date().toISOString().slice(0,10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

// ─── SHOW/HIDE ALERT ──────────────────────────────────────
function showAlert(elementId, message) {
  const el = document.getElementById(elementId);
  if (!el) return;
  el.textContent = message;
  el.style.display = 'flex';
}
function hideAlert(elementId) {
  const el = document.getElementById(elementId);
  if (el) el.style.display = 'none';
}

// ─── SCREEN SWITCHER ──────────────────────────────────────
function showScreen(id) {
  document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
  const target = document.getElementById(id);
  if (target) target.classList.add('active');
}

// ─── HELPERS ──────────────────────────────────────────────
function setText(id, val) {
  const el = document.getElementById(id);
  if (el) el.textContent = val;
}
function escapeHtml(str) {
  if (!str) return '';
  return String(str).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}
function truncate(str, len) {
  return str && str.length > len ? str.slice(0, len) + '…' : (str || '');
}
