import { h, panel, field, stat, estimateTokens } from '../lib/util.js';

// Approximate list prices in USD per 1M tokens; editable in the UI.
const MODELS = [
  { name: 'GPT-4o', input: 2.5, output: 10 },
  { name: 'GPT-4o mini', input: 0.15, output: 0.6 },
  { name: 'Claude Sonnet 4', input: 3, output: 15 },
  { name: 'Claude Haiku 3.5', input: 0.8, output: 4 },
  { name: 'Gemini 2.0 Flash', input: 0.1, output: 0.4 },
  { name: 'Llama 3.1 70B', input: 0.59, output: 0.79 },
  { name: 'Mistral Large', input: 2, output: 6 },
  { name: 'Custom', input: 1, output: 1 }
];

export default {
  id: 'cost',
  name: 'Token & Cost Estimator',
  blurb: 'Tokens, spend and budgeting',
  icon: '$',
  mount(root) {
    const prompt = h('textarea', {
      rows: 8,
      class: 'mono',
      placeholder: 'Paste a prompt, system message, or document…'
    });
    const tokenInfo = h('p', { class: 'hint' });
    const outTok = h('input', { type: 'number', min: 0, value: 500 });
    const calls = h('input', { type: 'number', min: 1, value: 1000 });
    const modelSel = h('select', {}, MODELS.map((m, i) => h('option', { value: String(i) }, m.name)));
    const inPrice = h('input', { type: 'number', min: 0, step: '0.01', value: MODELS[0].input });
    const outPrice = h('input', { type: 'number', min: 0, step: '0.01', value: MODELS[0].output });
    const grid = h('div', { class: 'stats' });

    const money = v => '$' + (v >= 10 ? v.toFixed(2) : v >= 0.01 ? v.toFixed(3) : v.toFixed(5));

    function update() {
      const text = prompt.value;
      const inTok = estimateTokens(text);
      const words = text.trim() ? text.trim().split(/\s+/).length : 0;
      tokenInfo.textContent = `${text.length.toLocaleString()} characters · ${words.toLocaleString()} words · ≈ ${inTok.toLocaleString()} tokens`;
      const o = Math.max(0, Number(outTok.value) || 0);
      const n = Math.max(1, Math.floor(Number(calls.value) || 1));
      const pi = Math.max(0, Number(inPrice.value) || 0);
      const po = Math.max(0, Number(outPrice.value) || 0);
      const perCall = (inTok * pi + o * po) / 1e6;
      grid.replaceChildren(
        stat('Input tokens / call', inTok.toLocaleString()),
        stat('Output tokens / call', o.toLocaleString()),
        stat('Cost / call', money(perCall)),
        stat(`Total for ${n.toLocaleString()} calls`, money(perCall * n)),
        stat('Total tokens', ((inTok + o) * n).toLocaleString()),
        stat('Monthly @ 100 calls/day', money(perCall * 100 * 30))
      );
    }

    modelSel.addEventListener('change', () => {
      const m = MODELS[Number(modelSel.value)];
      inPrice.value = m.input;
      outPrice.value = m.output;
      update();
    });
    for (const el of [prompt, outTok, calls, inPrice, outPrice]) el.addEventListener('input', update);

    root.append(
      panel('Prompt or text',
        prompt,
        tokenInfo,
        h('p', { class: 'hint' }, 'Token counts are a heuristic estimate (≈ chars / 4) — good for budgeting, not exact billing.')
      ),
      panel('Model & workload',
        h('div', { class: 'row' },
          field('Model', modelSel),
          field('Output tokens / response', outTok),
          field('Number of calls', calls)
        ),
        h('div', { class: 'row' },
          field('Input price ($ / 1M tokens)', inPrice),
          field('Output price ($ / 1M tokens)', outPrice)
        ),
        h('p', { class: 'hint' }, 'Prices are placeholders — edit them to match your provider’s current pricing.'),
        grid
      )
    );
    update();
  }
};
