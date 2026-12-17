import { el } from '../core/dom.js';

/**
 * 键值信息列表
 * items: [[label, value], { label, value, mono, full }]
 * value 允许直接放节点
 */
export function FieldList(items, { columns = 1, className } = {}) {
  const rows = items
    .map((item) => (Array.isArray(item) ? { label: item[0], value: item[1] } : item))
    .filter((item) => item && item.value !== undefined && item.value !== null && item.value !== '');

  const dl = el('dl', { class: ['kv', columns === 2 ? 'is-2col' : null, className] });
  rows.forEach((item) => {
    dl.appendChild(el('dt', { class: item.full ? 'is-full' : null }, item.label));
    dl.appendChild(
      el('dd', { class: [item.mono ? 'is-mono' : null, item.full ? 'is-full' : null] }, item.value),
    );
  });
  return dl;
}

/** 空状态占位 */
export const EmptyState = (text, extra) =>
  el('div', { class: 'empty-state' }, el('p', null, text), extra ?? null);
