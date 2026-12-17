/**
 * 内容面板：标题栏 + 主体 + 可选页脚
 * flush 为 true 时主体去掉内边距，用于放表格
 */
export function Panel({ title, subtitle, actions, body, footer, flush = false, className, id }) {
  const hasHead = Boolean(title || subtitle || actions);
  return (
    <section className={['panel', className].filter(Boolean).join(' ') || undefined} id={id}>
      {hasHead ? (
        <header className="panel-hd">
          <div className="panel-title">
            {title ? <h2>{title}</h2> : null}
            {subtitle ? <p className="panel-sub">{subtitle}</p> : null}
          </div>
          {actions ? <div className="panel-actions">{actions}</div> : null}
        </header>
      ) : null}
      <div className={['panel-bd', flush ? 'is-flush' : null].filter(Boolean).join(' ')}>{body}</div>
      {footer ? <footer className="panel-ft">{footer}</footer> : null}
    </section>
  );
}

/** 说明性小字，放在面板底部 */
export const Note = ({ children }) => <p className="note">{children}</p>;

/** 面板内部的分组小标题 */
export function SubHead({ text, extra }) {
  return (
    <div className="subhead">
      <span className="subhead-text">{text}</span>
      {extra ?? null}
    </div>
  );
}

/** 分隔线 */
export const Divider = () => <div className="divider" />;
