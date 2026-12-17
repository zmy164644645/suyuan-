import { el, svgEl, mount as paint, setText } from '../core/dom.js';
import { api } from '../api.js';
import { fmtTime, timeAgo, num, short, durationText } from '../core/format.js';
import { Panel, Note, SubHead, Divider } from '../components/Panel.js';
import { MetricStrip } from '../components/Metric.js';
import { DataTable } from '../components/DataTable.js';
import { FieldList } from '../components/FieldList.js';
import { Tag } from '../components/Tag.js';
import { Hash } from '../components/Hash.js';
import { Button } from '../components/Button.js';
import { openDrawer } from '../components/Drawer.js';

export const meta = {
  title: '网络总览',
  desc: '联盟链节点拓扑、共识状态与出块节奏',
};

const TICK = 3500;

/* ------------------------------------------------------------------ 拓扑图 */

const svgText = (x, y, content, options = {}) => {
  const { size = 12, fill = '#16202b', anchor, mono, weight, spacing, ...attrs } = options;
  return svgEl(
    'text',
    {
      x,
      y,
      'font-size': size,
      fill,
      'text-anchor': anchor,
      'font-family': mono ? 'var(--mono)' : undefined,
      'font-weight': weight,
      'letter-spacing': spacing,
      ...attrs,
    },
    content,
  );
};

/**
 * 节点拓扑：横向 P2P 总线 + 竖挂节点。
 * 用总线而不是环形，是因为联盟链的节点关系本来就是"全互联广播"，
 * 画面也就能直接看出谁在线、谁是主节点、各节点高度是否一致。
 */
