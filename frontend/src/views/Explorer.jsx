import { useEffect, useState } from 'react';
import { api } from '../api/client.js';
import { fmtTime, fmtSignature, short, shortSignature, timeAgo } from '../lib/format.js';
import { Panel, Note, SubHead } from '../components/ui/Panel.jsx';
import { DataTable } from '../components/ui/DataTable.jsx';
import { FieldList, EmptyState, LoadingBlock } from '../components/ui/FieldList.jsx';
import { Tag } from '../components/ui/Tag.jsx';
import { Hash } from '../components/ui/Hash.jsx';
import { Button } from '../components/ui/Button.jsx';
import { openDrawer } from '../lib/drawer.js';
import { toast } from '../lib/toast.js';

const TYPE_NAME = {
  ASSET_REGISTER: '商品登记',
  STAGE_RECORD: '环节上链',
  EVIDENCE_ANCHOR: '单证存证',
  ASSET_AMEND: '登记更正',
};

const TYPE_TONE = {
  ASSET_REGISTER: 'info',
  STAGE_RECORD: 'plain',
  EVIDENCE_ANCHOR: 'warn',
  ASSET_AMEND: 'ok',
};

const STAGE_NAME = {
  ORIGIN: '原产地登记',
  TRANSPORT: '跨境运输',
  CUSTOMS: '口岸申报查验',
  BONDED: '保税仓储',
  DISTRIBUTION: '分销流通',
  RETAIL: '零售签收',
};

/* ---------------------------------------------------------------- Merkle */

function MerkleView({ merkle, txCount }) {
  if (!merkle?.layers?.length) {
    return <p className="text-muted text-sm">该区块没有 Merkle 层数据</p>;
  }

  if (txCount <= 1) {
    return (
      <div>
        <p className="text-muted text-sm">{`本区块仅 ${txCount} 笔交易，Merkle 根即该交易的哈希：`}</p>
        <p className="mt8">
          <code className="inline-code">{short(merkle.root, 20, 12)}</code>
        </p>
        <Note>当区块内交易数大于 1 时，交易号两两哈希逐层收敛，任意一笔交易变动都会使根哈希改变。</Note>
      </div>
    );
  }

  const layers = [...merkle.layers].reverse();

  return (
    <div className="merkle">
      {layers.map((layer, index) => (
        <div className="merkle-row" key={index}>
          <span className="merkle-label">{index === 0 ? '根节点' : `第 ${layers.length - index - 1} 层`}</span>
          <span className="merkle-cells">
            {layer.map((hash, cellIndex) => (
              <code className="merkle-cell" key={cellIndex}>
                {short(hash, 8, 6)}
              </code>
            ))}
          </span>
        </div>
      ))}
      <p className="text-muted text-sm mt8">
        {`${txCount} 笔交易的交易号逐层两两哈希，最终收敛为 32 字节根哈希写入区块头。`}
      </p>
    </div>
  );
}

/* ---------------------------------------------------------------- 交易抽屉 */

function openTxDrawer(tx) {
  if (!tx) return;
  openDrawer({
    title: `${TYPE_NAME[tx.type] ?? tx.type} · 交易详情`,
    subtitle: tx.txId,
    width: 600,
    body: (
      <>
        <div className="chip-row">
          <Tag tone={TYPE_TONE[tx.type] ?? 'plain'}>{TYPE_NAME[tx.type] ?? tx.type}</Tag>
          {tx.stage ? <Tag tone="plain">{`环节 ${STAGE_NAME[tx.stage] ?? tx.stage}`}</Tag> : null}
          <Tag tone="plain">{tx.actor?.role ?? '—'}</Tag>
        </div>
        <FieldList
          items={[
            ['交易号', <Hash value={tx.txId} head={18} tail={12} />],
            ['业务对象', <a href={`#/trace?assetId=${encodeURIComponent(tx.assetId)}`}>{tx.assetId}</a>],
            ['提交机构', tx.actor?.org ?? '—'],
            ['提交节点', <code>{tx.actor?.nodeId ?? '—'}</code>],
            ['联盟角色', tx.actor?.role ?? '—'],
            ['单证哈希', tx.evidenceHash ? <Hash value={tx.evidenceHash} head={16} tail={10} /> : '—'],
            ['上链时间', fmtTime(tx.timestamp, true)],
          ]}
        />
        <SubHead text="业务载荷 payload" />
        <pre className="code-block">{JSON.stringify(tx.payload ?? {}, null, 2)}</pre>
        <SubHead text="提交方签名（secp256k1 / ECDSA）" />
        <pre className="code-block">{fmtSignature(tx.signature)}</pre>
        <Note>
          签名对象是交易号本身。改动 payload 的任意一个字符，交易号就会变化，签名立刻失效——谁在什么时候提交了什么，无法被冒名或事后改写。
        </Note>
      </>
    ),
    footer: [
      <Button key="trace" label="查看该商品溯源" size="sm" href={`#/trace?assetId=${encodeURIComponent(tx.assetId)}`} />,
      <Button
        key="replay"
        label="在操作台复现"
        size="sm"
        variant="ghost"
        href={`#/console?type=${encodeURIComponent(tx.type)}&assetId=${encodeURIComponent(tx.assetId)}`}
      />,
    ],
  });
}

