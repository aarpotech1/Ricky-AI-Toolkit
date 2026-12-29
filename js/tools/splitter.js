import { h, panel, field, stat, parseTable, toTable, mulberry32, download, dataTable } from '../lib/util.js';

export default {
  id: 'splitter',
  name: 'Dataset Splitter',
  blurb: 'Train / val / test with seeds',
  icon: '⫶',
  mount(root) {
    const input = h('textarea', { rows: 8, class: 'mono', placeholder: 'Paste CSV or JSONL…' });
    const trainN = h('input', { type: 'number', min: 0, max: 100, value: 80 });
    const valN = h('input', { type: 'number', min: 0, max: 100, value: 10 });
    const testN = h('input', { type: 'number', min: 0, max: 100, value: 10 });
    const seedIn = h('input', { type: 'number', value: 42 });
    const stratSel = h('select', {}, h('option', { value: '' }, 'Random shuffle'));
    const out = h('div', { class: 'stats' });
    const status = h('p', { class: 'hint' }, 'Paste a dataset and get reproducible splits.');
    const dl = h('div', { class: 'btn-row' });
    const preview = h('div', {});
    let lastHeaders = [];

    function shuffle(arr, rng) {
      for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
      }
      return arr;
    }

    function compute() {
      const text = input.value;
      if (!text.trim()) {
        status.className = 'hint';
        status.textContent = 'Paste a dataset and get reproducible splits.';
        out.replaceChildren();
        dl.replaceChildren();
        preview.replaceChildren();
        return;
      }
      let table;
      try {
        table = parseTable(text);
      } catch (err) {
        status.className = 'error';
        status.textContent = 'Could not parse: ' + err.message;
        return;
      }
      status.className = 'hint';
      const { headers, rows, format } = table;

      if (headers.join('\u0000') !== lastHeaders.join('\u0000')) {
        lastHeaders = headers;
        stratSel.replaceChildren(
          h('option', { value: '' }, 'Random shuffle'),
          ...headers.map(c => h('option', { value: c }, 'Stratify by ' + c))
        );
      }

      const rt = Math.max(0, Number(trainN.value) || 0);
      const rv = Math.max(0, Number(valN.value) || 0);
      const re = Math.max(0, Number(testN.value) || 0);
      const sum = rt + rv + re;
      if (sum <= 0) {
        status.className = 'error';
        status.textContent = 'Set at least one split ratio above 0.';
        return;
      }
      const ratios = [rt / sum, rv / sum, re / sum];
      const rng = mulberry32(Math.floor(Number(seedIn.value) || 0));
      const stratCol = stratSel.value;
      let parts;

      if (stratCol) {
        parts = [[], [], []];
        const groups = new Map();
        for (const r of rows) {
          const k = String(r[stratCol]);
          if (!groups.has(k)) groups.set(k, []);
          groups.get(k).push(r);
        }
        for (const group of groups.values()) {
          const shuffled = shuffle(group.slice(), rng);
          const counts = ratios.map(p => Math.floor(shuffled.length * p));
          counts[2] = shuffled.length - counts[0] - counts[1];
          let idx = 0;
          counts.forEach((c, i) => {
            parts[i].push(...shuffled.slice(idx, idx + c));
            idx += c;
          });
        }
        parts = parts.map(p => shuffle(p, rng));
      } else {
        const all = shuffle(rows.slice(), rng);
        const nTrain = Math.floor(all.length * ratios[0]);
        const nVal = Math.floor(all.length * ratios[1]);
        parts = [all.slice(0, nTrain), all.slice(nTrain, nTrain + nVal), all.slice(nTrain + nVal)];
      }

      const names = ['train', 'val', 'test'];
      out.replaceChildren(...names.map((n, i) => stat(n, parts[i].length.toLocaleString())));
      status.textContent = `Split ${rows.length.toLocaleString()} rows (seed ${seedIn.value})${stratCol ? ' stratified by ' + stratCol : ''}.`;
      dl.replaceChildren();
      names.forEach((n, i) => {
        if (!parts[i].length) return;
        const content = toTable(parts[i], format, headers);
        const ext = format === 'csv' ? 'csv' : 'jsonl';
        dl.append(h('button', {
          class: 'btn ghost',
          type: 'button',
          onClick: () => download(`${n}.${ext}`, content, format === 'csv' ? 'text/csv' : 'application/x-ndjson')
        }, `Download ${n}.${ext} (${parts[i].length})`));
      });
      preview.replaceChildren(
        h('p', { class: 'hint' }, 'First rows of train:'),
        dataTable(headers, parts[0], 5)
      );
    }

    for (const el of [input, trainN, valN, testN, seedIn]) el.addEventListener('input', compute);
    stratSel.addEventListener('change', compute);

    root.append(
      panel('Dataset',
        input,
        field('Stratify', stratSel),
        h('p', { class: 'hint' }, 'Stratifying keeps each class’s proportions in every split.')
      ),
      panel('Split settings',
        h('div', { class: 'row' },
          field('Train %', trainN),
          field('Validation %', valN),
          field('Test %', testN),
          field('Seed', seedIn)
        ),
        status,
        out,
        dl,
        preview
      )
    );
    compute();
  }
};
