/**
 * app.js
 * ─────────────────────────────────────────
 * Main application controller.
 * Wires UI events → data processing → rendering.
 */

// ─── APP STATE ────────────────────────────────────────────
const AppState = {
  rawRows: null,
  headers: [],
  columnMapping: {},
  allData: null,       // { products, breakEvents, groupSummary }
  filteredData: null,
  fileName: '',
};

// ─── BOOT ─────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  setupUploadZone();
  setupMappingScreen();
  setupDashboardControls();
  setupThemeToggle();
});

// ─── UPLOAD ZONE ──────────────────────────────────────────
function setupUploadZone() {
  const fileInput = document.getElementById('fileInput');
  const dropzone  = document.getElementById('dropzone');

  fileInput.addEventListener('change', e => handleFile(e.target.files[0]));

  dropzone.addEventListener('dragover', e => {
    e.preventDefault();
    dropzone.classList.add('drag-over');
  });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('drag-over'));
  dropzone.addEventListener('drop', e => {
    e.preventDefault();
    dropzone.classList.remove('drag-over');
    const file = e.dataTransfer.files[0];
    if (file) handleFile(file);
  });
}

async function handleFile(file) {
  hideAlert('uploadError');
  if (!file) return;

  if (!/\.(xlsx|xls)$/i.test(file.name)) {
    showAlert('uploadError', '❌ Solo se aceptan archivos .xlsx o .xls');
    return;
  }

  try {
    showProcessing('Leyendo archivo Excel...');
    const { headers, rows, sheetName } = await parseExcel(file);
    AppState.rawRows   = rows;
    AppState.headers   = headers;
    AppState.fileName  = file.name;
    AppState.columnMapping = autoDetectMapping(headers);
    hideProcessing();
    showMappingScreen(headers, rows, file.name);
  } catch (err) {
    hideProcessing();
    showAlert('uploadError', '❌ ' + err.message);
  }
}

// ─── MAPPING SCREEN ───────────────────────────────────────
function showMappingScreen(headers, rows, fileName) {
  document.getElementById('previewFileName').textContent = fileName;
  buildPreviewTable(rows.slice(0, 5), headers);
  buildMappingGrid(headers);
  showScreen('screenMapping');
}

function buildPreviewTable(rows, headers) {
  const table = document.getElementById('previewTable');
  table.innerHTML = '';
  const thead = table.createTHead();
  const hrow  = thead.insertRow();
  headers.forEach(h => {
    const th = document.createElement('th');
    th.textContent = h;
    hrow.appendChild(th);
  });
  const tbody = table.createTBody();
  rows.forEach(row => {
    const tr = tbody.insertRow();
    headers.forEach(h => {
      const td = tr.insertCell();
      td.textContent = row[h] !== undefined ? String(row[h]).slice(0, 50) : '';
    });
  });
}

function buildMappingGrid(headers) {
  const grid = document.getElementById('mappingGrid');
  grid.innerHTML = '';

  const options = ['', ...headers];

  FIELD_DEFS.forEach(field => {
    const div = document.createElement('div');
    div.className = 'mapping-field';

    const label = document.createElement('label');
    label.innerHTML = `${field.label} ${field.required
      ? '<span class="req">*Req</span>'
      : '<span class="opt">Opcional</span>'}`;

    const select = document.createElement('select');
    select.id = `map_${field.key}`;

    options.forEach(opt => {
      const el = document.createElement('option');
      el.value = opt;
      el.textContent = opt || '— No mapear —';
      if (opt && AppState.columnMapping[field.key] === opt) el.selected = true;
      select.appendChild(el);
    });

    div.appendChild(label);
    div.appendChild(select);
    grid.appendChild(div);
  });
}

function setupMappingScreen() {
  document.getElementById('btnProcess').addEventListener('click', processData);
}

function collectMapping() {
  const mapping = {};
  FIELD_DEFS.forEach(field => {
    const sel = document.getElementById(`map_${field.key}`);
    if (sel) mapping[field.key] = sel.value;
  });
  return mapping;
}

function goToUpload() {
  showScreen('screenUpload');
}

// ─── PROCESSING ───────────────────────────────────────────
async function processData() {
  hideAlert('mappingError');
  const mapping = collectMapping();

  // Validate required fields
  const missing = FIELD_DEFS.filter(f => f.required && !mapping[f.key]);
  if (missing.length) {
    showAlert('mappingError', `⚠️ Faltan campos requeridos: ${missing.map(f => f.label).join(', ')}`);
    return;
  }

  // Need at least saldo OR (entrada + salida)
  if (!mapping.saldo && !mapping.entrada && !mapping.salida) {
    showAlert('mappingError', '⚠️ Debes mapear al menos "Saldo" o las columnas "Entrada" y "Salida".');
    return;
  }

  AppState.columnMapping = mapping;

  showProcessing('Normalizando datos...');
  await sleep(50);

  const { records, warnings } = normalizeRows(AppState.rawRows, mapping);

  if (!records.length) {
    hideProcessing();
    showAlert('mappingError', '❌ No se encontraron registros válidos. Revisa el mapeo de columnas.');
    return;
  }

  setProcessingMsg(`Detectando quiebres de stock en ${records.length.toLocaleString()} movimientos...`);
  await sleep(50);

  const data = processKardex(records);
  AppState.allData = data;

  const totalEvents = data.breakEvents.length;
  setProcessingMsg(`Se detectaron ${totalEvents} eventos de desabastecimiento. Construyendo tablero...`);
  await sleep(80);

  // Show warnings if any
  if (warnings.length > 0) {
    console.warn(`[KardexBI] ${warnings.length} advertencias de normalización:`, warnings);
  }

  // Init filters
  resetFilters();
  AppState.filteredData = applyFilters(data, getFilters());

  populateFilterSelects(data.products);
  await sleep(20);

  renderDashboard(AppState.filteredData);
  hideProcessing();

  // Show dashboard controls
  document.getElementById('btnReset').style.display = '';
  document.getElementById('btnExportReport').style.display = '';

  showScreen('screenDashboard');
}

