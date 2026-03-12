/**
 * dataProcessor.js
 * ─────────────────────────────────────────
 * Core business logic: parse Excel, map columns,
 * normalize rows, detect stock breaks, compute KPIs.
 */

// ─── COLUMN MAPPING SCHEMA ───────────────────────────────
// Required fields and their canonical names
const FIELD_DEFS = [
  { key: 'fecha',      label: 'Fecha',            required: true  },
  { key: 'codigo',     label: 'Código interno',   required: true  },
  { key: 'descripcion',label: 'Descripción',      required: true  },
  { key: 'grupo',      label: 'Grupo',            required: false },
  { key: 'subgrupo',   label: 'Subgrupo',         required: false },
  { key: 'entrada',    label: 'Cantidad entrada', required: false },
  { key: 'salida',     label: 'Cantidad salida',  required: false },
  { key: 'saldo',      label: 'Saldo / Existencia', required: false },
  { key: 'tipo',       label: 'Tipo de movimiento', required: false },
];

// ─── PARSE EXCEL ─────────────────────────────────────────
/**
 * Reads a File object and returns { headers, rows }
 * rows = array of plain objects keyed by header
 */
function parseExcel(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = e => {
      try {
        const wb = XLSX.read(e.target.result, { type: 'array', cellDates: true });
        const ws = wb.Sheets[wb.SheetNames[0]]; // first sheet
        const data = XLSX.utils.sheet_to_json(ws, { defval: '', raw: false, dateNF: 'yyyy-mm-dd' });
        if (!data.length) return reject(new Error('El archivo está vacío o no tiene datos.'));
        const headers = Object.keys(data[0]);
        resolve({ headers, rows: data, sheetName: wb.SheetNames[0] });
      } catch (err) {
        reject(new Error('No se pudo leer el archivo Excel. Verifica que sea un .xlsx o .xls válido.'));
      }
    };
    reader.onerror = () => reject(new Error('Error al leer el archivo.'));
    reader.readAsArrayBuffer(file);
  });
}

// ─── AUTO-DETECT COLUMN MAPPING ──────────────────────────
/**
 * Tries to auto-match header names to our field keys.
 * Returns a mapping { fieldKey: headerName | '' }
 */
function autoDetectMapping(headers) {
  const HINTS = {
    fecha:       ['fecha', 'date', 'fec', 'dia', 'day', 'f_mov', 'fec_mov'],
    codigo:      ['codigo', 'code', 'cod', 'sku', 'ref', 'internal', 'clave', 'item'],
    descripcion: ['descripcion', 'description', 'desc', 'nombre', 'name', 'product', 'articulo', 'item'],
    grupo:       ['grupo', 'group', 'categoria', 'category', 'familia'],
    subgrupo:    ['subgrupo', 'subgroup', 'subcategoria', 'subfamilia', 'linea'],
    entrada:     ['entrada', 'entradas', 'ingresos', 'in', 'qty_in', 'cantidad_in', 'compras', 'recepcion'],
    salida:      ['salida', 'salidas', 'egresos', 'out', 'qty_out', 'cantidad_out', 'ventas', 'despacho'],
    saldo:       ['saldo', 'balance', 'existencia', 'stock', 'qty', 'cantidad', 'disponible', 'exist'],
    tipo:        ['tipo', 'type', 'movimiento', 'mov', 'concepto'],
  };

  const result = {};
  const usedHeaders = new Set();

  for (const [field, hints] of Object.entries(HINTS)) {
    const found = headers.find(h => {
      const normalized = h.toLowerCase().trim().replace(/[^a-z0-9_]/g, '');
      return hints.some(hint => normalized.includes(hint)) && !usedHeaders.has(h);
    });
    result[field] = found || '';
    if (found) usedHeaders.add(found);
  }
  return result;
}

// ─── NORMALIZE ROWS ───────────────────────────────────────
/**
 * Given raw rows and a column mapping, produce normalized records.
 * Each record: { fecha(Date), codigo, descripcion, grupo, subgrupo,
 *               entrada(num), salida(num), saldo(num|null), tipo, _raw }
 */
