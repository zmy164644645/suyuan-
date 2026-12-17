import { el, mount as paint } from '../core/dom.js';
import { api } from '../api.js';
import { fmtTime, num } from '../core/format.js';
import { Panel, Note, Divider, SubHead } from '../components/Panel.js';
import { MetricStrip } from '../components/Metric.js';
import { DataTable } from '../components/DataTable.js';
import { FieldList } from '../components/FieldList.js';
import { Tag } from '../components/Tag.js';
import { Button } from '../components/Button.js';
import { toast } from '../components/Toast.js';

export const meta = {
  title: '数据仓库',
  desc: 'MySQL 索引层：把链上账本同步成可 SQL 查询的读模型',
};

/** 索引表说明：答辩时照着讲就行 */
const TABLES = [
  ['chain_blocks', '区块', '高度、哈希、父哈希、Merkle 根、状态根、出块人、票数'],
  ['chain_txs', '交易', '交易哈希、类型、提交方、签名、完整业务载荷（JSON）'],
  ['assets', '商品资产', '当前环节、原产国、进度等世界状态快照'],
  ['asset_stages', '环节轨迹', '六环节每一步的时间、组织、区块高度'],
  ['evidence_anchors', '单证存证', '哈希与商品的锚定关系、签发机构、所在区块'],
  ['asset_amendments', '更正留痕', '字段级 旧值 → 新值、原因、提交方'],
  ['sync_cursor', '同步游标', '索引到哪个高度、最近一次同步结果'],
];

const asNumber = (value) => (value === null || value === undefined ? '—' : num(value));

function unavailable(root, error) {
  paint(
    root,
    Panel({
      title: '数据库暂不可用',
      subtitle: '这一层是可选的，联盟链本身仍在正常工作',
      body: el(
        'div',
        { class: 'stack' },
        el('p', { class: 'text-sm' }, error.message ?? '无法连接 MySQL'),
        FieldList([
          ['排查顺序', '① MySQL 服务是否启动 ② config/database.json 的用户名密码 ③ 是否装了 mysql2（npm install）'],
          ['降级方式', '启动时加 --no-db 可完全跳过数据库；其余六个功能页不受影响'],
          ['重建命令', 'npm run db:init → npm run db:rebuild'],
        ]),
        el(
          'div',
          { class: 'row' },
          Button({ label: '重新检测', size: 'sm', variant: 'primary', onClick: () => mount(root) }),
          Button({ label: '查看配置说明', size: 'sm', variant: 'ghost', href: '#/overview' }),
        ),
      ),
    }),
  );
}

/** 六环节条形图：不引图表库，用宽度百分比画 */
function funnelBars(funnel) {
  const max = Math.max(1, ...funnel.map((item) => item.count));
  return el(
    'div',
    { class: 'stack' },
    ...funnel.map((item) =>
      el(
        'div',
        { style: { display: 'grid', gridTemplateColumns: '104px 1fr 52px', alignItems: 'center', gap: '10px', padding: '3px 0' } },
        el('span', { class: 'text-sm' }, item.name),
        el(
          'div',
          { style: { height: '9px', background: '#e4eaf1', border: '1px solid #d3dce6', borderRadius: '0', overflow: 'hidden' } },
          el('div', {
            style: {
              height: '100%',
              width: `${Math.max(2, Math.round((item.count / max) * 100))}%`,
              background: item.count ? '#35688f' : '#d6dde6',
              borderRadius: '0',
            },
          }),
        ),
        el('span', { class: 'text-sm text-muted', style: { textAlign: 'right' } }, `${item.count} 件`),
      ),
    ),
  );
}

function resultTable(rows) {
  if (!rows?.length) return el('p', { class: 'text-sm text-muted' }, '该查询没有返回数据（链上还没有对应记录）。');
  const keys = Object.keys(rows[0]).slice(0, 6);
  return DataTable({
    columns: keys.map((key) => ({
      head: key,
      cell: (row) => {
        const value = row[key];
        if (value === null || value === undefined) return el('span', { class: 'text-muted' }, '—');
        const text = String(value);
        return text.length > 42 ? el('span', { title: text }, `${text.slice(0, 42)}…`) : text;
      },
    })),
    rows,
    rowKey: (row, index) => index,
  });
}

