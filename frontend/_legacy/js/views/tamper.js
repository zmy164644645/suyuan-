import { el, mount as paint } from '../core/dom.js';
import { api } from '../api.js';
import { short } from '../core/format.js';
import { Panel, Note } from '../components/Panel.js';
import { DataTable } from '../components/DataTable.js';
import { Tag } from '../components/Tag.js';
import { Button } from '../components/Button.js';
import { Select, Field } from '../components/Toolbar.js';
import { EmptyState } from '../components/FieldList.js';
import { toast } from '../components/Toast.js';

export const meta = {
  title: '篡改演示',
  desc: '直接改写某个节点的账本数据，看全网如何用密码学把它揪出来',
};

const MODE_NAME = {
  payload: '只改业务字段，不动哈希（隐蔽篡改）',
  rehash: '改字段并重算本块哈希（高级伪造）',
};

/* ------------------------------------------------------------------ 审计卡片 */

function auditCard(node, onPick, onRestore) {
  const level = !node.online ? 'danger' : node.valid ? 'ok' : 'danger';
  const card = el(
    'div',
    { class: ['audit-card', `is-${level}`, 'is-clickable'], dataset: { node: node.nodeId }, tabindex: '0', role: 'button' },
    el(
      'div',
      { class: 'audit-head' },
      el('span', { class: 'audit-name' }, node.name),
      Tag(node.online ? (node.valid ? '校验通过' : '校验失败') : '离线', level),
    ),
    el(
      'dl',
      { class: 'audit-kv' },
      el('dt', null, '高度'),
      el('dd', null, node.online ? String(node.height ?? '—') : '—'),
      el('dt', null, '状态根'),
      el('dd', { class: 'is-mono' }, node.stateRoot ? short(node.stateRoot, 10, 6) : '—'),
      el('dt', null, '全链'),
      el(
        'dd',
        { class: node.valid ? 'text-ok' : 'text-danger' },
        node.online ? (node.valid ? `${node.checkedBlocks} 块一致` : node.errors?.[0]?.error ?? node.error ?? '异常') : '不可达',
      ),
    ),
    el(
      'div',
      { class: 'audit-foot' },
      Button({
        label: '同步恢复',
        size: 'sm',
        variant: 'ghost',
        onClick: (event) => {
          event.stopPropagation();
          onRestore(node.nodeId, event.currentTarget);
        },
      }),
    ),
  );
  card.addEventListener('click', () => onPick(node.nodeId));
  card.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') onPick(node.nodeId);
  });
  return card;
}

/* ------------------------------------------------------------------ 主体 */