function normalizeRows(rows, mapping) {
  const warnings = [];
  const records = [];

  rows.forEach((row, i) => {
    const lineNum = i + 2; // Excel row number

    // ── date ──
    let fecha = null;
    const rawFecha = mapping.fecha ? row[mapping.fecha] : null;
    if (rawFecha) {
      if (rawFecha instanceof Date) {
        fecha = rawFecha;
      } else {
        fecha = parseDate(String(rawFecha));
      }
    }
    if (!fecha) {
      warnings.push(`Fila ${lineNum}: fecha inválida ("${rawFecha}"), se omitirá.`);
      return;
    }

    // ── code ──
    const codigo = mapping.codigo ? String(row[mapping.codigo] || '').trim() : '';
    if (!codigo) {
      warnings.push(`Fila ${lineNum}: código interno vacío, se omitirá.`);
      return;
    }

    const descripcion = mapping.descripcion ? String(row[mapping.descripcion] || '').trim() : codigo;
    const grupo       = mapping.grupo      ? String(row[mapping.grupo]      || '').trim() : '(sin grupo)';
    const subgrupo    = mapping.subgrupo   ? String(row[mapping.subgrupo]   || '').trim() : '(sin subgrupo)';
    const tipo        = mapping.tipo       ? String(row[mapping.tipo]       || '').trim() : '';

    const entrada = parseNum(mapping.entrada ? row[mapping.entrada] : null);
    const salida  = parseNum(mapping.salida  ? row[mapping.salida]  : null);
    const saldo   = parseNum(mapping.saldo   ? row[mapping.saldo]   : null);

    records.push({ fecha, codigo, descripcion, grupo, subgrupo, tipo, entrada, salida, saldo, _raw: row });
  });

  return { records, warnings };
}

// ─── RECONSTRUCT BALANCE ─────────────────────────────────
/**
 * For a sorted list of movements of ONE product,
 * reconstruct the saldo column if it's missing or partial.
 */
function reconstructBalance(movements) {
  let running = 0;
  movements.forEach(m => {
    if (m.saldo !== null && !isNaN(m.saldo)) {
      running = m.saldo; // trust the file's saldo
    } else {
      running += (m.entrada || 0) - (m.salida || 0);
      m.saldo = running;
    }
  });
  return movements;
}

// ─── DETECT STOCK BREAKS ─────────────────────────────────
/**
 * Given sorted movements for one product, identify all break periods.
 * Returns array of { startDate, endDate|null, durationDays, resurtido }
 */
function detectBreaks(movements) {
  const breaks = [];
  let inBreak = false;
  let breakStart = null;

  for (let i = 0; i < movements.length; i++) {
    const m = movements[i];
    const saldo = m.saldo;

    if (!inBreak && saldo <= 0) {
      // break starts
      inBreak = true;
      breakStart = m.fecha;
    } else if (inBreak && saldo > 0) {
      // break ends — resurtido
      breaks.push({
        startDate: breakStart,
        endDate: m.fecha,
        durationDays: dateDiffDays(breakStart, m.fecha),
        resurtido: true,
        restockDate: m.fecha,
        restockQty: m.entrada || m.saldo,
      });
      inBreak = false;
      breakStart = null;
    }
  }

  // Still in break at end of data
  if (inBreak) {
    const lastDate = movements[movements.length - 1].fecha;
    breaks.push({
      startDate: breakStart,
      endDate: null,
      durationDays: dateDiffDays(breakStart, lastDate),
      resurtido: false,
      restockDate: null,
      restockQty: null,
    });
  }

  return breaks;
}

// ─── PROCESS KARDEX ──────────────────────────────────────
/**
 * Main processing function.
 * Input: normalized records.
 * Output: { products, breakEvents, groupSummary }
 */
