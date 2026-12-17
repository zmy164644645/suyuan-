import { el } from '../core/dom.js';

let layer = null;

function ensureLayer() {
  if (layer && document.body.contains(layer)) return layer;
  layer = el('div', { class: 'toast-layer', role: 'status', 'aria-live': 'polite' });
  document.body.appendChild(layer);
  return layer;
}

/**
 * 轻提示
 * tone: ok | warn | danger | info（默认 info）
 */
export function toast(message, tone = 'info') {
  const host = ensureLayer();
  const node = el('div', { class: ['toast', `toast-${tone}`] }, el('span', { class: 'toast-mark' }), message);
  host.appendChild(node);
  window.setTimeout(() => {
    node.classList.add('is-out');
    window.setTimeout(() => node.remove(), 200);
  }, 2600);
}
