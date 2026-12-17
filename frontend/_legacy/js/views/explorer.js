import { el, mount as paint } from '../core/dom.js';
import { api } from '../api.js';
import { fmtTime, timeAgo, short } from '../core/format.js';
import { Panel, Note, SubHead, Divider } from '../components/Panel.js';
import { DataTable } from '../components/DataTable.js';
import { FieldList, EmptyState } from '../components/FieldList.js';
import { Tag } from '../components/Tag.js';
import { Hash } from '../components/Hash.js';
import { Button } from '../components/Button.js';
import { openDrawer } from '../components/Drawer.js';
import { toast } from '../components/Toast.js';

export const meta = {
  title: '区块浏览器',
  desc: '逐块查看区块头、交易集合、Merkle 树与共识投票',
};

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

/* ------------------------------------------------------------------ 主体 */

export async function mount(root, params) {
  const nodeId = params.get('nodeId') ?? '';
  const list = (await api.blocks({ limit: 40, nodeId })).blocks ?? [];
  const heights = list.map((block) => block.height);
  const maxHeight = heights.length ? Math.max(...heights) : 0;
  const minHeight = heights.length ? Math.min(...heights) : 0;
  const initial = Number(params.get('height') ?? list[0]?.height ?? 0);
  let currentBlock = null;

  const listBox = el('div', { class: 'block-list' });
  const detailBox = el('div', { class: 'block-detail' });

  const prevBtn = Button({ label: '上一块', size: 'sm', variant: 'ghost', title: '更早的区块', onClick: () => step(1) });
  const nextBtn = Button({ label: '下一块', size: 'sm', variant: 'ghost', title: '更新的区块', onClick: () => step(-1) });
  const jumpInput = el('input', {
    class: 'field-input',
    type: 'number',
    min: String(minHeight),
    max: String(maxHeight),
    placeholder: '区块高度',
    style: { width: '110px' },
  });
  const jumpBtn = Button({ label: '跳转', size: 'sm', onClick: () => jump() });

  function paintList(activeHeight) {
    if (!list.length) {
      paint(listBox, EmptyState('该账本还没有区块'));
      return;
    }
    listBox.replaceChildren(
      ...list.map((block) => {
        const node = el(
          'button',
          {
            type: 'button',
            class: ['block-row', Number(block.height) === Number(activeHeight) ? 'is-active' : null],
            dataset: { height: block.height },
          },
          el('span', { class: 'block-height' }, `#${block.height}`),
          el(
            'span',
            { class: 'block-main' },
            el('code', { class: 'block-hash' }, short(block.hash, 14, 8)),
            el('span', { class: 'block-sub' }, `${block.proposer} · ${fmtTime(block.timestamp)}`),
          ),
          el('span', { class: 'block-count' }, el('span', null, `${block.txCount} 笔`), el('span', { class: 'text-muted' }, `${block.votes} 票`)),
        );
        node.addEventListener('click', () => select(block.height));
        return node;
      }),
    );
  }

  function syncNav(height) {
    if (!heights.length) {
      prevBtn.disabled = true;
      nextBtn.disabled = true;
      return;
    }
    const index = heights.indexOf(Number(height));
    prevBtn.disabled = index < 0 || index >= heights.length - 1;
    nextBtn.disabled = index <= 0;
    jumpInput.value = Number(height);
  }

  function step(delta) {
    const index = heights.indexOf(Number(jumpInput.value));
    const target = heights[index + delta];
    if (target !== undefined) select(target);
  }

  function jump() {
    const value = Number(jumpInput.value);
    if (!Number.isInteger(value) || value < minHeight || value > maxHeight) {
      toast(`请输入 ${minHeight} – ${maxHeight} 之间的区块高度`, 'warn');
      return;
    }
    select(value);
  }

  jumpInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') jump();
  });

  /* ---------------------------------------------------------------- 区块详情 */

  async function select(height) {
    paintList(height);
    paint(detailBox, el('div', { class: 'panel' }, el('div', { class: 'loading-block' }, el('span', { class: 'spinner' }), `读取区块 #${height}…`)));
    try {
      const block = await api.block(height, nodeId || undefined);
      if (!block || block.error) {
        paint(detailBox, el('div', { class: 'panel' }, EmptyState(`区块 #${height} 不存在`)));
        return;
      }
      currentBlock = block;
      paint(detailBox, detailView(block));
      syncNav(height);
      history.replaceState(null, '', `#/explorer?height=${height}${nodeId ? `&nodeId=${encodeURIComponent(nodeId)}` : ''}`);
    } catch (error) {
      paint(detailBox, el('div', { class: 'panel' }, EmptyState(`读取失败：${error.message}`)));
    }
  }

  function detailView(block) {
    const header = block.header;

    const headPanel = Panel({
      title: `区块 #${header.height}`,
      subtitle: `${header.proposer} 出块 · 第 ${block.certificate?.round ?? header.round ?? 0} 轮 · ${timeAgo(header.timestamp)}`,
      body: el(
        'div',
        null,
        FieldList([
          ['区块哈希', Hash({ value: block.hash, head: 20, tail: 12, tone: 'brand' })],
          ['父区块哈希', Hash({ value: header.prevHash, head: 20, tail: 12 })],
          ['出块时间', `${fmtTime(header.timestamp, true)}`],
          ['交易 Merkle 根', Hash({ value: header.txRoot, head: 20, tail: 12 })],
          ['世界状态根', Hash({ value: header.stateRoot, head: 20, tail: 12 })],
          ['交易数量', `${header.txCount} 笔`],
          ['联盟指纹', Hash({ value: header.networkHash, head: 16, tail: 8 })],
        ]),
        SubHead('出块签名（secp256k1 / ECDSA）'),
        el('pre', { class: 'code-block' }, block.signature ?? '—'),
      ),
    });

    const txPanel = Panel({
      title: '交易集合',
      subtitle: `${block.transactions.length} 笔 · 点击查看交易详情`,
      body: DataTable({
        columns: [
          { head: '#', width: '38px', cell: (row, index) => el('span', { class: 'text-muted' }, String(index + 1)) },
          { head: '交易号', cell: (row) => Hash({ value: row.txId, head: 14, tail: 8 }) },
          {
            head: '类型',
            width: '92px',
            cell: (row) => Tag(TYPE_NAME[row.type] ?? row.type, TYPE_TONE[row.type] ?? 'plain'),
          },
          {
            head: '业务对象',
            cell: (row) =>
              el(
                'span',
                null,
                el('a', { href: `#/trace?assetId=${encodeURIComponent(row.assetId)}` }, row.assetId),
                row.stage ? el('span', { class: 'text-muted' }, ` · ${STAGE_NAME[row.stage] ?? row.stage}`) : null,
              ),
          },
          { head: '提交方', width: '160px', cell: (row) => el('span', { class: 'text-muted' }, row.actor?.org ?? '') },
        ],
        rows: block.transactions,
        onRowClick: (row) => openTxDrawer(row),
        empty: '该区块不含交易',
      }),
      flush: true,
    });

    const merklePanel = Panel({
      title: 'Merkle 树',
      subtitle: '交易集合的密码学摘要',
      body: merkleView(block.merkle, block.transactions.length),
    });

    const certPanel = Panel({
      title: '共识证书',
      subtitle: `${block.certificate?.votes?.length ?? 0} 票 / 阈值 ${block.certificate?.quorum ?? 0}`,
      body: el(
        'div',
        null,
        el(
          'div',
          { class: 'chip-row' },
          ...(block.certificate?.votes ?? []).map((vote) =>
            el('span', { title: vote.signature?.slice(0, 40) ?? '' }, Tag(`${vote.voter} 已签名`, 'ok')),
          ),
        ),
        Note('每个投票都是该节点用自身私钥对「区块高度 + 区块哈希 + 轮次」的签名，无法伪造，也无法事后追认别的区块。'),
      ),
    });

    return el('div', { class: 'stack' }, headPanel, txPanel, merklePanel, certPanel);
  }

  function merkleView(merkle, txCount) {
    if (!merkle?.layers?.length) return el('p', { class: 'text-muted text-sm' }, '该区块没有 Merkle 层数据');

    if (txCount <= 1) {
      return el(
        'div',
        null,
        el('p', { class: 'text-muted text-sm' }, `本区块仅 ${txCount} 笔交易，Merkle 根即该交易的哈希：`),
        el('p', { class: 'mt8' }, el('code', { class: 'inline-code' }, short(merkle.root, 20, 12))),
        Note('当区块内交易数大于 1 时，交易号两两哈希逐层收敛，任意一笔交易变动都会使根哈希改变。'),
      );
    }

    const layers = [...merkle.layers].reverse();
    return el(
      'div',
      { class: 'merkle' },
      ...layers.map((layer, index) =>
        el(
          'div',
          { class: 'merkle-row' },
          el('span', { class: 'merkle-label' }, index === 0 ? '根节点' : `第 ${layers.length - index - 1} 层`),
          el(
            'span',
            { class: 'merkle-cells' },
            ...layer.map((hash) => el('code', { class: 'merkle-cell' }, short(hash, 8, 6))),
          ),
        ),
      ),
      el('p', { class: 'text-muted text-sm mt8' }, `${txCount} 笔交易的交易号逐层两两哈希，最终收敛为 32 字节根哈希写入区块头。`),
    );
  }

  /* ---------------------------------------------------------------- 交易抽屉 */

  function openTxDrawer(tx) {
    if (!tx) return;
    openDrawer({
      title: `${TYPE_NAME[tx.type] ?? tx.type} · 交易详情`,
      subtitle: tx.txId,
      width: 600,
      body: el(
        'div',
        null,
        el(
          'div',
          { class: 'chip-row' },
          Tag(TYPE_NAME[tx.type] ?? tx.type, TYPE_TONE[tx.type] ?? 'plain'),
          tx.stage ? Tag(`环节 ${STAGE_NAME[tx.stage] ?? tx.stage}`, 'plain') : null,
          Tag(tx.actor?.role ?? '—', 'plain'),
        ),
        FieldList([
          ['交易号', Hash({ value: tx.txId, head: 18, tail: 12 })],
          [
            '业务对象',
            el('a', { href: `#/trace?assetId=${encodeURIComponent(tx.assetId)}` }, tx.assetId),
          ],
          ['提交机构', tx.actor?.org ?? '—'],
          ['提交节点', el('code', null, tx.actor?.nodeId ?? '—')],
          ['联盟角色', tx.actor?.role ?? '—'],
          ['单证哈希', tx.evidenceHash ? Hash({ value: tx.evidenceHash, head: 16, tail: 10 }) : '—'],
          ['上链时间', fmtTime(tx.timestamp, true)],
        ]),
        SubHead('业务载荷 payload'),
        el('pre', { class: 'code-block' }, JSON.stringify(tx.payload ?? {}, null, 2)),
        SubHead('提交方签名（secp256k1 / ECDSA）'),
        el('pre', { class: 'code-block' }, tx.signature ?? '—'),
        Note('签名对象是交易号本身。改动 payload 的任意一个字符，交易号就会变化，签名立刻失效——谁在什么时候提交了什么，无法被冒名或事后改写。'),
      ),
      footer: [
        Button({ label: '查看该商品溯源', size: 'sm', href: `#/trace?assetId=${encodeURIComponent(tx.assetId)}` }),
        Button({
          label: '在操作台复现',
          size: 'sm',
          variant: 'ghost',
          href: `#/console?type=${encodeURIComponent(tx.type)}&assetId=${encodeURIComponent(tx.assetId)}`,
        }),
      ],
    });
  }

  /* ---------------------------------------------------------------- 组装 */

  const navBar = el('div', { class: 'block-nav' }, prevBtn, nextBtn, jumpInput, jumpBtn);

  const page = el(
    'div',
    { class: 'explorer-layout' },
    Panel({
      title: '区块列表',
      subtitle: `最新 ${list.length} 个${nodeId ? ` · ${nodeId} 账本` : ''}`,
      actions: nodeId ? Tag(nodeId, 'info') : null,
      body: el('div', null, navBar, listBox),
      flush: true,
      className: 'panel-blocks',
    }),
    detailBox,
  );

  paint(root, page);
  paintList(initial);
  await select(initial);

  return () => {
    void currentBlock;
  };
}
