import { el, svgEl } from '../core/dom.js';

/** 一行工具条：左侧筛选、右侧操作 */
export function Toolbar({ left = [], right = [] }) {
  return el(
    'div',
    { class: 'toolbar' },
    el('div', { class: 'toolbar-side' }, ...left.filter(Boolean)),
    el('div', { class: 'toolbar-side is-end' }, ...right.filter(Boolean)),
  );
}

/** 带标签的筛选控件 */
export const Field = (label, control) =>
  el('label', { class: 'field' }, el('span', { class: 'field-label' }, label), control);

export function TextField({
  placeholder,
  value = '',
  onInput,
  onEnter,
  width = 200,
  ariaLabel,
  ref,
  type = 'text',
  maxLength,
}) {
  const input = el('input', {
    class: 'field-input',
    type,
    placeholder,
    value,
    'aria-label': ariaLabel ?? placeholder,
    style: { width: `${width}px` },
    ref,
    maxLength,
  });
  if (onInput) input.addEventListener('input', () => onInput(input.value));
  if (onEnter) {
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        onEnter(input.value);
      }
    });
  }
  return input;
}

export function Select({ options, value, onChange, width = 150, ariaLabel }) {
  const node = el(
    'select',
    { class: 'field-input', 'aria-label': ariaLabel, style: { width: `${width}px` } },
    ...options.map((opt) =>
      el('option', { value: opt.value, selected: String(opt.value) === String(value) }, opt.label),
    ),
  );
  if (onChange) node.addEventListener('change', () => onChange(node.value));
  return node;
}

/** 搜索框：左侧放大镜，右侧清空 */
export function SearchField({ placeholder = '搜索', value = '', onInput, width = 220 }) {
  const input = el('input', {
    class: 'field-input is-search',
    type: 'search',
    placeholder,
    value,
    'aria-label': placeholder,
  });
  input.addEventListener('input', () => onInput?.(input.value));

  return el(
    'div',
    { class: 'search-field', style: { width: `${width}px` } },
    svgEl(
      'svg',
      { viewBox: '0 0 16 16', width: '13', height: '13', 'aria-hidden': 'true', class: 'search-icon' },
      svgEl('circle', { cx: '7', cy: '7', r: '4.6', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.4' }),
      svgEl('path', { d: 'M10.4 10.4 14 14', stroke: 'currentColor', 'stroke-width': '1.4', fill: 'none' }),
    ),
    input,
  );
}

/** 分段控件（视图内切换局部页签） */
export function Segmented({ options, value, onChange }) {
  const buttons = options.map((opt) =>
    el(
      'button',
      {
        type: 'button',
        class: ['segment', String(opt.value) === String(value) ? 'is-active' : null],
        role: 'tab',
        'aria-selected': String(opt.value) === String(value),
        dataset: { value: opt.value },
      },
      opt.label,
    ),
  );

  const root = el('div', { class: 'segmented', role: 'tablist' }, ...buttons);
  root.addEventListener('click', (event) => {
    const button = event.target.closest('.segment');
    if (!button || button.classList.contains('is-active')) return;
    buttons.forEach((item) => {
      const active = item === button;
      item.classList.toggle('is-active', active);
      item.setAttribute('aria-selected', String(active));
    });
    onChange?.(button.dataset.value);
  });
  return root;
}
