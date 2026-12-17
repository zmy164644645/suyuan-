import { useEffect, useState } from 'react';
import { api } from '../api/client.js';
import { durationText, fmtTime, num, short, timeAgo } from '../lib/format.js';
import { Panel, Note, SubHead, Divider } from '../components/ui/Panel.jsx';
import { MetricStrip } from '../components/ui/Metric.jsx';
import { DataTable } from '../components/ui/DataTable.jsx';
import { FieldList, LoadingBlock } from '../components/ui/FieldList.jsx';
import { Tag } from '../components/ui/Tag.jsx';
import { Hash } from '../components/ui/Hash.jsx';
import { Button } from '../components/ui/Button.jsx';
import { openDrawer } from '../lib/drawer.js';
import { ErrorPanel } from '../components/layout/Chrome.jsx';
import { SANYEFANG } from '../peizhi/sanyefang.js';

const TICK = 3500;

/* ------------------------------------------------------------------ 首屏 */

/**
 * 首屏只讲一件事：三个业务方在同一条链上各做各的事，动作全部留痕。
 * 不放装饰图形，靠标题、正文和两枚按钮把话说清楚。
 */
function Hero({ network, onRefresh }) {
  const health = network?.health;
  const online = health ? `${health.online}/${health.total} 节点在线` : '正在连接网关';

  return (
    <section className="hero">
      <p className="hero-eyebrow">海南自由贸易港 · 跨境商品溯源与存证 · {online}</p>
      <h1 className="hero-title">
        一件商品从海外到口岸的每一步，
        <br />
        都写在这条联盟链上。
      </h1>
      <p className="hero-lede">
        海关、港口物流与保税仓储、跨境贸易企业三方各持一个链上账户，
        在同一条链上签发与核验：产地备案、离港发货、海运在途、保税入库、单证核验、查验放行。
        每一次业务动作都由私钥签名后写入区块，事后无法改写，任何一方都能独立复核。
      </p>
      <div className="hero-actions">
        <a className="btn btn-primary" href="#/trace">
          开始查一件商品
        </a>
        <a className="btn" href="#/evidence">
          核验一份单证文件
        </a>
        <button type="button" className="btn btn-ghost" onClick={onRefresh}>
          刷新运行数据
        </button>
      </div>
    </section>
  );
}

