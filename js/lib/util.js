// Shared helpers for the Ricky AI Toolkit.

export function h(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'dataset') Object.assign(node.dataset, v);
    else if (k === 'style' && typeof v === 'object') Object.assign(node.style, v);
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k in node && !k.includes('-') && k !== 'list' && k !== 'form') node[k] = v;
    else node.setAttribute(k, v);
  }
  appendChildren(node, children);
  return node;
}

function appendChildren(node, children) {
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    if (Array.isArray(c)) appendChildren(node, c);
    else if (c instanceof Node) node.appendChild(c);
    else node.appendChild(document.createTextNode(String(c)));
  }
}

export function panel(title, ...children) {
  return h('section', { class: 'panel' }, title ? h('h2', { class: 'panel-title' }, title) : null, ...children);
}

export function field(labelText, control, hint) {
  return h('label', { class: 'field' },
    h('span', { class: 'field-label' }, labelText),
    control,
    hint ? h('span', { class: 'hint' }, hint) : null);
}

export function stat(label, value) {
  return h('div', { class: 'stat' }, h('small', {}, label), h('strong', {}, value));
}

export function dataTable(headers, rows, limit = 10) {
  const tb = h('table', { class: 'data' });
  const thead = h('thead', {}, h('tr', {}, ...headers.map(c => h('th', {}, c))));
  const tbody = h('tbody', {});
  for (const r of rows.slice(0, limit)) {
    tbody.append(h('tr', {}, ...headers.map(c => h('td', {}, formatCell(r[c])))));
  }
  tb.append(thead, tbody);
  return h('div', { class: 'table-wrap' }, tb);
}

export function formatCell(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : v.toFixed(4);
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

export function fmt(n, d = 4) {
  if (!isFinite(n)) return String(n);
  if (n === 0) return '0';
  const abs = Math.abs(n);
  if (abs >= 1e6 || abs < 1e-3) return n.toExponential(2);
  return String(Number(n.toFixed(d)));
}

// ---------- deterministic randomness ----------

export function hashString(s) {
  let hsh = 2166136261;
  for (let i = 0; i < s.length; i++) {
    hsh ^= s.charCodeAt(i);
    hsh = Math.imul(hsh, 16777619);
  }
  return hsh >>> 0;
}

export function mulberry32(seed) {
  let a = typeof seed === 'string' ? hashString(seed) : (seed >>> 0);
  return function () {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function randn(rng) {
  let u = 0;
  let v = 0;
  while (u === 0) u = rng();
  while (v === 0) v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

// ---------- CSV / JSONL ----------

export function parseCSV(text) {
  const rows = [];
  let field = '';
  let row = [];
  let inQuotes = false;
  const pushField = () => { row.push(field); field = ''; };
  const pushRow = () => {
    pushField();
    if (row.some(v => v.trim() !== '')) rows.push(row);
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ',') pushField();
    else if (c === '\n') pushRow();
    else if (c === '\r') { if (text[i + 1] !== '\n') pushRow(); }
    else field += c;
  }
  if (field !== '' || row.length) pushRow();
  if (!rows.length) return { headers: [], rows: [] };
  const headers = rows.shift().map(s => s.trim());
  return { headers, rows };
}

export function toCSV(headers, rows) {
  const esc = v => {
    const s = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const lines = [headers.map(esc).join(',')];
  for (const r of rows) lines.push(r.map(esc).join(','));
  return lines.join('\n') + '\n';
}

export function detectFormat(text) {
  const t = (text || '').trim();
  if (!t) return 'empty';
  if (t.startsWith('[')) return 'json';
  if (t.startsWith('{')) {
    const lines = t.split(/\r?\n/).filter(l => l.trim());
    if (lines.length > 1 && lines.every(l => l.trim().startsWith('{'))) return 'jsonl';
    try { JSON.parse(t); return 'json'; } catch { return 'jsonl'; }
  }
  return 'csv';
}

export function parseTable(text) {
  const t = (text || '').trim();
  if (!t) throw new Error('Input is empty.');
  const f = detectFormat(t);
  if (f === 'csv') {
    const { headers, rows } = parseCSV(t);
    if (!headers.length) throw new Error('No header row found.');
    return {
      format: 'csv',
      headers,
      rows: rows.map(r => {
        const o = {};
        headers.forEach((k, i) => { o[k] = r[i] === undefined ? '' : r[i]; });
        return o;
      })
    };
  }
  let arr;
  if (f === 'jsonl') {
    arr = t.split(/\r?\n/).filter(l => l.trim()).map((l, i) => {
      try { return JSON.parse(l); } catch (e) { throw new Error(`Line ${i + 1}: ${e.message}`); }
    });
  } else {
    const j = JSON.parse(t);
    arr = Array.isArray(j) ? j : (Array.isArray(j.data) ? j.data : [j]);
  }
  if (!arr.length) throw new Error('No rows found.');
  if (arr.some(x => typeof x !== 'object' || x === null || Array.isArray(x))) {
    throw new Error('Expected rows as JSON objects.');
  }
  const headers = [...new Set(arr.flatMap(x => Object.keys(x)))];
  return { format: 'jsonl', headers, rows: arr };
}

export function toTable(rows, format, headers) {
  const cols = headers && headers.length ? headers : [...new Set(rows.flatMap(r => Object.keys(r)))];
  if (format === 'csv') return toCSV(cols, rows.map(r => cols.map(c => r[c])));
  return rows.map(r => JSON.stringify(r)).join('\n') + '\n';
}

// ---------- browser helpers ----------

export function download(filename, text, type = 'text/plain') {
  const blob = new Blob([text], { type: type + ';charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: filename });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export async function copyText(text, btn) {
  let ok = false;
  try {
    await navigator.clipboard.writeText(text);
    ok = true;
  } catch {
    try {
      const ta = h('textarea', { value: text, style: { position: 'fixed', opacity: '0' } });
      document.body.appendChild(ta);
      ta.select();
      ok = document.execCommand('copy');
      ta.remove();
    } catch { ok = false; }
  }
  if (btn) {
    const old = btn.textContent;
    btn.textContent = ok ? 'Copied' : 'Copy failed';
    setTimeout(() => { btn.textContent = old; }, 1200);
  }
}

// Rough token estimate: enough for budgeting, not billing.
export function estimateTokens(text) {
  if (!text) return 0;
  const words = text.trim() ? text.trim().split(/\s+/).length : 0;
  return Math.ceil(Math.max(text.length / 4, words * 1.3));
}
