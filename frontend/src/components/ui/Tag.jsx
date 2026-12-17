/** 状态标签，tone: plain | ok | warn | danger | info | brand | muted */
export function Tag({ tone = 'plain', children }) {
  return <span className={`tag tag-${tone}`}>{children}</span>;
}

/** 小圆点 + 文字，用于在线状态这类极短信息 */
export function Dot({ level = 'muted', label }) {
  return (
    <span className="dot-text">
      <i className={`dot dot-${level}`} />
      {label ?? null}
    </span>
  );
}

/** 哈希值的行内展示：等宽、可点击复制 */
export function InlineCode({ text, title, onCopy }) {
  return (
    <code
      className={['inline-code', onCopy ? 'is-copy' : null].filter(Boolean).join(' ')}
      title={title ?? (onCopy ? '点击复制' : null)}
      onClick={onCopy ? () => onCopy(text) : undefined}
    >
      {text}
    </code>
  );
}
