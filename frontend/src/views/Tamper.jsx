import { useEffect, useState } from 'react';
import { api } from '../api/client.js';
import { short } from '../lib/format.js';
import { Panel, Note } from '../components/ui/Panel.jsx';
import { DataTable } from '../components/ui/DataTable.jsx';
import { Tag } from '../components/ui/Tag.jsx';
import { Button } from '../components/ui/Button.jsx';
import { Select, Field } from '../components/ui/Toolbar.jsx';
import { EmptyState, LoadingBlock } from '../components/ui/FieldList.jsx';
import { toast } from '../lib/toast.js';

const MODE_NAME = {
  payload: '改写商品字段（绕过业务函数直接写存储）',
  rehash: '伪造商品名称（伪装成正常登记）',
};

/* ---------------------------------------------------------------- 审计卡片 */

function AuditCard({ node, onPick, onRestore, restoring }) {
  const level = !node.online ? 'danger' : node.valid ? 'ok' : 'danger';

  return (
    <div
      className={`audit-card is-${level} is-clickable`}
      data-node={node.nodeId}
      tabIndex={0}
      role="button"
      onClick={() => onPick(node.nodeId)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') onPick(node.nodeId);
      }}
    >
      <div className="audit-head">
        <span className="audit-name">{node.name}</span>
        <Tag tone={level}>{node.online ? (node.valid ? '校验通过' : '校验失败') : '离线'}</Tag>
      </div>

      <dl className="audit-kv">
        <dt>高度</dt>
        <dd>{node.online ? String(node.height ?? '—') : '—'}</dd>
        <dt>状态根</dt>
        <dd className="is-mono">{node.stateRoot ? short(node.stateRoot, 10, 6) : '—'}</dd>
        <dt>全链</dt>
        <dd className={node.valid ? 'text-ok' : 'text-danger'}>
          {node.online
            ? node.valid
              ? `${node.checkedBlocks} 块一致`
              : node.errors?.[0]?.error ?? node.error ?? '异常'
            : '不可达'}
        </dd>
      </dl>

      <div className="audit-foot">
        <Button
          label={restoring ? '恢复中…' : '按事件日志恢复'}
          size="sm"
          variant="ghost"
          disabled={restoring}
          onClick={(event) => {
            event.stopPropagation();
            onRestore(node.nodeId);
          }}
        />
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- 审计面板 */

function AuditPanel({ audit, onPick, onRestore, restoringId }) {
  const summary = audit.summary;

  return (
    <Panel
      title="全网审计"
      subtitle="逐块重算哈希、签名与世界状态根"
      actions={<Tag tone={summary.unified ? 'ok' : 'danger'}>{summary.unified ? '状态根全网统一' : '状态根出现分歧'}</Tag>}
      body={
        <div>
          <div className="audit-grid">
            {(audit.nodes ?? []).map((node) => (
              <AuditCard
                key={node.nodeId}
                node={node}
                onPick={(id) => {
                  onPick(id);
                  toast(`已选中节点 ${id}，可执行篡改或按事件日志恢复`, 'info');
                }}
                onRestore={onRestore}
                restoring={restoringId === node.nodeId}
              />
            ))}
          </div>
          <div className="chip-row mt12">
            <Tag tone={summary.valid === summary.online ? 'ok' : 'warn'}>
              {`校验通过 ${summary.valid}/${summary.online}`}
            </Tag>
            <Tag tone="plain">{`高度集合 {${summary.heights.join(', ')}}`}</Tag>
            <Tag tone="muted">点卡片可选中节点</Tag>
          </div>
        </div>
      }
    />
  );
}

/* ---------------------------------------------------------------- 篡改结果 */

function TamperResult({ result, mode }) {
  const discovered = !result.after.verify?.valid;

  const compare = [
    { label: '区块哈希', before: result.before.blockHash, after: result.after.blockHash },
    { label: '交易号', before: result.before.txId, after: result.after.txId },
    { label: '交易 Merkle 根', before: result.before.txRoot, after: result.after.txRoot },
    { label: '世界状态根', before: result.before.stateRoot, after: result.after.stateRoot, forceChanged: true },
  ];

  return (
    <Panel
      title="篡改结果"
      subtitle={`${result.nodeName} · 区块 #${result.height} · ${MODE_NAME[mode]}`}
      body={
        <div>
          <div className={['result-box', discovered ? 'is-pass' : 'is-fail'].join(' ')}>
            <p className="result-head">
              <span className="result-mark">{discovered ? '✓' : '!'}</span>
              {discovered ? '篡改被密码学校验发现' : '篡改未被发现（异常）'}
            </p>
            <dl className="result-kv">
              <dt>篡改前</dt>
              <dd className="text-ok">{`全链校验通过（${result.before.verify?.valid ? '有效' : '异常'}）`}</dd>
              <dt>篡改后</dt>
              <dd className="text-danger">
                {result.after.verify?.errors?.[0]?.error ?? (discovered ? '校验失败' : '仍通过')}
              </dd>
              <dt>被改字段</dt>
              <dd>{Object.keys(result.after.payload ?? {}).join('、') || '—'}</dd>
              <dt>改写内容</dt>
              <dd className="text-danger">{result.after.payload?.location ?? result.after.payload?.remark ?? '—'}</dd>
            </dl>

            <div className="mt12">
              <DataTable
                columns={[
                  { head: '对象', width: '150px', cell: (row) => <span className="text-muted">{row.label}</span> },
                  { head: '篡改前', cell: (row) => <code>{short(row.before, 16, 8)}</code> },
                  {
                    head: '篡改后',
                    cell: (row) => {
                      const changed = row.forceChanged || row.before !== row.after;
                      return <code className={changed ? 'text-danger' : 'text-muted'}>{short(row.after, 16, 8)}</code>;
                    },
                  },
                  {
                    head: '比对',
                    width: '84px',
                    cell: (row) => {
                      const changed = row.forceChanged || row.before !== row.after;
                      return <Tag tone={changed ? 'danger' : 'plain'}>{changed ? '已变化' : '未变'}</Tag>;
                    },
                  },
                ]}
                rows={compare}
                rowKey={(row) => row.label}
              />
            </div>

            <Note>
              {mode === 'payload'
                ? '真实 EVM 账本改不了历史区块，这里演示更现实的攻击面：拿到成员账户后绕过业务函数，直接调用存储写入接口改字段。区块和交易都还是原来的，改的只是合约存储——页面读存储会显示伪造值，但事件日志只追加、改不掉，审计一对比就露。'
                : '伪造者把商品名称整段换掉，试图伪装成一次正常登记。合约的登记事件里留着原始名称，事件日志与存储一比对立刻不一致；而历史事件所在区块的父哈希、状态根都没变，说明链本身没有断裂，问题出在存储。'}
            </Note>
          </div>
        </div>
      }
    />
  );
}

/* ---------------------------------------------------------------- 主体 */

export default function Tamper() {
  const [network, setNetwork] = useState(null);
  const [candidates, setCandidates] = useState([]);
  const [nodeId, setNodeId] = useState('');
  const [height, setHeight] = useState('');
  const [mode, setMode] = useState('payload');
  const [audit, setAudit] = useState({ phase: 'idle', data: null, error: null });
  const [tamperResult, setTamperResult] = useState(null);
  const [busy, setBusy] = useState({ tamper: false, restore: false, restoringId: '' });

  useEffect(() => {
    let alive = true;
    Promise.all([api.network(), api.blocks({ limit: 60 })])
      .then(([net, blockList]) => {
        if (!alive) return;
        setNetwork(net);
        const list = (blockList.blocks ?? []).filter((block) => block.height > 0 && block.txCount > 0);
        setCandidates(list);
        setNodeId(net.nodes[3]?.nodeId ?? net.nodes[0]?.nodeId ?? 'peer0');
        if (list.length) setHeight(String(list[0].height));
      })
      .catch((error) => toast(`读取链上数据失败：${error.message}`, 'danger'));
    return () => {
      alive = false;
    };
  }, []);

  const doAudit = async () => {
    setAudit({ phase: 'loading', data: null, error: null });
    try {
      const data = await api.audit();
      setAudit({ phase: 'ready', data, error: null });
    } catch (error) {
      setAudit({ phase: 'error', data: null, error });
    }
  };

  useEffect(() => {
    if (!network) return;
    if (!candidates.length) return;
    doAudit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [network]);

  const restoreNode = async (id) => {
    setBusy((prev) => ({ ...prev, restoringId: id }));
    try {
      const result = await api.restore({ nodeId: id });
      if (result.restored) {
        toast(`${result.nodeName} 已从 ${result.from} 同步恢复，高度 ${result.height}`, 'ok');
      } else {
        toast(result.message ?? '未找到可信副本', 'danger');
      }
      await doAudit();
    } catch (error) {
      toast(`恢复失败：${error.message}`, 'danger');
    } finally {
      setBusy((prev) => ({ ...prev, restoringId: '' }));
    }
  };

  const doTamper = async () => {
    const target = Number(height);
    setBusy((prev) => ({ ...prev, tamper: true }));
    try {
      const result = await api.tamper({ nodeId, height: target, mode });
      if (!result.ok) {
        toast(result.error ?? '篡改失败', 'danger');
        return;
      }
      setTamperResult({ result: { ...result, height: target }, mode });
      await doAudit();
      toast('合约存储已被改写，查看下方全网审计结果', 'warn');
    } catch (error) {
      toast(`执行失败：${error.message}`, 'danger');
    } finally {
      setBusy((prev) => ({ ...prev, tamper: false }));
    }
  };

  if (!network) return <LoadingBlock />;

  if (!candidates.length) {
    return (
      <div className="panel">
        <EmptyState text="链上还没有含交易的区块，请先灌注演示数据" />
      </div>
    );
  }

  return (
    <div>
      <Panel
        title="篡改实验台"
        subtitle="实验仅在本机演示环境执行，不影响其它节点"
        body={
          <div>
            <div className="step">
              <span className="step-no">①</span>
              <span className="step-text">选择执行篡改的成员（用该成员的链上账户写入）</span>
            </div>

            <div className="pick-row">
              {network.nodes.map((node) => (
                <button
                  type="button"
                  className={['pick', node.nodeId === nodeId ? 'is-active' : null].filter(Boolean).join(' ')}
                  data-node={node.nodeId}
                  key={node.nodeId}
                  onClick={() => setNodeId(node.nodeId)}
                >
                  <i className="color-chip" style={{ background: node.color ?? '#1b4f81' }} />
                  {node.name}
                </button>
              ))}
            </div>

            <div className="step">
              <span className="step-no">②</span>
              <span className="step-text">选择区块与篡改方式</span>
            </div>

            <div className="form-inline">
              <Field label="区块">
                <Select
                  options={candidates.map((block) => ({
                    value: block.height,
                    label: `#${block.height} · ${block.txCount} 笔交易 · ${short(block.hash, 10, 6)}`,
                  }))}
                  value={height}
                  onChange={setHeight}
                  width={300}
                  ariaLabel="选择要篡改的区块"
                />
              </Field>
              <Field label="方式">
                <Select
                  options={[
                    { value: 'payload', label: MODE_NAME.payload },
                    { value: 'rehash', label: MODE_NAME.rehash },
                  ]}
                  value={mode}
                  onChange={setMode}
                  width={320}
                  ariaLabel="篡改方式"
                />
              </Field>
            </div>

            <div className="row mt12">
              <Button label="执行篡改" variant="danger" disabled={busy.tamper} onClick={doTamper} />
              <Button
                label="从联盟同步恢复"
                variant="ghost"
                disabled={Boolean(busy.restoringId)}
                onClick={() => restoreNode(nodeId)}
              />
              <Button label="重新全节点审计" variant="ghost" onClick={doAudit} />
            </div>

            <Note>
              三个业务方读的是同一条链，所以篡改对全网同时生效——这也说明「单点改数据」在链上是藏不住的。点「按事件日志恢复」可按不可篡改的事件日志把字段回填，恢复后审计立刻转绿。
            </Note>
          </div>
        }
      />

      <div className="stack">
        {tamperResult ? <TamperResult result={tamperResult.result} mode={tamperResult.mode} /> : null}

        {audit.phase === 'loading' ? (
          <div className="panel">
            <LoadingBlock text="正在逐块重算哈希、签名与状态根…" />
          </div>
        ) : null}

        {audit.phase === 'error' ? (
          <div className="panel">
            <EmptyState text={`审计失败：${audit.error?.message ?? ''}`} />
          </div>
        ) : null}

        {audit.phase === 'ready' ? (
          <AuditPanel
            audit={audit.data}
            onPick={setNodeId}
            onRestore={restoreNode}
            restoringId={busy.restoringId}
          />
        ) : null}
      </div>
    </div>
  );
}
