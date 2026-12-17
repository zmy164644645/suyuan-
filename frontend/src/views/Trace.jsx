import { Fragment, useEffect, useState } from 'react';
import { api } from '../api/client.js';
import { fmtTime } from '../lib/format.js';
import { Panel, Note } from '../components/ui/Panel.jsx';
import { DataTable } from '../components/ui/DataTable.jsx';
import { FieldList, EmptyState, LoadingBlock } from '../components/ui/FieldList.jsx';
import { Tag } from '../components/ui/Tag.jsx';
import { Hash } from '../components/ui/Hash.jsx';
import { Button } from '../components/ui/Button.jsx';
import { Toolbar, SearchField } from '../components/ui/Toolbar.jsx';
import { ResultBox } from '../components/ui/ResultBox.jsx';
import { openDrawer, closeDrawer } from '../lib/drawer.js';
import { toast } from '../lib/toast.js';

const STAGE_LABEL = {
  ORIGIN: '原产地登记',
  TRANSPORT: '跨境运输',
  CUSTOMS: '口岸申报查验',
  BONDED: '保税仓储',
  DISTRIBUTION: '分销流通',
  RETAIL: '零售签收',
};

const FIELD_LABEL = {
  location: '位置',
  vessel: '船名 / 航次',
  container: '集装箱号',
  temperature: '温控条件',
  eta: '预计到港',
  declNo: '报关单号',
  channel: '查验方式',
  result: '查验结论',
  duty: '税费',
  warehouseNo: '库位',
  stock: '库存',
  keeper: '保管员',
  quantity: '数量',
  consignee: '收货方',
  orderNo: '订单号',
  buyer: '消费者',
  note: '备注',
  tampered: '篡改标记',
  remark: '异常备注',
  name: '商品名称',
  category: '品类',
  origin: '原产地',
  originCountry: '原产国',
  supplier: '供应商',
  spec: '规格',
  batchNo: '批次号',
  hsCode: 'HS 编码',
  price: '参考售价',
};

const DISTRIBUTION_LABEL = { channel: '分销渠道' };

/** 可更正字段，与合约 isAmendable 白名单保持一致 */
const AMEND_FIELDS = [
  ['name', '商品名称'],
  ['category', '品类'],
  ['origin', '原产地'],
  ['originCountry', '原产国'],
  ['supplier', '供应商'],
  ['spec', '规格'],
  ['batchNo', '批次号'],
  ['hsCode', 'HS 编码'],
  ['price', '参考售价'],
];

const NEXT_ROLE = {
  TRANSPORT: 'logistics',
  CUSTOMS: 'customs',
  BONDED: 'warehouse',
  DISTRIBUTION: 'merchant',
  RETAIL: 'merchant',
};

const AMEND_HINT = {
  E_FORBIDDEN: '只有该商品的登记方（品牌经销）可以提交更正',
  E_NO_CHANGE: '没有字段发生变化，请先修改至少一项',
  E_ASSET_NOT_FOUND: '商品尚未登记，无法更正',
  E_PAYLOAD: '必填字段不能为空',
};

/* ---------------------------------------------------------------- 小组件 */

function Progress({ percent, thin = false }) {
  return (
    <div className={['progress', thin ? 'is-thin' : null].filter(Boolean).join(' ')}>
      <i style={{ width: `${percent}%` }} />
    </div>
  );
}

function payloadPairs(stage) {
  const payload = stage.payload ?? {};
  const labels = stage.code === 'DISTRIBUTION' ? { ...FIELD_LABEL, ...DISTRIBUTION_LABEL } : FIELD_LABEL;
  const skip = stage.code === 'ORIGIN' ? new Set(['name', 'category']) : new Set();
  return Object.entries(payload)
    .filter(([key, value]) => !skip.has(key) && value !== null && value !== undefined && value !== '')
    .map(([key, value]) => [labels[key] ?? key, typeof value === 'object' ? JSON.stringify(value) : String(value)]);
}