export async function mount(root) {
  let status;
  try {
    status = await api.dbStatus();
  } catch (error) {
    unavailable(root, error);
    return;
  }

  const [overview, queries] = await Promise.all([api.dbOverview(), api.dbQueries()]);
  const cursor = status.cursor ?? {};
  const counts = status.counts ?? {};
  const summary = overview.summary ?? {};
  const connected = status.ready;

  let activeQuery = queries.queries?.[0]?.name ?? 'stage_funnel';
  const queryPanel = el('div', { class: 'stack' });

  const runQuery = async (name) => {
    activeQuery = name;
    paintQueryButtons();
    paint(queryPanel, el('p', { class: 'text-sm text-muted' }, '执行中…'));
    try {
      const result = await api.dbQuery(name, { limit: 50 });
      paint(
        queryPanel,
        el(
          'div',
          { class: 'stack' },
          el('p', { class: 'text-sm' }, result.description ?? ''),
          el(
            'pre',
            {
              class: 'text-sm',
              style: {
                background: '#f6f8fb',
                border: '1px solid #e3e9f0',
                borderRadius: '6px',
                padding: '10px 12px',
                overflowX: 'auto',
                whiteSpace: 'pre-wrap',
                margin: 0,
              },
            },
            result.sql,
          ),
          el('p', { class: 'text-sm text-muted' }, `${result.rows?.length ?? 0} 行 · ${result.costMs} ms`),
          resultTable(result.rows),
        ),
      );
    } catch (error) {
      paint(queryPanel, el('p', { class: 'text-sm' }, `查询失败：${error.message}`));
    }
  };

  const queryButtonBox = el('div');
  const paintQueryButtons = () => {
    paint(
      queryButtonBox,
      el(
        'div',
        { class: 'row', style: { flexWrap: 'wrap' } },
        ...(queries.queries ?? []).map((query) =>
          Button({
            label: query.title,
            size: 'sm',
            variant: query.name === activeQuery ? 'primary' : 'ghost',
            title: query.description,
            onClick: () => runQuery(query.name),
          }),
        ),
      ),
    );
  };
  paintQueryButtons();

  const syncNow = async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      const result = await api.dbSync();
      toast(result.ok ? `同步完成：高度 ${result.indexedHeight}/${result.chainHeight}，新增 ${result.newBlocks} 块` : `同步跳过：${result.reason ?? result.error}`, result.ok ? 'ok' : 'warn');
      await mount(root);
    } catch (error) {
      toast(`同步失败：${error.message}`, 'danger');
    } finally {
      button.disabled = false;
    }
  };

  const rebuild = async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      const result = await api.dbRebuild();
      toast(result.ok ? `全量重建完成：${result.indexedHeight} 块 / ${result.assets} 个商品` : `重建失败：${result.error ?? result.reason}`, result.ok ? 'ok' : 'danger');
      await mount(root);
    } catch (error) {
      toast(`重建失败：${error.message}`, 'danger');
    } finally {
      button.disabled = false;
    }
  };

  const metrics = MetricStrip([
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
  ]);

  const page = el(
    'div',
    { class: 'stack' },
    metrics,
    el(
      'div',
      { class: 'grid-2 is-even' },
      Panel({
        title: '连接与同步',
        subtitle: connected ? '索引层工作正常' : '未连接',
        actions: el(
          'div',
          { class: 'row' },
          Button({ label: '立即同步', size: 'sm', variant: 'primary', onClick: syncNow }),
          Button({ label: '全量重建', size: 'sm', variant: 'ghost', title: '清空索引表，从创世块重新同步', onClick: rebuild }),
        ),
        body: el(
          'div',
          null,
          FieldList([
            ['状态', connected ? Tag('就绪', 'ok') : Tag('未就绪', 'danger')],
            ['MySQL 版本', status.serverVersion ?? '—'],
            ['数据库', el('code', null, `${status.config?.host}:${status.config?.port}/${status.config?.database}`)],
            ['连接延迟', status.latencyMs === null || status.latencyMs === undefined ? '—' : `${status.latencyMs} ms`],
            ['索引源节点', `${status.source?.nodeId ?? '—'} ${status.source?.name ? `（${status.source.name}）` : ''}`],
            ['已索引 / 链高度', `${cursor.indexedHeight ?? 0} / ${cursor.chainHeight ?? 0}`],
            ['同步次数', asNumber(cursor.totalSyncs)],
            ['最近同步', cursor.lastSyncAt ? fmtTime(cursor.lastSyncAt, true) : '—'],
          ]),
          Divider(),
          Note('索引器只读链、不写链。MySQL 里的所有数据都能用「全量重建」从账本重新生成，删库不丢数据——这是读模型（CQRS）与账本的分工。'),
        ),
      }),
      Panel({
        title: '索引表结构',
        subtitle: `${TABLES.length} 张表 + 4 个视图`,
        body: DataTable({
          columns: [
            { head: '表名', width: '168px', cell: (row) => el('code', null, row[0]) },
            { head: '用途', width: '92px', cell: (row) => row[1] },
            { head: '主要字段', cell: (row) => el('span', { class: 'text-sm text-muted' }, row[2]) },
          ],
          rows: TABLES,
          rowKey: (row) => row[0],
          dense: true,
        }),
        flush: true,
      }),
    ),
    Panel({
      title: '六环节到达率',
      subtitle: '按 SQL 聚合 asset_stages，一眼看出卡在哪一步',
      body: funnelBars(overview.funnel ?? []),
    }),
    el(
      'div',
      { class: 'grid-2 is-even' },
      Panel({
        title: '联盟成员上链活跃度',
        subtitle: 'GROUP BY 组织 / 角色',
        body: DataTable({
          columns: [
            { head: '组织', cell: (row) => row.org },
            { head: '角色', width: '104px', cell: (row) => el('code', null, row.role) },
            { head: '交易数', width: '78px', align: 'right', cell: (row) => num(row.txCount) },
            { head: '最近上链', width: '150px', cell: (row) => el('span', { class: 'text-sm text-muted' }, row.lastTxAt ? fmtTime(row.lastTxAt, true) : '—') },
          ],
          rows: overview.orgs ?? [],
          rowKey: (row) => row.org,
          dense: true,
        }),
        flush: true,
      }),
      Panel({
        title: '原产国 / 单证类型',
        subtitle: '两张表的分布统计',
        body: el(
          'div',
          null,
          SubHead('原产国'),
          ...(overview.countries ?? []).map((item) =>
            el('div', { class: 'row', style: { justifyContent: 'space-between', padding: '3px 0' } },
              el('span', { class: 'text-sm' }, item.country),
              el('span', { class: 'text-sm text-muted' }, `${item.assets} 件`),
            ),
          ),
          Divider(),
          SubHead('单证类型'),
          ...(overview.docTypes ?? []).map((item) =>
            el('div', { class: 'row', style: { justifyContent: 'space-between', padding: '3px 0' } },
              el('span', { class: 'text-sm' }, item.docType),
              el('span', { class: 'text-sm text-muted' }, `${item.anchors} 份`),
            ),
          ),
        ),
      }),
    ),
    Panel({
      title: 'SQL 演示查询',
      subtitle: '白名单查询，可在答辩时现场执行',
      body: el('div', { class: 'stack' }, queryButtonBox, Divider(), queryPanel),
    }),
    Panel({
      title: '最近出块（来自 SQL）',
      subtitle: `平均每块 ${summary.avgTxPerBlock ?? 0} 笔交易`,
      body: DataTable({
        columns: [
          { head: '高度', width: '70px', cell: (row) => el('code', null, row.height) },
          { head: '出块节点', width: '90px', cell: (row) => row.proposer },
          { head: '交易', width: '56px', align: 'right', cell: (row) => row.txCount },
          { head: '共识票数', width: '76px', align: 'right', cell: (row) => row.votes },
          { head: '出块时间', cell: (row) => el('span', { class: 'text-sm text-muted' }, fmtTime(row.timestamp, true)) },
        ],
        rows: overview.recentBlocks ?? [],
        rowKey: (row) => row.height,
        onRowClick: (row) => {
          location.hash = `#/explorer?height=${row.height}`;
        },
        dense: true,
      }),
      flush: true,
      footer: el('span', null, '点任意一行跳到区块浏览器查看链上原始区块'),
    }),
  );

  paint(root, page);
  runQuery(activeQuery);
}
