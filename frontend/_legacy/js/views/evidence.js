import { el, mount as paint } from '../core/dom.js';
import { api, sha256Hex } from '../api.js';
import { fmtTime, bytes } from '../core/format.js';
import { Panel, Note, Divider } from '../components/Panel.js';
import { DataTable } from '../components/DataTable.js';
import { FieldList, EmptyState } from '../components/FieldList.js';
import { Tag } from '../components/Tag.js';
import { Hash } from '../components/Hash.js';
import { Button } from '../components/Button.js';
import { toast } from '../components/Toast.js';

export const meta = {
  title: '存证核验',
  desc: '把文件拖进来，浏览器本地算出 SHA-256，再与链上存证哈希比对',
};

const SAMPLES = [
  { path: 'FTZ-MY-2026-0001/原产地证书.txt', doc: '原产地证书', asset: 'FTZ-MY-2026-0001' },
  { path: 'FTZ-MY-2026-0001/海运提单.txt', doc: '海运提单', asset: 'FTZ-MY-2026-0001' },
  { path: 'FTZ-MY-2026-0001/进口报关单.txt', doc: '进口报关单', asset: 'FTZ-MY-2026-0001' },
  { path: 'FTZ-MY-2026-0001/检验检疫证明.txt', doc: '检验检疫证明', asset: 'FTZ-MY-2026-0001' },
  { path: 'FTZ-MY-2026-0001/保税入库单.txt', doc: '保税入库单', asset: 'FTZ-MY-2026-0001' },
  { path: 'FTZ-NZ-2026-0002/原产地证书.txt', doc: '原产地证书', asset: 'FTZ-NZ-2026-0002' },
  { path: 'FTZ-NZ-2026-0002/海运提单.txt', doc: '海运提单', asset: 'FTZ-NZ-2026-0002' },
  { path: 'FTZ-FR-2026-0003/原产地证书.txt', doc: '原产地证书', asset: 'FTZ-FR-2026-0003' },
  { path: 'FTZ-FR-2026-0003/海运提单.txt', doc: '海运提单', asset: 'FTZ-FR-2026-0003' },
];

const sampleUrl = (path) => `/samples/${path.split('/').map(encodeURIComponent).join('/')}`;

/* ------------------------------------------------------------------ 结果 */

function resultView(data, file) {
  const pass = Boolean(data.anchored);
  const anchor = data.anchors?.[0];

  const rows = [
    ['文件名称', file.name],
    ['文件大小', `${bytes(file.size)}（${file.size} 字节）`],
    ['本地计算哈希', Hash({ value: data.hash, head: 16, tail: 12 })],
  ];
  if (anchor) {
    rows.push(['链上存证哈希', el('span', { class: 'text-ok' }, Hash({ value: anchor.evidenceHash ?? data.hash, head: 16, tail: 12 }))]);
    rows.push(['哈希比对', el('span', { class: 'text-ok' }, '两者完全一致')]);
  }
  rows.push(['节点确认', `${data.agreement} / ${data.totalNodes} 个节点返回同一存证记录`]);
  if (anchor) {
    rows.push(['存证交易', Hash({ value: anchor.txId, head: 14, tail: 10 })]);
    rows.push(['单证类型', `${anchor.docType ?? '—'}${anchor.docNo ? ` · ${anchor.docNo}` : ''}`]);
    rows.push(['签发机构', anchor.issuer ?? '—']);
    if (anchor.submitter) rows.push(['存证提交方', anchor.submitter]);
    rows.push(['上链时间', fmtTime(anchor.timestamp, true)]);
  }

  return el(
    'div',
    { class: ['result-box', pass ? 'is-pass' : 'is-fail'] },
    el(
      'p',
      { class: 'result-head' },
      el('span', { class: 'result-mark' }, pass ? '✓' : '!'),
      pass ? '核验通过：原件与链上存证完全一致' : '未在链上找到该文件的存证记录',
    ),
    FieldList(rows),
    data.assetInfo
      ? el(
          'div',
          null,
          Divider(),
          FieldList([
            ['关联商品', data.assetInfo.name],
            ['商品编号', el('code', null, data.assetInfo.assetId)],
            ['原产地', data.assetInfo.origin],
          ]),
          el(
            'div',
            { class: 'mt8' },
            Button({
              label: '查看该商品完整溯源',
              size: 'sm',
              href: `#/trace?assetId=${encodeURIComponent(data.assetInfo.assetId)}`,
            }),
          ),
        )
      : null,
    Note(
      pass
        ? '哈希一致说明这份文件从签发到现在一个字节都没变。链上只保存 32 字节哈希，原文始终留在业务系统，既保护商业隐私，又保证可核验。'
        : '文件内容哪怕只改一个空格，SHA-256 结果就会完全不同，无法与链上存证匹配。攻击者要同时改文件、改链上记录，还要让联盟中超过 2/3 的节点配合。',
    ),
  );
}

