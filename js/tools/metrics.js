import { h, panel, field, stat, fmt, dataTable } from '../lib/util.js';

function splitValues(text) {
  return (text || '').split(/[\s,;]+/).map(s => s.trim()).filter(Boolean);
}

export default {
  id: 'metrics',
  name: 'Metrics & Confusion Matrix',
  blurb: 'Evaluate predictions vs labels',
  icon: '◍',
  mount(root) {
    // ----- classification -----
    const trueIn = h('textarea', { rows: 3, class: 'mono', placeholder: 'cat, dog, cat, bird' });
    const predIn = h('textarea', { rows: 3, class: 'mono', placeholder: 'cat, cat, cat, bird' });
    const clsStatus = h('p', { class: 'hint' }, 'Paste true labels and predictions in matching order.');
    const clsStats = h('div', { class: 'stats' });
    const clsTable = h('div', {});
    const clsReport = h('div', {});

    function classify() {
      const t = splitValues(trueIn.value);
      const p = splitValues(predIn.value);
      if (!t.length && !p.length) {
        clsStatus.className = 'hint';
        clsStatus.textContent = 'Paste true labels and predictions in matching order.';
        clsStats.replaceChildren();
        clsTable.replaceChildren();
        clsReport.replaceChildren();
        return;
      }
      if (t.length !== p.length) {
        clsStatus.className = 'error';
        clsStatus.textContent = `Need the same number of values — got ${t.length} true and ${p.length} predicted.`;
        clsStats.replaceChildren();
        clsTable.replaceChildren();
        clsReport.replaceChildren();
        return;
      }
      const labels = [...new Set([...t, ...p])].sort();
      const idx = new Map(labels.map((l, i) => [l, i]));
      const m = labels.map(() => new Array(labels.length).fill(0));
      let correct = 0;
      for (let i = 0; i < t.length; i++) {
        const a = idx.get(t[i]);
        const b = idx.get(p[i]);
        m[a][b]++;
        if (a === b) correct++;
      }
      const perLabel = labels.map((l, i) => {
        const tp = m[i][i];
        const colSum = m.reduce((acc, row) => acc + row[i], 0);
        const rowSum = m[i].reduce((a, b) => a + b, 0);
        const prec = colSum ? tp / colSum : 0;
        const rec = rowSum ? tp / rowSum : 0;
        const f1 = prec + rec ? (2 * prec * rec) / (prec + rec) : 0;
        return { label: l, support: rowSum, prec, rec, f1 };
      });
      const macro = key => perLabel.reduce((acc, r) => acc + r[key], 0) / perLabel.length;
      clsStatus.className = 'hint';
      clsStatus.textContent = `${t.length.toLocaleString()} predictions · ${labels.length} classes`;
      clsStats.replaceChildren(
        stat('Accuracy', fmt(correct / t.length)),
        stat('Macro precision', fmt(macro('prec'))),
        stat('Macro recall', fmt(macro('rec'))),
        stat('Macro F1', fmt(macro('f1')))
      );

      // per-class report
      const repRows = perLabel.map(r => ({
        label: r.label,
        support: r.support,
        precision: fmt(r.prec),
        recall: fmt(r.rec),
        f1: fmt(r.f1)
      }));
      clsReport.replaceChildren(dataTable(['Class', 'Support', 'Precision', 'Recall', 'F1'], repRows, labels.length));

      // confusion matrix: rows = true, columns = predicted
      const head = ['True \\ Pred', ...labels];
      const tbody = h('tbody', {});
      labels.forEach((l, i) => {
        tbody.append(h('tr', {}, h('td', {}, l), ...labels.map((_, j) => {
          const cell = h('td', { class: 'num', style: { background: i === j ? 'rgba(53,224,180,.14)' : 'transparent' } }, String(m[i][j]));
          return cell;
        })));
      });
      const tb = h('table', { class: 'data' },
        h('thead', {}, h('tr', {}, ...head.map(x => h('th', {}, x)))),
        tbody
      );
      clsTable.replaceChildren(h('div', { class: 'table-wrap' }, tb));
    }

    // ----- regression -----
    const regIn = h('textarea', {
      rows: 4,
      class: 'mono',
      placeholder: '1.0, 1.2\n2.0, 1.8\n3.0, 3.1'
    });
    const regStatus = h('p', { class: 'hint' }, 'One pair per line: actual, predicted.');
    const regStats = h('div', { class: 'stats' });

    function regress() {
      const nums = (regIn.value || '').split(/[\s,;]+/).filter(Boolean).map(Number);
      if (!nums.length) {
        regStatus.className = 'hint';
        regStatus.textContent = 'One pair per line: actual, predicted.';
        regStats.replaceChildren();
        return;
      }
      if (nums.some(n => !isFinite(n)) || nums.length % 2 !== 0) {
        regStatus.className = 'error';
        regStatus.textContent = 'Need pairs of numbers — one actual and one predicted value per row.';
        regStats.replaceChildren();
        return;
      }
      const n = nums.length / 2;
      let sumErr = 0;
      let sumAbs = 0;
      let sumY = 0;
      for (let i = 0; i < n; i++) {
        const a = nums[i * 2];
        const p = nums[i * 2 + 1];
        sumErr += (p - a) ** 2;
        sumAbs += Math.abs(p - a);
        sumY += a;
      }
      const meanY = sumY / n;
      let sst = 0;
      for (let i = 0; i < n; i++) sst += (nums[i * 2] - meanY) ** 2;
      const mse = sumErr / n;
      const r2 = sst === 0 ? (sumErr === 0 ? 1 : 0) : 1 - sumErr / sst;
      regStatus.className = 'hint';
      regStatus.textContent = `${n.toLocaleString()} pairs`;
      regStats.replaceChildren(
        stat('MSE', fmt(mse)),
        stat('RMSE', fmt(Math.sqrt(mse))),
        stat('MAE', fmt(sumAbs / n)),
        stat('R²', fmt(r2))
      );
    }

    for (const el of [trueIn, predIn]) el.addEventListener('input', classify);
    regIn.addEventListener('input', regress);

    // ----- tabs -----
    const clsPane = h('div', { style: { display: 'flex', flexDirection: 'column', gap: '18px' } },
      panel('Labels & predictions',
        h('div', { class: 'row' },
          field('True labels', trueIn),
          field('Predicted labels', predIn)
        ),
        clsStatus
      ),
      panel('Scores', clsStats),
      panel('Per-class report', clsReport),
      panel('Confusion matrix', clsTable)
    );
    const regPane = h('div', { style: { display: 'none', flexDirection: 'column', gap: '18px' } },
      panel('Actual vs predicted', regIn, regStatus),
      panel('Scores', regStats)
    );

    const tabCls = h('button', { class: 'tab active', type: 'button' }, 'Classification');
    const tabReg = h('button', { class: 'tab', type: 'button' }, 'Regression');
    tabCls.addEventListener('click', () => {
      tabCls.classList.add('active');
      tabReg.classList.remove('active');
      clsPane.style.display = 'flex';
      regPane.style.display = 'none';
    });
    tabReg.addEventListener('click', () => {
      tabReg.classList.add('active');
      tabCls.classList.remove('active');
      clsPane.style.display = 'none';
      regPane.style.display = 'flex';
    });

    root.append(h('div', { class: 'tabs' }, tabCls, tabReg), clsPane, regPane);
    classify();
    regress();
  }
};
