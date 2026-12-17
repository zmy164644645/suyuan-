/**
 * 合约错误 → 业务错误码
 * ------------------------------------------------------------------
 * Solidity 侧用自定义错误（custom error）表达拒绝原因，比如 RoleMismatch()。
 * 这层把它翻译回原系统沿用的 E_* 码与中文提示，网关与前端不用改。
 */

const MAP = {
  NotMember: { code: 'E_FORBIDDEN', error: '提交方地址不在联盟成员名单内（链上准入拒绝）' },
  NotAdmin: { code: 'E_FORBIDDEN', error: '该操作只允许合约管理员调用' },
  MemberExists: { code: 'E_MEMBER_EXISTS', error: '该地址已注册为联盟成员' },
  RoleMismatch: { code: 'E_FORBIDDEN', error: '当前账户的角色无权提交该交易' },
  AssetExists: { code: 'E_ASSET_EXISTS', error: '商品编号已登记，不可重复创建' },
  AssetNotFound: { code: 'E_ASSET_NOT_FOUND', error: '商品尚未登记' },
  StageInvalid: { code: 'E_STAGE_INVALID', error: '未知环节' },
  StageDuplicate: { code: 'E_STAGE_DUPLICATE', error: '该环节已上链，不可重复记录' },
  StageOrder: { code: 'E_STAGE_ORDER', error: '环节顺序错误：前序环节尚未完成' },
  EvidenceRequired: { code: 'E_EVIDENCE_REQUIRED', error: '该环节必须附具单证哈希（SHA-256）' },
  TimeOrder: { code: 'E_TIME_ORDER', error: '环节时间早于上一环节，疑似补录倒签' },
  NoChange: { code: 'E_NO_CHANGE', error: '没有检测到任何字段变化，更正交易被丢弃' },
  FieldNotAmendable: { code: 'E_FORBIDDEN', error: '该字段不允许通过更正交易修改' },
  LengthMismatch: { code: 'E_PAYLOAD', error: '更正字段与取值数量不一致' },
  EmptyField: { code: 'E_PAYLOAD', error: '必填字段不能为空' },
  DemoDisabled: { code: 'E_DEMO_DISABLED', error: '篡改演示开关未开启（需管理员调用 setDemoMode）' },
};

/** 从 ethers 抛出的异常里取合约自定义错误名 */
export function errorNameOf(error, contractInterface) {
  // ethers v6：能给 ABI 时会挂在 revert.name 上
  if (error?.revert?.name) return error.revert.name;
  const data = error?.info?.error?.data ?? error?.data ?? error?.error?.data;
  if (typeof data === 'string' && data.length >= 10 && contractInterface) {
    try {
      const parsed = contractInterface.parseError(data);
      if (parsed?.name) return parsed.name;
    } catch {
      /* 不是合约自定义错误，继续往下走 */
    }
  }
  const message = String(error?.shortMessage ?? error?.message ?? '');
  const hit = Object.keys(MAP).find((name) => message.includes(name));
  return hit ?? null;
}

/**
 * 翻译成 { ok:false, code, error }。
 * context 可带上环节名、角色名等现场信息，让提示更具体。
 */
export function translate(error, contractInterface, context = {}) {
  const name = errorNameOf(error, contractInterface);
  const base = MAP[name];
  if (!base) {
    return { ok: false, code: 'E_CONTRACT', error: String(error?.shortMessage ?? error?.message ?? '合约执行失败').slice(0, 300) };
  }
  let { error: message } = base;
  if (name === 'RoleMismatch' && context.stageName) {
    message = `「${context.stageName}」须由「${context.roleName ?? base.error}」角色提交，当前角色为 ${context.actorRole ?? '未知'}`;
  }
  if (name === 'AssetExists' && context.assetId) message = `商品编号 ${context.assetId} 已登记，不可重复创建`;
  if (name === 'AssetNotFound' && context.assetId) message = `商品 ${context.assetId} 尚未登记`;
  if (name === 'StageDuplicate' && context.stageName) message = `「${context.stageName}」已上链，不可重复记录`;
  if (name === 'StageOrder' && context.prevStageName) {
    message = `环节顺序错误：「${context.stageName}」须在「${context.prevStageName}」完成后进行`;
  }
  if (name === 'EvidenceRequired' && context.stageName) {
    message = `「${context.stageName}」必须附具单证哈希（SHA-256）`;
  }
  return { ok: false, code: base.code, error: message, contractError: name ?? 'Unknown' };
}