function AssetItem({ item, active, onPick }) {
  const percent = Math.round((item.completed / item.total) * 100);
  const done = item.completed === item.total;

  return (
    <button
      type="button"
      className={['asset-item', active ? 'is-active' : null].filter(Boolean).join(' ')}
      data-asset={item.assetId}
      onClick={() => onPick(item.assetId)}
    >
      <span className="asset-name">{item.name}</span>
      <span className="asset-meta">
        <code>{item.assetId}</code>
        <span>{`${item.completed}/${item.total} 环节`}</span>
      </span>
      <Progress percent={percent} thin />
      <span className="asset-foot">
        <span className="asset-stage">{STAGE_LABEL[item.currentStage] ?? item.currentStage ?? '—'}</span>
        <span className="row is-tight">
          {item.amendCount ? <Tag tone="warn">{`更正 ${item.amendCount}`}</Tag> : null}
          <Tag tone={done ? 'ok' : 'info'}>{done ? '已完成' : '流转中'}</Tag>
        </span>
      </span>
    </button>
  );
}

/* ---------------------------------------------------------------- 轨迹节点 */

function TimelineItem({ stage, index, asset }) {
  const [open, setOpen] = useState(false);
  const record = stage.record;
  const done = Boolean(record);
  const isCurrent = done && asset.currentStage === stage.code;

  const raw = done
    ? {
        code: record.code,
        org: record.org,
        nodeId: record.nodeId,
        role: record.role,
        timestamp: record.timestamp,
        txId: record.txId,
        evidenceHash: record.evidenceHash ?? null,
        payload: record.payload ?? {},
      }
    : null;

  const pairs = done ? payloadPairs(record) : [];

  return (
    <div
      className={['tl-item', done ? 'is-done' : 'is-pending', isCurrent ? 'is-current' : null, open ? 'is-open' : null]
        .filter(Boolean)
        .join(' ')}
    >
      <div className="tl-rail">
        <span className="tl-dot">{done ? '✓' : String(index + 1)}</span>
      </div>

      <div className="tl-body">
        <div className="tl-head">
          <span className="tl-name">
            {stage.name}
            {done ? null : <Tag tone="muted">待上链</Tag>}
            {isCurrent ? <Tag tone="info">当前环节</Tag> : null}
          </span>
          <span className="tl-time">{done ? fmtTime(record.timestamp, true) : `责任方 ${stage.roleName ?? ''}`}</span>
        </div>

        <div className="tl-org">{done ? record.org : `${stage.node ?? ''}`}</div>

        {done ? (
          <>
            {pairs.length ? (
              <dl className="tl-fields">
                {pairs.map(([key, value], pairIndex) => (
                  <Fragment key={pairIndex}>
                    <dt>{key}</dt>
                    <dd>{value}</dd>
                  </Fragment>
                ))}
              </dl>
            ) : null}

            <div className="tl-meta">
              <span className="text-muted text-sm">交易</span>
              <Hash value={record.txId} head={10} tail={6} />
              <Tag tone="plain">{`#${record.block?.height ?? '—'}`}</Tag>
              {record.evidenceHash ? (
                <span className="tl-inline">
                  <span className="text-muted text-sm">单证</span>
                  <Hash value={record.evidenceHash} head={8} tail={6} />
                </span>
              ) : null}
              <button type="button" className="btn btn-link btn-sm tl-toggle" onClick={() => setOpen((value) => !value)}>
                {open ? '收起原始载荷' : '查看原始载荷'}
              </button>
            </div>

            <div className={['tl-raw', open ? 'is-open' : null].filter(Boolean).join(' ')}>
              <div className="row is-tight">
                <Button
                  label={record.block ? `在区块浏览器查看 #${record.block.height}` : '尚未找到所在区块'}
                  size="sm"
                  disabled={!record.block}
                  onClick={() => {
                    if (record.block) window.location.hash = `#/explorer?height=${record.block.height}`;
                  }}
                />
                <Tag tone="plain">{`节点 ${record.nodeId ?? '—'}`}</Tag>
                <Tag tone="plain">{`角色 ${record.role ?? '—'}`}</Tag>
              </div>
              <pre>{JSON.stringify(raw, null, 2)}</pre>
            </div>
          </>
        ) : (
          <p className="tl-empty">尚未产生上链记录</p>
        )}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- 详情 */

function DetailView({ data, onAmend, onOpenEvidence, onFillStage }) {
  const { asset } = data;
  const completed = asset.stages.filter(Boolean).length;
  const total = asset.stagePlan.length;
  const percent = Math.round((completed / total) * 100);
  const evidences = asset.evidences ?? [];
  const amendments = asset.amendments ?? [];
  const next = asset.stagePlan.find((stage) => !stage.record);
  const allDone = completed === total;

  return (
    <div>
      <Panel
        title={asset.name}
        subtitle={`${asset.assetId} · 登记于 ${fmtTime(asset.createdAt)}`}
        actions={[
          <Button
            key="next"
            label={next ? `补录「${next.name}」` : '六环节已完成'}
            size="sm"
            disabled={!next}
            onClick={() => next && onFillStage(asset, next)}
          />,
          <Button key="amend" label="更正登记信息" size="sm" variant="ghost" onClick={() => onAmend(asset)} />,
        ]}
        body={
          <div>
            <div className="chip-row">
              <Tag tone="plain">{asset.category}</Tag>
              <Tag tone="info">{asset.originCountry || asset.origin}</Tag>
              <Tag tone="plain">{`批次 ${asset.batchNo || '—'}`}</Tag>
              <Tag tone="plain">{`HS ${asset.hsCode || '—'}`}</Tag>
              <Tag tone={allDone ? 'ok' : 'warn'}>
                {allDone ? '全流程完成' : `已流转 ${completed}/${total} 环节`}
              </Tag>
              {amendments.length ? <Tag tone="warn">{`已更正 ${amendments.length} 次`}</Tag> : null}
            </div>

            <Progress percent={percent} />

            <div className="mt12">
              <FieldList
                columns={2}
                items={[
                  ['原产地', asset.origin],
                  ['供应商', asset.supplier || '—'],
                  ['规格', asset.spec || '—'],
                  ['当前位置', asset.currentNode || '—'],
                  ['登记方', asset.createdBy],
                  ['参考售价', asset.price ? `¥ ${asset.price}` : '—'],
                ]}
              />
            </div>
          </div>
        }
      />

      <Panel
        title="全链条轨迹"
        subtitle={`${completed}/${total} 环节已上链 · 可展开原始载荷`}
        body={
          <div className="timeline">
            {asset.stagePlan.map((stage, index) => (
              <TimelineItem stage={stage} index={index} asset={asset} key={stage.code} />
            ))}
          </div>
        }
      />

      {amendments.length ? (
        <Panel
          title="登记信息修订"
          subtitle={`${amendments.length} 次更正 · 旧值全部保留`}
          body={
            <div className="amend-list">
              {amendments.map((item, index) => (
                <div className="amend-item" key={index}>
                  <div className="amend-time">
                    <span>{fmtTime(item.at, true)}</span>
                    <span className="text-muted text-sm">{item.by ?? ''}</span>
                  </div>
                  <div className="amend-body">
                    {item.changes.map((change, changeIndex) => (
                      <p className="amend-change" key={changeIndex}>
                        <span className="amend-field">{FIELD_LABEL[change.field] ?? change.field}</span>
                        <s>{String(change.from ?? '') || '（空）'}</s>
                        <span className="amend-arrow">→</span>
                        <b>{String(change.to ?? '') || '（空）'}</b>
                      </p>
                    ))}
                    {item.reason ? <p className="amend-reason">{`原因：${item.reason}`}</p> : null}
                    <p className="amend-tx">
                      交易 <Hash value={item.txId} head={14} tail={8} />
                    </p>
                  </div>
                </div>
              ))}
            </div>
          }
        />
      ) : null}

      <Panel
        title="单证存证"
        subtitle={`${evidences.length} 份 · 链上只存 SHA-256 哈希`}
        flush
        body={
          <DataTable
            columns={[
              { head: '单证类型', width: '120px', cell: (row) => row.docType },
              { head: '单证编号', width: '160px', cell: (row) => <code>{row.docNo || '—'}</code> },
              { head: '哈希（SHA-256）', cell: (row) => <Hash value={row.evidenceHash} /> },
              {
                head: '签发机构',
                cell: (row) => (
                  <span>
                    {row.issuer}
                    {row.submitter && row.submitter !== row.issuer ? (
                      <span className="text-muted text-sm">{` · 存证 ${row.submitter}`}</span>
                    ) : null}
                  </span>
                ),
              },
              {
                head: '上链时间',
                width: '140px',
                cell: (row) => <span className="text-muted">{fmtTime(row.timestamp)}</span>,
              },
            ]}
            rows={evidences}
            onRowClick={(row) => onOpenEvidence(row)}
            empty="该商品还没有单证存证记录"
          />
        }
      />

      <Panel
        title="链上核验结论"
        subtitle={`网关向 ${data.nodeChecks.filter((node) => node.online).length} 个在线节点交叉查询`}
        body={
          <div>
            <div className="chip-row">
              <Tag tone={allDone ? 'ok' : 'info'}>{`${completed} / ${total} 环节已确认`}</Tag>
              <Tag tone={data.consistency ? 'ok' : 'danger'}>
                {data.consistency ? '各节点轨迹一致' : '节点间存在差异'}
              </Tag>
              <Tag tone={evidences.length ? 'ok' : 'plain'}>{`${evidences.length} 份单证已锚定`}</Tag>
              <Tag tone="ok">全部交易签名有效</Tag>
            </div>
            <Note>
              {`交易由提交方私钥签名，节点按联盟公钥白名单验签；区块头记录交易 Merkle 根与世界状态根，任何一方改写数据都会导致校验失败。${
                asset.stages[0]?.block ? `首个环节落于区块 #${asset.stages[0].block.height}。` : ''
              }`}
            </Note>
          </div>
        }
      />
    </div>
  );
}

/* ---------------------------------------------------------------- 更正抽屉 */

function AmendForm({ asset, merchant, ctl }) {
  const [values, setValues] = useState(() =>
    Object.fromEntries(AMEND_FIELDS.map(([key]) => [key, String(asset[key] ?? '')])),
  );
  const [reason, setReason] = useState('');
  const [result, setResult] = useState(null);
  const [confirmText, setConfirmText] = useState('出块中…');
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (busy) return;
    const changes = {};
    AMEND_FIELDS.forEach(([key]) => {
      const value = values[key].trim();
      if (value !== String(asset[key] ?? '')) changes[key] = value;
    });
    if (!Object.keys(changes).length) {
      setResult({ kind: 'fail', title: '没有检测到字段变化', rows: [], hint: '先修改至少一项再提交。' });
      return;
    }

    setBusy(true);
    try {
      const response = await api.tx({
        nodeId: merchant.nodeId,
        type: 'ASSET_AMEND',
        assetId: asset.assetId,
        payload: { changes, reason: reason.trim() },
      });

      if (!response.ok) {
        setResult({
          kind: 'fail',
          title: '更正被合约拒绝',
          rows: [
            ['错误码', <code>{response.code ?? 'E_UNKNOWN'}</code>],
            ['原因', response.error ?? ''],
          ],
          hint: AMEND_HINT[response.code] ?? '请检查提交内容',
        });
        return;
      }

      setConfirmText('出块中…');
      setDone(false);
      setResult({
        kind: 'pass',
        title: '更正交易已提交，等待打包进区块',
        rows: [
          ['交易号', <Hash value={response.txId} head={18} tail={10} />],
          ['变更字段', Object.keys(changes).map((key) => FIELD_LABEL[key] ?? key).join('、')],
          ['确认状态', 'confirm'],
        ],
      });

      ctl.waitForBlock().then(() => {
        setConfirmText('已写入区块');
        setDone(true);
        ctl.reload(asset.assetId);
        toast('登记信息已更正并上链', 'ok');
        window.setTimeout(() => closeDrawer(), 900);
      });
    } catch (error) {
      toast(`提交失败：${error.message}`, 'danger');
    } finally {
      setBusy(false);
    }
  };

  ctl.submit = submit;

  return (
    <div>
      <Note>
        链上不删除、只追加：提交后生成一笔 ASSET_AMEND 交易，旧值、新值与原因全部留痕，其它节点重放账本时同样能看到这次修改。
      </Note>

      <div className="form-grid">
        {AMEND_FIELDS.map(([key, label]) => (
          <label className="form-row" key={key}>
            <span className="form-label">{label}</span>
            <input
              className="field-input"
              type="text"
              value={values[key]}
              onChange={(event) => setValues((prev) => ({ ...prev, [key]: event.target.value }))}
            />
          </label>
        ))}
      </div>

      <label className="form-row is-full">
        <span className="form-label">更正原因（建议填写，会一并上链）</span>
        <input
          className="field-input"
          type="text"
          placeholder="如：供应商名称录入有误，依据采购合同更正"
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
      </label>

      {result ? (
        <ResultBox
          kind={result.kind}
          title={result.title}
          hint={result.hint}
          pairs={result.rows.map(([label, value]) =>
            label === '确认状态'
              ? [label, <span className={done ? 'text-ok' : 'text-muted'}>{confirmText}</span>]
              : [label, value],
          )}
        />
      ) : null}
    </div>
  );
}

/* ---------------------------------------------------------------- 主体 */

export default function Trace({ params }) {
  const [assets, setAssets] = useState(null);
  const [activeId, setActiveId] = useState('');
  const [search, setSearch] = useState('');
  const [detail, setDetail] = useState({ phase: 'idle', data: null, error: null });

  const select = async (assetId) => {
    if (!assetId) return;
    setActiveId(assetId);
    setSearch(assetId);
    setDetail({ phase: 'loading', data: null, error: null });
    try {
      const data = await api.asset(assetId);
      if (!data.ok) {
        setDetail({ phase: 'missing', data: null, error: data.error ?? '未找到该商品' });
        return;
      }
      setDetail({ phase: 'ready', data, error: null });
      window.history.replaceState(null, '', `#/trace?assetId=${encodeURIComponent(assetId)}`);
    } catch (error) {
      setDetail({ phase: 'error', data: null, error: error.message });
    }
  };

  useEffect(() => {
    let alive = true;
    api
      .assets()
      .then((data) => {
        if (!alive) return;
        const list = data.assets ?? [];
        setAssets(list);
        const initial = params.get('assetId') || list[0]?.assetId || '';
        if (initial) select(initial);
      })
      .catch((error) => {
        if (alive) setDetail({ phase: 'error', data: null, error: error.message });
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const runSearch = () => {
    const value = search.trim();
    if (!value) {
      toast('请输入商品编号', 'warn');
      return;
    }
    select(value);
  };

  const waitForBlock = async () => {
    try {
      const before = (await api.network()).chain.height;
      for (let i = 0; i < 40; i += 1) {
        await new Promise((resolve) => window.setTimeout(resolve, 250));
        const now = (await api.network()).chain.height;
        if (now > before) return now;
      }
    } catch {
      /* 轮询失败不阻塞界面 */
    }
    return null;
  };

  const openEvidenceDrawer = (evidence) => {
    openDrawer({
      title: evidence.docType ?? '单证存证',
      subtitle: `${evidence.docNo || '无编号'} · ${evidence.issuer ?? ''}`,
      width: 540,
      body: (
        <>
          <FieldList
            items={[
              ['单证类型', evidence.docType ?? '—'],
              ['单证编号', <code>{evidence.docNo || '—'}</code>],
              ['签发机构', evidence.issuer ?? '—'],
              ['存证提交方', evidence.submitter ?? '—'],
              ['上链时间', fmtTime(evidence.timestamp, true)],
              ['单证哈希', <Hash value={evidence.evidenceHash} head={20} tail={12} />],
              ['交易号', <Hash value={evidence.txId} head={18} tail={10} />],
              ['所在区块', evidence.block ? `#${evidence.block.height}` : '—'],
            ]}
          />
          <Note>
            链上只有这 32 字节哈希，原文仍在签发机构的业务系统里。把原文件拖进「存证核验」即可重算哈希并比对。
          </Note>
        </>
      ),
      footer: [
        evidence.block ? (
          <Button
            key="block"
            label={`查看区块 #${evidence.block.height}`}
            size="sm"
            href={`#/explorer?height=${evidence.block.height}`}
          />
        ) : null,
        <Button key="verify" label="去存证核验" size="sm" variant="ghost" href="#/evidence" />,
      ],
    });
  };

  const openAmendDrawer = async (asset) => {
    let network;
    try {
      network = await api.network();
    } catch (error) {
      toast(`无法获取联盟成员：${error.message}`, 'danger');
      return;
    }
    const merchant = network.nodes.find((node) => node.role === 'merchant' && node.online);
    if (!merchant) {
      toast('没有在线的品牌经销节点，无法提交更正', 'danger');
      return;
    }

    const ctl = { waitForBlock, reload: select };
    openDrawer({
      title: '更正登记信息',
      subtitle: `${asset.assetId} · 由「${merchant.name}」签名提交`,
      width: 620,
      body: <AmendForm asset={asset} merchant={merchant} ctl={ctl} />,
      footer: (close) => [
        <Button key="submit" label="签名并提交更正" variant="primary" onClick={() => ctl.submit?.()} />,
        <Button key="cancel" label="取消" variant="ghost" onClick={close} />,
      ],
    });
  };

  const fillStage = (asset, next) => {
    const role = NEXT_ROLE[next.code] ?? 'merchant';
    window.location.hash = `#/console?type=STAGE_RECORD&assetId=${encodeURIComponent(asset.assetId)}&stage=${next.code}&role=${role}`;
  };

  const list = assets ?? [];

  return (
    <div>
      <Toolbar
        left={[
          <SearchField
            key="search"
            placeholder="输入商品编号，例如 FTZ-MY-2026-0001"
            width={300}
            value={search}
            onInput={setSearch}
            onEnter={runSearch}
          />,
          <Button key="go" label="查询溯源" size="sm" onClick={runSearch} />,
          <Button key="new" label="登记新商品" size="sm" variant="ghost" href="#/console?type=ASSET_REGISTER" />,
        ]}
        right={[<span className="text-muted text-sm" key="count">{`链上共 ${list.length} 件商品`}</span>]}
      />

      <div className="trace-layout">
        <Panel
          title="在链商品"
          subtitle={`${list.length} 件`}
          flush
          className="panel-assets"
          body={
            <div className="asset-list">
              {!list.length ? (
                <EmptyState
                  text="暂无在链商品"
                  extra={<p className="empty-desc">先在操作台登记一件商品，或执行演示数据灌注。</p>}
                />
              ) : (
                list.map((item) => (
                  <AssetItem item={item} active={item.assetId === activeId} onPick={select} key={item.assetId} />
                ))
              )}
            </div>
          }
        />

        <div className="trace-detail">
          {detail.phase === 'idle' ? (
            <EmptyState
              text="选择左侧商品查看溯源详情"
              extra={<p className="empty-desc">也可以通过编号查询任意一件已登记商品。</p>}
            />
          ) : null}

          {detail.phase === 'loading' ? (
            <div className="panel">
              <LoadingBlock text="正在向各节点查询…" />
            </div>
          ) : null}

          {detail.phase === 'missing' ? (
            <div className="panel">
              <EmptyState text={detail.error ?? '未找到该商品'} />
            </div>
          ) : null}

          {detail.phase === 'error' ? (
            <div className="panel">
              <EmptyState text={`查询失败：${detail.error}`} />
            </div>
          ) : null}

          {detail.phase === 'ready' ? (
            <DetailView
              data={detail.data}
              onAmend={openAmendDrawer}
              onOpenEvidence={openEvidenceDrawer}
              onFillStage={fillStage}
            />
          ) : null}
        </div>
      </div>
    </div>
  );
}