// ─── RENDER DASHBOARD ─────────────────────────────────────
function renderDashboard(filtered) {
  const { products, breakEvents, groupSummary } = filtered;

  // KPIs
  const kpis = computeKPIs(products, breakEvents);
  renderKPIs(kpis);

  // Executive summary
  const summaryLines = buildExecutiveSummary(kpis, products);
  renderExecSummary(summaryLines);

  // Charts
  renderChartBreaks(products);
  renderChartTime(products);
  renderChartGroup(products);

  // Populate product selector for timeline
  populateProductSelector(products);
  const firstProduct = Object.values(products)[0];
  if (firstProduct) renderChartTimeline(firstProduct);

  // Critical ranking
  renderCriticalRanking(products);

  // Tables
  clearTables();
  renderBreakEventsTable(breakEvents);
  renderProductSummaryTable(products);
  renderGroupSummaryTable(groupSummary);
}

// ─── DASHBOARD CONTROLS ───────────────────────────────────
function setupDashboardControls() {
  document.getElementById('btnApplyFilters').addEventListener('click', applyAndRender);
  document.getElementById('btnResetFilters').addEventListener('click', () => {
    resetFilters();
    applyAndRender();
  });

  document.getElementById('selectProductChart').addEventListener('change', e => {
    const code = e.target.value;
    const p = AppState.filteredData?.products[code];
    if (p) renderChartTimeline(p);
  });

  document.getElementById('btnReset').addEventListener('click', () => {
    AppState.rawRows = null;
    AppState.allData = null;
    AppState.filteredData = null;
    document.getElementById('fileInput').value = '';
    document.getElementById('btnReset').style.display = 'none';
    document.getElementById('btnExportReport').style.display = 'none';
    showScreen('screenUpload');
  });

  document.getElementById('btnExportReport').addEventListener('click', exportFullReport);
}

function getFilters() {
  return {
    dateFrom:  document.getElementById('fDateFrom').value,
    dateTo:    document.getElementById('fDateTo').value,
    group:     document.getElementById('fGroup').value,
    subgroup:  document.getElementById('fSubgroup').value,
    code:      document.getElementById('fCode').value.trim(),
    status:    document.getElementById('fStatus').value,
    granularity: document.getElementById('fGranularity').value,
  };
}

function applyAndRender() {
  if (!AppState.allData) return;
  AppState.filteredData = applyFilters(AppState.allData, getFilters());
  renderDashboard(AppState.filteredData);
}

function resetFilters() {
  ['fDateFrom','fDateTo','fCode'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = '';
  });
  ['fGroup','fSubgroup','fStatus','fGranularity'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.selectedIndex = 0;
  });
  if (AppState.allData) {
    document.getElementById('fGranularity').value = 'month';
  }
}

// ─── EXPORT FULL REPORT ───────────────────────────────────
function exportFullReport() {
  if (!AppState.filteredData) return;
  const { products, breakEvents } = AppState.filteredData;
  const kpis = computeKPIs(products, breakEvents);
  const summary = buildExecutiveSummary(kpis, products);

  let csv = 'REPORTE KARDEXBI\n';
  csv += `Generado:,${new Date().toLocaleString('es-CO')}\n\n`;
  csv += 'RESUMEN EJECUTIVO\n';
  // Strip HTML tags from summary
  summary.forEach(l => { csv += `"${l.replace(/<[^>]+>/g, '')}"\n`; });
  csv += '\n';
  csv += `Total productos,${kpis.totalProducts}\n`;
  csv += `Productos con quiebre,${kpis.breakProducts}\n`;
  csv += `Eventos de quiebre,${kpis.totalEvents}\n`;
  csv += `Tiempo promedio sin stock (días),${kpis.avgTime}\n\n`;

  csv += 'EVENTOS DE DESABASTECIMIENTO\n';
  csv += 'Código,Producto,Grupo,Subgrupo,Inicio Quiebre,Fin Quiebre,Duración (días),Resurtido,Fecha Resurtido,Observaciones\n';
  breakEvents.forEach(e => {
    csv += `"${e.codigo}","${e.descripcion}","${e.grupo}","${e.subgrupo}","${fmtDate(e.startDate)}","${e.endDate ? fmtDate(e.endDate) : 'Aún sin stock'}","${e.durationDays}","${e.resurtido ? 'Sí' : 'No'}","${e.restockDate ? fmtDate(e.restockDate) : ''}","${e.notes}"\n`;
  });

  const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `KardexBI_Reporte_${new Date().toISOString().slice(0,10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

// ─── THEME TOGGLE ─────────────────────────────────────────
function setupThemeToggle() {
  document.getElementById('btnToggleTheme').addEventListener('click', () => {
    const html = document.documentElement;
    const current = html.getAttribute('data-theme');
    html.setAttribute('data-theme', current === 'dark' ? 'light' : 'dark');
    if (AppState.filteredData) {
      refreshAllCharts(AppState.filteredData.products);
    }
  });
}

// ─── PROCESSING OVERLAY ───────────────────────────────────
function showProcessing(msg) {
  document.getElementById('processingMsg').textContent = msg || 'Procesando...';
  document.getElementById('processingOverlay').style.display = 'flex';
}
function setProcessingMsg(msg) {
  document.getElementById('processingMsg').textContent = msg;
}
function hideProcessing() {
  document.getElementById('processingOverlay').style.display = 'none';
}
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
