import { el, mount as paint } from '../core/dom.js';
import { api, sha256Hex } from '../api.js';
import { Panel, Note } from '../components/Panel.js';
import { FieldList, EmptyState } from '../components/FieldList.js';
import { Tag } from '../components/Tag.js';
import { Hash } from '../components/Hash.js';
import { Button } from '../components/Button.js';
import { Segmented } from '../components/Toolbar.js';
import { ResultBox } from '../components/ResultBox.js';
import { toast } from '../components/Toast.js';

export const meta = {
  title: '业务操作台',
  desc: '以各联盟成员身份签发交易，直观看到越权、跳步、缺单证如何在链上被拒绝',
};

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

/* ------------------------------------------------------------------ 主体 */

export async function mount(root, params = new URLSearchParams()) {
  const [network, assetList] = await Promise.all([api.network(), api.assets().catch(() => ({ assets: [] }))]);
  const members = network.nodes;
  let assets = assetList.assets ?? [];

  const prefill = {
    type: params.get('type') ?? '',
    assetId: params.get('assetId') ?? '',
    stage: params.get('stage') ?? '',
    node: params.get('node') ?? '',
    role: params.get('role') ?? '',
  };
  const roleWanted = prefill.role || STAGE_ROLE[prefill.stage] || '';
  let nodeId =
    (prefill.node && members.some((member) => member.nodeId === prefill.node) ? prefill.node : '') ||
    members.find((member) => member.role === roleWanted)?.nodeId ||
    members[3]?.nodeId ||
    members[0]?.nodeId;

  let currentType = TX_TYPES.includes(prefill.type) ? prefill.type : 'ASSET_REGISTER';
  let baseline = null;
  const controls = {};

  const formArea = el('div');
  const resultArea = el('div');
  const rejectBox = el('div');
  const signerHint = el('span', { class: 'panel-sub' });

  /* ---------- 输入控件工厂 ---------- */

  function input(key, placeholder, options = {}) {
    const node = el('input', {
      class: 'field-input',
      type: options.type ?? 'text',
      placeholder,
      value: options.value ?? '',
      list: options.list,
      autocomplete: 'off',
      style: options.mono ? { fontFamily: 'var(--mono)', fontSize: '11.5px' } : undefined,
    });
    controls[key] = node;
    return node;
  }

  const field = (label, control, full = false) =>
    el('label', { class: ['form-row', full ? 'is-full' : null] }, el('span', { class: 'form-label' }, label), control);

  const assetListId = `asset-options-${Math.random().toString(36).slice(2, 8)}`;
  const assetOptions = el(
    'datalist',
    { id: assetListId },
    ...assets.map((item) => el('option', { value: item.assetId, label: `${item.assetId} · ${item.name}` })),
  );

  function hashField(required) {
    const hashInput = input('evidenceHash', required ? '64 位十六进制 SHA-256（必填）' : '64 位十六进制 SHA-256', { mono: true });
    const fileInput = el('input', { class: 'file-input', type: 'file' });
    fileInput.addEventListener('change', async () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      try {
        const hash = await sha256Hex(await file.arrayBuffer());
        hashInput.value = hash;
        toast(`已计算 SHA-256：${hash.slice(0, 16)}…`, 'ok');
      } catch (error) {
        toast(`计算失败：${error.message}`, 'danger');
      }
    });
    return el(
      'div',
      { class: 'stack-tight' },
      field(required ? '单证哈希 *' : '单证哈希（报关 / 保税环节必填）', hashInput, true),
      el(
        'label',
        { class: 'file-row' },
        el('span', { class: 'form-label' }, '选择文件自动计算哈希'),
        fileInput,
      ),
    );
  }

  /* ---------- 四类表单 ---------- */

  function buildForm() {
    Object.keys(controls).forEach((key) => delete controls[key]);
    baseline = null;

    if (currentType === 'ASSET_REGISTER') {
      return el(
        'div',
        { class: 'form-grid' },
        field('商品编号 *', input('assetId', 'FTZ-TH-2026-0004')),
        field('商品名称 *', input('name', '泰国金枕头榴莲干')),
        field('原产地 *', input('origin', '泰国 · 尖竹汶府')),
        field('原产国', input('originCountry', '泰国 (TH)')),
        field('供应商', input('supplier', 'Thai Fruit Export Co., Ltd.')),
        field('规格', input('spec', '100g/袋 · 24袋/箱')),
        field('批次号', input('batchNo', 'TH-CT-2026-1201')),
        field('HS 编码', input('hsCode', '0813.40.00')),
      );
    }

    if (currentType === 'STAGE_RECORD') {
      const stageSelect = el(
        'select',
        { class: 'field-input' },
        ...STAGE_OPTIONS.map(([value, label]) => el('option', { value }, label)),
      );
      controls.stage = stageSelect;
      return el(
        'div',
        null,
        el(
          'div',
          { class: 'form-grid' },
          field('商品编号 *', input('assetId', 'FTZ-MY-2026-0001', { list: assetListId })),
          field('环节 *', stageSelect),
          field('所在地点', input('location', '洋浦港保税仓')),
          field('备注', input('note', '可选')),
        ),
        hashField(false),
      );
    }

    if (currentType === 'EVIDENCE_ANCHOR') {
      return el(
        'div',
        null,
        el(
          'div',
          { class: 'form-grid' },
          field('商品编号 *', input('assetId', 'FTZ-MY-2026-0001', { list: assetListId })),
          field('单证类型 *', input('docType', '抽检报告 / 原产地证书')),
          field('单证编号', input('docNo', '可选')),
          field('签发机构', input('issuer', '如：海南省市场监督管理局')),
          field('备注', input('note', '可选'), true),
        ),
        hashField(true),
      );
    }

    const loadBtn = Button({
      label: '载入当前登记信息',
      size: 'sm',
      variant: 'ghost',
      onClick: async () => {
        const id = controls.assetId?.value.trim();
        if (!id) {
          toast('请先填写商品编号', 'warn');
          return;
        }
        loadBtn.disabled = true;
        loadBtn.textContent = '载入中…';
        try {
          const data = await api.asset(id);
          if (!data.ok) {
            toast(data.error ?? '未找到该商品', 'warn');
            return;
          }
          baseline = data.asset;
          AMEND_FIELDS.forEach(([key]) => {
            if (controls[key]) controls[key].value = data.asset[key] ?? '';
          });
          toast(`已载入「${data.asset.name}」的当前登记信息`, 'ok');
        } catch (error) {
          toast(`载入失败：${error.message}`, 'danger');
        } finally {
          loadBtn.disabled = false;
          loadBtn.textContent = '载入当前登记信息';
        }
      },
    });

    return el(
      'div',
      null,
      el(
        'div',
        { class: 'form-grid' },
        field('商品编号 *', input('assetId', 'FTZ-MY-2026-0001', { list: assetListId })),
        field('先载入当前值，避免误改其它字段', loadBtn, true),
        ...AMEND_FIELDS.map(([key, label]) => field(label, input(key, ''))),
        field('更正原因（会一并上链）', input('reason', '如：供应商名称录入有误'), true),
      ),
      Note('链上不删除、只追加：提交后会多出一笔 ASSET_AMEND 交易，旧值与原因全部留痕，可在「商品溯源」页看到完整修订历史。'),
    );
  }

  function renderForm() {
    paint(formArea, buildForm());
  }

  /* ---------- 拒绝记录 ---------- */

  function renderRejects() {
    const node = members.find((member) => member.nodeId === nodeId);
    const list = (node?.rejected ?? []).slice(0, 6);
    if (!list.length) {
      paint(rejectBox, el('p', { class: 'mini-empty' }, '该节点暂无被拒绝的交易'));
      return;
    }
    rejectBox.replaceChildren(
      ...list.map((reject) =>
        el(
          'div',
          { class: 'reject-row' },
          el('span', { class: 'reject-text' }, ERROR_HINT[reject.code] ?? reject.error),
          el(
            'span',
            { class: 'reject-meta' },
            el('code', null, reject.code ?? ''),
            reject.actor ? el('span', null, reject.actor) : null,
          ),
        ),
      ),
    );
  }

  function setNode(id) {
    nodeId = id;
    nodeList.querySelectorAll('.node-item').forEach((item) => item.classList.toggle('is-active', item.dataset.node === id));
    const node = members.find((member) => member.nodeId === id);
    signerHint.textContent = `签署方：${node?.name ?? ''}（${node?.roleName ?? ''}）`;
    renderRejects();
  }

  /* ---------- 节点列表 ---------- */

  const nodeList = el(
    'div',
    { class: 'node-list' },
    ...members.map((member) => {
      const item = el(
        'button',
        { type: 'button', class: ['node-item', member.nodeId === nodeId ? 'is-active' : null], dataset: { node: member.nodeId } },
        el(
          'span',
          { class: 'node-name' },
          el('i', { class: 'color-chip', style: { background: member.color ?? '#1b4f81' } }),
          member.name,
          Tag(member.nodeId, 'muted'),
        ),
        el('span', { class: 'node-role' }, member.roleName ?? ''),
        el('span', { class: 'node-ability' }, member.ability ?? ''),
      );
      item.addEventListener('click', () => setNode(member.nodeId));
      return item;
    }),
  );

  /* ---------- 提交 ---------- */

  const value = (key) => controls[key]?.value?.trim() ?? '';

  function collect() {
    if (currentType === 'ASSET_REGISTER') {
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
    if (currentType === 'ASSET_AMEND') {
      const changes = {};
      AMEND_FIELDS.forEach(([key]) => {
        const next = value(key);
        if (baseline && next === String(baseline[key] ?? '')) return;
        if (!baseline && next === '') return;
        changes[key] = next;
      });
      return { type: 'ASSET_AMEND', assetId: value('assetId'), payload: { changes, reason: value('reason') } };
    }
    if (currentType === 'STAGE_RECORD') {
      return {
        type: 'STAGE_RECORD',
        assetId: value('assetId'),
        stage: controls.stage?.value,
        evidenceHash: value('evidenceHash') || null,
        payload: { location: value('location'), note: value('note') },
      };
    }
    return {
      type: 'EVIDENCE_ANCHOR',
      assetId: value('assetId'),
      evidenceHash: value('evidenceHash') || null,
      payload: { docType: value('docType'), docNo: value('docNo'), issuer: value('issuer'), note: value('note') },
    };
  }

  function showResult(result) {
    if (!result.ok) {
      paint(
        resultArea,
        ResultBox({
          kind: 'fail',
          title: '交易被合约拒绝，未进入账本',
          pairs: [
            ['错误码', el('code', { class: 'text-danger' }, result.code ?? 'E_UNKNOWN')],
            ['拒绝原因', result.error ?? ''],
            ['拦截位置', '链码 traceability.applyTx（各节点独立执行）'],
            ['签署节点', `${members.find((m) => m.nodeId === nodeId)?.name ?? ''}`],
          ],
          hint: ERROR_HINT[result.code] ?? '请检查请求参数',
        }),
      );
      return;
    }

    paint(
      resultArea,
      ResultBox({
        kind: 'pass',
        title: '交易已被联盟接受，等待共识出块',
        pairs: [
          ['签署节点', `${result.signer?.name ?? ''} · ${result.signer?.role ?? ''}`],
          ['交易号', Hash({ value: result.txId, head: 20, tail: 12 })],
          ['交易池', `${result.mempool ?? 0} 笔待打包`],
          ['确认状态', el('span', { 'data-field': 'confirm' }, '出块中…')],
        ],
      }),
    );

    const target = resultArea.querySelector('[data-field="confirm"]');
    (async () => {
      try {
        const before = (await api.network()).chain.height;
        for (let i = 0; i < 30; i += 1) {
          await new Promise((resolve) => window.setTimeout(resolve, 250));
          const now = (await api.network()).chain.height;
          if (now > before) {
            if (target) {
              target.textContent = `已写入区块 #${now}`;
              target.classList.add('text-ok');
            }
            return;
          }
        }
        if (target) target.textContent = '等待出块超时，请到区块浏览器确认';
      } catch {
        if (target) target.textContent = '确认状态获取失败';
      }
    })();
  }

  const submitBtn = Button({ label: '签名并广播', variant: 'primary', onClick: () => submit() });
  const resetBtn = Button({ label: '重置表单', variant: 'ghost', onClick: () => { renderForm(); resultArea.replaceChildren(); } });

  async function submit() {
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

    submitBtn.disabled = true;
    try {
      const result = await api.tx({ nodeId, ...request });
      showResult(result);
      if (result.ok) {
        toast('交易已广播', 'ok');
        try {
          assets = (await api.assets()).assets ?? [];
        } catch {
          /* 列表刷新失败不影响主流程 */
        }
      }
      await refreshMembers();
    } catch (error) {
      toast(`提交失败：${error.message}`, 'danger');
    } finally {
      submitBtn.disabled = false;
    }
  }

  async function refreshMembers() {
    try {
      const latest = await api.network();
      latest.nodes.forEach((node, index) => {
        if (members[index]) members[index] = node;
      });
      renderRejects();
    } catch {
      /* 轮询失败静默 */
    }
  }

  async function runDemo(kind) {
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
    setNode(demo.node);
    try {
      const result = await api.tx({ nodeId: demo.node, ...demo.body });
      showResult(result);
      await refreshMembers();
      toast(result.ok ? '该请求竟然通过了' : '请求已被合约拒绝', result.ok ? 'ok' : 'warn');
    } catch (error) {
      toast(`演示失败：${error.message}`, 'danger');
    }
  }

  /* ---------- 组装 ---------- */

  const typeTabs = Segmented({
    options: TX_TYPES.map((type) => ({ value: type, label: TX_LABEL[type] })),
    value: currentType,
    onChange: (next) => {
      currentType = next;
      renderForm();
      resultArea.replaceChildren();
    },
  });

  const page = el(
    'div',
    { class: 'console-layout' },
    el(
      'div',
      { class: 'stack' },
      Panel({
        title: '签署节点',
        subtitle: '交易由该节点私钥签名',
        body: nodeList,
        flush: true,
        className: 'panel-nodes',
      }),
      Panel({
        title: '被拒绝的交易',
        subtitle: '链上合约给出的拒绝理由',
        body: rejectBox,
        flush: true,
        className: 'panel-rejects',
      }),
    ),
    el(
      'div',
      { class: 'stack' },
      Panel({
        title: '发起交易',
        subtitle: '',
        actions: signerHint,
        body: el(
          'div',
          null,
          el('div', { class: 'seg-row' }, typeTabs),
          formArea,
          el('div', { class: 'row mt12' }, submitBtn, resetBtn),
          resultArea,
        ),
      }),
      Panel({
        title: '一键复现四类拒绝',
        subtitle: '点击即提交，观察合约如何拦截',
        body: el(
          'div',
          null,
          el(
            'div',
            { class: 'row is-tight' },
            ...DEMOS.map((demo) =>
              Button({
                label: demo.label,
                size: 'sm',
                variant: 'ghost',
                title: demo.desc,
                onClick: () => runDemo(demo.key),
              }),
            ),
          ),
          Note(
            '这四类请求都由网关原样转发，网关不持有私钥、也不做业务判断。拦截发生在链上合约里：每个节点执行交易时都会独立跑一遍同样的规则，因此不存在「绕过某一台服务器」的可能。',
          ),
        ),
      }),
    ),
  );

  paint(root, el('div', null, page, assetOptions));
  renderForm();
  setNode(nodeId);

  /* ---------- 深链预填 ---------- */

  if (prefill.assetId) {
    const input = controls.assetId;
    if (input) input.value = prefill.assetId;
  }
  if (prefill.stage && controls.stage) controls.stage.value = prefill.stage;
  if (prefill.type === 'ASSET_AMEND' && prefill.assetId) {
    formArea.querySelector('.form-grid .btn')?.click();
  }
  if (prefill.assetId) toast(`已为 ${prefill.assetId} 预填表单`, 'info');

  const timer = window.setInterval(refreshMembers, 6000);
  return () => window.clearInterval(timer);
}
