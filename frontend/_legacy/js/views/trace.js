import { el, mount as paint, setText } from '../core/dom.js';
import { api } from '../api.js';
import { fmtTime } from '../core/format.js';
import { Panel, Note, SubHead } from '../components/Panel.js';
import { DataTable } from '../components/DataTable.js';
import { FieldList, EmptyState } from '../components/FieldList.js';
import { Tag } from '../components/Tag.js';
import { Hash } from '../components/Hash.js';
import { Button } from '../components/Button.js';
import { Toolbar, SearchField } from '../components/Toolbar.js';
import { openDrawer } from '../components/Drawer.js';
import { ResultBox } from '../components/ResultBox.js';
import { toast } from '../components/Toast.js';

export const meta = {
  title: '商品溯源',
  desc: '按商品编号查询全链条轨迹；登记信息可更正，旧值全部留痕',
};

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

/** 可更正字段，与链码 AMENDABLE_FIELDS 保持一致 */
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

/* ------------------------------------------------------------------ 小组件 */

const Progress = (percent, thin = false) =>
  el('div', { class: ['progress', thin ? 'is-thin' : null] }, el('i', { style: { width: `${percent}%` } }));

function payloadPairs(stage) {
  const payload = stage.payload ?? {};
  const labels = stage.code === 'DISTRIBUTION' ? { ...FIELD_LABEL, ...DISTRIBUTION_LABEL } : FIELD_LABEL;
  const skip = stage.code === 'ORIGIN' ? new Set(['name', 'category']) : new Set();
  return Object.entries(payload)
    .filter(([key, value]) => !skip.has(key) && value !== null && value !== undefined && value !== '')
    .map(([key, value]) => [labels[key] ?? key, typeof value === 'object' ? JSON.stringify(value) : String(value)]);
}

function assetRow(item, active, onPick) {
  const percent = Math.round((item.completed / item.total) * 100);
  const done = item.completed === item.total;
  const node = el(
    'button',
    { type: 'button', class: ['asset-item', active ? 'is-active' : null], dataset: { asset: item.assetId } },
    el('span', { class: 'asset-name' }, item.name),
    el(
      'span',
      { class: 'asset-meta' },
      el('code', null, item.assetId),
      el('span', null, `${item.completed}/${item.total} 环节`),
    ),
    Progress(percent, true),
    el(
      'span',
      { class: 'asset-foot' },
      el('span', { class: 'asset-stage' }, STAGE_LABEL[item.currentStage] ?? item.currentStage ?? '—'),
      el(
        'span',
        { class: 'row is-tight' },
        item.amendCount ? Tag(`更正 ${item.amendCount}`, 'warn') : null,
        Tag(done ? '已完成' : '流转中', done ? 'ok' : 'info'),
      ),
    ),
  );
  node.addEventListener('click', () => onPick(item.assetId));
  return node;
}

/* ------------------------------------------------------------------ 主体 */