/** 出块方显示名：Hardhat 的 coinbase 记为 validator，展示时换成可读名称 */
const proposerLabel = (proposer) => (proposer === 'validator' ? 'Hardhat' : proposer || '—');

/* ---------------------------------------------------------------- 区块详情 */

function BlockDetail({ block }) {
  const header = block.header;

  return (
    <div className="stack">
      <Panel
        title={`区块 #${header.height}`}
        subtitle={`${header.proposer === 'validator' ? 'Hardhat 验证者' : header.proposer} 出块 · 区块高度 ${header.height} · ${timeAgo(header.timestamp)}`}
        body={
          <div>
            <FieldList
              items={[
                ['区块哈希', <Hash value={block.hash} head={20} tail={12} tone="brand" />],
                ['父区块哈希', <Hash value={header.prevHash} head={20} tail={12} />],
                ['出块时间', `${fmtTime(header.timestamp, true)}`],
                ['交易 Merkle 根', <Hash value={header.txRoot} head={20} tail={12} />],
                ['世界状态根', <Hash value={header.stateRoot} head={20} tail={12} />],
                ['交易数量', `${header.txCount} 笔`],
                ['联盟指纹', <Hash value={header.networkHash} head={16} tail={8} />],
              ]}
            />
            <SubHead text="交易签名（secp256k1 / ECDSA，取本块首笔交易）" />
            <pre className="code-block">{fmtSignature(block.signature)}</pre>
          </div>
        }
      />

      <Panel
        title="交易集合"
        subtitle={`${block.transactions.length} 笔 · 点击查看交易详情`}
        flush
        body={
          <DataTable
            columns={[
              { head: '#', width: '38px', cell: (row, index) => <span className="text-muted">{String(index + 1)}</span> },
              { head: '交易号', cell: (row) => <Hash value={row.txId} head={14} tail={8} /> },
              {
                head: '类型',
                width: '92px',
                cell: (row) => <Tag tone={TYPE_TONE[row.type] ?? 'plain'}>{TYPE_NAME[row.type] ?? row.type}</Tag>,
              },
              {
                head: '业务对象',
                cell: (row) => (
                  <span>
                    <a href={`#/trace?assetId=${encodeURIComponent(row.assetId)}`}>{row.assetId}</a>
                    {row.stage ? (
                      <span className="text-muted">{` · ${STAGE_NAME[row.stage] ?? row.stage}`}</span>
                    ) : null}
                  </span>
                ),
              },
              { head: '提交方', width: '160px', cell: (row) => <span className="text-muted">{row.actor?.org ?? ''}</span> },
            ]}
            rows={block.transactions}
            rowKey={(row) => row.txId}
            onRowClick={(row) => openTxDrawer(row)}
            empty="该区块不含交易"
          />
        }
      />

      <Panel
        title="Merkle 树"
        subtitle="交易集合的密码学摘要"
        body={<MerkleView merkle={block.merkle} txCount={block.transactions.length} />}
      />

      <Panel
        title="交易签名与状态根"
        subtitle={`本块 ${block.certificate?.votes?.length ?? 0} 笔交易 · 全部由发送方私钥签名`}
        body={
          <div>
            <div className="chip-row">
              {(block.certificate?.votes ?? []).map((vote, index) => (
                <span title={fmtSignature(vote.signature)} key={index}>
                  <Tag tone="ok">{`${vote.voter} · ${shortSignature(vote.signature)}`}</Tag>
                </span>
              ))}
            </div>
            <Note>
              每笔交易都由提交方的链上账户签名，节点验签通过才打包；区块头的状态根由 EVM 对全量状态计算，任何一笔历史交易被替换都会让后续状态根对不上。
            </Note>
          </div>
        }
      />
    </div>
  );
}

/* ---------------------------------------------------------------- 主体 */

