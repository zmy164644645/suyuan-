/**
 * 按钮 / 链接按钮
 * variant: primary | default | ghost | danger | link
 * size:    sm | md
 */
export function Button({
  label,
  variant = 'default',
  size = 'md',
  onClick,
  href,
  icon,
  title,
  disabled = false,
  type = 'button',
  className,
  children,
  ...rest
}) {
  const classes = ['btn', `btn-${variant}`, size === 'sm' ? 'btn-sm' : null, className].filter(Boolean).join(' ');
  const content = (
    <>
      {icon ?? null}
      {label ?? children ?? null}
    </>
  );

  if (href) {
    return (
      <a className={classes} href={href} title={title} role="button" onClick={onClick} {...rest}>
        {content}
      </a>
    );
  }

  return (
    <button className={classes} type={type} title={title} disabled={disabled} onClick={onClick} {...rest}>
      {content}
    </button>
  );
}

/** 一组按钮，右对齐排布 */
export function ButtonGroup({ children }) {
  return <div className="btn-group">{children}</div>;
}