function topologySvg({ nodes, consensus, chain }, onNode) {
  const W = 760;
  const H = 290;
  const padX = 40;
  const gap = 12;
  const busY = 56;
  const nodeY = 94;
  const nodeH = 162;
  const count = nodes.length || 1;
  const nodeW = Math.floor((W - padX * 2 - gap * (count - 1)) / count);

  const root = svgEl('svg', {
    viewBox: `0 0 ${W} ${H}`,
    class: 'topo-svg',
    role: 'img',
    'aria-label': '联盟链节点拓扑',
  });

  /* 总线 */
  root.appendChild(
    svgEl('rect', {
      x: padX,
      y: busY - 5,
      width: W - padX * 2,
      height: 10,
      fill: '#f1f5f9',
      stroke: '#c2d2e0',
      'stroke-dasharray': '6 3',
    }),
  );
  root.appendChild(
    svgText(padX + 6, busY - 13, 'P2P 传输层：交易广播 / 区块提议 / 签名投票 / 区块同步', {
      size: 10,
      fill: '#5e6b79',
    }),
  );
  root.appendChild(
    svgText(W - padX - 42, busY - 13, '全网高度', { size: 10, fill: '#74808e', anchor: 'end' }),
  );
  const hubText = svgText(W - padX - 6, busY - 13, String(chain.height), {
    size: 10,
    fill: '#17324d',
    anchor: 'end',
    mono: true,
    weight: '700',
  });
  root.appendChild(hubText);
  hubText.setAttribute('data-hub', 'height');

  /* 节点 */
  nodes.forEach((node, index) => {
    const x = padX + index * (nodeW + gap);
    const cx = x + nodeW / 2;
    const leader = node.nodeId === consensus.leader;
    const offline = !node.online;

    root.appendChild(
      svgEl('line', {
        x1: cx,
        y1: busY + 5,
        x2: cx,
        y2: nodeY,
        stroke: offline ? '#dcc0bc' : '#b3c7d8',
        'stroke-width': 1,
      }),
    );
    root.appendChild(
      svgEl('circle', { cx, cy: busY, r: 2.8, fill: offline ? '#b8382c' : '#6d94b4' }),
    );

    const group = svgEl('g', {
      class: ['topo-node', leader ? 'is-leader' : null, offline ? 'is-offline' : null],
      dataset: { node: node.nodeId },
      tabindex: '0',
      role: 'button',
    });

    group.appendChild(
      svgEl('title', null, `${node.name} · ${node.roleName ?? ''}${offline ? ' · 离线' : ` · 高度 ${node.height}`}`),
    );
    group.appendChild(
      svgEl('rect', {
        x,
        y: nodeY,
        width: nodeW,
        height: nodeH,
        rx: 1,
        fill: '#ffffff',
        stroke: offline ? '#d8a9a4' : leader ? '#7ea4c4' : '#ccd7e1',
        'stroke-width': leader ? 1.6 : 1,
      }),
    );
    /* 标题栏 */
    group.appendChild(
      svgEl('rect', {
        x: x + 1,
        y: nodeY + 1,
        width: nodeW - 2,
        height: 21,
        fill: leader ? '#e8f1f9' : '#f2f5f9',
      }),
    );
    group.appendChild(
      svgEl('circle', {
        cx: x + 11,
        cy: nodeY + 11,
        r: 3,
        fill: offline ? '#b8382c' : node.color ?? '#14568f',
      }),
    );
    group.appendChild(svgText(x + 20, nodeY + 15, node.name, { size: 11.5, fill: '#16202b', weight: '700' }));

    if (leader) {
      const bw = 30;
      group.appendChild(
        svgEl('rect', { x: x + nodeW - bw - 5, y: nodeY + 5, width: bw, height: 13, fill: '#d9e7f3', stroke: '#a9c4dc' }),
      );
      group.appendChild(
        svgText(x + nodeW - bw / 2 - 5, nodeY + 14.5, '主节点', { size: 8.5, fill: '#14568f', anchor: 'middle', weight: '600' }),
      );
    }

    /* 角色 */
    group.appendChild(
      svgText(x + 9, nodeY + 40, node.roleName ?? '', { size: 10, fill: '#5b6774', 'data-field': 'role' }),
    );

    /* 高度 */
    group.appendChild(svgText(x + 9, nodeY + 64, '高度', { size: 9, fill: '#8a95a2' }));
    group.appendChild(
      svgText(x + 30, nodeY + 65, offline ? '—' : String(node.height), {
        size: 15,
        fill: offline ? '#a52a20' : '#17324d',
        mono: true,
        weight: '700',
        'data-field': 'height',
      }),
    );

    /* 状态根 */
    group.appendChild(svgText(x + 9, nodeY + 84, '状态根', { size: 9, fill: '#8a95a2' }));
    group.appendChild(
      svgText(x + 9, nodeY + 97, offline ? '不可读取' : short(node.stateRoot, 12, 4), {
        size: 9,
        fill: '#7b8794',
        mono: true,
        'data-field': 'stateroot',
      }),
    );

    /* 上次校验 */
    group.appendChild(svgText(x + 9, nodeY + 120, '校验', { size: 9, fill: '#8a95a2' }));
    group.appendChild(
      svgText(x + 30, nodeY + 120, offline ? '未通过' : timeAgo(node.lastVerifiedAt), {
        size: 9,
        fill: offline ? '#a52a20' : node.invalid ? '#a52a20' : '#3f7a5e',
        'data-field': 'verified',
      }),
    );

    /* 服务端口 */
    group.appendChild(svgText(x + 9, nodeY + 142, '端口', { size: 9, fill: '#8a95a2' }));
    group.appendChild(
      svgText(x + 30, nodeY + 142, offline ? '中断' : String(node.port ?? '—'), {
        size: 9,
        fill: offline ? '#a52a20' : '#6c7885',
        mono: true,
      }),
    );

    const open = () => onNode(node.nodeId);
    group.addEventListener('click', open);
    group.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        open();
      }
    });

    root.appendChild(group);
  });

  /* 图例 */
  const legendY = H - 8;
  root.appendChild(svgEl('circle', { cx: padX + 3, cy: legendY - 3, r: 3, fill: '#6d94b4' }));
  root.appendChild(svgText(padX + 10, legendY, '在线', { size: 9.5, fill: '#74808e' }));
  root.appendChild(svgEl('circle', { cx: padX + 44, cy: legendY - 3, r: 3, fill: '#b8382c' }));
  root.appendChild(svgText(padX + 51, legendY, '离线', { size: 9.5, fill: '#74808e' }));
  root.appendChild(svgEl('rect', { x: padX + 85, y: legendY - 7, width: 14, height: 7, fill: '#f1f5f9', stroke: '#c2d2e0', 'stroke-dasharray': '4 2' }));
  root.appendChild(svgText(padX + 103, legendY, 'P2P 连接', { size: 9.5, fill: '#74808e' }));
  root.appendChild(
    svgText(W - padX, legendY, `共 ${count} 个共识节点 · 阈值 ${consensus.quorum}/${consensus.memberCount} 票`, {
      size: 9.5,
      fill: '#74808e',
      anchor: 'end',
    }),
  );

  return root;
}