function processKardex(records) {
  // Group records by codigo
  const byProduct = {};
  records.forEach(r => {
    if (!byProduct[r.codigo]) byProduct[r.codigo] = [];
    byProduct[r.codigo].push(r);
  });

  const products = {};
  const breakEvents = [];

  for (const [codigo, movements] of Object.entries(byProduct)) {
    // Sort by date (respect file order for same-day movements)
    const sorted = movements.sort((a, b) => a.fecha - b.fecha);

    // Reconstruct balance if needed
    reconstructBalance(sorted);

    // Detect breaks
    const breaks = detectBreaks(sorted);

    const meta = sorted[0]; // take meta from first movement
    const currentSaldo = sorted[sorted.length - 1].saldo;
    const totalDaysOut = breaks.reduce((sum, b) => sum + (b.durationDays || 0), 0);

    products[codigo] = {
      codigo,
      descripcion: meta.descripcion,
      grupo: meta.grupo,
      subgrupo: meta.subgrupo,
      movements: sorted,
      breaks,
      totalBreaks: breaks.length,
      totalDaysOut,
      avgDaysOut: breaks.length ? (totalDaysOut / breaks.length).toFixed(1) : 0,
      firstBreakDate: breaks.length ? breaks[0].startDate : null,
      lastBreakDate: breaks.length ? breaks[breaks.length - 1].startDate : null,
      lastRestockDate: breaks.filter(b => b.resurtido).map(b => b.restockDate).sort((a,b)=>b-a)[0] || null,
      currentStatus: currentSaldo <= 0 ? 'out' : 'ok',
      currentSaldo,
    };

    // Populate flat break events list
    breaks.forEach((b, idx) => {
      breakEvents.push({
        codigo,
        descripcion: meta.descripcion,
        grupo: meta.grupo,
        subgrupo: meta.subgrupo,
        breakNum: idx + 1,
        startDate: b.startDate,
        endDate: b.endDate,
        durationDays: b.durationDays,
        resurtido: b.resurtido,
        restockDate: b.restockDate,
        notes: !b.resurtido ? 'Aún sin existencia' : '',
      });
    });
  }

  // Group summary
  const groupMap = {};
  Object.values(products).forEach(p => {
    const gKey = p.grupo;
    const sgKey = `${p.grupo}||${p.subgrupo}`;
    if (!groupMap[gKey]) groupMap[gKey] = { grupo: p.grupo, subgrupo: null, products: 0, totalBreaks: 0, totalDaysOut: 0, subgroups: {} };
    groupMap[gKey].products++;
    groupMap[gKey].totalBreaks += p.totalBreaks;
    groupMap[gKey].totalDaysOut += p.totalDaysOut;

    if (!groupMap[gKey].subgroups[sgKey]) {
      groupMap[gKey].subgroups[sgKey] = { grupo: p.grupo, subgrupo: p.subgrupo, products: 0, totalBreaks: 0, totalDaysOut: 0 };
    }
    groupMap[gKey].subgroups[sgKey].products++;
    groupMap[gKey].subgroups[sgKey].totalBreaks += p.totalBreaks;
    groupMap[gKey].subgroups[sgKey].totalDaysOut += p.totalDaysOut;
  });

  // Flatten group summary
  const groupSummary = [];
  Object.values(groupMap).forEach(g => {
    groupSummary.push({ grupo: g.grupo, subgrupo: '(total)', products: g.products, totalBreaks: g.totalBreaks, totalDaysOut: g.totalDaysOut });
    Object.values(g.subgroups).forEach(sg => {
      groupSummary.push({ grupo: sg.grupo, subgrupo: sg.subgrupo, products: sg.products, totalBreaks: sg.totalBreaks, totalDaysOut: sg.totalDaysOut });
    });
  });

  return { products, breakEvents, groupSummary };
}

// ─── FILTER LOGIC ─────────────────────────────────────────
/**
 * Applies current filter state to products and breakEvents.
 * Returns filtered copies.
 */
function applyFilters(data, filters) {
  let { products, breakEvents, groupSummary } = data;

  // Convert to array for filtering
  let productArr = Object.values(products);

  if (filters.dateFrom) {
    const from = new Date(filters.dateFrom);
    productArr = productArr.map(p => ({
      ...p,
      breaks: p.breaks.filter(b => !b.endDate || b.endDate >= from),
    }));
  }
  if (filters.dateTo) {
    const to = new Date(filters.dateTo);
    to.setHours(23, 59, 59, 999);
    productArr = productArr.map(p => ({
      ...p,
      breaks: p.breaks.filter(b => b.startDate <= to),
    }));
  }
  if (filters.group) {
    productArr = productArr.filter(p => p.grupo === filters.group);
  }
  if (filters.subgroup) {
    productArr = productArr.filter(p => p.subgrupo === filters.subgroup);
  }
  if (filters.code) {
    const q = filters.code.toLowerCase();
    productArr = productArr.filter(p => p.codigo.toLowerCase().includes(q) || p.descripcion.toLowerCase().includes(q));
  }
  if (filters.status === 'break') {
    productArr = productArr.filter(p => p.breaks.length > 0);
  } else if (filters.status === 'restocked') {
    productArr = productArr.filter(p => p.breaks.some(b => b.resurtido));
  } else if (filters.status === 'out') {
    productArr = productArr.filter(p => p.currentStatus === 'out');
  }

  // Rebuild filtered objects
  const filteredProducts = {};
  productArr.forEach(p => { filteredProducts[p.codigo] = p; });

  // Filter break events
  const filteredBreakEvents = breakEvents.filter(e => filteredProducts[e.codigo]);

  return { products: filteredProducts, breakEvents: filteredBreakEvents, groupSummary };
}