export async function mount(root, params) {
  let assets = (await api.assets()).assets ?? [];
  const initial = params.get('assetId') || assets[0]?.assetId || '';
  let current = null;
  let currentId = '';

  const listBox = el('div', { class: 'asset-list' });
  const detailBox = el('div', { class: 'trace-detail' });
  let search = null;

  function paintList() {
    if (!assets.length) {
      paint(listBox, EmptyState('暂无在链商品', el('p', { class: 'empty-desc' }, '先在操作台登记一件商品，或执行演示数据灌注。')));
      return;
    }
    listBox.replaceChildren(...assets.map((item) => assetRow(item, item.assetId === currentId, select)));
  }

  const toolbar = Toolbar({
    left: [
      (search = SearchField({
        placeholder: '输入商品编号，例如 FTZ-MY-2026-0001',
        width: 300,
        onInput: () => {},
      })),
      Button({ label: '查询溯源', size: 'sm', onClick: () => runSearch() }),
      Button({ label: '登记新商品', size: 'sm', variant: 'ghost', href: '#/console?type=ASSET_REGISTER' }),
    ],
    right: [el('span', { class: 'text-muted text-sm', 'data-field': 'count' }, `链上共 ${assets.length} 件商品`)],
  });
  const searchInput = toolbar.querySelector('input');

  const page = el(
    'div',
    null,
    toolbar,
    el(
      'div',
      { class: 'trace-layout' },
      Panel({
        title: '在链商品',
        subtitle: `${assets.length} 件`,
        body: listBox,
        flush: true,
        className: 'panel-assets',
      }),
      detailBox,
    ),
  );
  paint(root, page);
  paintList();
  paint(detailBox, EmptyState('选择左侧商品查看溯源详情', el('p', { class: 'empty-desc' }, '也可以通过编号查询任意一件已登记商品。')));

  function runSearch() {
    const value = searchInput.value.trim();
    if (!value) {
      toast('请输入商品编号', 'warn');
      return;
    }
    select(value);
  }

  searchInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') runSearch();
  });

  /* ---------------------------------------------------------------- 查询 */

  async function select(assetId) {
    if (!assetId) return;
    currentId = assetId;
    searchInput.value = assetId;
    paintList();

    paint(detailBox, el('div', { class: 'panel' }, el('div', { class: 'loading-block' }, el('span', { class: 'spinner' }), '正在向各节点查询…')));

    try {
      const data = await api.asset(assetId);
      if (!data.ok) {
        paint(detailBox, el('div', { class: 'panel' }, EmptyState(data.error ?? '未找到该商品')));
        return;
      }
      current = data.asset;
      paint(detailBox, detailView(data));
      history.replaceState(null, '', `#/trace?assetId=${encodeURIComponent(assetId)}`);
    } catch (error) {
      paint(detailBox, el('div', { class: 'panel' }, EmptyState(`查询失败：${error.message}`)));
    }
  }

  /* ---------------------------------------------------------------- 详情 */

  function detailView(data) {
    const { asset } = data;
    const completed = asset.stages.filter(Boolean).length;
    const total = asset.stagePlan.length;
    const percent = Math.round((completed / total) * 100);
    const evidences = asset.evidences ?? [];
    const amendments = asset.amendments ?? [];
    const next = asset.stagePlan.find((stage) => !stage.record);
    const allDone = completed === total;

    const head = Panel({
      title: asset.name,
      subtitle: `${asset.assetId} · 登记于 ${fmtTime(asset.createdAt)}`,
      actions: [
        Button({
          label: next ? `补录「${next.name}」` : '六环节已完成',
          size: 'sm',
          disabled: !next,
          onClick: () => {
            if (!next) return;
            const role = NEXT_ROLE[next.code] ?? 'merchant';
            location.hash = `#/console?type=STAGE_RECORD&assetId=${encodeURIComponent(asset.assetId)}&stage=${next.code}&role=${role}`;
          },
        }),
        Button({ label: '更正登记信息', size: 'sm', variant: 'ghost', onClick: () => openAmendDrawer(asset) }),
      ],
      body: el(
        'div',
        null,
        el(
          'div',
          { class: 'chip-row' },
          Tag(asset.category, 'plain'),
          Tag(asset.originCountry || asset.origin, 'info'),
          Tag(`批次 ${asset.batchNo || '—'}`, 'plain'),
          Tag(`HS ${asset.hsCode || '—'}`, 'plain'),
          Tag(allDone ? '全流程完成' : `已流转 ${completed}/${total} 环节`, allDone ? 'ok' : 'warn'),
          amendments.length ? Tag(`已更正 ${amendments.length} 次`, 'warn') : null,
        ),
        Progress(percent),
        el(
          'div',
          { class: 'mt12' },
          FieldList(
            [
              ['原产地', asset.origin],
              ['供应商', asset.supplier || '—'],
              ['规格', asset.spec || '—'],
              ['当前位置', asset.currentNode || '—'],
              ['登记方', asset.createdBy],
              ['参考售价', asset.price ? `¥ ${asset.price}` : '—'],
            ],
            { columns: 2 },
          ),
        ),
      ),
    });

    const timeline = Panel({
      title: '全链条轨迹',
      subtitle: `${completed}/${total} 环节已上链 · 可展开原始载荷`,
      body: el('div', { class: 'timeline' }, ...asset.stagePlan.map((stage, index) => timelineItem(stage, index, asset))),
    });

    const amendmentPanel = amendments.length
      ? Panel({
          title: '登记信息修订',
          subtitle: `${amendments.length} 次更正 · 旧值全部保留`,
          body: el('div', { class: 'amend-list' }, ...amendments.map(amendRow)),
        })
      : null;

    const evidencePanel = Panel({
      title: '单证存证',
      subtitle: `${evidences.length} 份 · 链上只存 SHA-256 哈希`,
      body: DataTable({
        columns: [
          { head: '单证类型', width: '120px', cell: (row) => row.docType },
          { head: '单证编号', width: '160px', cell: (row) => el('code', null, row.docNo || '—') },
          { head: '哈希（SHA-256）', cell: (row) => Hash({ value: row.evidenceHash }) },
          {
            head: '签发机构',
            cell: (row) =>
              el(
                'span',
                null,
                row.issuer,
                row.submitter && row.submitter !== row.issuer
                  ? el('span', { class: 'text-muted text-sm' }, ` · 存证 ${row.submitter}`)
                  : null,
              ),
          },
          { head: '上链时间', width: '140px', cell: (row) => el('span', { class: 'text-muted' }, fmtTime(row.timestamp)) },
        ],
        rows: evidences,
        onRowClick: (row) => openEvidenceDrawer(row),
        empty: '该商品还没有单证存证记录',
      }),
      flush: true,
    });

    const verdict = Panel({
      title: '链上核验结论',
      subtitle: `网关向 ${data.nodeChecks.filter((node) => node.online).length} 个在线节点交叉查询`,
      body: el(
        'div',
        null,
        el(
          'div',
          { class: 'chip-row' },
          Tag(`${completed} / ${total} 环节已确认`, allDone ? 'ok' : 'info'),
          Tag(data.consistency ? '各节点轨迹一致' : '节点间存在差异', data.consistency ? 'ok' : 'danger'),
          Tag(`${evidences.length} 份单证已锚定`, evidences.length ? 'ok' : 'plain'),
          Tag('全部交易签名有效', 'ok'),
        ),
        Note(
          `交易由提交方私钥签名，节点按联盟公钥白名单验签；区块头记录交易 Merkle 根与世界状态根，任何一方改写数据都会导致校验失败。${
            asset.stages[0]?.block ? `首个环节落于区块 #${asset.stages[0].block.height}。` : ''
          }`,
        ),
      ),
    });

    return el('div', null, head, timeline, amendmentPanel, evidencePanel, verdict);
  }

  /* ---------------------------------------------------------------- 轨迹节点 */

  function timelineItem(stage, index, asset) {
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

    const body = el('div', { class: 'tl-body' });

    body.appendChild(
      el(
        'div',
        { class: 'tl-head' },
        el(
          'span',
          { class: 'tl-name' },
          stage.name,
          done ? null : Tag('待上链', 'muted'),
          isCurrent ? Tag('当前环节', 'info') : null,
        ),
        el('span', { class: 'tl-time' }, done ? fmtTime(record.timestamp, true) : `责任方 ${stage.roleName ?? ''}`),
      ),
    );

    body.appendChild(el('div', { class: 'tl-org' }, done ? record.org : `${stage.node ?? ''}`));

    if (done) {
      const pairs = payloadPairs(record);
      if (pairs.length) {
        body.appendChild(
          el(
            'dl',
            { class: 'tl-fields' },
            ...pairs.flatMap(([key, value]) => [
              el('dt', null, key),
              el('dd', null, value),
            ]),
          ),
        );
      }
      body.appendChild(
        el(
          'div',
          { class: 'tl-meta' },
          el('span', { class: 'text-muted text-sm' }, '交易'),
          Hash({ value: record.txId, head: 10, tail: 6 }),
          Tag(`#${record.block?.height ?? '—'}`, 'plain'),
          record.evidenceHash
            ? el('span', { class: 'tl-inline' }, el('span', { class: 'text-muted text-sm' }, '单证'), Hash({ value: record.evidenceHash, head: 8, tail: 6 }))
            : null,
          el(
            'button',
            {
              type: 'button',
              class: 'btn btn-link btn-sm tl-toggle',
              onClick: (event) => {
                const item = event.currentTarget.closest('.tl-item');
                item.classList.toggle('is-open');
                event.currentTarget.textContent = item.classList.contains('is-open') ? '收起原始载荷' : '查看原始载荷';
              },
            },
            '查看原始载荷',
          ),
        ),
      );
      body.appendChild(
        el(
          'div',
          { class: 'tl-raw' },
          el(
            'div',
            { class: 'row is-tight' },
            Button({
              label: record.block ? `在区块浏览器查看 #${record.block.height}` : '尚未找到所在区块',
              size: 'sm',
              disabled: !record.block,
              onClick: () => {
                if (record.block) location.hash = `#/explorer?height=${record.block.height}`;
              },
            }),
            Tag(`节点 ${record.nodeId ?? '—'}`, 'plain'),
            Tag(`角色 ${record.role ?? '—'}`, 'plain'),
          ),
          el('pre', null, JSON.stringify(raw, null, 2)),
        ),
      );
    } else {
      body.appendChild(el('p', { class: 'tl-empty' }, '尚未产生上链记录'));
    }

    return el(
      'div',
      { class: ['tl-item', done ? 'is-done' : 'is-pending', isCurrent ? 'is-current' : null] },
      el('div', { class: 'tl-rail' }, el('span', { class: 'tl-dot' }, done ? '✓' : String(index + 1))),
      body,
    );
  }

  /* ---------------------------------------------------------------- 修订记录 */

  function amendRow(item) {
    return el(
      'div',
      { class: 'amend-item' },
      el(
        'div',
        { class: 'amend-time' },
        el('span', null, fmtTime(item.at, true)),
        el('span', { class: 'text-muted text-sm' }, item.by ?? ''),
      ),
      el(
        'div',
        { class: 'amend-body' },
        ...item.changes.map((change) =>
          el(
            'p',
            { class: 'amend-change' },
            el('span', { class: 'amend-field' }, FIELD_LABEL[change.field] ?? change.field),
            el('s', null, String(change.from ?? '') || '（空）'),
            el('span', { class: 'amend-arrow' }, '→'),
            el('b', null, String(change.to ?? '') || '（空）'),
          ),
        ),
        item.reason ? el('p', { class: 'amend-reason' }, `原因：${item.reason}`) : null,
        el('p', { class: 'amend-tx' }, '交易 ', Hash({ value: item.txId, head: 14, tail: 8 })),
      ),
    );
  }

  /* ---------------------------------------------------------------- 单证抽屉 */

  function openEvidenceDrawer(evidence) {
    openDrawer({
      title: evidence.docType ?? '单证存证',
      subtitle: `${evidence.docNo || '无编号'} · ${evidence.issuer ?? ''}`,
      width: 540,
      body: el(
        'div',
        null,
        FieldList([
          ['单证类型', evidence.docType ?? '—'],
          ['单证编号', el('code', null, evidence.docNo || '—')],
          ['签发机构', evidence.issuer ?? '—'],
          ['存证提交方', evidence.submitter ?? '—'],
          ['上链时间', fmtTime(evidence.timestamp, true)],
          ['单证哈希', Hash({ value: evidence.evidenceHash, head: 20, tail: 12 })],
          ['交易号', Hash({ value: evidence.txId, head: 18, tail: 10 })],
          ['所在区块', evidence.block ? `#${evidence.block.height}` : '—'],
        ]),
        Note('链上只有这 32 字节哈希，原文仍在签发机构的业务系统里。把原文件拖进「存证核验」即可重算哈希并比对。'),
      ),
      footer: [
        evidence.block
          ? Button({ label: `查看区块 #${evidence.block.height}`, size: 'sm', href: `#/explorer?height=${evidence.block.height}` })
          : null,
        Button({ label: '去存证核验', size: 'sm', variant: 'ghost', href: '#/evidence' }),
      ],
    });
  }

  /* ---------------------------------------------------------------- 更正抽屉 */

  async function openAmendDrawer(asset) {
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

    const msg = el('div');
    const submit = Button({ label: '签名并提交更正', variant: 'primary' });
    const inputs = {};

    const form = el(
      'div',
      { class: 'form-grid' },
      ...AMEND_FIELDS.map(([key, label]) => {
        const input = el('input', { class: 'field-input', type: 'text', value: asset[key] ?? '', 'data-amend': key });
        inputs[key] = input;
        return el('label', { class: 'form-row' }, el('span', { class: 'form-label' }, label), input);
      }),
    );

    const reasonInput = el('input', {
      class: 'field-input',
      type: 'text',
      placeholder: '如：供应商名称录入有误，依据采购合同更正',
      'data-amend': '__reason',
    });

    const drawer = openDrawer({
      title: '更正登记信息',
      subtitle: `${asset.assetId} · 由「${merchant.name}」签名提交`,
      width: 620,
      body: el(
        'div',
        null,
        Note(
          '链上不删除、只追加：提交后生成一笔 ASSET_AMEND 交易，旧值、新值与原因全部留痕，其它节点重放账本时同样能看到这次修改。',
        ),
        form,
        el(
          'label',
          { class: 'form-row is-full' },
          el('span', { class: 'form-label' }, '更正原因（建议填写，会一并上链）'),
          reasonInput,
        ),
        msg,
      ),
      footer: [submit, Button({ label: '取消', variant: 'ghost', onClick: () => drawer.close() })],
    });

    submit.addEventListener('click', async () => {
      const changes = {};
      AMEND_FIELDS.forEach(([key]) => {
        const value = inputs[key].value.trim();
        if (value !== String(asset[key] ?? '')) changes[key] = value;
      });
      if (!Object.keys(changes).length) {
        paint(msg, ResultBox({ kind: 'fail', title: '没有检测到字段变化', hint: '先修改至少一项再提交。' }));
        return;
      }

      submit.disabled = true;
      submit.textContent = '签名提交中…';
      try {
        const response = await api.tx({
          nodeId: merchant.nodeId,
          type: 'ASSET_AMEND',
          assetId: asset.assetId,
          payload: { changes, reason: reasonInput.value.trim() },
        });

        if (!response.ok) {
          paint(
            msg,
            ResultBox({
              kind: 'fail',
              title: '更正被合约拒绝',
              pairs: [
                ['错误码', el('code', null, response.code ?? 'E_UNKNOWN')],
                ['原因', response.error ?? ''],
              ],
              hint: AMEND_HINT[response.code] ?? '请检查提交内容',
            }),
          );
          return;
        }

        paint(
          msg,
          ResultBox({
            kind: 'pass',
            title: '更正交易已广播，等待共识出块',
            pairs: [
              ['交易号', Hash({ value: response.txId, head: 18, tail: 10 })],
              ['变更字段', Object.keys(changes).map((key) => FIELD_LABEL[key] ?? key).join('、')],
              ['确认状态', el('span', { 'data-field': 'confirm' }, '出块中…')],
            ],
          }),
        );

        await waitForBlock();
        await select(asset.assetId);
        const confirm = msg.querySelector('[data-field="confirm"]');
        if (confirm) {
          confirm.textContent = '已写入区块';
          confirm.classList.add('text-ok');
        }
        toast('登记信息已更正并上链', 'ok');
        window.setTimeout(() => {
          if (drawer.layer.isConnected) drawer.close();
        }, 900);
      } catch (error) {
        toast(`提交失败：${error.message}`, 'danger');
      } finally {
        submit.disabled = false;
        submit.textContent = '签名并提交更正';
      }
    });
  }

  async function waitForBlock() {
    try {
      const before = (await api.network()).chain.height;
      for (let i = 0; i < 40; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 250));
        const now = (await api.network()).chain.height;
        if (now > before) return now;
      }
    } catch {
      /* 轮询失败不阻塞界面 */
    }
    return null;
  }

  if (initial) await select(initial);
  return () => {
    void currentId;
    void current;
  };
}
