import { el } from '../core/dom.js';

/**
 * 数据表格
 * columns: [{ head, width, align, className, cell(row, index) }]
 * onRowClick(row, index, event) 存在时整行可点，并支持回车触发
 */
export function DataTable({
  columns,
  rows = [],
  rowKey = (row, index) => row?.id ?? row?.height ?? row?.hash ?? index,
  onRowClick,
  empty = '暂无数据',
  dense = false,
  loading = false,
  footer,
  minWidth,
}) {
  const head = el(
    'thead',
    null,
    el(
      'tr',
      null,
      ...columns.map((col) =>
        el(
          'th',
          {
            class: [col.align === 'right' ? 'is-right' : null, col.align === 'center' ? 'is-center' : null, col.className],
            style: col.width ? { width: col.width } : undefined,
            scope: 'col',
          },
          col.head,
        ),
      ),
    ),
  );

  const tbody = el('tbody');
  const colCount = columns.length;

  if (loading) {
    tbody.appendChild(
      el(
        'tr',
        null,
        el('td', { colspan: colCount, class: 'table-empty' }, el('span', { class: 'spinner' }), '读取中…'),
      ),
    );
  } else if (!rows.length) {
    tbody.appendChild(el('tr', null, el('td', { colspan: colCount, class: 'table-empty' }, empty)));
  } else {
    rows.forEach((row, index) => {
      const tr = el(
        'tr',
        {
          class: onRowClick ? 'is-clickable' : null,
          tabindex: onRowClick ? '0' : null,
          dataset: { key: rowKey(row, index) },
        },
        ...columns.map((col) =>
          el(
            'td',
            {
              class: [col.align === 'right' ? 'is-right' : null, col.align === 'center' ? 'is-center' : null, col.className],
            },
            col.cell ? col.cell(row, index) : row[col.key],
          ),
        ),
      );
      if (onRowClick) {
        tr.addEventListener('click', (event) => onRowClick(row, index, event));
        tr.addEventListener('keydown', (event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            onRowClick(row, index, event);
          }
        });
      }
      tbody.appendChild(tr);
    });
  }

  const table = el('table', { class: ['table', dense ? 'is-dense' : null], style: minWidth ? { minWidth } : undefined }, head, tbody);

  if (!footer) return el('div', { class: 'table-wrap' }, table);

  return el('div', { class: 'table-wrap' }, table, el('div', { class: 'table-foot' }, footer));
}
