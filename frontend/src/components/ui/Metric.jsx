/**
 * 指标条：一行并排的只读数字，比五张卡片更克制
 * items: [{ label, value, unit, hint, tone, onClick, href, title }]
 */
export function MetricStrip({ items }) {
  return (
    <div className="metric-strip">
      {items.map((item, index) => {
        const inner = (
          <>
            <span className="metric-label">{item.label}</span>
            <span className={['metric-value', item.tone ? `is-${item.tone}` : null].filter(Boolean).join(' ') || undefined}>
              {item.value}
              {item.unit ? <i className="metric-unit">{item.unit}</i> : null}
            </span>
            {item.hint ? <span className="metric-hint">{item.hint}</span> : null}
          </>
        );

        if (item.href) {
          return (
            <a className="metric is-link" href={item.href} title={item.title} key={index}>
              {inner}
            </a>
          );
        }
        if (item.onClick) {
          return (
            <button type="button" className="metric is-link" onClick={item.onClick} title={item.title} key={index}>
              {inner}
            </button>
          );
        }
        return (
          <div className="metric" key={index}>
            {inner}
          </div>
        );
      })}
    </div>
  );
}
