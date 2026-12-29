import cost from './tools/cost.js';
import inspector from './tools/inspector.js';
import splitter from './tools/splitter.js';
import convert from './tools/convert.js';
import prompts from './tools/prompts.js';
import vectors from './tools/vectors.js';
import metrics from './tools/metrics.js';
import synth from './tools/synth.js';
import gradient from './tools/gradient.js';

const tools = [cost, inspector, splitter, convert, prompts, vectors, metrics, synth, gradient];

const nav = document.getElementById('nav');
const root = document.getElementById('tool-root');
const title = document.getElementById('tool-title');
const sidebar = document.getElementById('sidebar');

for (const t of tools) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'nav-btn';
  btn.dataset.id = t.id;
  const ico = document.createElement('span');
  ico.className = 'nav-ico';
  ico.textContent = t.icon;
  const txt = document.createElement('span');
  txt.className = 'nav-txt';
  const strong = document.createElement('strong');
  strong.textContent = t.name;
  const small = document.createElement('small');
  small.textContent = t.blurb;
  txt.append(strong, small);
  btn.append(ico, txt);
  btn.addEventListener('click', () => {
    if (location.hash === '#/' + t.id) render();
    else location.hash = '#/' + t.id;
  });
  nav.appendChild(btn);
}

document.getElementById('menu-btn').addEventListener('click', () => {
  sidebar.classList.toggle('open');
});

function render() {
  const id = location.hash.replace(/^#\/?/, '') || tools[0].id;
  const tool = tools.find(t => t.id === id) || tools[0];
  title.textContent = tool.name;
  for (const btn of nav.children) btn.classList.toggle('active', btn.dataset.id === tool.id);
  root.replaceChildren();
  sidebar.classList.remove('open');
  window.scrollTo(0, 0);
  try {
    tool.mount(root);
  } catch (err) {
    const box = document.createElement('div');
    box.className = 'panel';
    box.textContent = 'This tool failed to start: ' + err.message;
    root.appendChild(box);
    console.error(err);
  }
}

window.addEventListener('hashchange', render);
render();
