import { useRef, useState } from 'react';
import { api, sha256Hex } from '../api/client.js';
import { bytes, fmtTime } from '../lib/format.js';
import { Panel, Note, Divider } from '../components/ui/Panel.jsx';
import { DataTable } from '../components/ui/DataTable.jsx';
import { FieldList, EmptyState } from '../components/ui/FieldList.jsx';
import { Tag } from '../components/ui/Tag.jsx';
import { Hash } from '../components/ui/Hash.jsx';
import { Button } from '../components/ui/Button.jsx';
import { toast } from '../lib/toast.js';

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

/* ---------------------------------------------------------------- 结果 */

function ResultView({ data, file }) {
  const pass = Boolean(data.anchored);
  const anchor = data.anchors?.[0];

  const rows = [
    ['文件名称', file.name],
    ['文件大小', `${bytes(file.size)}（${file.size} 字节）`],
    ['本地计算哈希', <Hash value={data.hash} head={16} tail={12} />],
  ];
  if (anchor) {
    rows.push(['链上存证哈希', <span className="text-ok"><Hash value={anchor.evidenceHash ?? data.hash} head={16} tail={12} /></span>]);
    rows.push(['哈希比对', <span className="text-ok">两者完全一致</span>]);
  }
  rows.push(['节点确认', `${data.agreement} / ${data.totalNodes} 个节点返回同一存证记录`]);
  if (anchor) {
    rows.push(['存证交易', <Hash value={anchor.txId} head={14} tail={10} />]);
    rows.push(['单证类型', `${anchor.docType ?? '—'}${anchor.docNo ? ` · ${anchor.docNo}` : ''}`]);
    rows.push(['签发机构', anchor.issuer ?? '—']);
    if (anchor.submitter) rows.push(['存证提交方', anchor.submitter]);
    rows.push(['上链时间', fmtTime(anchor.timestamp, true)]);
  }

  return (
    <div className={['result-box', pass ? 'is-pass' : 'is-fail'].join(' ')}>
      <p className="result-head">
        <span className="result-mark">{pass ? '✓' : '!'}</span>
        {pass ? '核验通过：原件与链上存证完全一致' : '未在链上找到该文件的存证记录'}
      </p>

      <FieldList items={rows} />

      {data.assetInfo ? (
        <div>
          <Divider />
          <FieldList
            items={[
              ['关联商品', data.assetInfo.name],
              ['商品编号', <code>{data.assetInfo.assetId}</code>],
              ['原产地', data.assetInfo.origin],
            ]}
          />
          <div className="mt8">
            <Button
              label="查看该商品完整溯源"
              size="sm"
              href={`#/trace?assetId=${encodeURIComponent(data.assetInfo.assetId)}`}
            />
          </div>
        </div>
      ) : null}

      <Note>
        {pass
          ? '哈希一致说明这份文件从签发到现在一个字节都没变。链上只保存 32 字节哈希，原文始终留在业务系统，既保护商业隐私，又保证可核验。'
          : '文件内容哪怕只改一个空格，SHA-256 结果就会完全不同，无法与链上存证匹配。攻击者要同时改文件、改链上记录，还要让联盟中超过 2/3 的节点配合。'}
      </Note>
    </div>
  );
}

/* ---------------------------------------------------------------- 主体 */