export async function mount(root) {
  const [network, blockList] = await Promise.all([api.network(), api.blocks({ limit: 60 })]);
  const nodes = network.nodes;
  const candidates = (blockList.blocks ?? []).filter((block) => block.height > 0 && block.txCount > 0);

  let nodeId = nodes[3]?.nodeId ?? nodes[0]?.nodeId ?? 'peer0';
  const report = el('div', { class: 'stack' });

  /* ---------- 节点选择 ---------- */
  const chipNodes = new Map();
  const chipRow = el(
    'div',
    { class: 'pick-row' },
    ...nodes.map((node) => {
      const chip = el(
        'button',
        { type: 'button', class: ['pick', node.nodeId === nodeId ? 'is-active' : null], dataset: { node: node.nodeId } },
        el('i', { class: 'color-chip', style: { background: node.color ?? '#1b4f81' } }),
        node.name,
      );
      chip.addEventListener('click', () => pickNode(node.nodeId));
      chipNodes.set(node.nodeId, chip);
      return chip;
    }),
  );

  function pickNode(id) {
    nodeId = id;
    chipNodes.forEach((chip, key) => chip.classList.toggle('is-active', key === id));
  }

  /* ---------- 表单 ---------- */
  const blockSelect = Select({
    options: candidates.map((block) => ({
      value: block.height,
      label: `#${block.height} · ${block.txCount} 笔交易 · ${short(block.hash, 10, 6)}`,
    })),
    value: candidates[0]?.height,
    width: 300,
    ariaLabel: '选择要篡改的区块',
  });

  const modeSelect = Select({
    options: [
      { value: 'payload', label: MODE_NAME.payload },
      { value: 'rehash', label: MODE_NAME.rehash },
    ],
    value: 'payload',
    width: 320,
    ariaLabel: '篡改方式',
  });

  const tamperBtn = Button({ label: '执行篡改', variant: 'danger', onClick: () => doTamper() });
  const restoreBtn = Button({ label: '从联盟同步恢复', variant: 'ghost', onClick: () => doRestore() });
  const auditBtn = Button({ label: '重新全节点审计', variant: 'ghost', onClick: () => doAudit() });

  const consolePanel = Panel({
    title: '篡改实验台',
    subtitle: '实验仅在本机演示环境执行，不影响其它节点',
    body: el(
      'div',
      null,
      el(
        'div',
        { class: 'step' },
        el('span', { class: 'step-no' }, '①'),
        el('span', { class: 'step-text' }, '选择要篡改的节点（模拟某个联盟成员作恶）'),
      ),
      chipRow,
      el(
        'div',
        { class: 'step' },
        el('span', { class: 'step-no' }, '②'),
        el('span', { class: 'step-text' }, '选择区块与篡改方式'),
      ),
      el(
        'div',
        { class: 'form-inline' },
        Field('区块', blockSelect),
        Field('方式', modeSelect),
      ),
      el('div', { class: 'row mt12' }, tamperBtn, restoreBtn, auditBtn),
      Note(
        '篡改期间该节点会暂停自动修复，方便观察现象。点「从联盟同步恢复」可验证自愈能力：节点发现本地账本非法后，会向多数派重新拉取并逐块校验，只有整条链通过才替换本地数据。',
      ),
    ),
  });

  paint(root, el("div", null, consolePanel, report));

  /* ---------------------------------------------------------------- 审计 */

  async function doAudit() {
    paint(report, el('div', { class: 'panel' }, el('div', { class: 'loading-block' }, el('span', { class: 'spinner' }), '正在逐块重算哈希、签名与状态根…')));
    try {
      const audit = await api.audit();
      paint(report, auditPanel(audit));
    } catch (error) {
      paint(report, el('div', { class: 'panel' }, EmptyState(`审计失败：${error.message}`)));
    }
  }

  function auditPanel(audit) {
    const summary = audit.summary;
    return Panel({
      title: '全网审计',
      subtitle: '逐块重算哈希、签名与世界状态根',
      actions: Tag(
        summary.unified ? '状态根全网统一' : '状态根出现分歧',
        summary.unified ? 'ok' : 'danger',
      ),
      body: el(
        'div',
        null,
        el(
          'div',
          { class: 'audit-grid' },
          ...(audit.nodes ?? []).map((node) =>
            auditCard(node, (id) => {
              pickNode(id);
              toast(`已选中节点 ${id}，可执行篡改或同步恢复`, 'info');
            }, restoreNode),
          ),
        ),
        el(
          'div',
          { class: 'chip-row mt12' },
          Tag(`校验通过 ${summary.valid}/${summary.online}`, summary.valid === summary.online ? 'ok' : 'warn'),
          Tag(`高度集合 {${summary.heights.join(', ')}}`, 'plain'),
          Tag('点卡片可选中节点','muted'),
        ),
      ),
    });
  }

  async function restoreNode(id, trigger) {
    if (trigger) trigger.disabled = true;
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
      if (trigger) trigger.disabled = false;
    }
  }

  async function doRestore() {
    restoreBtn.disabled = true;
    try {
      await restoreNode(nodeId, null);
    } finally {
      restoreBtn.disabled = false;
    }
  }

  /* ---------------------------------------------------------------- 篡改 */

  async function doTamper() {
    const height = Number(blockSelect.value);
    const mode = modeSelect.value;
    tamperBtn.disabled = true;
    try {
      const result = await api.tamper({ nodeId, height, mode });
      if (!result.ok) {
        toast(result.error ?? '篡改失败', 'danger');
        return;
      }

      const discovered = !result.after.verify?.valid;
      const compare = [
        { label: '区块哈希', before: result.before.blockHash, after: result.after.blockHash },
        { label: '交易号', before: result.before.txId, after: result.after.txId },
        { label: '交易 Merkle 根', before: result.before.txRoot, after: result.after.txRoot },
        { label: '世界状态根', before: result.before.stateRoot, after: result.after.stateRoot, forceChanged: true },
      ];

      paint(
        report,
        Panel({
          title: '篡改结果',
          subtitle: `${result.nodeName} · 区块 #${height} · ${MODE_NAME[mode]}`,
          body: el(
            'div',
            null,
            el(
              'div',
              { class: ['result-box', discovered ? 'is-pass' : 'is-fail'] },
              el(
                'p',
                { class: 'result-head' },
                el('span', { class: 'result-mark' }, discovered ? '✓' : '!'),
                discovered ? '篡改被密码学校验发现' : '篡改未被发现（异常）',
              ),
              el(
                'dl',
                { class: 'result-kv' },
                el('dt', null, '篡改前'),
                el('dd', { class: 'text-ok' }, `全链校验通过（${result.before.verify?.valid ? '有效' : '异常'}）`),
                el('dt', null, '篡改后'),
                el('dd', { class: 'text-danger' }, result.after.verify?.errors?.[0]?.error ?? (discovered ? '校验失败' : '仍通过')),
                el('dt', null, '被改字段'),
                el('dd', null, Object.keys(result.after.payload ?? {}).join('、') || '—'),
                el('dt', null, '改写内容'),
                el('dd', { class: 'text-danger' }, result.after.payload?.location ?? result.after.payload?.remark ?? '—'),
              ),
            ),
            el(
              'div',
              { class: 'mt12' },
              DataTable({
                columns: [
                  { head: '对象', width: '150px', cell: (row) => el('span', { class: 'text-muted' }, row.label) },
                  { head: '篡改前', cell: (row) => el('code', null, short(row.before, 16, 8)) },
                  {
                    head: '篡改后',
                    cell: (row) => {
                      const changed = row.forceChanged || row.before !== row.after;
                      return el('code', { class: changed ? 'text-danger' : 'text-muted' }, short(row.after, 16, 8));
                    },
                  },
                  {
                    head: '比对',
                    width: '84px',
                    cell: (row) => {
                      const changed = row.forceChanged || row.before !== row.after;
                      return Tag(changed ? '已变化' : '未变', changed ? 'danger' : 'plain');
                    },
                  },
                ],
                rows: compare,
              }),
            ),
            Note(
              mode === 'payload'
                ? '攻击者只改了业务字段、连哈希都没重算。区块头的状态根是对整条链重放后的世界状态取哈希，合约重放得到的根必然与区块头声明的不一致，篡改当场暴露。'
                : '攻击者连本块哈希都重算了，但出块签名是对原哈希签的，重算后签名立刻失效；后一个区块的父哈希仍指向旧哈希，链在此处断裂。要掩盖就得重算后面所有块并重新集齐 4 个节点签名——没有私钥做不到。',
            ),
          ),
        }),
      );

      await doAudit();
      toast('本地账本已改写，查看下方全网审计结果', 'warn');
    } catch (error) {
      toast(`执行失败：${error.message}`, 'danger');
    } finally {
      tamperBtn.disabled = false;
    }
  }

  if (!candidates.length) {
    paint(report, el('div', { class: 'panel' }, EmptyState('链上还没有含交易的区块，请先灌注演示数据')));
  } else {
    await doAudit();
  }

  return () => {};
}
