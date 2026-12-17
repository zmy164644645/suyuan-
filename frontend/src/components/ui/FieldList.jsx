import { Fragment } from 'react';

/**
 * 键值信息列表
 * items: [[label, value], { label, value, mono, full }]
 */
export function FieldList({ items, columns = 1, className }) {
  const rows = items
    .map((item) => (Array.isArray(item) ? { label: item[0], value: item[1] } : item))
    .filter((item) => item && item.value !== undefined && item.value !== null && item.value !== '');

  return (
    <dl className={['kv', columns === 2 ? 'is-2col' : null, className].filter(Boolean).join(' ') || undefined}>
      {rows.map((item, index) => (
        <Fragment key={index}>
          <dt className={item.full ? 'is-full' : undefined}>{item.label}</dt>
          <dd
            className={[item.mono ? 'is-mono' : null, item.full ? 'is-full' : null].filter(Boolean).join(' ') || undefined}
          >
            {item.value}
          </dd>
        </Fragment>
      ))}
    </dl>
  );
}

/** 空状态占位 */
export function EmptyState({ text, extra, children }) {
  return (
    <div className="empty-state">
      <p>{text ?? children}</p>
      {extra ?? null}
    </div>
  );
}

/** 读取中的整块占位 */
export function LoadingBlock({ text = '正在读取网关数据…' }) {
  return (
    <div className="loading-block">
      <span className="spinner" />
      {text}
    </div>
  );
}
