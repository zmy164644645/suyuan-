import { useEffect, useRef, useState } from 'react';
import { api, sha256Hex } from '../api/client.js';
import { Panel, Note } from '../components/ui/Panel.jsx';
import { FieldList, EmptyState, LoadingBlock } from '../components/ui/FieldList.jsx';
import { Tag } from '../components/ui/Tag.jsx';
import { Hash } from '../components/ui/Hash.jsx';
import { Button } from '../components/ui/Button.jsx';
import { Segmented } from '../components/ui/Toolbar.jsx';
import { ResultBox } from '../components/ui/ResultBox.jsx';
import { toast } from '../lib/toast.js';
import { fmtTime } from '../lib/format.js';

const ERROR_HINT = {
  E_FORBIDDEN: '角色权限不足：该环节只能由对应的联盟成员写入',
  E_STAGE_ORDER: '环节时序错误：必须按 原产地 → 运输 → 报关 → 保税 → 分销 → 零售 逐级推进',
  E_EVIDENCE_REQUIRED: '单证缺失：该环节必须附具 SHA-256 单证哈希',
  E_STAGE_DUPLICATE: '重复记录：该环节已经上链，不可重复提交',
  E_STAGE_INVALID: '环节非法：请检查环节代码',
  E_ASSET_EXISTS: '商品已存在：同一编号不可重复登记',
  E_ASSET_NOT_FOUND: '商品不存在：请先完成原产地登记',
  E_TIME_ORDER: '时间倒签：环节时间早于上一环节',
  E_DUPLICATE: '交易重复：链上已有相同交易',
  E_NO_CHANGE: '没有字段发生变化：更正交易必须至少改动一个字段',
};

const STAGE_ROLE = {
  ORIGIN: 'merchant',
  TRANSPORT: 'logistics',
  CUSTOMS: 'customs',
  BONDED: 'warehouse',
  DISTRIBUTION: 'merchant',
  RETAIL: 'merchant',
};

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

const TX_TYPES = ['ASSET_REGISTER', 'STAGE_RECORD', 'EVIDENCE_ANCHOR', 'ASSET_AMEND'];

const TX_LABEL = {
  ASSET_REGISTER: '商品登记',
  STAGE_RECORD: '环节上链',
  EVIDENCE_ANCHOR: '单证存证',
  ASSET_AMEND: '登记更正',
};

const STAGE_OPTIONS = [
  ['TRANSPORT', '跨境运输（物流）'],
  ['CUSTOMS', '口岸申报查验（海关）'],
  ['BONDED', '保税仓储（仓储）'],
  ['DISTRIBUTION', '分销流通（商户）'],
  ['RETAIL', '零售签收（商户）'],
];

const DEMOS = [
  { key: 'forbidden', label: '越权写入', desc: '商户提交海关环节' },
  { key: 'order', label: '跳过环节', desc: '直接提交零售签收' },
  { key: 'evidence', label: '缺单证', desc: '海关环节不附单证' },
  { key: 'duplicate', label: '重复登记', desc: '用已存在编号再登记' },
];

/* ---------------------------------------------------------------- 表单 */

function FormField({ label, full, children }) {
  return (
    <label className={['form-row', full ? 'is-full' : null].filter(Boolean).join(' ')}>
      <span className="form-label">{label}</span>
      {children}
    </label>
  );
}

function TextInput({ value, onChange, placeholder, mono, list, ...rest }) {
  return (
    <input
      className="field-input"
      type="text"
      placeholder={placeholder}
      value={value}
      list={list}
      autoComplete="off"
      style={mono ? { fontFamily: 'var(--mono)', fontSize: '11.5px' } : undefined}
      onChange={(event) => onChange(event.target.value)}
      {...rest}
    />
  );
}