/** 三个业务方：每一方在链上做什么，各自的节点是否在线 */
function Parties({ nodes }) {
  const find = (nodeId) => nodes.find((node) => node.nodeId === nodeId) ?? null;

  return (
    <div className="parties">
      {SANYEFANG.map((party) => {
        const members = party.nodeIds.map(find).filter(Boolean);
        const alive = members.filter((node) => node.online).length;
        return (
          <article className="party" key={party.key}>
            <div className="party-top">
              <span className="party-index">{party.index}</span>
              <span className="party-live">
                <i className={`dot dot-${members.length && alive === members.length ? 'ok' : 'muted'}`} />
                {`${alive}/${members.length} 节点在线`}
              </span>
            </div>
            <h3>{party.name}</h3>
            <p className="party-summary">{party.summary}</p>
            <div className="party-duty">
              {party.duty.map((item) => (
                <span key={item}>{item}</span>
              ))}
            </div>
            <div className="party-nodes">
              {members.map((node) => (
                <div className="party-node" key={node.nodeId}>
                  <b>{node.name ?? node.nodeId}</b>
                  <span>{node.roleName ?? ''}</span>
                  <span className="party-node-state">{node.online ? `#${node.height}` : '离线'}</span>
                </div>
              ))}
            </div>
          </article>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------ 拓扑图 */

/**
 * 节点拓扑：横向 P2P 总线 + 竖挂节点。
 * 用总线而不是环形，是因为联盟链的节点关系本来就是"全互联广播"，
 * 画面也就能直接看出谁在线、谁是主节点、各节点高度是否一致。
 */
function TopologySvg({ network, onNode }) {
  const { nodes, consensus, chain } = network;
  const W = 760;
  const H = 316;
  const padX = 40;
  const gap = 14;
  const busY = 52;
  const nodeY = 96;
  const nodeH = 176;
  const count = nodes.length || 1;
  const nodeW = Math.floor((W - padX * 2 - gap * (count - 1)) / count);

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="topo-svg" role="img" aria-label="联盟链节点拓扑">
      {/* 总线 */}
      <rect x={padX} y={busY - 5} width={W - padX * 2} height={10} rx={5} fill="#f5f5f7" stroke="#e3e3e8" />
      <text x={padX} y={busY - 14} fontSize={10} fill="#a1a1a6">
        JSON-RPC 通道：交易签名下发 / 状态查询 / 区块读取 / 事件订阅
      </text>
      <text x={W - padX - 34} y={busY - 14} fontSize={10} fill="#a1a1a6" textAnchor="end">
        全网高度
      </text>
      <text
        x={W - padX}
        y={busY - 14}
        fontSize={10.5}
        fill="#1d1d1f"
        textAnchor="end"
        fontFamily="var(--mono)"
        fontWeight="600"
      >
        {chain.height}
      </text>

      {nodes.map((node, index) => {
        const x = padX + index * (nodeW + gap);
        const cx = x + nodeW / 2;
        const leader = node.nodeId === consensus.leader;
        const offline = !node.online;

        return (
          <g key={node.nodeId}>
            <line x1={cx} y1={busY + 5} x2={cx} y2={nodeY} stroke="#e3e3e8" strokeWidth={1} />
            <circle cx={cx} cy={busY} r={2.6} fill={offline ? '#c0281c' : '#1d1d1f'} />

            <g
              className={['topo-node', leader ? 'is-leader' : null, offline ? 'is-offline' : null].filter(Boolean).join(' ')}
              data-node={node.nodeId}
              tabIndex={0}
              role="button"
              onClick={() => onNode(node.nodeId)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  onNode(node.nodeId);
                }
              }}
            >
              <title>
                {`${node.name} · ${node.roleName ?? ''}${offline ? ' · 离线' : ` · 高度 ${node.height}`}`}
              </title>
              <rect
                x={x}
                y={nodeY}
                width={nodeW}
                height={nodeH}
                rx={12}
                fill="#ffffff"
                stroke={offline ? '#f0d4d1' : leader ? '#1d1d1f' : '#e3e3e8'}
                strokeWidth={leader ? 1.4 : 1}
              />

              {/* 标题 */}
              <circle cx={x + 15} cy={nodeY + 18} r={3.2} fill={offline ? '#c0281c' : node.color ?? '#1d1d1f'} />
              <text x={x + 26} y={nodeY + 22} fontSize={11.5} fill="#1d1d1f" fontWeight="600">
                {node.name}
              </text>
              {leader ? (
                <>
                  <rect x={x + nodeW - 42} y={nodeY + 10} width={34} height={16} rx={8} fill="#1d1d1f" />
                  <text x={x + nodeW - 25} y={nodeY + 21.5} fontSize={8.5} fill="#ffffff" textAnchor="middle">
                    主节点
                  </text>
                </>
              ) : null}
              <line x1={x + 1} y1={nodeY + 34} x2={x + nodeW - 1} y2={nodeY + 34} stroke="#f0f0f2" />

              {/* 角色 */}
              <text x={x + 15} y={nodeY + 54} fontSize={10} fill="#86868b">
                {node.roleName ?? ''}
              </text>

              {/* 高度 */}
              <text x={x + 15} y={nodeY + 78} fontSize={9.5} fill="#a1a1a6">
                高度
              </text>
              <text
                x={x + 15}
                y={nodeY + 102}
                fontSize={19}
                fill={offline ? '#c0281c' : '#1d1d1f'}
                fontFamily="var(--mono)"
                fontWeight="600"
                letterSpacing="-0.02em"
              >
                {offline ? '—' : String(node.height)}
              </text>

              {/* 状态根 */}
              <text x={x + 15} y={nodeY + 124} fontSize={9.5} fill="#a1a1a6">
                状态根
              </text>
              <text x={x + 15} y={nodeY + 140} fontSize={9} fill="#86868b" fontFamily="var(--mono)">
                {offline ? '不可读取' : short(node.stateRoot, 12, 4)}
              </text>

              {/* 校验 */}
              <text x={x + 15} y={nodeY + 160} fontSize={9.5} fill="#a1a1a6">
                校验
              </text>
              <text x={x + 36} y={nodeY + 160} fontSize={9.5} fill={offline || node.invalid ? '#c0281c' : '#1a7f45'}>
                {offline ? '未通过' : timeAgo(node.lastVerifiedAt)}
              </text>
            </g>
          </g>
        );
      })}

      {/* 图例 */}
      <circle cx={padX + 3} cy={H - 10} r={3} fill="#1d1d1f" />
      <text x={padX + 10} y={H - 7} fontSize={9.5} fill="#86868b">
        在线
      </text>
      <circle cx={padX + 44} cy={H - 10} r={3} fill="#c0281c" />
      <text x={padX + 51} y={H - 7} fontSize={9.5} fill="#86868b">
        离线
      </text>
      <text x={W - padX} y={H - 7} fontSize={9.5} fill="#a1a1a6" textAnchor="end">
        {`共 ${count} 个联盟节点 · 分属 ${SANYEFANG.length} 个业务方，各持一个链上账户`}
      </text>
    </svg>
  );
}

/* ---------------------------------------------------------------- 出块间隔 */

function Rhythm({ blocks, onBar }) {
  const asc = [...blocks].sort((a, b) => a.height - b.height).slice(-16);
  if (asc.length < 2) {
    return <p className="text-muted text-sm">区块不足两个，暂无法计算出块间隔</p>;
  }

  const points = asc.slice(1).map((block, index) => ({
    height: block.height,
    gap: Math.max(0, new Date(block.timestamp).getTime() - new Date(asc[index].timestamp).getTime()),
  }));

  const max = Math.max(...points.map((point) => point.gap), 1);
  const avg = points.reduce((sum, point) => sum + point.gap, 0) / points.length;
  const fmtGap = (ms) => (ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.round(ms)}ms`);

  return (
    <div className="rhythm">
      <div className="rhythm-frame">
        <div className="rhythm-y">
          <span>{fmtGap(max)}</span>
          <span>{fmtGap(max / 2)}</span>
          <span>0</span>
        </div>
        <div className="rhythm-plot">
          <div className="rhythm-bars">
            {points.map((point, index) => (
              <button
                type="button"
                key={point.height}
                className={['rhythm-bar', index === points.length - 1 ? 'is-last' : null].filter(Boolean).join(' ')}
                style={{ height: `${Math.max(6, Math.round((point.gap / max) * 100))}%` }}
                title={`区块 #${point.height} · 距上一块 ${fmtGap(point.gap)}`}
                aria-label={`区块 ${point.height}，出块间隔 ${fmtGap(point.gap)}`}
                onClick={() => onBar(point.height)}
              />
            ))}
          </div>
        </div>
      </div>
      <div className="rhythm-axis">
        <span>{`#${points[0].height}`}</span>
        <span className="text-muted">{`平均间隔 ${fmtGap(avg)} · 柱高 = 该块与上一块的出块间隔`}</span>
        <span>{`#${points[points.length - 1].height}`}</span>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ 抽屉 */

function MiniRow({ main, meta, onClick }) {
  return (
    <div
      className={['mini-row', onClick ? 'is-clickable' : null].filter(Boolean).join(' ')}
      tabIndex={onClick ? 0 : undefined}
      onClick={onClick}
      onKeyDown={
        onClick
          ? (event) => {
              if (event.key === 'Enter') onClick();
            }
          : undefined
      }
    >
      {main}
      {meta}
    </div>
  );
}

/** 节点账本区块列表：在抽屉里自己拉数据，避免打开前阻塞 */
function NodeBlockList({ nodeId }) {
  const [state, setState] = useState({ loading: true, list: [], error: null });

  useEffect(() => {
    let alive = true;
    api
      .blocks({ limit: 6, nodeId })
      .then((data) => {
        if (alive) setState({ loading: false, list: data.blocks ?? [], error: null });
      })
      .catch((error) => {
        if (alive) setState({ loading: false, list: [], error });
      });
    return () => {
      alive = false;
    };
  }, [nodeId]);

  if (state.loading) {
    return (
      <div className="mini-list">
        <p className="mini-loading">读取中…</p>
      </div>
    );
  }

  if (state.error) {
    return (
      <div className="mini-list">
        <p className="mini-empty">{`读取失败：${state.error.message}`}</p>
      </div>
    );
  }

  if (!state.list.length) {
    return (
      <div className="mini-list">
        <p className="mini-empty">该节点暂无区块</p>
      </div>
    );
  }

  return (
    <div className="mini-list">
      {state.list.map((block) => (
        <MiniRow
          key={block.height}
          main={
            <>
              <span className="mini-main">
                <code>{`#${block.height}`}</code>
                <span className="text-muted text-sm">{`${block.txCount} 笔交易`}</span>
              </span>
              <span className="text-muted text-sm nowrap">{fmtTime(block.timestamp)}</span>
            </>
          }
          onClick={() => {
            window.location.hash = `#/explorer?height=${block.height}`;
          }}
        />
      ))}
    </div>
  );
}

function NodeDrawerBody({ node }) {
  const rejects = node.rejected ?? [];
  return (
    <>
      <div className="chip-row">
        <Tag tone={node.online ? 'ok' : 'danger'}>{node.online ? '在线' : '离线'}</Tag>
        <Tag tone="info">{node.roleName ?? '—'}</Tag>
        {node.consensus?.isLeader ? <Tag tone="brand">当前主节点</Tag> : null}
        {node.invalid ? <Tag tone="danger">本地账本校验失败</Tag> : <Tag tone="plain">本地账本校验通过</Tag>}
      </div>
      <FieldList
        items={[
          ['节点编号', <code>{node.nodeId}</code>],
          ['所属机构', node.org ?? '—'],
          ['监听地址', `${node.address ?? '127.0.0.1'}:${node.port ?? '—'}`],
          ['账本高度', node.height ?? '—'],
          ['累计交易', node.txCount ?? '—'],
          ['待打包交易', `${node.mempool ?? 0} 笔`],
          ['世界状态根', <Hash value={node.stateRoot} head={12} tail={8} />],
        ]}
      />
      <SubHead text="该节点账本 · 最新区块" />
      <NodeBlockList nodeId={node.nodeId} />
      <SubHead text="该节点拒绝过的交易" />
      <div className="mini-list">
        {rejects.length ? (
          rejects.map((item, index) => (
            <MiniRow
              key={index}
              main={<span className="mini-main">{item.error ?? item.code ?? '交易被拒绝'}</span>}
              meta={<code className="text-muted">{item.code ?? ''}</code>}
            />
          ))
        ) : (
          <p className="mini-empty">该节点没有拒绝记录</p>
        )}
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ 视图 */

export default function Overview({ onRefresh }) {
  const [network, setNetwork] = useState(null);
  const [blocks, setBlocks] = useState([]);
  const [error, setError] = useState(null);

  useEffect(() => {
    let alive = true;

    const load = async () => {
      try {
        const [net, blockData] = await Promise.all([api.network(), api.blocks({ limit: 16 })]);
        if (!alive) return;
        setNetwork(net);
        setBlocks(blockData.blocks ?? []);
        setError(null);
      } catch (err) {
        if (alive && !network) setError(err);
      }
    };

    load();
    const timer = window.setInterval(load, TICK);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (error && !network) return <ErrorPanel error={error} onRetry={() => window.location.reload()} />;
  if (!network) return <LoadingBlock />;

  const { health, consensus, chain } = network;

  const openNode = (nodeId) => {
    const node = network.nodes.find((item) => item.nodeId === nodeId);
    if (!node) return;
    openDrawer({
      title: node.name ?? nodeId,
      subtitle: `${node.org ?? ''} · ${node.roleName ?? ''}`,
      width: 560,
      body: <NodeDrawerBody node={node} />,
      footer: [
        <Button key="ledger" label="查看该节点账本" size="sm" href={`#/explorer?nodeId=${encodeURIComponent(nodeId)}`} />,
        <Button
          key="tx"
          label="以此身份发起交易"
          size="sm"
          variant="primary"
          href={`#/console?node=${encodeURIComponent(nodeId)}`}
        />,
      ],
    });
  };

  const openMembers = () => {
    openDrawer({
      title: '联盟成员',
      subtitle: `${network.nodes.length} 个节点 · 点击任一成员查看其账本`,
      width: 480,
      plain: true,
      body: (
        <>
          <div className="mini-list">
            {network.nodes.map((node) => (
              <MiniRow
                key={node.nodeId}
                main={
                  <span className="mini-main">
                    <i className="color-chip" style={{ background: node.color ?? '#1b4f81' }} />
                    <span>{node.name}</span>
                    <span className="text-muted text-sm">{node.roleName ?? ''}</span>
                  </span>
                }
                meta={
                  <span className="text-muted text-sm nowrap">{node.online ? `高度 ${node.height}` : '离线'}</span>
                }
                onClick={() => openNode(node.nodeId)}
              />
            ))}
          </div>
          <Note>
            三个业务方共用同一条 EVM 账本，各自持私钥签名提交。业务规则写死在合约里，成员只能提交、无法绕过；存储一旦被改写，与事件日志一比对就露馅。
          </Note>
        </>
      ),
    });
  };

  const metrics = [
    {
      label: '区块高度',
      value: <span>{String(chain.height)}</span>,
      hint: health.allSameHeight ? '全网节点高度一致' : '节点高度存在差异',
      href: '#/explorer',
      title: '打开区块浏览器',
    },
    {
      label: '累计上链交易',
      value: <span>{num(chain.txCount)}</span>,
      hint: '均写入 EVM 区块',
      href: '#/explorer',
    },
    {
      label: '在链商品',
      value: <span>{String(chain.assetCount)}</span>,
      unit: '件',
      hint: `单证存证 ${chain.evidenceCount} 份`,
      href: '#/trace',
      title: '打开商品溯源',
    },
    {
      label: '联盟节点',
      value: <span>{`${health.online}/${health.total}`}</span>,
      hint: '三个业务方共读同一条链',
      onClick: openMembers,
      title: '查看联盟成员',
    },
    {
      label: '世界状态一致性',
      value: <span className={health.consistent ? undefined : 'is-danger'}>{health.consistent ? '一致' : '分歧'}</span>,
      hint: `${health.stateRoots.length} 个状态根`,
      tone: health.consistent ? 'ok' : 'danger',
      href: '#/tamper',
      title: '打开全网审计',
    },
  ];

  return (
    <div>
      <Hero network={network} onRefresh={onRefresh ?? (() => window.location.reload())} />

      <Parties nodes={network.nodes} />

      <div className="stat-caption">
        <span>关键运行指标　·　口径：三个业务方的联盟节点账本聚合，同源去重</span>
        <span className="stat-caption-right">{`数据截止 ${fmtTime(new Date().toISOString(), true)}`}</span>
      </div>

      <MetricStrip items={metrics} />

      <div className="grid-2">
        <Panel
          title="联盟链网络拓扑"
          subtitle={`${consensus.algorithm} · ${SANYEFANG.length} 个业务方 / ${consensus.memberCount} 个节点 · 点击节点查看账本`}
          className="panel-topo"
          body={
            <div className="topo-box">
              <TopologySvg network={network} onNode={openNode} />
            </div>
          }
        />
        <Panel
          title="出块节奏"
          subtitle={`近 ${Math.max(0, blocks.length - 1)} 个区块的出块间隔`}
          body={
            <div>
              <Rhythm
                blocks={blocks}
                onBar={(height) => {
                  window.location.hash = `#/explorer?height=${height}`;
                }}
              />
              <Divider />
              <FieldList
                items={[
                  ['账本类型', `Hardhat Network · chainId ${consensus.chainId ?? 31337}`],
                  ['出块验证者', consensus.leaderName ?? 'Hardhat 内置验证者'],
                  ['联盟成员', `${consensus.memberCount} 个链上账户`],
                  ['合约地址', <code>{consensus.contract ? `${consensus.contract.slice(0, 10)}…${consensus.contract.slice(-6)}` : '—'}</code>],
                  ['平均出块', consensus.avgBlockMs ? durationText(consensus.avgBlockMs) : '—'],
                  ['链标识', <code>{chain.chainId}</code>],
                ]}
              />
              <Divider />
              <Note>
                业务规则写在 Solidy 合约里：成员只能用自己的私钥提交交易，合约按角色、时序、单证逐条校验后才写入存储。区块由 Hardhat 网络打包，父哈希与状态根由 EVM 维护；审计还会把合约存储与事件日志逐字段对账，绕过业务函数改数据同样会被发现。
              </Note>
            </div>
          }
        />
      </div>

      <Panel
        title="最近区块"
        subtitle="按高度倒序，点击行进入区块浏览器"
        flush
        body={
          <DataTable
            columns={[
              { head: '高度', width: '72px', cell: (row) => <span className="text-mono">{`#${row.height}`}</span> },
              { head: '区块哈希', cell: (row) => <Hash value={row.hash} /> },
              { head: '交易数', width: '72px', align: 'right', cell: (row) => row.txCount },
              { head: '出块方', width: '110px', cell: (row) => (row.proposer === 'validator' ? 'Hardhat' : row.proposer) },
              {
                head: '同步',
                width: '84px',
                cell: (row) => (
                  <Tag tone={row.votes >= consensus.quorum ? 'ok' : 'warn'}>{`${row.votes}/${consensus.memberCount} 节点`}</Tag>
                ),
              },
              { head: '出块时间', width: '150px', cell: (row) => <span className="text-muted">{fmtTime(row.timestamp, true)}</span> },
            ]}
            rows={blocks}
            onRowClick={(row) => {
              window.location.hash = `#/explorer?height=${row.height}`;
            }}
            footer={<span>{`共 ${blocks.length} 个区块 · 点击任意一行查看区块详情`}</span>}
          />
        }
      />
    </div>
  );
}
