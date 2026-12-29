import { h, panel, field, parseTable, toTable, download, copyText } from '../lib/util.js';

export default {
  id: 'convert',
  name: 'Format Converter',
  blurb: 'CSV, JSONL and JSON',
  icon: '⇄',
  mount(root) {
    const input = h('textarea', { rows: 8, class: 'mono', placeholder: 'Paste CSV or JSONL…' });
    const target = h('select', {},
      h('option', { value: 'jsonl' }, 'JSONL (one JSON object per line)'),
      h('option', { value: 'csv' }, 'CSV'),
      h('option', { value: 'json' }, 'JSON (pretty array)')
    );
    const output = h('textarea', { rows: 8, class: 'mono', readonly: true });
    const status = h('p', { class: 'hint' }, 'Output appears here.');
    const copyBtn = h('button', { class: 'btn ghost', type: 'button' }, 'Copy output');
    const dlBtn = h('button', { class: 'btn', type: 'button' }, 'Download');
    let current = '';

    function run() {
      try {
        if (!input.value.trim()) {
          output.value = '';
          current = '';
          status.className = 'hint';
          status.textContent = 'Output appears here.';
          return;
        }
        const table = parseTable(input.value);
        const fmtName = target.value;
        const text = fmtName === 'json'
          ? JSON.stringify(table.rows, null, 2)
          : toTable(table.rows, fmtName, table.headers);
        current = text;
        output.value = text;
        status.className = 'hint';
        status.textContent = `${table.rows.length.toLocaleString()} rows · ${table.headers.length} columns · ${table.format.toUpperCase()} → ${fmtName.toUpperCase()}`;
      } catch (err) {
        current = '';
        output.value = '';
        status.className = 'error';
        status.textContent = err.message;
      }
    }

    copyBtn.addEventListener('click', () => { if (current) copyText(current, copyBtn); });
    dlBtn.addEventListener('click', () => {
      if (!current) return;
      const f = target.value;
      download('converted.' + f, current, f === 'csv' ? 'text/csv' : 'application/json');
    });
    input.addEventListener('input', run);
    target.addEventListener('change', run);

    root.append(
      panel('Source',
        input,
        field('Output format', target),
        status
      ),
      panel('Result',
        output,
        h('div', { class: 'btn-row' }, copyBtn, dlBtn)
      )
    );
    run();
  }
};
