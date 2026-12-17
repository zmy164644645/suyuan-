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
  const colCount = columns.length;

  return (
    <div className="table-wrap">
      <table className={['table', dense ? 'is-dense' : null].filter(Boolean).join(' ')} style={minWidth ? { minWidth } : undefined}>
        <thead>
          <tr>
            {columns.map((col, index) => (
              <th
                key={index}
                scope="col"
                className={
                  [col.align === 'right' ? 'is-right' : null, col.align === 'center' ? 'is-center' : null, col.className]
                    .filter(Boolean)
                    .join(' ') || undefined
                }
                style={col.width ? { width: col.width } : undefined}
              >
                {col.head}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {loading ? (
            <tr>
              <td colSpan={colCount} className="table-empty">
                <span className="spinner" />
                读取中…
              </td>
            </tr>
          ) : !rows.length ? (
            <tr>
              <td colSpan={colCount} className="table-empty">
                {empty}
              </td>
            </tr>
          ) : (
            rows.map((row, index) => (
              <tr
                key={rowKey(row, index)}
                data-key={rowKey(row, index)}
                className={onRowClick ? 'is-clickable' : undefined}
                tabIndex={onRowClick ? 0 : undefined}
                onClick={onRowClick ? (event) => onRowClick(row, index, event) : undefined}
                onKeyDown={
                  onRowClick
                    ? (event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault();
                          onRowClick(row, index, event);
                        }
                      }
                    : undefined
                }
              >
                {columns.map((col, colIndex) => (
                  <td
                    key={colIndex}
                    className={
                      [col.align === 'right' ? 'is-right' : null, col.align === 'center' ? 'is-center' : null, col.className]
                        .filter(Boolean)
                        .join(' ') || undefined
                    }
                  >
                    {col.cell ? col.cell(row, index) : row[col.key]}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
      {footer ? <div className="table-foot">{footer}</div> : null}
    </div>
  );
}
