import { el } from '../core/dom.js';

/**
 * 内容面板：标题栏 + 主体 + 可选页脚
 * flush 为 true 时主体去掉内边距，用于放表格
 */
export function Panel({ title, subtitle, actions, body, footer, flush = false, className, id, ref }) {
  const hasHead = Boolean(title || subtitle || actions);
  return el(
    'section',
    { class: ['panel', className], id, ref },
    hasHead
      ? el(
          'header',
          { class: 'panel-hd' },
          el(
            'div',
            { class: 'panel-title' },
            title ? el('h2', null, title) : null,
            subtitle ? el('p', { class: 'panel-sub' }, subtitle) : null,
          ),
          actions ? el('div', { class: 'panel-actions' }, actions) : null,
        )
      : null,
    el('div', { class: ['panel-bd', flush ? 'is-flush' : null] }, body),
    footer ? el('footer', { class: 'panel-ft' }, footer) : null,
  );
}

/** 说明性小字，放在面板底部 */
export const Note = (content) => el('p', { class: 'note' }, content);

/** 面板内部的分组小标题 */
export const SubHead = (text, extra) =>
  el('div', { class: 'subhead' }, el('span', { class: 'subhead-text' }, text), extra ?? null);

/** 分隔线 */
export const Divider = () => el('div', { class: 'divider' });