export default function Evidence() {
  const [fileLabel, setFileLabel] = useState('尚未选择文件');
  const [result, setResult] = useState({ phase: 'empty' });
  const [dragOver, setDragOver] = useState(false);
  const [busyKey, setBusyKey] = useState('');
  const fileInput = useRef(null);

  const verifyBuffer = async (buffer, name, size) => {
    setResult({ phase: 'loading' });
    try {
      const hash = await sha256Hex(buffer);
      const data = await api.evidence(hash);
      setResult({ phase: 'ready', data, file: { name, size } });
    } catch (error) {
      setResult({ phase: 'error', error });
    }
  };

  const handleFile = async (file) => {
    if (!file) return;
    setFileLabel(file.name);
    const buffer = await file.arrayBuffer();
    await verifyBuffer(buffer, file.name, file.size);
  };

  const verifySample = async (index, key) => {
    const sample = SAMPLES[index];
    if (!sample) return;
    setBusyKey(key);
    const name = sample.path.split('/').pop();
    setFileLabel(name);
    try {
      const buffer = await api.raw(sampleUrl(sample.path));
      await verifyBuffer(buffer, name, buffer.byteLength);
    } catch (error) {
      toast(`载入样本失败：${error.message}`, 'danger');
    } finally {
      setBusyKey('');
    }
  };

  const tamperSample = async (index, key) => {
    const sample = SAMPLES[index];
    if (!sample) return;
    setBusyKey(key);
    try {
      const buffer = await api.raw(sampleUrl(sample.path));
      const text = new TextDecoder('utf-8').decode(buffer);
      const modified = text.includes('证书') ? text.replace('证书', '证明') : text.replace(/\d/, '9');
      const tampered = new TextEncoder().encode(modified);
      const name = `${sample.path.split('/').pop()}（已改 1 个字符）`;
      setFileLabel(name);
      await verifyBuffer(tampered.buffer, name, tampered.byteLength);
      toast('文件内容被改动 1 处，哈希随即完全改变', 'warn');
    } catch (error) {
      toast(`演示失败：${error.message}`, 'danger');
    } finally {
      setBusyKey('');
    }
  };

  return (
    <div className="grid-2 is-even">
      <div className="stack">
        <Panel
          title="上传单证核验"
          subtitle="文件不上传服务器，仅在浏览器本地计算哈希"
          actions={<span className="text-muted text-sm">{fileLabel}</span>}
          body={
            <div>
              <div
                className={['dropzone', dragOver ? 'is-over' : null].filter(Boolean).join(' ')}
                role="button"
                tabIndex={0}
                onClick={() => fileInput.current?.click()}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    fileInput.current?.click();
                  }
                }}
                onDragOver={(event) => {
                  event.preventDefault();
                  setDragOver(true);
                }}
                onDragLeave={() => setDragOver(false)}
                onDrop={async (event) => {
                  event.preventDefault();
                  setDragOver(false);
                  const file = event.dataTransfer?.files?.[0];
                  if (file) await handleFile(file);
                }}
              >
                <span className="dropzone-mark">SHA-256</span>
                <div className="dropzone-body">
                  <p className="dropzone-title">将单证文件拖到此处，或点击选择文件</p>
                  <p className="dropzone-hint">支持任意格式，浏览器本地计算哈希，原文不上传服务器</p>
                </div>
                <span className="dropzone-action">选择文件</span>
              </div>
              <input
                type="file"
                style={{ display: 'none' }}
                ref={fileInput}
                onChange={async (event) => {
                  const file = event.target.files?.[0];
                  if (file) await handleFile(file);
                  event.target.value = '';
                }}
              />
            </div>
          }
        />

        <Panel
          title="样本单证"
          subtitle={`${SAMPLES.length} 份演示文件`}
          actions={<Button label="存证新单证" size="sm" variant="ghost" href="#/console?type=EVIDENCE_ANCHOR" />}
          flush
          body={
            <DataTable
              columns={[
                { head: '单证', cell: (row) => row.doc },
                { head: '所属商品', width: '170px', cell: (row) => <code className="text-muted">{row.asset}</code> },
                {
                  head: '操作',
                  width: '130px',
                  cell: (row, index) => (
                    <div className="row is-tight">
                      <Button
                        label="核验"
                        size="sm"
                        disabled={busyKey === `verify-${index}`}
                        onClick={(event) => {
                          event.stopPropagation();
                          verifySample(index, `verify-${index}`);
                        }}
                      />
                      <Button
                        label="篡改"
                        size="sm"
                        variant="ghost"
                        title="改一个字符后再核验"
                        disabled={busyKey === `tamper-${index}`}
                        onClick={(event) => {
                          event.stopPropagation();
                          tamperSample(index, `tamper-${index}`);
                        }}
                      />
                    </div>
                  ),
                },
              ]}
              rows={SAMPLES}
              rowKey={(row) => row.path}
              onRowClick={(row, index) => verifySample(index, `row-${index}`)}
              footer={<span>点击任意一行直接核验；「篡改」会改掉 1 个汉字后再算哈希</span>}
            />
          }
        />
      </div>

      <div className="stack">
        {result.phase === 'empty' ? (
          <div className="panel">
            <div className="panel-hd">
              <div className="panel-title">
                <h2>核验结果</h2>
                <p className="panel-sub">等待输入</p>
              </div>
            </div>
            <EmptyState text="拖入文件，或点击左侧样本单证开始核验" />
          </div>
        ) : null}

        {result.phase === 'loading' ? (
          <div className="panel">
            <div className="loading-block">
              <span className="spinner" />
              正在计算哈希并向各节点查询…
            </div>
          </div>
        ) : null}

        {result.phase === 'ready' ? (
          <div className="panel">
            <div className="panel-hd">
              <div className="panel-title">
                <h2>核验结果</h2>
                <p className="panel-sub">{result.file.name}</p>
              </div>
              <div className="panel-actions">
                <Tag tone={result.data.anchored ? 'ok' : 'danger'}>{result.data.anchored ? '核验通过' : '未匹配'}</Tag>
              </div>
            </div>
            <div className="panel-bd">
              <ResultView data={result.data} file={result.file} />
            </div>
          </div>
        ) : null}

        {result.phase === 'error' ? (
          <div className="panel">
            <div className="panel-hd">
              <div className="panel-title">
                <h2>核验结果</h2>
              </div>
            </div>
            <EmptyState
              text={`核验失败：${result.error.message}`}
              extra={<p className="empty-desc">确认网关仍在运行，然后重试。</p>}
            />
          </div>
        ) : null}

        <Panel
          title="存证原理"
          body={
            <div className="principle">
              <p>
                <b>单向性</b>：原文 → 哈希容易，哈希 → 原文在计算上不可行。
              </p>
              <p>
                <b>雪崩效应</b>：改变原文任意一位，哈希完全变化。
              </p>
              <p>
                <b>抗碰撞</b>：找到两份哈希相同的不同文件，代价约为 2¹²⁸ 次运算。
              </p>
              <p className="text-muted text-sm">所以链上只存 64 位十六进制字符串，就能锚定一份完整文件的存在性与完整性。</p>
            </div>
          }
        />
      </div>
    </div>
  );
}
