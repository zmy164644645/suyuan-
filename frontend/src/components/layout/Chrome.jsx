import { useEffect, useState } from 'react';
import { fmtClock } from '../../lib/format.js';
import logoUrl from '../../../assets/logo.png';

/** 导航图标：1px 线稿 */
const stroke = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' };

function NavIcon({ name }) {
  const common = { viewBox: '0 0 16 16', width: 14, height: 14, 'aria-hidden': true, className: 'tab-icon' };
  switch (name) {
    case 'trace':
      return (
        <svg {...common}>
          <circle cx="4" cy="4" r="2" {...stroke} />
          <circle cx="12" cy="12" r="2" {...stroke} />
          <path d="M6 4h4a3 3 0 0 1 0 6H6a2.5 2.5 0 0 0 0 5h4" {...stroke} />
        </svg>
      );
    case 'evidence':
      return (
        <svg {...common}>
          <path d="M3.5 1.8h6l3 3v9.4h-9z" {...stroke} />
          <path d="M9.5 1.8v3h3" {...stroke} />
          <path d="M5.8 8h4.4M5.8 10.6h3" {...stroke} />
        </svg>
      );
    case 'explorer':
      return (
        <svg {...common}>
          <rect x="1.8" y="2.5" width="12.4" height="3.6" {...stroke} />
          <rect x="1.8" y="8" width="12.4" height="3.6" {...stroke} />
          <path d="M4.6 13.6h3.4" {...stroke} />
        </svg>
      );
    case 'tamper':
      return (
        <svg {...common}>
          <path d="M8 1.8l5.6 2.6v3.9c0 3.4-2.3 5.5-5.6 6.3-3.3-.8-5.6-2.9-5.6-6.3V4.4z" {...stroke} />
          <path d="M8 6.2v2.6M8 10.8h.01" {...stroke} />
        </svg>
      );
    case 'console':
      return (
        <svg {...common}>
          <rect x="1.8" y="2.6" width="12.4" height="10.8" {...stroke} />
          <path d="M4.6 6l2.2 2.2-2.2 2.2M8.8 10.6h3" {...stroke} />
        </svg>
      );
    case 'warehouse':
      return (
        <svg {...common}>
          <ellipse cx="8" cy="4" rx="5.2" ry="2.2" {...stroke} />
          <path d="M2.8 4v8c0 1.2 2.3 2.2 5.2 2.2s5.2-1 5.2-2.2V4" {...stroke} />
          <path d="M2.8 8c0 1.2 2.3 2.2 5.2 2.2s5.2-1 5.2-2.2" {...stroke} />
        </svg>
      );
    default:
      return (
        <svg {...common}>
          <rect x="2" y="2" width="5" height="5.5" {...stroke} />
          <rect x="9" y="2" width="5" height="3.5" {...stroke} />
          <rect x="9" y="7.5" width="5" height="6.5" {...stroke} />
          <rect x="2" y="9.5" width="5" height="4.5" {...stroke} />
        </svg>
      );
  }
}

/**
 * 顶栏：单行导航
 * 左品牌 / 中页签 / 右运行状态。半透明底，滚动时内容从下面穿过。
 */
export function Header({ routes, activeKey, network, chainId, crumb }) {
  const [clock, setClock] = useState(() => fmtClock());

  useEffect(() => {
    const timer = window.setInterval(() => setClock(fmtClock()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const health = network?.health;
  let level = 'muted';
  let text = '连接中';
  if (health) {
    if (health.invalidNodes?.length) {
      level = 'danger';
      text = `${health.invalidNodes.length} 个节点校验失败`;
    } else if (health.online < health.total) {
      level = 'warn';
      text = `${health.total - health.online} 个节点离线`;
    } else {
      level = 'ok';
      text = '全网节点在线';
    }
  } else if (network === null) {
    level = 'danger';
    text = '网关未连接';
  }

  const leader = network?.consensus?.leader;
  const topNode = leader ? network.consensus.leaderName ?? leader : '未就绪';

  return (
    <header className="app-header">
      <a className="brand" href="#/overview" title={crumb}>
        <img className="brand-logo" src={logoUrl} alt="三亚学院" width="26" height="30" />
        <span className="brand-text">
          <strong>自贸港跨境商品溯源</strong>
          <em>海南自由贸易港 · 联盟链存证</em>
        </span>
      </a>

      <nav className="app-tabs" aria-label="主功能">
        {routes.map((route, index) => (
          <a
            className={['tab', route.key === activeKey ? 'is-active' : null].filter(Boolean).join(' ')}
            href={`#/${route.key}`}
            title={`Alt+${index + 1}　${route.meta.desc ?? ''}`}
            key={route.key}
          >
            <NavIcon name={route.key} />
            <span>{route.meta.title}</span>
          </a>
        ))}
      </nav>

      <div className="topbar-meta">
        <span className="tb-item">
          出块验证者 <b>{topNode}</b>
        </span>
        <span className="tb-sep" aria-hidden="true" />
        <span className="tb-item">
          <i className={`dot dot-${level}`} />
          <span>{text}</span>
        </span>
        <span className="tb-sep" aria-hidden="true" />
        <code className="tb-chain">{chainId ?? '—'}</code>
        <span className="tb-clock">{clock}</span>
      </div>
    </header>
  );
}

/** 底部状态栏：值班视角的运行状态 */
export function StatusBar({ network, gateway, dbText, syncedAt }) {
  const chain = network?.chain;
  const health = network?.health;

  return (
    <footer className="app-status">
      <span className="status-item">
        网关 <code>{gateway ?? '—'}</code>
      </span>
      <span className="status-item">高度 {chain ? chain.height : '—'}</span>
      <span className="status-item">交易 {chain ? chain.txCount : '—'}</span>
      <span className="status-item">节点 {health ? `${health.online}/${health.total}` : '—'}</span>
      <span className="status-item">状态根 {health ? (health.consistent ? '一致' : '存在分歧') : '—'}</span>
      <span className="status-item">{dbText ?? '数据仓 —'}</span>
      <span className="status-grow" />
      <span className="status-item">{syncedAt ? `同步于 ${syncedAt}` : '尚未同步'}</span>
    </footer>
  );
}

/** 页面标题行：大标题 + 一行说明 + 右侧操作 */
export function PageHead({ title, desc, onRefresh }) {
  return (
    <div className="page-head">
      <div className="page-heading">
        <h1>{title}</h1>
        {desc ? <p>{desc}</p> : null}
      </div>
      <div className="page-actions">
        <button type="button" className="btn btn-sm" title="重新向网关拉取当前页面数据" onClick={onRefresh}>
          刷新数据
        </button>
      </div>
    </div>
  );
}

/** 视图加载失败时的兜底面板 */
export function ErrorPanel({ error, onRetry }) {
  return (
    <div className="panel is-error">
      <div className="empty-state">
        <p className="empty-title">页面数据读取失败</p>
        <p className="empty-desc">{error?.message ?? '未知错误'}</p>
        <p className="empty-desc">请确认网关进程仍在运行（node backend/start.js），随后重试。</p>
        <button type="button" className="btn btn-primary btn-sm" onClick={onRetry}>
          重新加载
        </button>
      </div>
    </div>
  );
}
