import { useCallback, useEffect, useState } from 'react';
import { api } from '../api/client.js';
import { fmtTime, num } from '../lib/format.js';
import { Panel, Note, Divider, SubHead } from '../components/ui/Panel.jsx';
import { MetricStrip } from '../components/ui/Metric.jsx';
import { DataTable } from '../components/ui/DataTable.jsx';
import { FieldList, EmptyState, LoadingBlock } from '../components/ui/FieldList.jsx';
import { Tag } from '../components/ui/Tag.jsx';
import { Button } from '../components/ui/Button.jsx';
import { toast } from '../lib/toast.js';

/** 索引表说明：答辩时照着讲就行 */
const TABLES = [
  ['chain_blocks', '区块', '高度、哈希、父哈希、Merkle 根、状态根、出块方、同步节点数'],
  ['chain_txs', '交易', '交易哈希、类型、提交方、签名、完整业务载荷（JSON）'],
  ['assets', '商品资产', '当前环节、原产国、进度等世界状态快照'],
  ['asset_stages', '环节轨迹', '六环节每一步的时间、组织、区块高度'],
  ['evidence_anchors', '单证存证', '哈希与商品的锚定关系、签发机构、所在区块'],
  ['asset_amendments', '更正留痕', '字段级 旧值 → 新值、原因、提交方'],
  ['sync_cursor', '同步游标', '索引到哪个高度、最近一次同步结果'],
];

const asNumber = (value) => (value === null || value === undefined ? '—' : num(value));

/* ---------------------------------------------------------------- 小组件 */

function Unavailable({ error, onRetry }) {
  return (
    <Panel
      title="数据库暂不可用"
      subtitle="这一层是可选的，联盟链本身仍在正常工作"
      body={
        <div className="stack">
          <p className="text-sm">{error.message ?? '无法连接 MySQL'}</p>
          <FieldList
            items={[
              ['排查顺序', '① MySQL 服务是否启动 ② config/database.json 的用户名密码 ③ 是否装了 mysql2（npm install）'],
              ['降级方式', '启动时加 --no-db 可完全跳过数据库；其余六个功能页不受影响'],
              ['重建命令', 'npm run db:init → npm run db:rebuild'],
            ]}
          />
          <div className="row">
            <Button label="重新检测" size="sm" variant="primary" onClick={onRetry} />
            <Button label="查看配置说明" size="sm" variant="ghost" href="#/overview" />
          </div>
        </div>
      }
    />
  );
}

/** 六环节条形图：不引图表库，用宽度百分比画 */
function FunnelBars({ funnel }) {
  const max = Math.max(1, ...funnel.map((item) => item.count));

  return (
    <div className="stack">
      {funnel.map((item) => (
        <div
          key={item.name}
          style={{ display: 'grid', gridTemplateColumns: '104px 1fr 52px', alignItems: 'center', gap: '10px', padding: '3px 0' }}
        >
          <span className="text-sm">{item.name}</span>
          <div style={{ height: '9px', background: 'var(--surface-3)', borderRadius: '999px', overflow: 'hidden' }}>
            <div
              style={{
                height: '100%',
                width: `${Math.max(2, Math.round((item.count / max) * 100))}%`,
                background: item.count ? 'var(--text)' : 'transparent',
                borderRadius: '999px',
              }}
            />
          </div>
          <span className="text-sm text-muted" style={{ textAlign: 'right' }}>{`${item.count} 件`}</span>
        </div>
      ))}
    </div>
  );
}

function ResultTable({ rows }) {
  if (!rows?.length) {
    return <p className="text-sm text-muted">该查询没有返回数据（链上还没有对应记录）。</p>;
  }
  const keys = Object.keys(rows[0]).slice(0, 6);
  return (
    <DataTable
      columns={keys.map((key) => ({
        head: key,
        cell: (row) => {
          const value = row[key];
          if (value === null || value === undefined) return <span className="text-muted">—</span>;
          const text = String(value);
          return text.length > 42 ? <span title={text}>{`${text.slice(0, 42)}…`}</span> : text;
        },
      }))}
      rows={rows}
      rowKey={(row, index) => index}
    />
  );
}

/* ---------------------------------------------------------------- 主体 */