/* ------------------------------------------------------------------ 出块间隔 */

function rhythmNode(blocks, onBar) {
  const asc = [...blocks].sort((a, b) => a.height - b.height).slice(-16);
  if (asc.length < 2) return el('p', { class: 'text-muted text-sm' }, '区块不足两个，暂无法计算出块间隔');

  const points = asc.slice(1).map((block, index) => ({
    height: block.height,
    gap: Math.max(0, new Date(block.timestamp).getTime() - new Date(asc[index].timestamp).getTime()),
  }));

  const max = Math.max(...points.map((point) => point.gap), 1);
  const avg = points.reduce((sum, point) => sum + point.gap, 0) / points.length;
  const fmtGap = (ms) => (ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.round(ms)}ms`);

  const bars = points.map((point, index) => {
    const bar = el('button', {
      type: 'button',
      class: ['rhythm-bar', index === points.length - 1 ? 'is-last' : null],
      style: { height: `${Math.max(6, Math.round((point.gap / max) * 100))}%` },
      title: `区块 #${point.height} · 距上一块 ${fmtGap(point.gap)}`,
      'aria-label': `区块 ${point.height}，出块间隔 ${fmtGap(point.gap)}`,
    });
    bar.addEventListener('click', () => onBar(point.height));
    return bar;
  });

  return el(
    'div',
    { class: 'rhythm' },
    el(
      'div',
      { class: 'rhythm-frame' },
      el(
        'div',
        { class: 'rhythm-y' },
        el('span', null, fmtGap(max)),
        el('span', null, fmtGap(max / 2)),
        el('span', null, '0'),
      ),
      el('div', { class: 'rhythm-plot' }, el('div', { class: 'rhythm-bars' }, ...bars)),
    ),
    el(
      'div',
      { class: 'rhythm-axis' },
      el('span', null, `#${points[0].height}`),
      el('span', { class: 'text-muted' }, `平均间隔 ${fmtGap(avg)} · 柱高 = 该块与上一块的出块间隔`),
      el('span', null, `#${points[points.length - 1].height}`),
    ),
  );
}

/* ------------------------------------------------------------------ 视图 */