// ─── COMPUTE KPIs ─────────────────────────────────────────
function computeKPIs(products, breakEvents) {
  const productArr = Object.values(products);
  const totalProducts = productArr.length;
  const breakProducts = productArr.filter(p => p.breaks.length > 0).length;
  const totalEvents = breakEvents.length;
  const totalDaysOut = productArr.reduce((s, p) => s + p.totalDaysOut, 0);
  const avgTime = breakProducts ? (totalDaysOut / breakProducts).toFixed(1) : 0;

  const worstProduct = productArr.sort((a, b) => b.totalDaysOut - a.totalDaysOut)[0];

  // Group with most breaks
  const groupBreaks = {};
  productArr.forEach(p => {
    groupBreaks[p.grupo] = (groupBreaks[p.grupo] || 0) + p.totalBreaks;
  });
  const topGroup = Object.entries(groupBreaks).sort((a, b) => b[1] - a[1])[0];

  // Subgroup with most breaks
  const subgroupBreaks = {};
  productArr.forEach(p => {
    const key = `${p.grupo} / ${p.subgrupo}`;
    subgroupBreaks[key] = (subgroupBreaks[key] || 0) + p.totalBreaks;
  });
  const topSubgroup = Object.entries(subgroupBreaks).sort((a, b) => b[1] - a[1])[0];

  return {
    totalProducts,
    breakProducts,
    totalEvents,
    avgTime,
    worstProduct: worstProduct && worstProduct.totalDaysOut > 0 ? worstProduct : null,
    topGroup: topGroup && topGroup[1] > 0 ? topGroup : null,
    topSubgroup: topSubgroup && topSubgroup[1] > 0 ? topSubgroup : null,
  };
}

// ─── EXECUTIVE SUMMARY ────────────────────────────────────
function buildExecutiveSummary(kpis, products) {
  const lines = [];
  const pArr = Object.values(products);

  lines.push(`Se analizaron <strong>${kpis.totalProducts}</strong> productos en el periodo seleccionado.`);

  if (kpis.totalEvents === 0) {
    lines.push('✅ No se detectaron quiebres de stock en el periodo analizado.');
    return lines;
  }

  lines.push(`Se detectaron <strong>${kpis.totalEvents}</strong> eventos de desabastecimiento en <strong>${kpis.breakProducts}</strong> productos.`);

  if (kpis.worstProduct) {
    lines.push(`El producto <strong>${kpis.worstProduct.descripcion}</strong> estuvo <strong>${kpis.worstProduct.totalDaysOut} días</strong> sin inventario (${kpis.worstProduct.totalBreaks} quiebre${kpis.worstProduct.totalBreaks > 1 ? 's' : ''}).`);
  }

  if (kpis.topGroup) {
    lines.push(`El grupo <strong>${kpis.topGroup[0]}</strong> presentó el mayor número de quiebres (<strong>${kpis.topGroup[1]}</strong> eventos).`);
  }

  const stillOut = pArr.filter(p => p.currentStatus === 'out');
  if (stillOut.length > 0) {
    lines.push(`⚠️ <strong>${stillOut.length}</strong> producto${stillOut.length > 1 ? 's continúan' : ' continúa'} sin existencia al cierre del periodo.`);
  }

  lines.push(`El tiempo promedio sin existencia por producto con quiebre fue de <strong>${kpis.avgTime} días</strong>.`);

  return lines;
}

// ─── UTIL HELPERS ─────────────────────────────────────────
function parseDate(str) {
  if (!str) return null;
  // Try ISO
  let d = new Date(str);
  if (!isNaN(d)) return d;
  // Try DD/MM/YYYY
  const parts = str.split(/[\/\-\.]/);
  if (parts.length === 3) {
    const [a, b, c] = parts.map(Number);
    // heuristic: if first part > 12 assume DD/MM/YYYY
    if (a > 12) d = new Date(c, b - 1, a);
    else d = new Date(c, a - 1, b);
    if (!isNaN(d)) return d;
  }
  return null;
}

function parseNum(val) {
  if (val === null || val === undefined || val === '') return null;
  const n = parseFloat(String(val).replace(/[^\d.\-]/g, ''));
  return isNaN(n) ? null : n;
}

function dateDiffDays(a, b) {
  if (!a || !b) return 0;
  return Math.max(0, Math.round((b - a) / (1000 * 60 * 60 * 24)));
}

function fmtDate(d) {
  if (!d) return '—';
  if (!(d instanceof Date)) d = new Date(d);
  return d.toLocaleDateString('es-CO', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

function fmtDays(n) {
  if (!n && n !== 0) return '—';
  return `${n} día${n !== 1 ? 's' : ''}`;
}