function HashField({ value, onChange, required }) {
  const fileInput = useRef(null);

  return (
    <div className="stack-tight">
      <FormField label={required ? '单证哈希 *' : '单证哈希（报关 / 保税环节必填）'} full>
        <TextInput
          value={value}
          onChange={onChange}
          placeholder={required ? '64 位十六进制 SHA-256（必填）' : '64 位十六进制 SHA-256'}
          mono
        />
      </FormField>
      <label className="file-row">
        <span className="form-label">选择文件自动计算哈希</span>
        <input
          className="file-input"
          type="file"
          ref={fileInput}
          onChange={async (event) => {
            const file = event.target.files?.[0];
            if (!file) return;
            try {
              const hash = await sha256Hex(await file.arrayBuffer());
              onChange(hash);
              toast(`已计算 SHA-256：${hash.slice(0, 16)}…`, 'ok');
            } catch (error) {
              toast(`计算失败：${error.message}`, 'danger');
            }
          }}
        />
      </label>
    </div>
  );
}

/* ---------------------------------------------------------------- 主体 */

export default function Console({ params }) {
  const [members, setMembers] = useState(null);
  const [assets, setAssets] = useState([]);
  const [nodeId, setNodeId] = useState('');
  const [type, setType] = useState('ASSET_REGISTER');
  const [values, setValues] = useState({});
  const [baseline, setBaseline] = useState(null);
  const [result, setResult] = useState(null);
  const [confirmText, setConfirmText] = useState('');
  const [busy, setBusy] = useState(false);
  const [loadBusy, setLoadBusy] = useState(false);

  const listId = useRef(`asset-options-${Math.random().toString(36).slice(2, 8)}`);

  const setValue = (key, value) => setValues((prev) => ({ ...prev, [key]: value }));

  useEffect(() => {
    let alive = true;
    Promise.all([api.network(), api.assets().catch(() => ({ assets: [] }))])
      .then(([network, assetList]) => {
        if (!alive) return;
        const nodes = network.nodes;
        setMembers(nodes);
        setAssets(assetList.assets ?? []);

        const prefill = {
          type: params.get('type') ?? '',
          assetId: params.get('assetId') ?? '',
          stage: params.get('stage') ?? '',
          node: params.get('node') ?? '',
          role: params.get('role') ?? '',
        };
        const roleWanted = prefill.role || STAGE_ROLE[prefill.stage] || '';
        const nextNode =
          (prefill.node && nodes.some((member) => member.nodeId === prefill.node) ? prefill.node : '') ||
          nodes.find((member) => member.role === roleWanted)?.nodeId ||
          nodes[3]?.nodeId ||
          nodes[0]?.nodeId ||
          '';

        setNodeId(nextNode);

        const nextType = TX_TYPES.includes(prefill.type) ? prefill.type : 'ASSET_REGISTER';
        setType(nextType);

        const initial = { assetId: prefill.assetId ?? '' };
        if (prefill.stage) initial.stage = prefill.stage;
        setValues(initial);

        if (prefill.assetId) toast(`已为 ${prefill.assetId} 预填表单`, 'info');
      })
      .catch((error) => toast(`读取联盟信息失败：${error.message}`, 'danger'));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* 每 6 秒刷新成员状态（拒绝记录会变） */
  useEffect(() => {
    if (!members) return undefined;
    const timer = window.setInterval(async () => {
      try {
        const latest = await api.network();
        setMembers(latest.nodes);
      } catch {
        /* 轮询失败静默 */
      }
    }, 6000);
    return () => window.clearInterval(timer);
  }, [members !== null]);

  const currentNode = members?.find((member) => member.nodeId === nodeId);

  const changeType = (next) => {
    setType(next);
    setValues((prev) => ({ assetId: prev.assetId ?? '' }));
    setBaseline(null);
    setResult(null);
  };

  const loadBaseline = async () => {
    const id = (values.assetId ?? '').trim();
    if (!id) {
      toast('请先填写商品编号', 'warn');
      return;
    }
    setLoadBusy(true);
    try {
      const data = await api.asset(id);
      if (!data.ok) {
        toast(data.error ?? '未找到该商品', 'warn');
        return;
      }
      setBaseline(data.asset);
      const next = { ...values };
      AMEND_FIELDS.forEach(([key]) => {
        next[key] = data.asset[key] ?? '';
      });
      setValues(next);
      toast(`已载入「${data.asset.name}」的当前登记信息`, 'ok');
    } catch (error) {
      toast(`载入失败：${error.message}`, 'danger');
    } finally {
      setLoadBusy(false);
    }
  };

  const pollBlock = async () => {
    setConfirmText('出块中…');
    try {
      const before = (await api.network()).chain.height;
      for (let i = 0; i < 30; i += 1) {
        await new Promise((resolve) => window.setTimeout(resolve, 250));
        const now = (await api.network()).chain.height;
        if (now > before) {
          setConfirmText(`已写入区块 #${now}`);
          return;
        }
      }
      setConfirmText('等待出块超时，请到区块浏览器确认');
    } catch {
      setConfirmText('确认状态获取失败');
    }
  };

  const showResult = (response) => {
    setResult(response);
    if (!response.ok) {
      setConfirmText('');
      return;
    }
    pollBlock();
  };

  const collect = () => {
    const value = (key) => (values[key] ?? '').trim();

    if (type === 'ASSET_REGISTER') {
      return {
        type: 'ASSET_REGISTER',
        assetId: value('assetId'),
        payload: {
          name: value('name'),
          origin: value('origin'),
          originCountry: value('originCountry'),
          supplier: value('supplier'),
          spec: value('spec'),
          batchNo: value('batchNo'),
          hsCode: value('hsCode'),
        },
      };
    }

    if (type === 'ASSET_AMEND') {
      const changes = {};
      AMEND_FIELDS.forEach(([key]) => {
        const next = value(key);
        if (baseline && next === String(baseline[key] ?? '')) return;
        if (!baseline && next === '') return;
        changes[key] = next;
      });
      return { type: 'ASSET_AMEND', assetId: value('assetId'), payload: { changes, reason: value('reason') } };
    }

    if (type === 'STAGE_RECORD') {
      return {
        type: 'STAGE_RECORD',
        assetId: value('assetId'),
        stage: values.stage ?? STAGE_OPTIONS[0][0],
        evidenceHash: value('evidenceHash') || null,
        payload: { location: value('location'), note: value('note') },
      };
    }

    return {
      type: 'EVIDENCE_ANCHOR',
      assetId: value('assetId'),
      evidenceHash: value('evidenceHash') || null,
      payload: {
        docType: value('docType'),
        docNo: value('docNo'),
        issuer: value('issuer'),
        note: value('note'),
      },
    };
  };

  const submit = async () => {
    const request = collect();
    if (!request.assetId) {
      toast('请填写商品编号', 'warn');
      return;
    }
    if (request.type === 'ASSET_REGISTER' && (!request.payload.name || !request.payload.origin)) {
      toast('商品名称与原产地为必填', 'warn');
      return;
    }
    if (request.type === 'ASSET_AMEND' && !Object.keys(request.payload.changes).length) {
      toast('没有字段发生变化，请先修改至少一项', 'warn');
      return;
    }

    setBusy(true);
    try {
      const response = await api.tx({ nodeId, ...request });
      showResult(response);
      if (response.ok) {
        toast('交易已广播', 'ok');
        try {
          setAssets((await api.assets()).assets ?? []);
        } catch {
          /* 列表刷新失败不影响主流程 */
        }
      }
      try {
        const latest = await api.network();
        setMembers(latest.nodes);
      } catch {
        /* 静默 */
      }
    } catch (error) {
      toast(`提交失败：${error.message}`, 'danger');
    } finally {
      setBusy(false);
    }
  };

  const runDemo = async (kind) => {
    if (!members) return;
    const firstAsset = assets[0]?.assetId ?? 'FTZ-MY-2026-0001';
    const map = {
      forbidden: {
        node: members[3]?.nodeId,
        body: { type: 'STAGE_RECORD', assetId: firstAsset, stage: 'CUSTOMS', payload: { location: '海口海关' } },
      },
      order: {
        node: members[3]?.nodeId,
        body: { type: 'STAGE_RECORD', assetId: firstAsset, stage: 'RETAIL', payload: { location: '门店' } },
      },
      evidence: {
        node: members[0]?.nodeId,
        body: { type: 'STAGE_RECORD', assetId: firstAsset, stage: 'CUSTOMS', payload: { location: '海口海关' } },
      },
      duplicate: {
        node: members[3]?.nodeId,
        body: { type: 'ASSET_REGISTER', assetId: firstAsset, payload: { name: '重复商品', origin: '重复产地' } },
      },
    };
    const demo = map[kind];
    if (!demo?.node) return;

    setNodeId(demo.node);
    try {
      const response = await api.tx({ nodeId: demo.node, ...demo.body });
      showResult(response);
      try {
        setMembers((await api.network()).nodes);
      } catch {
        /* 静默 */
      }
      toast(response.ok ? '该请求竟然通过了' : '请求已被合约拒绝', response.ok ? 'ok' : 'warn');
    } catch (error) {
      toast(`演示失败：${error.message}`, 'danger');
    }
  };

  if (!members) return <LoadingBlock />;

  const rejects = (currentNode?.rejected ?? []).slice(0, 6);

  const form = (() => {
    if (type === 'ASSET_REGISTER') {
      return (
        <div className="form-grid">
          <FormField label="商品编号 *">
            <TextInput value={values.assetId ?? ''} onChange={(v) => setValue('assetId', v)} placeholder="FTZ-TH-2026-0004" />
          </FormField>
          <FormField label="商品名称 *">
            <TextInput value={values.name ?? ''} onChange={(v) => setValue('name', v)} placeholder="泰国金枕头榴莲干" />
          </FormField>
          <FormField label="原产地 *">
            <TextInput value={values.origin ?? ''} onChange={(v) => setValue('origin', v)} placeholder="泰国 · 尖竹汶府" />
          </FormField>
          <FormField label="原产国">
            <TextInput value={values.originCountry ?? ''} onChange={(v) => setValue('originCountry', v)} placeholder="泰国 (TH)" />
          </FormField>
          <FormField label="供应商">
            <TextInput
              value={values.supplier ?? ''}
              onChange={(v) => setValue('supplier', v)}
              placeholder="Thai Fruit Export Co., Ltd."
            />
          </FormField>
          <FormField label="规格">
            <TextInput value={values.spec ?? ''} onChange={(v) => setValue('spec', v)} placeholder="100g/袋 · 24袋/箱" />
          </FormField>
          <FormField label="批次号">
            <TextInput value={values.batchNo ?? ''} onChange={(v) => setValue('batchNo', v)} placeholder="TH-CT-2026-1201" />
          </FormField>
          <FormField label="HS 编码">
            <TextInput value={values.hsCode ?? ''} onChange={(v) => setValue('hsCode', v)} placeholder="0813.40.00" />
          </FormField>
        </div>
      );
    }

    if (type === 'STAGE_RECORD') {
      return (
        <div>
          <div className="form-grid">
            <FormField label="商品编号 *">
              <TextInput
                value={values.assetId ?? ''}
                onChange={(v) => setValue('assetId', v)}
                placeholder="FTZ-MY-2026-0001"
                list={listId.current}
              />
            </FormField>
            <FormField label="环节 *">
              <select
                className="field-input"
                value={values.stage ?? STAGE_OPTIONS[0][0]}
                onChange={(event) => setValue('stage', event.target.value)}
              >
                {STAGE_OPTIONS.map(([value, label]) => (
                  <option value={value} key={value}>
                    {label}
                  </option>
                ))}
              </select>
            </FormField>
            <FormField label="所在地点">
              <TextInput value={values.location ?? ''} onChange={(v) => setValue('location', v)} placeholder="洋浦港保税仓" />
            </FormField>
            <FormField label="备注">
              <TextInput value={values.note ?? ''} onChange={(v) => setValue('note', v)} placeholder="可选" />
            </FormField>
          </div>
          <HashField value={values.evidenceHash ?? ''} onChange={(v) => setValue('evidenceHash', v)} />
        </div>
      );
    }

    if (type === 'EVIDENCE_ANCHOR') {
      return (
        <div>
          <div className="form-grid">
            <FormField label="商品编号 *">
              <TextInput
                value={values.assetId ?? ''}
                onChange={(v) => setValue('assetId', v)}
                placeholder="FTZ-MY-2026-0001"
                list={listId.current}
              />
            </FormField>
            <FormField label="单证类型 *">
              <TextInput value={values.docType ?? ''} onChange={(v) => setValue('docType', v)} placeholder="抽检报告 / 原产地证书" />
            </FormField>
            <FormField label="单证编号">
              <TextInput value={values.docNo ?? ''} onChange={(v) => setValue('docNo', v)} placeholder="可选" />
            </FormField>
            <FormField label="签发机构">
              <TextInput
                value={values.issuer ?? ''}
                onChange={(v) => setValue('issuer', v)}
                placeholder="如：海南省市场监督管理局"
              />
            </FormField>
            <FormField label="备注" full>
              <TextInput value={values.note ?? ''} onChange={(v) => setValue('note', v)} placeholder="可选" />
            </FormField>
          </div>
          <HashField value={values.evidenceHash ?? ''} onChange={(v) => setValue('evidenceHash', v)} required />
        </div>
      );
    }

    return (
      <div>
        <div className="form-grid">
          <FormField label="商品编号 *">
            <TextInput
              value={values.assetId ?? ''}
              onChange={(v) => setValue('assetId', v)}
              placeholder="FTZ-MY-2026-0001"
              list={listId.current}
            />
          </FormField>
          <FormField label="先载入当前值，避免误改其它字段" full>
            <Button
              label={loadBusy ? '载入中…' : '载入当前登记信息'}
              size="sm"
              variant="ghost"
              disabled={loadBusy}
              onClick={loadBaseline}
            />
          </FormField>
          {AMEND_FIELDS.map(([key, label]) => (
            <FormField label={label} key={key}>
              <TextInput value={values[key] ?? ''} onChange={(v) => setValue(key, v)} />
            </FormField>
          ))}
          <FormField label="更正原因（会一并上链）" full>
            <TextInput value={values.reason ?? ''} onChange={(v) => setValue('reason', v)} placeholder="如：供应商名称录入有误" />
          </FormField>
        </div>
        <Note>
          链上不删除、只追加：提交后会多出一笔 ASSET_AMEND 交易，旧值与原因全部留痕，可在「商品溯源」页看到完整修订历史。
        </Note>
      </div>
    );
  })();

  return (
    <div className="console-layout">
      <div className="stack">
        <Panel
          title="签署节点"
          subtitle="交易由该节点私钥签名"
          flush
          className="panel-nodes"
          body={
            <div className="node-list">
              {members.map((member) => (
                <button
                  type="button"
                  className={['node-item', member.nodeId === nodeId ? 'is-active' : null].filter(Boolean).join(' ')}
                  data-node={member.nodeId}
                  key={member.nodeId}
                  onClick={() => setNodeId(member.nodeId)}
                >
                  <span className="node-name">
                    <i className="color-chip" style={{ background: member.color ?? '#1b4f81' }} />
                    {member.name}
                    <Tag tone="muted">{member.nodeId}</Tag>
                  </span>
                  <span className="node-role">{member.roleName ?? ''}</span>
                  <span className="node-ability">{member.ability ?? ''}</span>
                </button>
              ))}
            </div>
          }
        />

        <Panel
          title="被拒绝的交易"
          subtitle="链上合约给出的拒绝理由"
          flush
          className="panel-rejects"
          body={
            rejects.length ? (
              <div>
                {rejects.map((reject, index) => (
                  <div className="reject-row" key={index}>
                    <span className="reject-text">{ERROR_HINT[reject.code] ?? reject.error}</span>
                    <span className="reject-meta">
                      <code>{reject.code ?? ''}</code>
                      {reject.assetId ? <span>{reject.assetId}</span> : null}
                      {reject.actor ? <span>{reject.actor}</span> : null}
                      <span className="reject-at">{fmtTime(reject.at, true)}</span>
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="mini-empty">该节点暂无被拒绝的交易</p>
            )
          }
        />
      </div>

      <div className="stack">
        <Panel
          title="发起交易"
          subtitle=""
          actions={<span className="panel-sub">{`签署方：${currentNode?.name ?? ''}（${currentNode?.roleName ?? ''}）`}</span>}
          body={
            <div>
              <div className="seg-row">
                <Segmented
                  options={TX_TYPES.map((item) => ({ value: item, label: TX_LABEL[item] }))}
                  value={type}
                  onChange={changeType}
                />
              </div>
              {form}
              <div className="row mt12">
                <Button label="签名并广播" variant="primary" disabled={busy} onClick={submit} />
                <Button
                  label="重置表单"
                  variant="ghost"
                  onClick={() => {
                    setValues({ assetId: values.assetId ?? '' });
                    setBaseline(null);
                    setResult(null);
                  }}
                />
              </div>

              {result ? (
                result.ok ? (
                  <ResultBox
                    kind="pass"
                    title="交易已提交，等待打包进区块"
                    pairs={[
                      ['签署节点', `${result.signer?.name ?? ''} · ${result.signer?.role ?? ''}`],
                      ['交易号', <Hash value={result.txId} head={20} tail={12} />],
                      ['交易池', `${result.mempool ?? 0} 笔待打包`],
                      ['确认状态', <span className={confirmText.startsWith('已写入') ? 'text-ok' : undefined}>{confirmText}</span>],
                    ]}
                  />
                ) : (
                  <ResultBox
                    kind="fail"
                    title="交易被合约拒绝，未进入账本"
                    pairs={[
                      ['错误码', <code className="text-danger">{result.code ?? 'E_UNKNOWN'}</code>],
                      ['拒绝原因', result.error ?? ''],
                      ['拦截位置', '合约 TraceRegistry.recordStage（EVM 执行）'],
                      ['签署节点', `${currentNode?.name ?? ''}`],
                    ]}
                    hint={ERROR_HINT[result.code] ?? '请检查请求参数'}
                  />
                )
              ) : null}
            </div>
          }
        />

        <Panel
          title="一键复现四类拒绝"
          subtitle="点击即提交，观察合约如何拦截"
          body={
            <div>
              <div className="row is-tight">
                {DEMOS.map((demo) => (
                  <Button
                    key={demo.key}
                    label={demo.label}
                    size="sm"
                    variant="ghost"
                    title={demo.desc}
                    onClick={() => runDemo(demo.key)}
                  />
                ))}
              </div>
              <Note>
                这四类请求都由网关原样转发，网关不持有私钥、也不做业务判断。拦截发生在链上合约里：交易由成员账户签名后直接交给 EVM，规则只在合约里写了一份，因此不存在「绕过某台服务器或改前端」的可能。
              </Note>
            </div>
          }
        />
      </div>

      <datalist id={listId.current}>
        {assets.map((item) => (
          <option value={item.assetId} label={`${item.assetId} · ${item.name}`} key={item.assetId} />
        ))}
      </datalist>
    </div>
  );
}
