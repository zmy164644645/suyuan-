import { el, svgEl } from '../core/dom.js';

let current = null;

const CloseIcon = () =>
  svgEl(
    'svg',
    { viewBox: '0 0 16 16', width: '12', height: '12', 'aria-hidden': 'true' },
    svgEl('path', { d: 'M3.5 3.5l9 9M12.5 3.5l-9 9', stroke: 'currentColor', 'stroke-width': '1.5', 'stroke-linecap': 'round' }),
  );

function onKeydown(event) {
  if (event.key === 'Escape') closeDrawer();
}

export function closeDrawer() {
  if (!current) return;
  const node = current;
  current = null;
  document.removeEventListener('keydown', onKeydown);
  document.documentElement.classList.remove('has-drawer');
  node.classList.add('is-closing');
  window.setTimeout(() => node.remove(), 160);
}

/**
 * 右侧详情抽屉
 * @returns {{ layer: HTMLElement, body: HTMLElement, close: () => void }}
 */
export function openDrawer({ title, subtitle, body, footer, width = 520 }) {
  closeDrawer();

  const bodyBox = el('div', { class: 'drawer-bd' }, body);

  const layer = el(
    'div',
    { class: 'drawer-layer' },
    el(
      'aside',
      {
        class: 'drawer',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-label': title,
        style: { '--drawer-w': `${Number(width) || 520}px` },
      },
      el(
        'header',
        { class: 'drawer-hd' },
        el(
          'div',
          { class: 'drawer-heading' },
          el('h3', null, title),
          subtitle ? el('p', null, subtitle) : null,
        ),
        el('button', { type: 'button', class: 'icon-btn', 'aria-label': '关闭', onClick: closeDrawer }, CloseIcon()),
      ),
      bodyBox,
      footer ? el('footer', { class: 'drawer-ft' }, footer) : null,
    ),
  );

  layer.addEventListener('mousedown', (event) => {
    if (event.target === layer) closeDrawer();
  });

  document.body.appendChild(layer);
  document.documentElement.classList.add('has-drawer');
  document.addEventListener('keydown', onKeydown);
  current = layer;

  return { layer, body: bodyBox, close: closeDrawer };
}
