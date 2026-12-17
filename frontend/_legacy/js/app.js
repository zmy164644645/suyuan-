import { el, svgEl, mount } from './core/dom.js';
import { api } from './api.js';
import { fmtClock } from './core/format.js';
import { Button } from './components/Button.js';
import { closeDrawer } from './components/Drawer.js';

import * as overview from './views/overview.js';
import * as trace from './views/trace.js';
import * as evidence from './views/evidence.js';
import * as explorer from './views/explorer.js';
import * as tamper from './views/tamper.js';
import * as consoleView from './views/console.js';
import * as warehouse from './views/warehouse.js';

const icon = (paths) =>
  svgEl('svg', { viewBox: '0 0 16 16', width: '14', height: '14', 'aria-hidden': 'true', class: 'tab-icon' }, ...paths);
const stroke = { fill: 'none', stroke: 'currentColor', 'stroke-width': '1.3', 'stroke-linecap': 'round' };
const rect = (x, y, w, h) => svgEl('rect', { x, y, width: w, height: h, ...stroke });
const path = (d) => svgEl('path', { d, ...stroke });

const ROUTES = [
  {
    key: 'overview',
    view: overview,
    icon: icon([rect(2, 2, 5, 5.5), rect(9, 2, 5, 3.5), rect(9, 7.5, 5, 6.5), rect(2, 9.5, 5, 4.5)]),
  },
  { key: 'trace', view: trace, icon: icon([svgEl('circle', { cx: 4, cy: 4, r: 2, ...stroke }), svgEl('circle', { cx: 12, cy: 12, r: 2, ...stroke }), path('M6 4h4a3 3 0 0 1 0 6H6a2.5 2.5 0 0 0 0 5h4')]) },
  { key: 'evidence', view: evidence, icon: icon([path('M3.5 1.8h6l3 3v9.4h-9z'), path('M9.5 1.8v3h3'), path('M5.8 8h4.4M5.8 10.6h3')]) },
  { key: 'explorer', view: explorer, icon: icon([rect(1.8, 2.5, 12.4, 3.6), rect(1.8, 8, 12.4, 3.6), path('M4.6 13.6h3.4')]) },
  { key: 'tamper', view: tamper, icon: icon([path('M8 1.8l5.6 2.6v3.9c0 3.4-2.3 5.5-5.6 6.3-3.3-.8-5.6-2.9-5.6-6.3V4.4z'), path('M8 6.2v2.6M8 10.8h.01')]) },
  { key: 'console', view: consoleView, icon: icon([rect(1.8, 2.6, 12.4, 10.8), path('M4.6 6l2.2 2.2-2.2 2.2M8.8 10.6h3')]) },
  {
    key: 'warehouse',
    view: warehouse,
    icon: icon([
      svgEl('ellipse', { cx: 8, cy: 4, rx: 5.2, ry: 2.2, ...stroke }),
      path('M2.8 4v8c0 1.2 2.3 2.2 5.2 2.2s5.2-1 5.2-2.2V4'),
      path('M2.8 8c0 1.2 2.3 2.2 5.2 2.2s5.2-1 5.2-2.2'),
    ]),
  },
];

const nav = document.getElementById('nav');
const content = document.getElementById('content');
const pageTitle = document.getElementById('pageTitle');
const pageDesc = document.getElementById('pageDesc');
const pageActions = document.getElementById('pageActions');
const crumb = document.getElementById('crumb');

let cleanupView = null;

/* ---------------- 导航 ---------------- */

const tabNodes = new Map();
ROUTES.forEach((route, index) => {
  const tab = el(
    'a',
    { class: 'tab', href: `#/${route.key}`, dataset: { key: route.key }, title: `Alt+${index + 1}` },
    route.icon,
    el('span', null, route.view.meta.title),
  );
  tabNodes.set(route.key, tab);
  nav.appendChild(tab);
});