export default function Explorer({ params }) {
  const nodeId = params.get('nodeId') ?? '';
  const [list, setList] = useState(null);
  const [height, setHeight] = useState(null);
  const [jump, setJump] = useState('');
  const [detail, setDetail] = useState({ phase: 'loading', block: null, error: null });

  useEffect(() => {
    let alive = true;
    api
      .blocks({ limit: 40, nodeId })
      .then((data) => {
        if (!alive) return;
        const blocks = data.blocks ?? [];
        setList(blocks);
        const initial = Number(params.get('height') ?? blocks[0]?.height ?? 0);
        setHeight(initial);
        setJump(String(initial));
      })
      .catch((error) => {
        if (alive) {
          setList([]);
          setDetail({ phase: 'error', block: null, error });
        }
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (height === null) return undefined;
    let alive = true;
    setDetail({ phase: 'loading', block: null, error: null });
    api
      .block(height, nodeId || undefined)
      .then((block) => {
        if (!alive) return;
        if (!block || block.error) {
          setDetail({ phase: 'missing', block: null, error: null });
          return;
        }
        setDetail({ phase: 'ready', block, error: null });
        window.history.replaceState(
          null,
          '',
          `#/explorer?height=${height}${nodeId ? `&nodeId=${encodeURIComponent(nodeId)}` : ''}`,
        );
      })
      .catch((error) => {
        if (alive) setDetail({ phase: 'error', block: null, error });
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [height]);

  const blocks = list ?? [];
  const heights = blocks.map((block) => block.height);
  const maxHeight = heights.length ? Math.max(...heights) : 0;
  const minHeight = heights.length ? Math.min(...heights) : 0;
  const index = heights.indexOf(Number(height));

  const step = (delta) => {
    const target = heights[index + delta];
    if (target !== undefined) {
      setHeight(target);
      setJump(String(target));
    }
  };

  const doJump = () => {
    const value = Number(jump);
    if (!Number.isInteger(value) || value < minHeight || value > maxHeight) {
      toast(`请输入 ${minHeight} – ${maxHeight} 之间的区块高度`, 'warn');
      return;
    }
    setHeight(value);
  };

  return (
    <div className="explorer-layout">
      <Panel
        title="区块列表"
        subtitle={`最新 ${blocks.length} 个${nodeId ? ` · ${nodeId} 账本` : ''}`}
        actions={nodeId ? <Tag tone="info">{nodeId}</Tag> : null}
        flush
        className="panel-blocks"
        body={
          <div>
            <div className="block-nav">
              <Button
                label="上一块"
                size="sm"
                variant="ghost"
                title="更早的区块"
                disabled={index < 0 || index >= heights.length - 1}
                onClick={() => step(1)}
              />
              <Button
                label="下一块"
                size="sm"
                variant="ghost"
                title="更新的区块"
                disabled={index <= 0}
                onClick={() => step(-1)}
              />
              <input
                className="field-input"
                type="number"
                min={String(minHeight)}
                max={String(maxHeight)}
                placeholder="区块高度"
                style={{ width: '110px' }}
                value={jump}
                onChange={(event) => setJump(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') doJump();
                }}
              />
              <Button label="跳转" size="sm" onClick={doJump} />
            </div>

            <div className="block-list">
              {list === null ? (
                <LoadingBlock text="读取区块列表…" />
              ) : !blocks.length ? (
                <EmptyState text="该账本还没有区块" />
              ) : (
                blocks.map((block) => (
                  <button
                    type="button"
                    className={['block-row', Number(block.height) === Number(height) ? 'is-active' : null]
                      .filter(Boolean)
                      .join(' ')}
                    data-height={block.height}
                    key={block.height}
                    onClick={() => {
                      setHeight(block.height);
                      setJump(String(block.height));
                    }}
                  >
                    <span className="block-height">{`#${block.height}`}</span>
                    <span className="block-main">
                      <code className="block-hash">{short(block.hash, 14, 8)}</code>
                      <span className="block-sub">{`${proposerLabel(block.proposer)} · ${fmtTime(block.timestamp)}`}</span>
                    </span>
                    <span className="block-count">
                      <span>{`${block.txCount} 笔`}</span>
                      <span className="text-muted">{`${block.votes} 票`}</span>
                    </span>
                  </button>
                ))
              )}
            </div>
          </div>
        }
      />

      <div className="block-detail">
        {detail.phase === 'loading' ? (
          <div className="panel">
            <LoadingBlock text={`读取区块 #${height}…`} />
          </div>
        ) : null}

        {detail.phase === 'missing' ? (
          <div className="panel">
            <EmptyState text={`区块 #${height} 不存在`} />
          </div>
        ) : null}

        {detail.phase === 'error' ? (
          <div className="panel">
            <EmptyState text={`读取失败：${detail.error?.message ?? ''}`} />
          </div>
        ) : null}

        {detail.phase === 'ready' ? <BlockDetail block={detail.block} /> : null}
      </div>
    </div>
  );
}
