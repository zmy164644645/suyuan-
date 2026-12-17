import { el } from '../core/dom.js';

/**
 * 状态标签
 * tone: plain | ok | warn | danger | info | brand | muted
 */
export function Tag(text, tone = 'plain') {
  return el('span', { class: ['tag', `tag-${tone}`] }, text);
}

/** 小圆点 + 文字，用于在线状态这类极短信息 */
export function Dot({ level = 'muted', label }) {
  return el('span', { class: 'dot-text' }, el('i', { class: ['dot', `dot-${level}`] }), label ?? null);
}

/**
 * 哈希值的行内展示：等宽、可点击复制
 * 组件本身不弹提示，由调用方传入 onCopy
 */
export function InlineCode({ text, title, onCopy }) {
  return el(
    'code',
    {
      class: ['inline-code', onCopy ? 'is-copy' : null],
      title: title ?? (onCopy ? '点击复制' : null),
      onClick: onCopy ? () => onCopy(text) : undefined,
    },
    text,
  );
}
