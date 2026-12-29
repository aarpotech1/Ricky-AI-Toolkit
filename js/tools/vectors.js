import { h, panel, field, fmt, dataTable } from '../lib/util.js';

function sampleItems() {
  const topics = ['refund policy', 'shipping times', 'account setup', 'billing invoice', 'password reset', 'api limits', 'data export', 'cancel plan'];
  const rng = () => Math.random();
  return topics.map((t, i) => ({
    id: 'doc-' + (i + 1),
    text: t,
    vector: Array.from({ length: 6 }, () => Number(((rng() * 2 - 1)).toFixed(3)))
  }));
}

export default {
  id: 'vectors',
  name: 'Vector Search Lab',
  blurb: 'Similarity & nearest neighbours',
  icon: '◎',
  mount(root) {
    const datasetIn = h('textarea', {
      rows: 6,
      class: 'mono',
      placeholder: '{"id":"doc-1","text":"…","vector":[0.12,-0.4,0.9]}\n{"id":"doc-2","vector":[0.1,-0.3,0.8]}'
    });
    const queryIn = h('textarea', { rows: 2, class: 'mono', placeholder: '0.11, -0.35, 0.85' });
    const metric = h('select', {},
      h('option', { value: 'cosine' }, 'Cosine similarity'),
      h('option', { value: 'dot' }, 'Dot product'),
      h('option', { value: 'euclid' }, 'Euclidean distance')
    );
    const kIn = h('input', { type: 'number', min: 1, max: 50, value: 5 });
    const status = h('p', { class: 'hint' }, 'Paste vectors and a query to rank nearest neighbours.');
    const results = h('div', {});

    function parseQuery() {
      const nums = queryIn.value.replace(/[\[\]]/g, ' ').split(/[\s,;]+/).filter(Boolean).map(Number);
      if (!nums.length || nums.some(n => !isFinite(n))) throw new Error('Query vector must be a list of numbers.');
      return nums;
    }

    function parseItems() {
      const text = datasetIn.value.trim();
      if (!text) throw new Error('Paste some vectors first.');
      let arr;
      try {
        const j = JSON.parse(text);
        arr = Array.isArray(j) ? j : [j];
      } catch {
        arr = text.split(/\r?\n/).filter(l => l.trim()).map((l, i) => {
          try { return JSON.parse(l); } catch (e) { throw new Error(`Line ${i + 1}: ${e.message}`); }
        });
      }
      return arr.map((item, i) => {
        if (Array.isArray(item)) return { id: 'row-' + (i + 1), text: '', vector: item };
        if (item && Array.isArray(item.vector)) {
          return { id: String(item.id ?? 'row-' + (i + 1)), text: String(item.text ?? ''), vector: item.vector };
        }
        if (item && Array.isArray(item.embedding)) {
          return { id: String(item.id ?? 'row-' + (i + 1)), text: String(item.text ?? ''), vector: item.embedding };
        }
        throw new Error(`Item ${i + 1} has no vector array.`);
      });
    }

    function score(a, b, m) {
      if (a.length !== b.length) throw new Error(`Dimension mismatch: query has ${a.length}, vector has ${b.length}.`);
      if (m === 'euclid') {
        let s = 0;
        for (let i = 0; i < a.length; i++) s += (a[i] - b[i]) ** 2;
        return Math.sqrt(s);
      }
      let dot = 0;
      let na = 0;
      let nb = 0;
      for (let i = 0; i < a.length; i++) {
        dot += a[i] * b[i];
        na += a[i] * a[i];
        nb += b[i] * b[i];
      }
      if (m === 'dot') return dot;
      return dot / ((Math.sqrt(na) * Math.sqrt(nb)) || 1);
    }

    function run() {
      try {
        if (!datasetIn.value.trim() || !queryIn.value.trim()) {
          results.replaceChildren();
          status.className = 'hint';
          status.textContent = 'Paste vectors and a query to rank nearest neighbours.';
          return;
        }
        const items = parseItems();
        const q = parseQuery();
        const m = metric.value;
        const scored = items.map(it => ({ item: it, s: score(q, it.vector, m) }));
        scored.sort((x, y) => (m === 'euclid' ? x.s - y.s : y.s - x.s));
        const k = Math.max(1, Math.min(items.length, Math.floor(Number(kIn.value) || 5)));
        const top = scored.slice(0, k);
        const rows = top.map((r, i) => ({
          rank: i + 1,
          id: r.item.id,
          text: r.item.text,
          score: Number(fmt(r.s, 5))
        }));
        status.className = 'hint';
        status.textContent = `${items.length} vectors · dimension ${q.length} · ${m === 'euclid' ? 'nearest by distance' : 'highest similarity first'}`;
        results.replaceChildren(dataTable(['Rank', 'ID', 'Text', m === 'euclid' ? 'Distance' : 'Score'], rows, k));
      } catch (err) {
        results.replaceChildren();
        status.className = 'error';
        status.textContent = err.message;
      }
    }

    const sampleBtn = h('button', {
      class: 'btn ghost',
      type: 'button',
      onClick: () => {
        const items = sampleItems();
        datasetIn.value = items.map(x => JSON.stringify(x)).join('\n');
        queryIn.value = items[0].vector.join(', ');
        run();
      }
    }, 'Load sample data');

    for (const el of [datasetIn, queryIn, kIn]) el.addEventListener('input', run);
    metric.addEventListener('change', run);

    root.append(
      panel('Index',
        datasetIn,
        h('div', { class: 'row' },
          field('Query vector', queryIn),
          field('Metric', metric),
          field('Top K', kIn)
        ),
        h('p', { class: 'hint' }, 'Accepts JSONL of {"id","text","vector"} objects, {"embedding"} keys, or a JSON array of raw vectors.'),
        h('div', { class: 'btn-row' }, sampleBtn)
      ),
      panel('Nearest neighbours', status, results)
    );
    run();
  }
};
