import { el } from '../core/dom.js';

/**
 * 交易 / 核验结果块
 * kind: pass | fail
 * pairs: [[label, valueNode], ...]
 */
export function ResultBox({ kind = 'pass', title, pairs = [], hint }) {
  return el(
    'div',
    { class: ['result-box', kind === 'pass' ? 'is-pass' : 'is-fail'] },
    el('p', { class: 'result-head' }, el('span', { class: 'result-mark' }, kind === 'pass' ? '✓' : '!'), title),
    pairs.length
      ? el(
          'dl',
          { class: 'result-kv' },
          ...pairs.flatMap(([label, value]) => [el('dt', null, label), el('dd', null, value)]),
        )
      : null,
    hint ? el('p', { class: 'result-hint' }, hint) : null,
  );
}
