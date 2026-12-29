import { h, panel, field, estimateTokens, copyText, download } from '../lib/util.js';

const KEY = 'ricky-toolkit-prompt-templates';
const VAR_RE = /\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g;

function loadSaved() {
  try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; }
}

export default {
  id: 'prompts',
  name: 'Prompt Lab',
  blurb: 'Template, fill and test prompts',
  icon: '✎',
  mount(root) {
    const tpl = h('textarea', {
      rows: 6,
      class: 'mono',
      placeholder: 'You are a helpful {{role}}. Answer the user about {{topic}} in {{n}} bullets.'
    });
    const varsEl = h('div', { class: 'row' });
    const outEl = h('textarea', { rows: 6, class: 'mono', readonly: true });
    const meta = h('p', { class: 'hint' });
    const nameIn = h('input', { type: 'text', placeholder: 'Template name' });
    const savedEl = h('div', { class: 'btn-row' });
    const saveBtn = h('button', { class: 'btn', type: 'button' }, 'Save template');
    const copyBtn = h('button', { class: 'btn ghost', type: 'button' }, 'Copy');
    const dlBtn = h('button', { class: 'btn ghost', type: 'button' }, 'Download');

    const values = {};
    let varNames = [];

    function varsOf(text) {
      return [...new Set([...text.matchAll(VAR_RE)].map(m => m[1]))];
    }

    function renderOut() {
      const text = tpl.value.replace(VAR_RE, (_, k) => (values[k] !== undefined && values[k] !== '' ? values[k] : `{{${k}}}`));
      outEl.value = text;
      const filled = varNames.filter(n => (values[n] || '') !== '').length;
      meta.textContent = `${text.length} chars · ≈ ${estimateTokens(text)} tokens · ${filled}/${varNames.length} variables filled`;
    }

    function renderVars() {
      const names = varsOf(tpl.value);
      if (names.join('|') !== varNames.join('|')) {
        varNames = names;
        varsEl.replaceChildren();
        for (const n of names) {
          const inp = h('input', { type: 'text', value: values[n] || '', placeholder: 'value' });
          inp.addEventListener('input', () => { values[n] = inp.value; renderOut(); });
          varsEl.append(field(n, inp));
        }
        if (!names.length) varsEl.append(h('p', { class: 'hint' }, 'Use {{variable}} placeholders to add fields here.'));
      }
      renderOut();
    }

    function drawSaved() {
      const all = loadSaved();
      const names = Object.keys(all);
      savedEl.replaceChildren();
      if (!names.length) {
        savedEl.append(h('span', { class: 'hint' }, 'No saved templates yet.'));
        return;
      }
      for (const n of names) {
        savedEl.append(h('button', {
          class: 'btn ghost',
          type: 'button',
          onClick: () => {
            tpl.value = all[n];
            for (const k of Object.keys(values)) delete values[k];
            renderVars();
          }
        }, 'Load: ' + n));
        savedEl.append(h('button', {
          class: 'btn ghost',
          type: 'button',
          onClick: () => {
            const a = loadSaved();
            delete a[n];
            localStorage.setItem(KEY, JSON.stringify(a));
            drawSaved();
          }
        }, 'Delete: ' + n));
      }
    }

    saveBtn.addEventListener('click', () => {
      if (!tpl.value.trim()) return;
      const fallback = 'Template ' + new Date().toLocaleString();
      const name = nameIn.value.trim() || fallback;
      const all = loadSaved();
      all[name] = tpl.value;
      localStorage.setItem(KEY, JSON.stringify(all));
      nameIn.value = '';
      drawSaved();
    });
    copyBtn.addEventListener('click', () => copyText(outEl.value, copyBtn));
    dlBtn.addEventListener('click', () => download('prompt.txt', outEl.value));
    tpl.addEventListener('input', renderVars);

    root.append(
      panel('Template',
        tpl,
        h('p', { class: 'hint' }, 'Use {{name}} placeholders — they become editable fields below and stay as-is until filled.')
      ),
      panel('Variables', varsEl),
      panel('Rendered prompt',
        outEl,
        meta,
        h('div', { class: 'btn-row' }, copyBtn, dlBtn)
      ),
      panel('Saved templates',
        h('div', { class: 'row' }, field('Name', nameIn), saveBtn),
        savedEl
      )
    );
    renderVars();
    drawSaved();
  }
};
