/**
 * charts.js
 * ─────────────────────────────────────────
 * All Chart.js chart renderers.
 */

// Store chart instances so we can destroy and redraw
const chartInstances = {};

// Shared chart defaults matching our dark theme
function applyThemeDefaults() {
  const isDark = document.documentElement.getAttribute('data-theme') !== 'light';
  Chart.defaults.color = isDark ? '#8b91b0' : '#5a5e7a';
  Chart.defaults.borderColor = isDark ? '#2a2e42' : '#c8cce6';
  Chart.defaults.font.family = "'Syne', sans-serif";
}

function destroyChart(id) {
  if (chartInstances[id]) {
    chartInstances[id].destroy();
    delete chartInstances[id];
  }
}

// ─── BAR: Products with most breaks ──────────────────────
function renderChartBreaks(products) {
  destroyChart('chartBreaks');
  applyThemeDefaults();
  const top = Object.values(products)
    .filter(p => p.totalBreaks > 0)
    .sort((a, b) => b.totalBreaks - a.totalBreaks)
    .slice(0, 10);

  const ctx = document.getElementById('chartBreaks');
  if (!top.length) { ctx.parentElement.style.opacity = '.4'; return; }
  ctx.parentElement.style.opacity = '1';

  chartInstances['chartBreaks'] = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: top.map(p => truncate(p.descripcion, 18)),
      datasets: [{
        label: 'Quiebres de stock',
        data: top.map(p => p.totalBreaks),
        backgroundColor: '#ff5c6a99',
        borderColor: '#ff5c6a',
        borderWidth: 2,
        borderRadius: 4,
      }]
    },
    options: {
      indexAxis: 'y',
      responsive: true,
      plugins: { legend: { display: false } },
      scales: {
        x: { grid: { color: Chart.defaults.borderColor }, ticks: { stepSize: 1 } },
        y: { grid: { display: false } }
      }
    }
  });
}

// ─── BAR: Products with most days out ────────────────────
function renderChartTime(products) {
  destroyChart('chartTime');
  applyThemeDefaults();
  const top = Object.values(products)
    .filter(p => p.totalDaysOut > 0)
    .sort((a, b) => b.totalDaysOut - a.totalDaysOut)
    .slice(0, 10);

  const ctx = document.getElementById('chartTime');
  if (!top.length) { ctx.parentElement.style.opacity = '.4'; return; }
  ctx.parentElement.style.opacity = '1';

  chartInstances['chartTime'] = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: top.map(p => truncate(p.descripcion, 18)),
      datasets: [{
        label: 'Días sin stock',
        data: top.map(p => p.totalDaysOut),
        backgroundColor: '#f5c84299',
        borderColor: '#f5c842',
        borderWidth: 2,
        borderRadius: 4,
      }]
    },
    options: {
      indexAxis: 'y',
      responsive: true,
      plugins: { legend: { display: false } },
      scales: {
        x: { grid: { color: Chart.defaults.borderColor } },
        y: { grid: { display: false } }
      }
    }
  });
}

// ─── BAR: Breaks by group ─────────────────────────────────
function renderChartGroup(products) {
  destroyChart('chartGroup');
  applyThemeDefaults();
  const groupMap = {};
  Object.values(products).forEach(p => {
    groupMap[p.grupo] = (groupMap[p.grupo] || 0) + p.totalBreaks;
  });
  const sorted = Object.entries(groupMap)
    .filter(([, v]) => v > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10);

  const ctx = document.getElementById('chartGroup');
  if (!sorted.length) { ctx.parentElement.style.opacity = '.4'; return; }
  ctx.parentElement.style.opacity = '1';

  chartInstances['chartGroup'] = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: sorted.map(([k]) => truncate(k, 20)),
      datasets: [{
        label: 'Quiebres',
        data: sorted.map(([, v]) => v),
        backgroundColor: '#5b8aff99',
        borderColor: '#5b8aff',
        borderWidth: 2,
        borderRadius: 4,
      }]
    },
    options: {
      responsive: true,
      plugins: { legend: { display: false } },
      scales: {
        x: { grid: { display: false } },
        y: { grid: { color: Chart.defaults.borderColor }, ticks: { stepSize: 1 } }
      }
    }
  });
}

// ─── LINE: Stock timeline for selected product ────────────
function renderChartTimeline(product) {
  destroyChart('chartTimeline');
  applyThemeDefaults();
  if (!product) return;

  const movements = product.movements;
  const labels = movements.map(m => fmtDate(m.fecha));
  const data = movements.map(m => m.saldo);

  // Build annotation zones for breaks
  const breakZones = product.breaks.map(b => ({
    type: 'box',
    xMin: fmtDate(b.startDate),
    xMax: b.endDate ? fmtDate(b.endDate) : labels[labels.length - 1],
    backgroundColor: 'rgba(255,92,106,0.12)',
    borderColor: 'rgba(255,92,106,0.3)',
    borderWidth: 1,
  }));

  const ctx = document.getElementById('chartTimeline');
  chartInstances['chartTimeline'] = new Chart(ctx, {
    type: 'line',
    data: {
      labels,
      datasets: [
        {
          label: 'Saldo',
          data,
          borderColor: '#5b8aff',
          backgroundColor: 'rgba(91,138,255,0.12)',
          borderWidth: 2,
          pointRadius: movements.length < 100 ? 4 : 0,
          pointBackgroundColor: data.map(v => v <= 0 ? '#ff5c6a' : '#2dd98a'),
          fill: true,
          tension: 0.2,
        },
        {
          label: 'Línea cero',
          data: labels.map(() => 0),
          borderColor: 'rgba(255,92,106,0.4)',
          borderWidth: 1,
          borderDash: [6, 3],
          pointRadius: 0,
          fill: false,
        }
      ]
    },
    options: {
      responsive: true,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { labels: { boxWidth: 12, font: { size: 11 } } },
        tooltip: {
          callbacks: {
            afterBody: (items) => {
              const val = items[0]?.raw;
              if (val !== undefined && val <= 0) return ['⚠️ Sin existencia'];
              return [];
            }
          }
        }
      },
      scales: {
        x: {
          grid: { color: Chart.defaults.borderColor },
          ticks: {
            maxTicksLimit: 12,
            maxRotation: 45,
            font: { size: 10 }
          }
        },
        y: {
          grid: { color: Chart.defaults.borderColor },
          ticks: { font: { size: 11 } }
        }
      }
    }
  });
}

// Refresh all charts (on theme change)
function refreshAllCharts(products) {
  applyThemeDefaults();
  renderChartBreaks(products);
  renderChartTime(products);
  renderChartGroup(products);
}

function truncate(str, len) {
  return str && str.length > len ? str.slice(0, len) + '…' : (str || '');
}
