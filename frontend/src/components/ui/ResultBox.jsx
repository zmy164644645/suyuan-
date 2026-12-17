/**
 * 交易 / 核验结果块
 * kind: pass | fail
 * pairs: [[label, valueNode], ...]
 */
import { Fragment } from 'react';

export function ResultBox({ kind = 'pass', title, pairs = [], hint }) {
  return (
    <div className={['result-box', kind === 'pass' ? 'is-pass' : 'is-fail'].join(' ')}>
      <p className="result-head">
        <span className="result-mark">{kind === 'pass' ? '✓' : '!'}</span>
        {title}
      </p>
      {pairs.length ? (
        <dl className="result-kv">
          {pairs.map(([label, value], index) => (
            <Fragment key={index}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </Fragment>
          ))}
        </dl>
      ) : null}
      {hint ? <p className="result-hint">{hint}</p> : null}
    </div>
  );
}
