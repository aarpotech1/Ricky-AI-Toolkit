import { h, panel, field, stat, mulberry32, randn, fmt } from '../lib/util.js';

export default {
  id: 'gradient',
  name: 'Gradient Descent Playground',
  blurb: 'Fit a line and watch loss fall',
  icon: '↘',
  mount(root) {
    const lrIn = h('input', { type: 'number', value: 0.15, step: '0.05', min: 0.001, max: 5 });
    const epochsIn = h('input', { type: 'number', value: 60, min: 1, max: 4000 });
    const ptsIn = h('input', { type: 'number', value: 40, min: 4, max: 400 });
    const noiseIn = h('input', { type: 'number', value: 0.3, step: '0.05', min: 0 });
    const seedIn = h('input', { type: 'number', value: 1 });
    const fitCanvas = h('canvas', { width: 640, height: 320 });
    const lossCanvas = h('canvas', { width: 640, height: 220 });
    const stats = h('div', { class: 'stats' });
    const status = h('p', { class: 'hint' }, 'Press Train to start full-batch gradient descent.');
    const trainBtn = h('button', { class: 'btn', type: 'button' }, 'Train');
    const resetBtn = h('button', { class: 'btn ghost', type: 'button' }, 'Regenerate data');

    let points = [];
    let w = 0;
    let b = 0;
    let lossHistory = [0];
    let epoch = 0;
    let raf = 0;
    let running = false;

    function currentLoss() {
      if (!points.length) return 0;
      let s = 0;
      for (const p of points) {
        const e = w * p.x + b - p.y;
        s += e * e;
      }
      return s / points.length;
    }

    function drawFit() {
      const ctx = fitCanvas.getContext('2d');
      const W = fitCanvas.width;
      const H = fitCanvas.height;
      ctx.clearRect(0, 0, W, H);
      if (!points.length) return;

      let lo = Infinity;
      let hi = -Infinity;
      for (const p of points) {
        if (p.y < lo) lo = p.y;
        if (p.y > hi) hi = p.y;
      }
      const margin = Math.max(0.5, (hi - lo) * 0.25);
      lo -= margin;
      hi += margin;
      const left = 40, right = 12, top = 12, bottom = 24;
      const plotW = W - left - right;
      const plotH = H - top - bottom;
      const mapX = x => left + ((x + 1) / 2) * plotW;
      const mapY = y => top + (1 - (y - lo) / (hi - lo)) * plotH;

      ctx.strokeStyle = 'rgba(255,255,255,.06)';
      for (let i = 0; i <= 4; i++) {
        const gy = top + (plotH * i) / 4;
        ctx.beginPath(); ctx.moveTo(left, gy); ctx.lineTo(W - right, gy); ctx.stroke();
      }
      ctx.fillStyle = '#8b9bb4';
      ctx.font = '11px system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(String(lo.toFixed(1)), 4, H - bottom);
      ctx.fillText(String(hi.toFixed(1)), 4, top + 10);

      ctx.fillStyle = '#7c8cff';
      for (const p of points) {
        ctx.beginPath();
        ctx.arc(mapX(p.x), mapY(p.y), 3, 0, Math.PI * 2);
        ctx.fill();
      }

      // fitted line, clipped to the plot area
      ctx.save();
      ctx.beginPath();
      ctx.rect(left, top, plotW, plotH);
      ctx.clip();
      ctx.strokeStyle = '#35e0b4';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(mapX(-1), mapY(w * -1 + b));
      ctx.lineTo(mapX(1), mapY(w * 1 + b));
      ctx.stroke();
      ctx.restore();
    }

    function drawLoss() {
      const ctx = lossCanvas.getContext('2d');
      const W = lossCanvas.width;
      const H = lossCanvas.height;
      ctx.clearRect(0, 0, W, H);
      if (lossHistory.length < 2) return;
      let maxLoss = 0;
      for (const v of lossHistory) if (v > maxLoss) maxLoss = v;
      if (maxLoss <= 0) maxLoss = 1;
      const left = 40, right = 12, top = 12, bottom = 24;
      const plotW = W - left - right;
      const plotH = H - top - bottom;

      ctx.strokeStyle = 'rgba(255,255,255,.06)';
      for (let i = 0; i <= 4; i++) {
        const gy = top + (plotH * i) / 4;
        ctx.beginPath(); ctx.moveTo(left, gy); ctx.lineTo(W - right, gy); ctx.stroke();
      }
      ctx.fillStyle = '#8b9bb4';
      ctx.font = '11px system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(fmt(maxLoss, 2), 4, top + 10);
      ctx.fillText('0', 4, H - bottom);

      ctx.strokeStyle = '#ffb86b';
      ctx.lineWidth = 2;
      ctx.beginPath();
      const n = lossHistory.length;
      for (let i = 0; i < n; i++) {
        const x = left + (n === 1 ? 0 : (i / (n - 1)) * plotW);
        const y = top + (1 - lossHistory[i] / maxLoss) * plotH;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }

    function drawStats() {
      stats.replaceChildren(
        stat('Epoch', epoch.toLocaleString()),
        stat('Loss (MSE)', fmt(currentLoss())),
        stat('Slope', fmt(w)),
        stat('Intercept', fmt(b))
      );
    }

    function drawAll() {
      drawFit();
      drawLoss();
      drawStats();
    }

    function regenerate() {
      cancelAnimationFrame(raf);
      running = false;
      trainBtn.disabled = false;
      const rng = mulberry32(Math.floor(Number(seedIn.value) || 0));
      const n = Math.max(4, Math.min(400, Math.floor(Number(ptsIn.value) || 40)));
      const noise = Math.max(0, Number(noiseIn.value) || 0);
      points = [];
      for (let i = 0; i < n; i++) {
        const x = rng() * 2 - 1;
        const y = 1.4 * x - 0.35 + randn(rng) * noise;
        points.push({ x, y });
      }
      w = 0;
      b = 0;
      epoch = 0;
      lossHistory = [currentLoss()];
      status.className = 'hint';
      status.textContent = 'Press Train to start full-batch gradient descent.';
      drawAll();
    }

    function step() {
      const n = points.length;
      let gw = 0;
      let gb = 0;
      for (const p of points) {
        const e = w * p.x + b - p.y;
        gw += (2 * e * p.x) / n;
        gb += (2 * e) / n;
      }
      const lr = Math.max(0.0005, Number(lrIn.value) || 0.15);
      w -= lr * gw;
      b -= lr * gb;
      epoch++;
      lossHistory.push(currentLoss());
      if (lossHistory.length > 4000) lossHistory.shift();
    }

    function train() {
      if (running) return;
      w = 0;
      b = 0;
      epoch = 0;
      lossHistory = [currentLoss()];
      const target = Math.max(1, Math.min(4000, Math.floor(Number(epochsIn.value) || 60)));
      running = true;
      trainBtn.disabled = true;
      status.className = 'hint';
      status.textContent = 'Training…';
      const perFrame = Math.max(1, Math.ceil(target / 120));

      function frame() {
        for (let i = 0; i < perFrame && epoch < target; i++) step();
        drawAll();
        if (epoch < target) {
          raf = requestAnimationFrame(frame);
        } else {
          running = false;
          trainBtn.disabled = false;
          status.textContent = `Finished ${target} epochs with learning rate ${lrIn.value}. Lower the learning rate if loss spikes; try more epochs for a tighter fit.`;
        }
      }
      raf = requestAnimationFrame(frame);
    }

    trainBtn.addEventListener('click', train);
    resetBtn.addEventListener('click', regenerate);
    for (const el of [ptsIn, noiseIn, seedIn]) el.addEventListener('change', regenerate);

    root.append(
      panel('Hyperparameters',
        h('div', { class: 'row' },
          field('Learning rate', lrIn),
          field('Epochs', epochsIn),
          field('Data points', ptsIn),
          field('Noise', noiseIn),
          field('Data seed', seedIn)
        ),
        h('div', { class: 'btn-row' }, trainBtn, resetBtn),
        status
      ),
      panel('Fit', fitCanvas, stats),
      panel('Loss curve', lossCanvas)
    );
    regenerate();
  }
};