export default function Warehouse() {
  const [state, setState] = useState({ phase: 'loading', status: null, overview: null, queries: null, error: null });
  const [activeQuery, setActiveQuery] = useState('');
  const [queryResult, setQueryResult] = useState({ phase: 'idle', data: null, error: null });
  const [syncing, setSyncing] = useState('');

  const load = useCallback(async () => {
    setState((prev) => ({ ...prev, phase: 'loading', error: null }));
    try {
      const status = await api.dbStatus();
      const [overview, queries] = await Promise.all([api.dbOverview(), api.dbQueries()]);
      setState({ phase: 'ready', status, overview, queries, error: null });
      const first = queries.queries?.[0]?.name ?? 'stage_funnel';
      setActiveQuery(first);
      runQuery(first);
    } catch (error) {
      setState({ phase: 'unavailable', status: null, overview: null, queries: null, error });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const runQuery = async (name) => {
    setActiveQuery(name);
    setQueryResult({ phase: 'loading', data: null, error: null });
    try {
      const result = await api.dbQuery(name, { limit: 50 });
      setQueryResult({ phase: 'ready', data: result, error: null });
    } catch (error) {
      setQueryResult({ phase: 'error', data: null, error });
    }
  };

  const syncNow = async () => {
    setSyncing('sync');
    try {
      const result = await api.dbSync();
      toast(
        result.ok
          ? `同步完成：高度 ${result.indexedHeight}/${result.chainHeight}，新增 ${result.newBlocks} 块`
          : `同步跳过：${result.reason ?? result.error}`,
        result.ok ? 'ok' : 'warn',
      );
      await load();
    } catch (error) {
      toast(`同步失败：${error.message}`, 'danger');
    } finally {
      setSyncing('');
    }
  };

  const rebuild = async () => {
    setSyncing('rebuild');
    try {
      const result = await api.dbRebuild();
      toast(
        result.ok
          ? `全量重建完成：${result.indexedHeight} 块 / ${result.assets} 个商品`
          : `重建失败：${result.error ?? result.reason}`,
        result.ok ? 'ok' : 'danger',
      );
      await load();
    } catch (error) {
      toast(`重建失败：${error.message}`, 'danger');
    } finally {
      setSyncing('');
    }
  };

  if (state.phase === 'loading') return <LoadingBlock text="正在读取索引层状态…" />;
  if (state.phase === 'unavailable') return <Unavailable error={state.error} onRetry={load} />;

  const { status, overview, queries } = state;
  const cursor = status.cursor ?? {};
  const counts = status.counts ?? {};
  const summary = overview.summary ?? {};
  const connected = status.ready;

  return (
    <div className="stack">
      <MetricStrip
        items={[
          { label: '已索引区块', value: asNumber(counts.blocks), hint: `链高度 ${cursor.chainHeight ?? '—'}`, href: '#/explorer' },
          { label: '交易记录', value: asNumber(counts.txs), hint: '与链上逐笔对应' },
          { label: '商品资产', value: asNumber(counts.assets), unit: '件', hint: '世界状态快照', href: '#/trace' },
          { label: '环节 / 存证', value: `${asNumber(counts.stages)} / ${asNumber(counts.evidences)}`, hint: '轨迹与单证索引' },
          {
            label: '同步滞后',
            value: cursor.lag === 0 ? '实时' : `${cursor.lag ?? '—'} 块`,
            hint: `每 ${Math.round((status.config?.syncIntervalMs ?? 3000) / 1000)} 秒增量同步`,
            tone: cursor.lag === 0 ? 'ok' : 'warn',
          },
        ]}
      />

      <div className="grid-2 is-even">
        <Panel
          title="连接与同步"
          subtitle={connected ? '索引层工作正常' : '未连接'}
          actions={
            <div className="row">
              <Button
                label={syncing === 'sync' ? '同步中…' : '立即同步'}
                size="sm"
                variant="primary"
                disabled={Boolean(syncing)}
                onClick={syncNow}
              />
              <Button
                label={syncing === 'rebuild' ? '重建中…' : '全量重建'}
                size="sm"
                variant="ghost"
                title="清空索引表，从创世块重新同步"
                disabled={Boolean(syncing)}
                onClick={rebuild}
              />
            </div>
          }
          body={
            <div>
              <FieldList
                items={[
                  ['状态', connected ? <Tag tone="ok">就绪</Tag> : <Tag tone="danger">未就绪</Tag>],
                  ['MySQL 版本', status.serverVersion ?? '—'],
                  ['数据库', <code>{`${status.config?.host}:${status.config?.port}/${status.config?.database}`}</code>],
                  ['连接延迟', status.latencyMs === null || status.latencyMs === undefined ? '—' : `${status.latencyMs} ms`],
                  ['索引源节点', `${status.source?.nodeId ?? '—'} ${status.source?.name ? `（${status.source.name}）` : ''}`],
                  ['已索引 / 链高度', `${cursor.indexedHeight ?? 0} / ${cursor.chainHeight ?? 0}`],
                  ['同步次数', asNumber(cursor.totalSyncs)],
                  ['最近同步', cursor.lastSyncAt ? fmtTime(cursor.lastSyncAt, true) : '—'],
                ]}
              />
              <Divider />
              <Note>
                索引器只读链、不写链。MySQL 里的所有数据都能用「全量重建」从账本重新生成，删库不丢数据——这是读模型（CQRS）与账本的分工。
              </Note>
            </div>
          }
        />

        <Panel
          title="索引表结构"
          subtitle={`${TABLES.length} 张表 + 4 个视图`}
          flush
          body={
            <DataTable
              columns={[
                { head: '表名', width: '168px', cell: (row) => <code>{row[0]}</code> },
                { head: '用途', width: '92px', cell: (row) => row[1] },
                { head: '主要字段', cell: (row) => <span className="text-sm text-muted">{row[2]}</span> },
              ]}
              rows={TABLES}
              rowKey={(row) => row[0]}
              dense
            />
          }
        />
      </div>

      <Panel
        title="六环节到达率"
        subtitle="按 SQL 聚合 asset_stages，一眼看出卡在哪一步"
        body={<FunnelBars funnel={overview.funnel ?? []} />}
      />

      <div className="grid-2 is-even">
        <Panel
          title="联盟成员上链活跃度"
          subtitle="GROUP BY 组织 / 角色"
          flush
          body={
            <DataTable
              columns={[
                { head: '组织', cell: (row) => row.org },
                { head: '角色', width: '104px', cell: (row) => <code>{row.role}</code> },
                { head: '交易数', width: '78px', align: 'right', cell: (row) => num(row.txCount) },
                {
                  head: '最近上链',
                  width: '150px',
                  cell: (row) => <span className="text-sm text-muted">{row.lastTxAt ? fmtTime(row.lastTxAt, true) : '—'}</span>,
                },
              ]}
              rows={overview.orgs ?? []}
              rowKey={(row) => row.org}
              dense
            />
          }
        />

        <Panel
          title="原产国 / 单证类型"
          subtitle="两张表的分布统计"
          body={
            <div>
              <SubHead text="原产国" />
              {(overview.countries ?? []).map((item) => (
                <div
                  className="row"
                  style={{ justifyContent: 'space-between', padding: '3px 0' }}
                  key={item.country}
                >
                  <span className="text-sm">{item.country}</span>
                  <span className="text-sm text-muted">{`${item.assets} 件`}</span>
                </div>
              ))}
              <Divider />
              <SubHead text="单证类型" />
              {(overview.docTypes ?? []).map((item) => (
                <div className="row" style={{ justifyContent: 'space-between', padding: '3px 0' }} key={item.docType}>
                  <span className="text-sm">{item.docType}</span>
                  <span className="text-sm text-muted">{`${item.anchors} 份`}</span>
                </div>
              ))}
            </div>
          }
        />
      </div>

      <Panel
        title="SQL 演示查询"
        subtitle="白名单查询，可在答辩时现场执行"
        body={
          <div className="stack">
            <div className="row" style={{ flexWrap: 'wrap' }}>
              {(queries.queries ?? []).map((query) => (
                <Button
                  key={query.name}
                  label={query.title}
                  size="sm"
                  variant={query.name === activeQuery ? 'primary' : 'ghost'}
                  title={query.description}
                  onClick={() => runQuery(query.name)}
                />
              ))}
            </div>
            <Divider />
            <div className="stack">
              {queryResult.phase === 'loading' ? <p className="text-sm text-muted">执行中…</p> : null}
              {queryResult.phase === 'error' ? (
                <p className="text-sm">{`查询失败：${queryResult.error.message}`}</p>
              ) : null}
              {queryResult.phase === 'ready' ? (
                <div className="stack">
                  <p className="text-sm">{queryResult.data.description ?? ''}</p>
                  <pre
                    className="text-sm"
                    style={{
                      background: 'var(--surface-2)',
                      borderRadius: '12px',
                      padding: '10px 12px',
                      overflowX: 'auto',
                      whiteSpace: 'pre-wrap',
                      margin: 0,
                    }}
                  >
                    {queryResult.data.sql}
                  </pre>
                  <p className="text-sm text-muted">
                    {`${queryResult.data.rows?.length ?? 0} 行 · ${queryResult.data.costMs} ms`}
                  </p>
                  <ResultTable rows={queryResult.data.rows} />
                </div>
              ) : null}
              {queryResult.phase === 'idle' ? <EmptyState text="选择上方任一查询" /> : null}
            </div>
          </div>
        }
      />

      <Panel
        title="最近出块（来自 SQL）"
        subtitle={`平均每块 ${summary.avgTxPerBlock ?? 0} 笔交易`}
        flush
        footer={<span>点任意一行跳到区块浏览器查看链上原始区块</span>}
        body={
          <DataTable
            columns={[
              { head: '高度', width: '70px', cell: (row) => <code>{row.height}</code> },
              { head: '出块节点', width: '90px', cell: (row) => row.proposer },
              { head: '交易', width: '56px', align: 'right', cell: (row) => row.txCount },
              { head: '同步节点', width: '84px', align: 'right', cell: (row) => row.votes },
              { head: '出块时间', cell: (row) => <span className="text-sm text-muted">{fmtTime(row.timestamp, true)}</span> },
            ]}
            rows={overview.recentBlocks ?? []}
            rowKey={(row) => row.height}
            onRowClick={(row) => {
              window.location.hash = `#/explorer?height=${row.height}`;
            }}
            dense
          />
        }
      />
    </div>
  );
}