function parseHash() {
  const raw = location.hash.replace(/^#\/?/, '') || 'overview';
  const [path, query] = raw.split('?');
  return { key: path || 'overview', params: new URLSearchParams(query ?? '') };
}

function setActive(key) {
  tabNodes.forEach((node, nodeKey) => node.classList.toggle('is-active', nodeKey === key));
}

/* ---------------- 视图装载 ---------------- */

function renderError(error) {
  mount(
    content,
    el(
      'div',
      { class: 'panel is-error' },
      el(
        'div',
        { class: 'empty-state' },
        el('p', { class: 'empty-title' }, '页面数据读取失败'),
        el('p', { class: 'empty-desc' }, error.message ?? '未知错误'),
        el('p', { class: 'empty-desc' }, '请确认网关进程仍在运行（node backend/start.js），随后重试。'),
        Button({ label: '重新加载', variant: 'primary', size: 'sm', onClick: () => render() }),
      ),
    ),
  );
}

async function render() {
  const { key, params } = parseHash();
  const route = ROUTES.find((item) => item.key === key) ?? ROUTES[0];

  if (typeof cleanupView === 'function') {
    try {
      cleanupView();
    } catch {
      /* 视图卸载异常不影响后续渲染 */
    }
  }
  cleanupView = null;
  closeDrawer();

  setActive(route.key);
  pageTitle.textContent = route.view.meta.title;
  pageDesc.textContent = route.view.meta.desc ?? '';
  if (crumb) crumb.textContent = `联盟链业务系统 / ${route.view.meta.title}`;
  pageActions.replaceChildren(
    Button({
      label: '刷新数据',
      size: 'sm',
      onClick: () => render(),
      title: '重新向网关拉取当前页面数据',
    }),
  );
  mount(content, el('div', { class: 'loading-block' }, el('span', { class: 'spinner' }), '正在读取网关数据…'));
  content.scrollTop = 0;

  try {
    cleanupView = await route.view.mount(content, params);
  } catch (error) {
    renderError(error);
  }
}

window.addEventListener('hashchange', render);

/* 数字键快速切换：Alt + 1..6 */
document.addEventListener('keydown', (event) => {
  if (!event.altKey || event.metaKey || event.ctrlKey) return;
  const index = Number(event.key) - 1;
  if (Number.isInteger(index) && index >= 0 && index < ROUTES.length) {
    event.preventDefault();
    location.hash = `#/${ROUTES[index].key}`;
  }
});

/* ---------------- 顶栏时钟 ---------------- */

const clockEl = document.getElementById('clock');
const tickClock = () => {
  clockEl.textContent = fmtClock();
};
tickClock();
window.setInterval(tickClock, 1000);

/* ---------------- 顶栏与状态栏的链状态 ---------------- */

const netDot = document.getElementById('netDot');
const netText = document.getElementById('netText');
const chainIdEl = document.getElementById('chainId');
const topNode = document.getElementById('topNode');
const stHeight = document.getElementById('stHeight');
const stTx = document.getElementById('stTx');
const stNodes = document.getElementById('stNodes');
const stConsensus = document.getElementById('stConsensus');
const stDb = document.getElementById('stDb');
const stGateway = document.getElementById('stGateway');
const stUpdated = document.getElementById('stUpdated');

/* 先探测后端地址，把"前端到底在连谁"显示在状态栏，联调时少走弯路 */
api
  .baseLabel()
  .then((label) => {
    stGateway.textContent = label;
  })
  .catch(() => {
    stGateway.textContent = '未连接';
  });

function setNetState(level, text) {
  netDot.className = `dot dot-${level}`;
  netText.textContent = text;
}

async function refreshStatus() {
  try {
    const network = await api.network();
    const { online, total, consistent, invalidNodes } = network.health;

    if (invalidNodes.length) setNetState('danger', `${invalidNodes.length} 个节点校验失败`);
    else if (online < total) setNetState('warn', `${total - online} 个节点离线`);
    else setNetState('ok', '全网节点在线');

    chainIdEl.textContent = network.chain.chainId;
    if (topNode) {
      const leader = network.consensus.leader;
      topNode.textContent = leader
        ? `${leader} · ${network.consensus.leaderName ?? '—'}`
        : '未选出';
    }
    stHeight.textContent = `高度 ${network.chain.height}`;
    stTx.textContent = `交易 ${network.chain.txCount}`;
    stNodes.textContent = `节点 ${online}/${total}`;
    stConsensus.textContent = `状态根 ${consistent ? '一致' : '存在分歧'}`;
    stUpdated.textContent = `同步于 ${fmtClock(new Date())}`;

    // 数据仓库是可选组件，单独异步拉取，失败不影响链状态显示
    if (stDb) {
      api
        .dbStatus()
        .then((db) => {
          stDb.textContent = db.ready
            ? `数据仓 ${db.counts?.blocks ?? 0} 块${db.cursor?.lag ? `（滞后 ${db.cursor.lag}）` : ''}`
            : '数据仓 未启用';
        })
        .catch(() => {
          stDb.textContent = '数据仓 未连接';
        });
    }
  } catch {
    setNetState('danger', '网关未连接');
    stUpdated.textContent = '同步失败';
    if (stDb) stDb.textContent = '数据仓 —';
    // 把失败地址写出来：跨域/端口不对时最容易被忽略
    api
      .baseLabel()
      .then((label) => {
        stGateway.textContent = label;
      })
      .catch(() => {});
  }
}

refreshStatus();
window.setInterval(refreshStatus, 5000);

render();
