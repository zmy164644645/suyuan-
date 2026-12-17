import { el } from '../core/dom.js';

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
  ref,
  className,
  ...rest
}) {
  const classes = ['btn', `btn-${variant}`, size === 'sm' ? 'btn-sm' : null, className];
  const children = [icon ?? null, label ?? null];

  const node = href
    ? el('a', { class: classes, href, title, ref, role: 'button', ...rest }, ...children)
    : el('button', { class: classes, type, title, disabled, ref, ...rest }, ...children);

  if (onClick) node.addEventListener('click', onClick);
  return node;
}

/** 一组按钮，右对齐排布 */
export const ButtonGroup = (...buttons) => el('div', { class: 'btn-group' }, ...buttons);