/* ------------------------------------------------------------------ 主体 */

export async function mount(root) {
  const resultBox = el('div');
  const fileName = el('span', { class: 'text-muted text-sm' }, '尚未选择文件');
  const fileInput = el('input', { type: 'file', style: { display: 'none' } });

  const showEmptyResult = () => {
    paint(
      resultBox,
      el(
        'div',
        { class: 'panel' },
        el('div', { class: 'panel-hd' }, el('div', { class: 'panel-title' }, el('h2', null, '核验结果'), el('p', { class: 'panel-sub' }, '等待输入'))),
        EmptyState('拖入文件，或点击左侧样本单证开始核验'),
      ),
    );
  };

  const dropzone = el(
    'div',
    { class: 'dropzone', role: 'button', tabindex: '0' },
    el('span', { class: 'dropzone-mark' }, 'SHA-256'),
    el(
      'div',
      { class: 'dropzone-body' },
      el('p', { class: 'dropzone-title' }, '将单证文件拖到此处，或点击选择文件'),
      el('p', { class: 'dropzone-hint' }, '支持任意格式，浏览器本地计算哈希，原文不上传服务器'),
    ),
    el('span', { class: 'dropzone-action' }, '选择文件'),
  );

  const verifyBuffer = async (buffer, name, size) => {
    paint(resultBox, el('div', { class: 'panel' }, el('div', { class: 'loading-block' }, el('span', { class: 'spinner' }), '正在计算哈希并向各节点查询…')));
    try {
      const hash = await sha256Hex(buffer);
      const data = await api.evidence(hash);
      paint(
        resultBox,
        el(
          'div',
          { class: 'panel' },
          el(
            'div',
            { class: 'panel-hd' },
            el('div', { class: 'panel-title' }, el('h2', null, '核验结果'), el('p', { class: 'panel-sub' }, name)),
            el('div', { class: 'panel-actions' }, Tag(data.anchored ? '核验通过' : '未匹配', data.anchored ? 'ok' : 'danger')),
          ),
          el('div', { class: 'panel-bd' }, resultView(data, { name, size })),
        ),
      );
    } catch (error) {
      paint(
        resultBox,
        el(
          'div',
          { class: 'panel' },
          el('div', { class: 'panel-hd' }, el('div', { class: 'panel-title' }, el('h2', null, '核验结果'))),
          EmptyState(`核验失败：${error.message}`, el('p', { class: 'empty-desc' }, '确认网关仍在运行，然后重试。')),
        ),
      );
    }
  };

  const handleFile = async (file) => {
    if (!file) return;
    fileName.textContent = file.name;
    const buffer = await file.arrayBuffer();
    await verifyBuffer(buffer, file.name, file.size);
  };

  dropzone.addEventListener('click', () => fileInput.click());
  dropzone.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      fileInput.click();
    }
  });
  dropzone.addEventListener('dragover', (event) => {
    event.preventDefault();
    dropzone.classList.add('is-over');
  });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('is-over'));
  dropzone.addEventListener('drop', async (event) => {
    event.preventDefault();
    dropzone.classList.remove('is-over');
    const file = event.dataTransfer?.files?.[0];
    if (file) await handleFile(file);
  });
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    if (file) await handleFile(file);
    fileInput.value = '';
  });

  const verifySample = async (index, trigger) => {
    const sample = SAMPLES[index];
    if (!sample) return;
    if (trigger) trigger.disabled = true;
    fileName.textContent = sample.path.split('/').pop();
    try {
      const buffer = await api.raw(sampleUrl(sample.path));
      await verifyBuffer(buffer, sample.path.split('/').pop(), buffer.byteLength);
    } catch (error) {
      toast(`载入样本失败：${error.message}`, 'danger');
    } finally {
      if (trigger) trigger.disabled = false;
    }
  };

  const tamperSample = async (index, trigger) => {
    const sample = SAMPLES[index];
    if (!sample) return;
    if (trigger) trigger.disabled = true;
    try {
      const buffer = await api.raw(sampleUrl(sample.path));
      const text = new TextDecoder('utf-8').decode(buffer);
      const modified = text.includes('证书') ? text.replace('证书', '证明') : text.replace(/\d/, '9');
      const tampered = new TextEncoder().encode(modified);
      const name = `${sample.path.split('/').pop()}（已改 1 个字符）`;
      fileName.textContent = name;
      await verifyBuffer(tampered.buffer, name, tampered.byteLength);
      toast('文件内容被改动 1 处，哈希随即完全改变', 'warn');
    } catch (error) {
      toast(`演示失败：${error.message}`, 'danger');
    } finally {
      if (trigger) trigger.disabled = false;
    }
  };

  const sampleTable = DataTable({
    columns: [
      { head: '单证', cell: (row) => row.doc },
      { head: '所属商品', width: '170px', cell: (row) => el('code', { class: 'text-muted' }, row.asset) },
      {
        head: '操作',
        width: '130px',
        cell: (row, index) =>
          el(
            'div',
            { class: 'row is-tight' },
            Button({ label: '核验', size: 'sm', onClick: (event) => verifySample(index, event.currentTarget) }),
            Button({
              label: '篡改',
              size: 'sm',
              variant: 'ghost',
              title: '改一个字符后再核验',
              onClick: (event) => tamperSample(index, event.currentTarget),
            }),
          ),
      },
    ],
    rows: SAMPLES,
    onRowClick: (row, index) => verifySample(index, null),
    footer: el('span', null, '点击任意一行直接核验；「篡改」会改掉 1 个汉字后再算哈希'),
  });

  showEmptyResult();

  const page = el(
    'div',
    { class: 'grid-2 is-even' },
    el(
      'div',
      { class: 'stack' },
      Panel({
        title: '上传单证核验',
        subtitle: '文件不上传服务器，仅在浏览器本地计算哈希',
        actions: fileName,
        body: el('div', null, dropzone, fileInput),
      }),
      Panel({
        title: '样本单证',
        subtitle: `${SAMPLES.length} 份演示文件`,
        actions: Button({ label: '存证新单证', size: 'sm', variant: 'ghost', href: '#/console?type=EVIDENCE_ANCHOR' }),
        body: sampleTable,
        flush: true,
      }),
    ),
    el(
      'div',
      { class: 'stack' },
      resultBox,
      Panel({
        title: '存证原理',
        body: el(
          'div',
          { class: 'principle' },
          el('p', null, el('b', null, '单向性'), '：原文 → 哈希容易，哈希 → 原文在计算上不可行。'),
          el('p', null, el('b', null, '雪崩效应'), '：改变原文任意一位，哈希完全变化。'),
          el('p', null, el('b', null, '抗碰撞'), '：找到两份哈希相同的不同文件，代价约为 2¹²⁸ 次运算。'),
          el('p', { class: 'text-muted text-sm' }, '所以链上只存 64 位十六进制字符串，就能锚定一份完整文件的存在性与完整性。'),
        ),
      }),
    ),
  );

  paint(root, page);
  return () => {};
}
