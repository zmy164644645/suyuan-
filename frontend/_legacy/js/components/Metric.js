import { el } from '../core/dom.js';

/**
 * 指标条：一行并排的只读数字，比五张卡片更克制
 * items: [{ label, value, unit, hint, tone, onClick, href }]
 */
export function MetricStrip(items) {
  return el(
    'div',
    { class: 'metric-strip' },
    ...items.map((item) => {
      const inner = [
        el('span', { class: 'metric-label' }, item.label),
        el(
          'span',
          { class: ['metric-value', item.tone ? `is-${item.tone}` : null] },
          item.value instanceof Node ? item.value : String(item.value),
          item.unit ? el('i', { class: 'metric-unit' }, item.unit) : null,
        ),
        item.hint ? el('span', { class: 'metric-hint' }, item.hint) : null,
      ];

      if (item.href) {
        return el('a', { class: 'metric is-link', href: item.href, title: item.title }, ...inner);
      }
      if (item.onClick) {
        return el('button', { type: 'button', class: 'metric is-link', onClick: item.onClick, title: item.title }, ...inner);
      }
      return el('div', { class: 'metric' }, ...inner);
    }),
  );
}
