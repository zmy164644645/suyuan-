import { Component, useEffect, useMemo, useState } from 'react';
import { api } from './api/client.js';
import { fmtClock } from './lib/format.js';
import { Header, StatusBar, PageHead } from './components/layout/Chrome.jsx';
import { ErrorPanel } from './components/layout/Chrome.jsx';
import { DrawerHost } from './components/ui/DrawerHost.jsx';
import { ToastHost } from './components/ui/ToastHost.jsx';

import Overview from './views/Overview.jsx';
import Trace from './views/Trace.jsx';
import Evidence from './views/Evidence.jsx';
import Explorer from './views/Explorer.jsx';
import Tamper from './views/Tamper.jsx';
import Console from './views/Console.jsx';
import Warehouse from './views/Warehouse.jsx';

/** 页签顺序即 Alt+1…7 的顺序 */
export const ROUTES = [
  {
    key: 'overview',
    Component: Overview,
    meta: { title: '网络总览', desc: '三个业务方共用一条联盟链：成员拓扑、链上状态与出块节奏' },
  },
  {
    key: 'trace',
    Component: Trace,
    meta: { title: '商品溯源', desc: '按商品编号查询全链条轨迹；登记信息可更正，旧值全部留痕' },
  },
  {
    key: 'evidence',
    Component: Evidence,
    meta: { title: '存证核验', desc: '把文件拖进来，浏览器本地算出 SHA-256，再与链上存证哈希比对' },
  },
  {
    key: 'explorer',
    Component: Explorer,
    meta: { title: '区块浏览器', desc: '逐块查看区块头、交易集合、Merkle 树与交易签名' },
  },
  {
    key: 'tamper',
    Component: Tamper,
    meta: { title: '篡改演示', desc: '直接改写某个节点的账本数据，看全网如何用密码学把它揪出来' },
  },
  {
    key: 'console',
    Component: Console,
    meta: { title: '业务操作台', desc: '以三个业务方的身份签发交易，直观看到越权、跳步、缺单证如何在链上被拒绝' },
  },
  {
    key: 'warehouse',
    Component: Warehouse,
    meta: { title: '数据仓库', desc: 'MySQL 索引层：把链上账本同步成可 SQL 查询的读模型' },
  },
];

function parseHash() {
  const raw = window.location.hash.replace(/^#\/?/, '') || 'overview';
  const [path, query] = raw.split('?');
  return { key: path || 'overview', params: new URLSearchParams(query ?? '') };
}

function useHashRoute() {
  const [route, setRoute] = useState(parseHash);
  useEffect(() => {
    const onChange = () => setRoute(parseHash());
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return route;
}

export default function App() {
  const route = useHashRoute();
  const [network, setNetwork] = useState(undefined); // undefined=读取中 null=失败
  const [gateway, setGateway] = useState(null);
  const [dbText, setDbText] = useState(null);
  const [syncedAt, setSyncedAt] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);

  const active = ROUTES.find((item) => item.key === route.key) ?? ROUTES[0];

  /* 先探测后端地址，把"前端到底在连谁"显示在状态栏 */
  useEffect(() => {
    api
      .baseLabel()
      .then(setGateway)
      .catch(() => setGateway('未连接'));
  }, []);

  const refreshStatus = async () => {
    try {
      const data = await api.network();
      setNetwork(data);
      setSyncedAt(fmtClock());

      // 数据仓库是可选组件，单独异步拉取，失败不影响链状态显示
      api
        .dbStatus()
        .then((db) => {
          setDbText(
            db.ready
              ? `数据仓 ${db.counts?.blocks ?? 0} 块${db.cursor?.lag ? `（滞后 ${db.cursor.lag}）` : ''}`
              : '数据仓 未启用',
          );
        })
        .catch(() => setDbText('数据仓 未连接'));
    } catch {
      setNetwork(null);
      setSyncedAt('同步失败');
      setDbText('数据仓 —');
      api
        .baseLabel()
        .then(setGateway)
        .catch(() => {});
    }
  };

  useEffect(() => {
    refreshStatus();
    const timer = window.setInterval(refreshStatus, 5000);
    return () => window.clearInterval(timer);
  }, []);

  /* Alt + 1..7 快速切页 */
  useEffect(() => {
    const onKeydown = (event) => {
      if (!event.altKey || event.metaKey || event.ctrlKey) return;
      const index = Number(event.key) - 1;
      if (Number.isInteger(index) && index >= 0 && index < ROUTES.length) {
        event.preventDefault();
        window.location.hash = `#/${ROUTES[index].key}`;
      }
    };
    document.addEventListener('keydown', onKeydown);
    return () => document.removeEventListener('keydown', onKeydown);
  }, []);

  const crumb = useMemo(() => `联盟链业务系统 / ${active.meta.title}`, [active]);

  useEffect(() => {
    document.querySelector('.page')?.scrollTo({ top: 0 });
  }, [route.key]);

  const View = active.Component;

  return (
    <div className="app">
      <Header
        routes={ROUTES}
        activeKey={active.key}
        network={network}
        chainId={network?.chain?.chainId}
        crumb={crumb}
      />

      <main className="page">
        {active.key === 'overview' ? null : (
          <PageHead
            title={active.meta.title}
            desc={active.meta.desc ?? ''}
            onRefresh={() => setReloadKey((value) => value + 1)}
          />
        )}
        <div className="page-body">
          <ViewBoundary resetKey={`${active.key}:${reloadKey}`}>
            <View
              params={route.params}
              key={`${active.key}:${reloadKey}`}
              onRefresh={() => setReloadKey((value) => value + 1)}
            />
          </ViewBoundary>
        </div>
      </main>

      <StatusBar network={network} gateway={gateway} dbText={dbText} syncedAt={syncedAt} />

      <DrawerHost />
      <ToastHost />
    </div>
  );
}

/** 兜住视图里抛出的渲染异常，避免整页白屏 */
class ViewBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidUpdate(prevProps) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null });
  }

  render() {
    if (this.state.error) {
      return <ErrorPanel error={this.state.error} onRetry={() => this.setState({ error: null })} />;
    }
    return this.props.children;
  }
}