export async function mount(root) {
  let network = await api.network();
  let blocks = (await api.blocks({ limit: 16 })).blocks ?? [];
  let lastLeader = network.consensus.leader;

  /* ---------- 指标条 ---------- */
  const heightValue = el('span', null, String(network.chain.height));
  const heightHint = el('span', { class: 'metric-hint' }, network.health.allSameHeight ? '全网节点高度一致' : '节点高度存在差异');
  const txValue = el('span', null, num(network.chain.txCount));
  const assetValue = el('span', null, String(network.chain.assetCount));
  const assetHint = el('span', { class: 'metric-hint' }, `单证存证 ${network.chain.evidenceCount} 份`);
  const nodeValue = el('span', null, `${network.health.online}/${network.health.total}`);
  const stateValue = el(
    'span',
    { class: network.health.consistent ? null : 'is-danger' },
    network.health.consistent ? '一致' : '分歧',
  );
  const stateHint = el('span', { class: 'metric-hint' }, `${network.health.stateRoots.length} 个状态根`);

  const metrics = MetricStrip([
    { label: '区块高度', value: heightValue, hint: heightHint, href: '#/explorer', title: '打开区块浏览器' },
    { label: '累计上链交易', value: txValue, hint: '均经联盟共识确认', href: '#/explorer' },
    { label: '在链商品', value: assetValue, unit: '件', hint: assetHint, href: '#/trace', title: '打开商品溯源' },
    {
      label: '联盟节点',
      value: nodeValue,
      hint: `拜占庭容错 f = ${network.consensus.faultTolerance}`,
      onClick: () => openMembers(),
      title: '查看联盟成员',
    },
    {
      label: '世界状态一致性',
      value: stateValue,
      hint: stateHint,
      tone: network.health.consistent ? 'ok' : 'danger',
      href: '#/tamper',
      title: '打开全网审计',
    },
  ]);

  /* ---------- 拓扑 ---------- */
  const topoBox = el('div', { class: 'topo-box' });
  const paintTopology = () => {
    paint(topoBox, topologySvg(network, openNode));
    lastLeader = network.consensus.leader;
  };

  const patchTopology = () => {
    const groups = topoBox.querySelectorAll('.topo-node');
    network.nodes.forEach((node, index) => {
      const group = groups[index];
      if (!group) return;
      setText(group.querySelector('[data-field="role"]'), node.roleName ?? '');
      setText(group.querySelector('[data-field="height"]'), node.online ? String(node.height) : '—');
      setText(group.querySelector('[data-field="stateroot"]'), node.online ? short(node.stateRoot, 12, 4) : '不可读取');
      setText(group.querySelector('[data-field="verified"]'), node.online ? timeAgo(node.lastVerifiedAt) : '未通过');
    });
    const hub = topoBox.querySelector('[data-hub="height"]');
    setText(hub, network.chain.height);
  };

  paintTopology();

  /* ---------- 出块节奏与共识参数 ---------- */
  const rhythmBox = el('div');
  const paintRhythm = () => paint(rhythmBox, rhythmNode(blocks, (height) => {
    location.hash = `#/explorer?height=${height}`;
  }));

  const consensusList = FieldList([
    ['共识算法', network.consensus.algorithm],
    ['当前主节点', el('span', { 'data-field': 'leader' }, `${network.consensus.leaderName}（${network.consensus.leader}）`)],
    ['共识阈值', `${network.consensus.quorum} / ${network.consensus.memberCount} 票`],
    ['当前轮次', el('span', { 'data-field': 'round' }, String(network.consensus.round))],
    ['平均出块', el('span', { 'data-field': 'avg' }, network.consensus.avgBlockMs ? durationText(network.consensus.avgBlockMs) : '—')],
    ['链标识', el('code', null, network.chain.chainId)],
  ]);

  /* ---------- 最近区块 ---------- */
  const tableBox = el('div');
  const paintTable = () => {
    paint(
      tableBox,
      DataTable({
        columns: [
          { head: '高度', width: '72px', cell: (row) => el('span', { class: 'text-mono' }, `#${row.height}`) },
          { head: '区块哈希', cell: (row) => Hash({ value: row.hash }) },
          { head: '交易数', width: '72px', align: 'right', cell: (row) => row.txCount },
          { head: '出块节点', width: '110px', cell: (row) => row.proposer },
          {
            head: '共识',
            width: '84px',
            cell: (row) => Tag(`${row.votes} 票`, row.votes >= network.consensus.quorum ? 'ok' : 'warn'),
          },
          { head: '出块时间', width: '150px', cell: (row) => el('span', { class: 'text-muted' }, fmtTime(row.timestamp, true)) },
        ],
        rows: blocks,
        onRowClick: (row) => {
          location.hash = `#/explorer?height=${row.height}`;
        },
        footer: el('span', null, `共 ${blocks.length} 个区块 · 点击任意一行查看区块详情`),
      }),
    );
  };

  /* ---------- 组装 ---------- */
  paintRhythm();
  paintTable();

  const page = el(
    'div',
    null,
    el(
      'div',
      { class: 'stat-caption' },
      el('span', null, '关键运行指标　·　口径：5 个联盟节点账本聚合，同源去重'),
      el('span', { class: 'stat-caption-right' }, `数据截止 ${fmtTime(new Date().toISOString(), true)}`),
    ),
    metrics,
    el(
      'div',
      { class: 'grid-2' },
      Panel({
        title: '联盟链网络拓扑',
        subtitle: `${network.consensus.algorithm} · ${network.consensus.memberCount} 个节点 · 点击节点查看账本`,
        body: topoBox,
        className: 'panel-topo',
      }),
      Panel({
        title: '出块节奏',
        subtitle: `近 ${Math.max(0, blocks.length - 1)} 个区块的出块间隔`,
        body: el(
          'div',
          null,
          rhythmBox,
          Divider(),
          consensusList,
          Divider(),
          Note(
            `主节点打包交易并签名广播，各节点独立执行校验后签名投票，集齐 ${network.consensus.quorum} 票才落账。任一区块被改动，其后所有区块的父哈希与状态根校验都会失败。`,
          ),
        ),
      }),
    ),
    Panel({
      title: '最近区块',
      subtitle: '按高度倒序，点击行进入区块浏览器',
      body: tableBox,
      flush: true,
    }),
  );

  paint(root, page);

  /* ------------------------------------------------------------------ 抽屉 */

  function miniRow(content, onClick) {
    const row = el('div', { class: ['mini-row', onClick ? 'is-clickable' : null] }, content);
    if (onClick) {
      row.addEventListener('click', onClick);
      row.tabIndex = 0;
      row.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') onClick();
      });
    }
    return row;
  }

  function openMembers() {
    const drawer = openDrawer({
      title: '联盟成员',
      subtitle: `${network.nodes.length} 个节点 · 点击任一成员查看其账本`,
      width: 480,
      body: el(
        'div',
        null,
        el(
          'div',
          { class: 'mini-list' },
          ...network.nodes.map((node) =>
            miniRow(
              [
                el(
                  'span',
                  { class: 'mini-main' },
                  el('i', { class: 'color-chip', style: { background: node.color ?? '#1b4f81' } }),
                  el('span', null, node.name),
                  el('span', { class: 'text-muted text-sm' }, node.roleName ?? ''),
                ),
                el('span', { class: 'text-muted text-sm nowrap' }, node.online ? `高度 ${node.height}` : '离线'),
              ],
              () => openNode(node.nodeId),
            ),
          ),
        ),
        Note('每个成员各持一份完整账本，出块前都会独立执行同一份链码。单点被改坏不会传染，反而会被其余节点指认出来。'),
      ),
    });
    drawer.body.classList.add('is-plain');
  }

  async function openNode(nodeId) {
    const node = network.nodes.find((item) => item.nodeId === nodeId);
    if (!node) return;

    const blockList = el('div', { class: 'mini-list' }, el('p', { class: 'mini-loading' }, '读取中…'));
    const rejectList = el('div', { class: 'mini-list' });
    const rejects = node.rejected ?? [];

    if (rejects.length) {
      rejects.forEach((item) => {
        rejectList.appendChild(
          miniRow([
            el('span', { class: 'mini-main' }, item.error ?? item.code ?? '交易被拒绝'),
            el('code', { class: 'text-muted' }, item.code ?? ''),
          ]),
        );
      });
    } else {
      rejectList.appendChild(el('p', { class: 'mini-empty' }, '该节点没有拒绝记录'));
    }

    openDrawer({
      title: node.name ?? nodeId,
      subtitle: `${node.org ?? ''} · ${node.roleName ?? ''}`,
      width: 560,
      body: el(
        'div',
        null,
        el(
          'div',
          { class: 'chip-row' },
          Tag(node.online ? '在线' : '离线', node.online ? 'ok' : 'danger'),
          Tag(node.roleName ?? '—', 'info'),
          node.consensus?.isLeader ? Tag('当前主节点', 'brand') : null,
          node.invalid ? Tag('本地账本校验失败', 'danger') : Tag('本地账本校验通过', 'plain'),
        ),
        FieldList([
          ['节点编号', el('code', null, node.nodeId)],
          ['所属机构', node.org ?? '—'],
          ['监听地址', `${node.address ?? '127.0.0.1'}:${node.port ?? '—'}`],
          ['账本高度', node.height ?? '—'],
          ['累计交易', node.txCount ?? '—'],
          ['待打包交易', `${node.mempool ?? 0} 笔`],
          ['世界状态根', Hash({ value: node.stateRoot, head: 12, tail: 8 })],
        ]),
        SubHead('该节点账本 · 最新区块'),
        blockList,
        SubHead('该节点拒绝过的交易'),
        rejectList,
      ),
      footer: [
        Button({ label: '查看该节点账本', size: 'sm', href: `#/explorer?nodeId=${encodeURIComponent(nodeId)}` }),
        Button({ label: '以此身份发起交易', size: 'sm', variant: 'primary', href: `#/console?node=${encodeURIComponent(nodeId)}` }),
      ],
    });

    try {
      const data = await api.blocks({ limit: 6, nodeId });
      const list = data.blocks ?? [];
      blockList.replaceChildren(
        ...(list.length
          ? list.map((block) =>
              miniRow(
                [
                  el('span', { class: 'mini-main' }, el('code', null, `#${block.height}`), el('span', { class: 'text-muted text-sm' }, `${block.txCount} 笔 · ${block.votes} 票`)),
                  el('span', { class: 'text-muted text-sm nowrap' }, fmtTime(block.timestamp)),
                ],
                () => {
                  location.hash = `#/explorer?height=${block.height}`;
                },
              ),
            )
          : [el('p', { class: 'mini-empty' }, '该节点暂无区块')]),
      );
    } catch (error) {
      blockList.replaceChildren(el('p', { class: 'mini-empty' }, `读取失败：${error.message}`));
    }
  }

  /* ------------------------------------------------------------------ 轮询 */

  const tick = async () => {
    try {
      network = await api.network();
      blocks = (await api.blocks({ limit: 16 })).blocks ?? [];

      setText(heightValue, network.chain.height);
      setText(heightHint, network.health.allSameHeight ? '全网节点高度一致' : '节点高度存在差异');
      setText(txValue, num(network.chain.txCount));
      setText(assetValue, network.chain.assetCount);
      setText(assetHint, `单证存证 ${network.chain.evidenceCount} 份`);
      setText(nodeValue, `${network.health.online}/${network.health.total}`);
      setText(stateValue, network.health.consistent ? '一致' : '分歧');
      stateValue.classList.toggle('is-danger', !network.health.consistent);
      setText(stateHint, `${network.health.stateRoots.length} 个状态根`);

      const leaderCell = consensusList.querySelector('[data-field="leader"]');
      setText(leaderCell, `${network.consensus.leaderName}（${network.consensus.leader}）`);
      setText(consensusList.querySelector('[data-field="round"]'), network.consensus.round);
      setText(
        consensusList.querySelector('[data-field="avg"]'),
        network.consensus.avgBlockMs ? durationText(network.consensus.avgBlockMs) : '—',
      );

      paintTable();
      paintRhythm();

      if (network.consensus.leader !== lastLeader) paintTopology();
      else patchTopology();
    } catch {
      /* 单次轮询失败不打断页面，下一轮自动重试 */
    }
  };

  const timer = window.setInterval(tick, TICK);
  return () => window.clearInterval(timer);
}
