import { h, panel, field, stat, mulberry32, randn, toTable, download, dataTable } from '../lib/util.js';

const round3 = v => Math.round(v * 1000) / 1000;
const clampInt = (v, lo, hi, fallback) => {
  const n = Math.floor(Number(v));
  return isFinite(n) ? Math.max(lo, Math.min(hi, n)) : fallback;
};

function drawScatter(canvas, rows, task, dims, classes) {
  const ctx = canvas.getContext('2d');
  const W = canvas.width;
  const H = canvas.height;
  ctx.clearRect(0, 0, W, H);
  if (!rows.length) return;

  const getX = r => (task === 'classification' && dims < 2 ? Number(r.x1) : Number(r.x1));
  const getY = r => (task === 'classification' ? (dims >= 2 ? Number(r.x2) : Number(r.label)) : Number(r.y));
  const pts = rows.map(r => ({ x: getX(r), y: getY(r), label: r.label ?? null }));
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  if (minX === maxX) { minX -= 1; maxX += 1; }
  if (minY === maxY) { minY -= 1; maxY += 1; }
  const padX = (maxX - minX) * 0.08;
  const padY = (maxY - minY) * 0.08;
  minX -= padX; maxX += padX; minY -= padY; maxY += padY;

  const left = 44, right = 12, top = 12, bottom = 28;
  const plotW = W - left - right;
  const plotH = H - top - bottom;
  const mapX = v => left + ((v - minX) / (maxX - minX)) * plotW;
  const mapY = v => top + (1 - (v - minY) / (maxY - minY)) * plotH;

  // grid
  ctx.strokeStyle = 'rgba(255,255,255,.06)';
  ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i++) {
    const gy = top + (plotH * i) / 4;
    ctx.beginPath(); ctx.moveTo(left, gy); ctx.lineTo(W - right, gy); ctx.stroke();
    const gx = left + (plotW * i) / 4;
    ctx.beginPath(); ctx.moveTo(gx, top); ctx.lineTo(gx, H - bottom); ctx.stroke();
  }
  ctx.fillStyle = '#8b9bb4';
  ctx.font = '11px system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(String(minY.toFixed(2)), 4, H - bottom);
  ctx.fillText(String(maxY.toFixed(2)), 4, top + 10);
  ctx.textAlign = 'center';
  ctx.fillText(String(minX.toFixed(2)), left, H - 8);
  ctx.fillText(String(maxX.toFixed(2)), W - right, H - 8);

  // points
  for (const p of pts) {
    const px = mapX(p.x);
    const py = mapY(p.y);
    if (p.label === null) ctx.fillStyle = '#7c8cff';
    else ctx.fillStyle = `hsl(${Math.round((p.label * 360) / Math.max(1, classes)) % 360}, 72%, 62%)`;
    ctx.beginPath();
    ctx.arc(px, py, 3, 0, Math.PI * 2);
    ctx.fill();
  }
}

export default {
  id: 'synth',
  name: 'Synthetic Data Generator',
  blurb: 'Seeded toy datasets',
  icon: '✦',
  mount(root) {
    const taskSel = h('select', {},
      h('option', { value: 'classification' }, 'Classification (Gaussian blobs)'),
      h('option', { value: 'regression' }, 'Regression (linear + noise)')
    );
    const nIn = h('input', { type: 'number', value: 200, min: 4, max: 5000 });
    const dIn = h('input', { type: 'number', value: 2, min: 1, max: 8 });
    const kIn = h('input', { type: 'number', value: 3, min: 2, max: 8 });
    const noiseIn = h('input', { type: 'number', value: 0.5, min: 0, step: '0.1' });
    const seedIn = h('input', { type: 'number', value: 7 });
    const canvas = h('canvas', { width: 640, height: 360 });
    const msg = h('p', { class: 'hint' });
    const summary = h('div', { class: 'stats' });
    const preview = h('div', {});
    const dl = h('div', { class: 'btn-row' });
    let rows = [];
    let headers = [];
    let classes = 0;
    let dims = 2;

    function generate() {
      const task = taskSel.value;
      const n = clampInt(nIn.value, 4, 5000, 200);
      const d = clampInt(dIn.value, 1, 8, 2);
      const k = clampInt(kIn.value, 2, 8, 3);
      const sigma = Math.max(0, Number(noiseIn.value) || 0);
      const seed = Math.floor(Number(seedIn.value) || 0);
      kIn.disabled = task !== 'classification';
      const rng = mulberry32(seed);
      classes = k;
      dims = d;

      const centers = [];
      if (task === 'classification') {
        for (let c = 0; c < k; c++) centers.push(Array.from({ length: d }, () => (rng() * 2 - 1) * 3));
      }
      const weights = task === 'regression' ? Array.from({ length: d }, () => (rng() * 2 - 1) * 2) : null;

      rows = [];
      for (let i = 0; i < n; i++) {
        const row = {};
        if (task === 'classification') {
          const c = Math.floor(rng() * k);
          for (let j = 0; j < d; j++) row['x' + (j + 1)] = round3(centers[c][j] + randn(rng) * sigma);
          row.label = c;
        } else {
          let y = 0.5;
          for (let j = 0; j < d; j++) {
            const x = round3(rng() * 2 - 1);
            row['x' + (j + 1)] = x;
            y += weights[j] * x;
          }
          row.y = round3(y + randn(rng) * sigma);
        }
        rows.push(row);
      }
      headers = Object.keys(rows[0]);
      msg.className = 'hint';
      msg.textContent = `${n.toLocaleString()} rows generated (seed ${seed}, ${d} feature${d > 1 ? 's' : ''})${task === 'classification' ? `, ${k} classes` : ''}.`;
      summary.replaceChildren(
        stat('Rows', String(n)),
        stat('Features', String(d)),
        stat(task === 'classification' ? 'Classes' : 'Noise', task === 'classification' ? String(k) : String(sigma)),
        stat('Seed', String(seed))
      );
      preview.replaceChildren(dataTable(headers, rows, 8));
      drawScatter(canvas, rows, task, d, k);
      dl.replaceChildren(
        h('button', {
          class: 'btn ghost',
          type: 'button',
          onClick: () => download('synthetic.csv', toTable(rows, 'csv', headers), 'text/csv')
        }, 'Download CSV'),
        h('button', {
          class: 'btn ghost',
          type: 'button',
          onClick: () => download('synthetic.jsonl', toTable(rows, 'jsonl', headers), 'application/x-ndjson')
        }, 'Download JSONL')
      );
    }

    for (const el of [taskSel, nIn, dIn, kIn, noiseIn, seedIn]) el.addEventListener('input', generate);
    taskSel.addEventListener('change', generate);

    root.append(
      panel('Generator settings',
        h('div', { class: 'row' },
          field('Task', taskSel),
          field('Samples', nIn),
          field('Features', dIn),
          field('Classes', kIn),
          field('Noise', noiseIn),
          field('Seed', seedIn)
        ),
        h('p', { class: 'hint' }, 'Same seed + settings always produce the same dataset. The scatter shows the first two axes.'),
        msg
      ),
      panel('Scatter', canvas, summary),
      panel('Preview', preview),
      panel('Export', dl)
    );
    generate();
  }
};
