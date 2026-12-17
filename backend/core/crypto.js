/**
 * 密码学基础层
 * ------------------------------------------------------------------
 * 全部基于 Node.js 内置 crypto 模块实现，不引入第三方库：
 *   - SHA-256      哈希摘要（区块哈希、Merkle 节点、单证存证）
 *   - canonical()  确定性序列化（保证同一对象在任何节点得到同一字节流）
 *   - ECDSA        secp256k1 椭圆曲线签名（交易签名、出块签名、共识投票签名）
 *   - addressOf()  由公钥推导账户地址（SHA-256 截断，联盟链内标识身份）
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/** SHA-256 摘要，返回 64 位小写十六进制字符串 */
export function sha256(data) {
  const buf = typeof data === 'string' ? Buffer.from(data, 'utf8') : Buffer.from(data);
  return crypto.createHash('sha256').update(buf).digest('hex');
}

/**
 * 确定性序列化：对象键按字典序排列，递归展开。
 * 这是"哈希可复现"的前提——同一逻辑对象在 5 个节点上必须序列化成完全相同的字符串，
 * 否则 stateRoot 无法达成一致，共识必然失败。
 */
export function canonical(value) {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : 'null';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  const keys = Object.keys(value).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonical(value[k])).join(',') + '}';
}

/** 对象哈希：先确定性序列化，再 SHA-256 */
export const hashObject = (obj) => sha256(canonical(obj));

/** 生成 secp256k1 密钥对，PEM 编码 */
export function generateKeyPair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', {
    namedCurve: 'secp256k1',
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  return { publicKey, privateKey };
}

/** 加载密钥对，不存在则生成并落盘（0600 权限） */
export function loadOrCreateKeyPair(filePath) {
  if (fs.existsSync(filePath)) {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  }
  const pair = generateKeyPair();
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(pair, null, 2), { mode: 0o600 });
  return pair;
}

/** ECDSA 签名，返回十六进制字符串 */
export function sign(privateKeyPem, message) {
  const signature = crypto.sign('sha256', Buffer.from(String(message), 'utf8'), privateKeyPem);
  return signature.toString('hex');
}

/** 验签：任何异常一律视为签名无效，避免脏数据穿透 */
export function verify(publicKeyPem, message, signatureHex) {
  try {
    if (!publicKeyPem || !signatureHex) return false;
    return crypto.verify(
      'sha256',
      Buffer.from(String(message), 'utf8'),
      publicKeyPem,
      Buffer.from(signatureHex, 'hex'),
    );
  } catch {
    return false;
  }
}

/** 由公钥推导地址：0x + SHA-256(公钥) 前 40 位 */
export function addressOf(publicKeyPem) {
  return '0x' + sha256(publicKeyPem).slice(0, 40);
}

/** 便捷短哈希显示 */
export const shortHash = (hash, head = 10, tail = 6) =>
  !hash ? '-' : hash.length <= head + tail + 3 ? hash : `${hash.slice(0, head)}…${hash.slice(-tail)}`;

export const randomHex = (bytes = 8) => crypto.randomBytes(bytes).toString('hex');
