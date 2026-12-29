import { h, panel, stat, parseTable, fmt } from '../lib/util.js';

export default {
  id: 'inspector',
  name: 'Dataset Inspector',
  blurb: 'Profile CSV or JSONL data',
  icon: '▤',
  mount(root) {
    const input = h('textarea', {
      rows: 8,
      class: 'mono',
      placeholder: 'name,age,label\nada,31,cat\nlin,27,dog'
    });
    const msg = h('p', { class: 'hint' }, 'Paste CSV or JSONL. Everything stays in your browser.');
    const summary = h('div', { class: 'stats' });
    const colWrap = h('div', { style: { display: 'none' } });
    const targetSel = h('select', {}, h('option', { value: '' }, '— none —'));
    const distEl = h('div', {});
    let rows = [];
    let headers = [];

    function renderDist() {
      distEl.replaceChildren();
      const col = targetSel.value;
      if (!col || !rows.length) {
        distEl.append(h('p', { class: 'hint' }, 'Pick a column to see its value distribution.'));
        return;
      }
      const counts = new Map();
      for (const r of rows) {
        const raw = r[col];
        const v = raw === undefined || raw === null || raw === '' ? '(missing)' : String(raw);
        counts.set(v, (counts.get(v) || 0) + 1);
      }
      const total = rows.length;
      const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15);
      for (const [val, c] of top) {
        distEl.append(h('div', { class: 'bar-row' },
          h('span', { class: 'bar-label', title: val }, val),
          h('div', { class: 'bar-track' }, h('div', { class: 'bar-fill', style: { width: (100 * c / total).toFixed(1) + '%' } })),
          h('span', { class: 'bar-count' }, `${c} (${(100 * c / total).toFixed(1)}%)`)
        ));
      }
      if (counts.size > 15) distEl.append(h('p', { class: 'hint' }, `…and ${counts.size - 15} more distinct values.`));
    }

    function reset() {
      rows = [];
      headers = [];
      summary.replaceChildren();
      colWrap.style.display = 'none';
      targetSel.replaceChildren(h('option', { value: '' }, '— none —'));
      distEl.replaceChildren();
      msg.className = 'hint';
      msg.textContent = 'Paste CSV or JSONL. Everything stays in your browser.';
    }

    function analyze() {
      const text = input.value;
      if (!text.trim()) { reset(); return; }
      let table;
      try {
        table = parseTable(text);
      } catch (err) {
        msg.className = 'error';
        msg.textContent = 'Could not parse: ' + err.message;
        return;
      }
      msg.className = 'hint';
      const hs = table.headers;
      const rs = table.rows;
      headers = hs;
      rows = rs;
      msg.textContent = `Parsed ${rs.length.toLocaleString()} rows × ${hs.length} columns (${table.format === 'csv' ? 'CSV' : 'JSONL'}).`;

      const seen = new Set();
      let dupes = 0;
      for (const r of rs) {
        const k = JSON.stringify(r);
        if (seen.has(k)) dupes++;
        else seen.add(k);
      }
      const totalMissing = rs.reduce((acc, r) => acc + hs.filter(k => r[k] === undefined || r[k] === null || r[k] === '').length, 0);
      summary.replaceChildren(
        stat('Rows', rs.length.toLocaleString()),
        stat('Columns', hs.length),
        stat('Duplicate rows', dupes.toLocaleString()),
        stat('Missing cells', totalMissing.toLocaleString())
      );

      const tbody = h('tbody', {});
      for (const col of hs) {
        const vals = rs.map(r => r[col]);
        const present = vals.filter(v => v !== undefined && v !== null && v !== '');
        const numeric = present.length > 0 && present.every(v => typeof v === 'number' || (typeof v === 'string' && v.trim() !== '' && isFinite(Number(v))));
        const uniq = new Set(present.map(v => (typeof v === 'object' ? JSON.stringify(v) : String(v)))).size;
        let type = 'string';
        let mean = '–';
        let min = '–';
        let max = '–';
        if (numeric) {
          type = 'number';
          const nums = present.map(Number);
          let sum = 0;
          let lo = Infinity;
          let hi = -Infinity;
          for (const n of nums) {
            sum += n;
            if (n < lo) lo = n;
            if (n > hi) hi = n;
          }
          mean = fmt(sum / nums.length);
          min = fmt(lo);
          max = fmt(hi);
        } else if (present.length && present.every(v => typeof v === 'boolean' || v === 'true' || v === 'false')) {
          type = 'bool';
        } else if (!present.length) {
          type = 'empty';
        }
        tbody.append(h('tr', {},
          h('td', {}, col),
          h('td', {}, type),
          h('td', { class: 'num' }, String(vals.length - present.length)),
          h('td', { class: 'num' }, String(uniq)),
          h('td', { class: 'num' }, mean),
          h('td', { class: 'num' }, min),
          h('td', { class: 'num' }, max)
        ));
      }
      const tb = h('table', { class: 'data' },
        h('thead', {}, h('tr', {}, ['Column', 'Type', 'Missing', 'Unique', 'Mean', 'Min', 'Max'].map(x => h('th', {}, x)))),
        tbody
      );
      colWrap.replaceChildren(h('div', { class: 'table-wrap' }, tb));
      colWrap.style.display = '';

      const prev = targetSel.value;
      targetSel.replaceChildren(h('option', { value: '' }, '— none —'), ...hs.map(c => h('option', { value: c }, c)));
      if (hs.includes(prev)) targetSel.value = prev;
      renderDist();
    }

    input.addEventListener('input', analyze);
    targetSel.addEventListener('change', renderDist);

    root.append(
      panel('Input',
        input,
        msg
      ),
      panel('Summary', summary),
      panel('Columns', colWrap),
      panel('Value distribution', targetSel, distEl)
    );
  }
};
