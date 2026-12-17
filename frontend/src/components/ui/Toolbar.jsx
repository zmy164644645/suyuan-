/** 一行工具条：左侧筛选、右侧操作 */
export function Toolbar({ left = [], right = [] }) {
  return (
    <div className="toolbar">
      <div className="toolbar-side">{left.filter(Boolean)}</div>
      <div className="toolbar-side is-end">{right.filter(Boolean)}</div>
    </div>
  );
}

/** 带标签的筛选控件 */
export function Field({ label, children }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
    </label>
  );
}

export function TextField({
  placeholder,
  value = '',
  onChange,
  onEnter,
  width = 200,
  ariaLabel,
  type = 'text',
  maxLength,
  list,
  mono = false,
  ...rest
}) {
  return (
    <input
      className="field-input"
      type={type}
      placeholder={placeholder}
      value={value}
      aria-label={ariaLabel ?? placeholder}
      style={{ width: `${width}px`, ...(mono ? { fontFamily: 'var(--mono)', fontSize: '11.5px' } : null) }}
      maxLength={maxLength}
      list={list}
      onChange={onChange ? (event) => onChange(event.target.value, event) : undefined}
      onKeyDown={
        onEnter
          ? (event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                onEnter(event.target.value);
              }
            }
          : undefined
      }
      {...rest}
    />
  );
}

export function Select({ options, value, onChange, width = 150, ariaLabel, ...rest }) {
  return (
    <select
      className="field-input"
      aria-label={ariaLabel}
      style={{ width: `${width}px` }}
      value={value}
      onChange={onChange ? (event) => onChange(event.target.value) : undefined}
      {...rest}
    >
      {options.map((opt) => (
        <option value={opt.value} key={String(opt.value)}>
          {opt.label}
        </option>
      ))}
    </select>
  );
}

/** 搜索框：左侧放大镜 */
export function SearchField({ placeholder = '搜索', value = '', onInput, width = 220, onEnter }) {
  return (
    <div className="search-field" style={{ width: `${width}px` }}>
      <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true" className="search-icon">
        <circle cx="7" cy="7" r="4.6" fill="none" stroke="currentColor" strokeWidth="1.4" />
        <path d="M10.4 10.4 14 14" stroke="currentColor" strokeWidth="1.4" fill="none" />
      </svg>
      <input
        className="field-input is-search"
        type="search"
        placeholder={placeholder}
        value={value}
        aria-label={placeholder}
        onChange={(event) => onInput?.(event.target.value)}
        onKeyDown={
          onEnter
            ? (event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  onEnter(event.currentTarget.value);
                }
              }
            : undefined
        }
      />
    </div>
  );
}

/** 分段控件（视图内切换局部页签） */
export function Segmented({ options, value, onChange }) {
  return (
    <div className="segmented" role="tablist">
      {options.map((opt) => {
        const active = String(opt.value) === String(value);
        return (
          <button
            type="button"
            key={String(opt.value)}
            className={['segment', active ? 'is-active' : null].filter(Boolean).join(' ')}
            role="tab"
            aria-selected={active}
            data-value={opt.value}
            onClick={() => {
              if (!active) onChange?.(opt.value);
            }}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
