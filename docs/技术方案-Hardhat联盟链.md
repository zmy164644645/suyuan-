# 区块链端技术方案 · Hardhat 联盟链改造

> 适用范围：本项目区块链层（共识、账本、合约执行）的实施方案说明
> 当前状态：已落地并通过全部测试（合约 10 项、单元 9 项、端到端 9 项）
> 最后更新：2026-12

---

## 1 方案背景与目标

### 1.1 原实现的定位与局限

项目最初版本为了**把区块链原理讲透**，自行实现了一条教学链：PBFT 三阶段共识、P2P 广播、Merkle 树、区块文件落盘、JSON 风格链码。它的优点是每一步都能讲清"为什么这么设计"，缺点是：

| 问题 | 具体表现 |
| --- | --- |
| 智能合约能力弱 | 用 JS 函数模拟链码，没有真正的隔离执行环境、没有 gas、没有 ABI，业务规则与节点进程同生共死 |
| 生态不通用 | 私钥、地址、交易编码全是自定义格式，无法用 MetaMask / ethers / web3 等标准工具接入 |
| 可信度靠自证 | "账本没被改"依赖自己写的校验代码，评审时容易被问"你的校验器本身可不可信" |
| 演示手法失真 | 篡改演示是直接改磁盘 JSON 文件，这在实际链上做不到（区块哈希会立刻断链），说服力不足 |

### 1.2 改造目标（本次已达成）

1. **账本与合约执行交给工业级实现**：Hardhat Network（EVM）+ Solidity 合约，业务规则跑在真实 EVM 里。
2. **业务语义零妥协**：六环节状态机、角色准入、单证齐备、更正留痕四条规则全部保留，且改由合约强制。
3. **上下游零改动**：网关 HTTP 接口、React 前端页面、MySQL 索引器都不改一行代码；前端只改措辞（PBFT → EVM）。
4. **演示更真实**：篡改不再是"改文件"，而是"内部人拿到成员账户、绕过业务函数直接写合约存储"，审计靠「事件日志 vs 合约存储」对账发现。

### 1.3 约束条件（设计时的硬边界）

- 不能引入数据库或消息中间件：整套系统必须能在单机上一条命令起来，供答辩现场演示。
- 不能改成"每个成员跑一个独立 geth 节点"：那需要 5 个进程 + 5 份数据目录 + P2P 组网，演示环境不可控。
- 前端不改：所有响应字段名、结构必须与旧节点逐字一致。

> 这三条约束直接决定了下面的架构选型：**一个 Hardhat 节点承载账本，五个联盟成员以链上账户的身份分别签名提交交易**。这在语义上就是"许可链的五个组织共享一份账本"，只是把"5 个节点"折叠成"1 个记账节点 + 5 个签名身份"。

---

## 2 总体架构

### 2.1 改造后的分层

```
┌────────────────────────────────────────────────────────────────────┐
│ 展示层  frontend/  React 18 + Vite 六视图（浏览器）                   │
│         /api/network /api/assets /api/asset/:id /api/verify …        │
└──────────────────────────┬─────────────────────────────────────────┘
                           │ HTTP（字段格式与旧版完全一致）
┌──────────────────────────▼─────────────────────────────────────────┐
│ 网关层  backend/gateway/gateway.js（非联盟成员：不持私钥、不写账本）    │
│         多节点聚合 · 静态托管 · 请求转发 · MySQL 索引旁路              │
└──────────────────────────┬─────────────────────────────────────────┘
                           │ 127.0.0.1:7001–7005（每个成员一个端口）
┌──────────────────────────▼─────────────────────────────────────────┐
│ 成员节点  backend/evm/peer.js ×5                                     │
│  ┌────────────────┬─────────────────┬──────────────────────────┐    │
│  │ 事件投影         │ 合约读写         │ 审计对账                   │    │
│  │ projection.js   │ ethers Contract │ storage vs event-log      │    │
│  └────────────────┴─────────────────┴──────────────────────────┘    │
└──────────────────────────┬─────────────────────────────────────────┘
                           │ JSON-RPC（ethers v6，chainId 31337）
┌──────────────────────────▼─────────────────────────────────────────┐
│ 账本层  Hardhat Network（EVM，PoA 出块，自动打包）                     │
│  ┌──────────────────────────────────────────────────────────────┐  │
│  │ 合约 TraceRegistry（Solidity 0.8.24）                          │  │
│  │ 准入白名单 · 六环节状态机 · 单证锚点 · 更正留痕 · 事件日志       │  │
│  └──────────────────────────────────────────────────────────────┘  │
└────────────────────────────────────────────────────────────────────┘
```

### 2.2 改造前后对照

| 层 | 改造前 | 改造后 | 改动量 |
| --- | --- | --- | --- |
| 账本与共识 | 自研 PBFT + 区块 JSON 文件 | Hardhat Network（EVM） | 整体替换 |
| 业务规则载体 | `backend/_legacy/contracts/*.js` | `chain/contracts/TraceRegistry.sol` | 整体替换 |
| 成员节点 | `pbft-peer.js`（966 行） | `backend/evm/peer.js`（1115 行） | 整体替换 |
| 节点入口 | `backend/node/peer.js` | **10 行转发层**，`export { Peer } from '../evm/peer.js'` | 兼容垫片 |
| 启动编排 | 直接 fork 5 个节点 | 先拉起 Hardhat → 部署合约 → 再 fork 5 个节点 | `start.js` 重写 |
| HTTP 接口 | 12 个 `/api/*` | 同名同结构 12 个 | **零改动** |
| 网关 / 前端 / 索引器 | — | — | 接口零改动，前端仅改措辞 |

旧实现完整归档在 `backend/_legacy/`，附 `README.md` 说明新旧职责对应关系，评审时可对照讲解，不影响运行。

### 2.3 端口与进程表

| 端口 | 进程 | 角色 | 说明 |
| --- | --- | --- | --- |
| 8545 | Hardhat Network | 记账节点 + EVM | `chainId = 31337`，自动出块 |
| 7001 | peer0 | 海口海关（`customs`） | 成员节点，持私钥 |
| 7002 | peer1 | 洋浦港物流（`logistics`） | 成员节点，持私钥 |
| 7003 | peer2 | 保税仓储（`warehouse`） | 成员节点，持私钥 |
| 7004 | peer3 | 优选跨境（`merchant`） | 成员节点，持私钥 |
| 7005 | peer4 | 市场监管局（`regulator`） | 成员节点，持私钥 |
| 8080 | 网关 | 读扩散 + 静态托管 | 不持私钥 |
| 5173 | Vite dev server | 前端开发态 | 仅开发用 |

---

## 3 技术选型与版本矩阵

| 组件 | 版本 | 选型理由 |
| --- | --- | --- |
| Hardhat | 2.22.x | 内置 EVM 节点、Solidity 编译、测试框架、部署脚本四合一，一条命令起链，无外部依赖 |
| Solidity | 0.8.24 | 内置溢出检查、自定义错误（gas 更省、可携带结构化原因）、`unicode"…"` 字符串字面量 |
| @nomicfoundation/hardhat-ethers | 3.0.x | Hardhat 官方 ethers 适配，测试里可直接拿到合约实例 |
| ethers | 6.x | 后端唯一新增依赖；提供 `JsonRpcProvider`、`Wallet`、`Contract`、ABI 编解码 |
| Node.js | 22.x | 原生 ESM、`node --test` 内置测试运行器 |

编译配置要点（`chain/hardhat.config.js`）：

```js
solidity: {
  version: '0.8.24',
  settings: { optimizer: { enabled: true, runs: 200 }, viaIR: true, evmVersion: 'paris' },
}
```

- **`viaIR: true` 是必需的**：`registerAsset` 有 13 个参数，走默认编译管线会报 `Stack too deep`。IR 编译把中间结果落到内存，绕过栈深限制。
- **`evmVersion: 'paris'`**：不启用 `PUSH0` 等上海升级后的指令，保证在较旧的 EVM 实现上也能跑。
- **`mining: { auto: true }`**：交易提交即出块，符合演示场景"点一下就看到新块"的期待。

---

## 4 合约设计：TraceRegistry

单合约承载全部业务，文件 `chain/contracts/TraceRegistry.sol`。选择"一个合约"而非"多合约拆分"，是因为业务对象高度内聚（环节、单证、更正都挂在同一个 Asset 上），拆开只会增加跨合约调用的 gas 与复杂度。

### 4.1 存储模型

```
Member          成员准入
├─ nodeId / org / role / roleName / active
└─ 由 admin 在部署时 registerMember 建立白名单

Asset           溯源资产
├─ assetId / name / category / origin / originCountry / supplier
├─ spec / batchNo / hsCode / price / note
├─ createdAt / createdBy / createdByNodeId
├─ currentStage (uint8) / currentNode
├─ stages[]     StageRecord：code/name/org/nodeId/role/at/evidenceHash/location/payloadJson/txHash
├─ evidences[]  Evidence：docType/docNo/issuer/submitter/nodeId/timestamp/txHash/evidenceHash/note
├─ amendments[] Amendment：at/field/fromValue/toValue/reason/byOrg/nodeId/txHash
└─ exists (bool)

Anchor          单证哈希反查锚点（evidenceHash → 资产 + 单证类型 + 提交方）
```

设计取舍：**字段用 `string` 而非 `bytes32`**。链上存储成本更高，但换来两个好处：前端读出来直接可显示，不需要额外解码；中文内容可以直接存（配合 `unicode"…"` 字面量）。这是一个教学/演示项目的正确取舍——可读性 > 存储优化。

### 4.2 六环节状态机（合约强制）

| code | 环节 | 名称 | 责任角色 | 节点 | 是否须单证 |
| --- | --- | --- | --- | --- | --- |
| 1 | `ORIGIN` | 原产地登记 | `merchant` | 洋浦港 | 否 |
| 2 | `TRANSPORT` | 跨境运输 | `logistics` | 洋浦港 | 否 |
| 3 | `CUSTOMS` | 口岸申报查验 | `customs` | 海口港 | **是** |
| 4 | `BONDED` | 保税仓储 | `warehouse` | 保税仓 | **是** |
| 5 | `DISTRIBUTION` | 分销流通 | `merchant` | 保税仓 | 否 |
| 6 | `RETAIL` | 零售签收 | `merchant` | 三亚 | 否 |

环节元数据由 `stageMeta(uint8)` 在链上提供，后端启动时读一次缓存——**规则的唯一来源是合约**，后端不硬编码角色表。

### 4.3 四条业务规则的合约实现

| 规则 | 语义 | 合约实现 | 违反时错误 |
| --- | --- | --- | --- |
| **R1 角色权限** | 只有对应角色能推进对应环节 | `keccak256(actor.role) != keccak256(role)` → revert | `RoleMismatch` |
| **R2 时序防跳步** | 单向、逐级、不重复、不倒签 | 遍历 `stages` 查重 + `currentStage + 1 != code` + `timestamp < 上一环节` | `StageDuplicate` / `StageOrder` / `TimeOrder` |
| **R3 单证齐备** | 关键环节必须附单证哈希 | `requireEvidence && evidenceHash == bytes32(0)` → revert | `EvidenceRequired` |
| **R4 更正留痕** | 只允许白名单字段，且必须写改前/改后/理由 | `isAmendable(field)` + 追加 `Amendment` | `FieldNotAmendable` / `NoChange` / `EmptyField` |

R2 的核心三行（`recordStage` 内）：

```solidity
for (uint256 i = 0; i < asset.stages.length; i += 1) {
    if (asset.stages[i].code == code) revert StageDuplicate();   // 不可重复
}
if (asset.currentStage + 1 != code) revert StageOrder();          // 不可跳步/倒签
if (timestamp < asset.stages[asset.stages.length - 1].timestamp) revert TimeOrder(); // 不可补录
```

R4 额外加了一条**归属校验**：只有登记该资产的机构（`asset.createdBy == actor.org`）才能发起更正，防止 A 商户改 B 商户的商品。

### 4.4 合约接口清单

| 函数 | 可见性 | 签名要点 | 作用 |
| --- | --- | --- | --- |
| `registerMember` | `onlyAdmin` | `(address, nodeId, org, role)` | 建立准入白名单，重复注册拒绝 |
| `memberOf` | `view` | `(address) → Member` | 查账户身份，节点启动时自检 |
| `stageMeta` | `pure` | `(uint8) → (name, role, node, requireEvidence)` | 环节元数据唯一来源 |
| `stageCount` | `pure` | `() → uint8` | 固定返回 6 |
| `registerAsset` | `onlyMember` | 13 参数 + `timestamp` + `txHash` | 登记资产（仅 `merchant`） |
| `recordStage` | `onlyMember` | `(assetId, code, evidenceHash, location, payloadJson, timestamp, txHash)` | 推进环节 |
| `anchorEvidence` | `onlyMember` | `(assetId, evidenceHash, docType, docNo, issuer, note, timestamp, txHash)` | 单证存证（任何成员可存，含监管方） |
| `amendAsset` | `onlyMember` | `(assetId, fields[], values[], reason, timestamp, txHash) → changed` | 更正留痕 |
| `getAsset` | `view` | `(assetId) → Asset` | 读完整资产（含 stages/evidences/amendments） |
| `getAssetIds` | `view` | `() → string[]` | 全量编号 |
| `getAnchors` | `view` | `(bytes32 evidenceHash) → Anchor[]` | 单证反查所有存证记录 |
| `assetExists` | `view` | `(assetId) → bool` | 存在性判断 |
| `setDemoMode` | `onlyAdmin` | `(bool)` | 开关演示篡改能力 |
| `demoCorrupt` | `onlyAdmin` + demoMode | `(assetId, field, forgedValue)` | 绕过业务函数直接写存储 |
| `demoRestore` | `onlyAdmin` + demoMode | `(assetId, field, realValue)` | 按事件日志回填 |

### 4.5 错误码映射（合约 → 业务码）

Solidity 用**自定义错误**而非字符串 `require`，gas 更省且能携带结构化原因。后端 `backend/evm/errors.js` 把它翻译回原系统沿用的 `E_*` 码与中文提示，**网关和前端因此不需要认识任何合约错误名**。

| 合约错误 | 业务码 | 提示（可带上下文拼接） |
| --- | --- | --- |
| `NotMember` | `E_FORBIDDEN` | 提交方地址不在联盟成员名单内（链上准入拒绝） |
| `RoleMismatch` | `E_FORBIDDEN` | 「口岸申报查验」须由「口岸监管」角色提交，当前角色为 merchant |
| `AssetExists` | `E_ASSET_EXISTS` | 商品编号 FTZ-XX 已登记，不可重复创建 |
| `AssetNotFound` | `E_ASSET_NOT_FOUND` | 商品 FTZ-XX 尚未登记 |
| `StageDuplicate` | `E_STAGE_DUPLICATE` | 「跨境运输」已上链，不可重复记录 |
| `StageOrder` | `E_STAGE_ORDER` | 环节顺序错误：「保税仓储」须在「口岸申报查验」完成后进行 |
| `EvidenceRequired` | `E_EVIDENCE_REQUIRED` | 「保税仓储」必须附具单证哈希（SHA-256） |
| `TimeOrder` | `E_TIME_ORDER` | 环节时间早于上一环节，疑似补录倒签 |
| `NoChange` | `E_NO_CHANGE` | 没有检测到任何字段变化，更正交易被丢弃 |
| `FieldNotAmendable` | `E_FORBIDDEN` | 该字段不允许通过更正交易修改 |
| `LengthMismatch` / `EmptyField` | `E_PAYLOAD` | 更正字段与取值数量不一致 / 必填字段不能为空 |
| `DemoDisabled` | `E_DEMO_DISABLED` | 篡改演示开关未开启（需管理员调用 setDemoMode） |

翻译函数用三级回退提取错误名，兼容 ethers v6 在不同调用路径下的异常形状：

```js
if (error?.revert?.name) return error.revert.name;              // 1. 直读 revert.name
const data = error?.info?.error?.data ?? error?.data ?? …;      // 2. 解析 revert data
if (iface) { try { return iface.parseError(data).name; } catch {} }
return Object.keys(MAP).find((n) => message.includes(n)) ?? null; // 3. 文本匹配兜底
```

### 4.6 事件：审计的唯一基准

五个业务事件全部**只带索引不带上限**（`assetId` 等字符串未加 `indexed`，因为中文/长字符串哈希后无法反查），设计意图是"事件日志 = 不可改写的流水账"：

```solidity
event MemberRegistered(address indexed account, string nodeId, string org, string role);
event AssetRegistered(string assetId, …, uint64 timestamp, bytes32 txHash);
event StageRecorded(string assetId, uint8 code, …, bytes32 evidenceHash, …, bytes32 txHash);
event EvidenceAnchored(string assetId, bytes32 evidenceHash, …, bytes32 txHash);
event AssetAmended(string assetId, string field, string fromValue, string toValue, string reason, …);
event StorageCorrupted(string assetId, string field, string forgedValue); // 演示事件，不计入业务笔数
```

**为什么事件可以当审计基准**：EVM 的日志存在交易回执里，与交易哈希绑定。要改一条历史事件，必须改掉那个区块的交易根，进而改区块哈希，进而让其后所有区块断链——这是密码学上的不可能。而合约存储是可写的，只要有权限就能覆盖。**两者的差值，就是"内部人作恶"留下的痕迹**。这也是第 7 章篡改演示的理论基础。

---

## 5 账户与密钥体系

### 5.1 五个联盟成员 = 五个链上账户

部署脚本用 Hardhat 默认助记词按 BIP-44 确定性派生，**每次 `--reset` 后地址完全一致**（可复现，方便演示与截图核对）：

| 成员 | 账户 | 地址（本地固定） | 角色 |
| --- | --- | --- | --- |
| peer0 海口海关 | `m/44'/60'/0'/0/0` | `0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266` | `customs` |
| peer1 洋浦港物流 | `m/44'/60'/0'/0/1` | `0x70997970C51812dc3A010C7d01b50e0d17dc79C8` | `logistics` |
| peer2 保税仓储 | `m/44'/60'/0'/0/2` | `0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC` | `warehouse` |
| peer3 优选跨境 | `m/44'/60'/0'/0/3` | `0x90F79bf6EB2c4f870365E785982E1f101E93b906` | `merchant` |
| peer4 市场监管局 | `m/44'/60'/0'/0/4` | `0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65` | `regulator` |
| admin 合约管理员 | `accounts[9]` | `0xa0Ee7A142d267C1f36714E4a8F75612F20a79720` | — |

派生代码（`chain/scripts/deploy.js`）：

```js
const wallet = HDNodeWallet.fromPhrase(MNEMONIC, undefined, `m/44'/60'/0'/0/${index}`);
await registry.registerMember(wallet.address, nodeId, org, role); // 逐个建立准入白名单
```

### 5.2 密钥边界

- 私钥只写进 `chain/deployments/local.json`，且该文件**仅用于本地演示**，已在文档中标注不得提交到公开仓库。
- 网关（8080）**不持任何私钥**。它无法签名任何交易，被攻破也只能转发"会被合约拒绝"的请求。
- 每个成员节点只拿自己的私钥（`run-peer.js` 按 `nodeId` 从 deployments 里取对应项），不共享。

### 5.3 准入自检

节点启动时先调 `memberOf(myAddress)`，未注册则直接拒绝启动并打印原因。这一步把"准入制"从文档层面落实到了运行层面：**没有白名单里的账户，节点连不上业务**。

---

## 6 后端接入层设计

### 6.1 四个文件的职责边界

| 文件 | 行数 | 职责 | 关键点 |
| --- | --- | --- | --- |
| `backend/evm/config.js` | 58 | 读部署产物 + 合约 ABI；`toBytes32` / `fromBytes32` 编解码 | 64 位 hex → `0x…`；零值视为"无" |
| `backend/evm/errors.js` | 69 | 合约错误 → `E_*` 业务码 + 中文提示 | 三级回退提取错误名 |
| `backend/evm/projection.js` | 248 | 事件投影：按事件**增量重放**出与旧链码完全一致的视图 | 幂等、可从头重建 |
| `backend/evm/peer.js` | 1115 | 成员节点：HTTP 路由、读合约、提交交易、审计、篡改演示 | 复刻旧节点全部响应字段 |

### 6.2 读路径：事件投影 + 合约存储双轨

```
                  ┌──────────────────┐
   写交易 ───────►│  合约 TraceRegistry │
                  └────────┬─────────┘
                           │ emit 事件
              ┌────────────┴─────────────┐
              ▼                          ▼
     ┌─────────────────┐        ┌──────────────────┐
     │ 事件日志（不可改）│        │ 合约存储（可写）   │
     └────────┬────────┘        └────────┬─────────┘
              │ 增量重放                  │ 直接读取
              ▼                          ▼
     Projection（投影视图）         getAsset() 原始状态
              │                          │
              └────────► 逐字段对账 ◄─────┘
                            │
                    审计结论 valid / invalid
```

两轨各司其职：

- **投影视图**用于业务展示（`/api/assets`、`/api/asset/:id`）。它从事件重放出来，天然反映"账上真正记录过什么"，并补上旧链码算好的派生字段：`progress.percent`、`stagePlan`、`currentNode`、`amendments`。
- **合约存储**用于暴露篡改（`assetView()` 直接 `getAsset`）。如果只看投影，被改过的存储永远显示正确，审计就失去意义。

投影的增量性：`apply(event)` 按 `name` 分支累加，`replayFrom(fromBlock)` 支持从任意高度续放，因此节点重启不需要重建，审计前也只需追平到链头。

一个实现细节：`StorageCorrupted`（演示事件）在投影里**直接 `return`，不计入 `businessTx`**。否则演示一次篡改，页面上的"业务交易笔数"就会莫名多 1 笔，与真实业务不符。

### 6.3 接口兼容矩阵

旧节点的 12 个接口全部保留，字段名逐字一致（含 `0x` 前缀的 66 字符哈希）：

| 接口 | 旧实现 | 新实现 | 兼容性 |
| --- | --- | --- | --- |
| `GET /api/status` | 本地账本高度 | `provider.getBlockNumber()` | 一致，新增 `consensus.chainType='evm'` |
| `GET /api/blocks` | 读区块 JSON 文件 | `getBlock(n)` 逐块转换 | 一致 |
| `GET /api/block/:n` | 同上 | `getBlockFull()` 逐笔拉交易 | 一致（含 `certificate.votes`） |
| `GET /api/assets` | 链码视图 | `projection.queryAssets()` | 一致 |
| `GET /api/asset/:id` | 链码视图 | `assetView()` = 存储 + 投影 | 一致 |
| `GET /api/evidence/:hash` | 链码反查 | `projection.queryEvidence()` + `getAnchors` | 一致 |
| `GET /api/mempool` | 交易池 | Hardhat 自动出块，返回空池 + 说明 | 一致 |
| `POST /api/tx` | 写本地账本 | `contract.xxx()` 发交易 | 一致，错误码映射 |
| `GET /api/tx/:hash` | 读交易 | `provider.getTransaction()` | 一致 |
| `GET /api/verify` | 自研校验 | 区块连续性 + 存储/事件对账 | 一致，`verifier` 字段更新 |
| `POST /api/tamper` | 改 JSON 文件 | `demoCorrupt` 写合约存储 | 一致，语义升级 |
| `POST /api/restore` | 从备份还原 | `demoRestore` 按事件回填 | 一致，语义升级 |

新增字段都放在既有对象内部（如 `status.consensus.chainType`），不改变既有字段的层级，因此前端 `network.consensus.algorithm` 这类取值仍可直接读取。

### 6.4 写路径：预执行 + 重试

提交一笔业务交易的完整链路：

```
网关 POST /api/tx
  → 成员节点 route 解析（按 kind 分派 registerAsset / recordStage / anchorEvidence / amendAsset）
  → staticCall 预执行（不消耗 gas，提前拿到 revert 原因）
  → 真实发送：contract.xxx(args, { gasLimit })
  → 等待回执：tx.wait()
  → 失败则 translate() 成 { ok:false, code, error }
  → 成功返回 { ok:true, txHash, blockNumber, height }
```

**为什么要 `staticCall` 预执行**：自定义错误在 `estimateGas` 阶段会被 ethers 包装成 `CALL_EXCEPTION`，错误名容易丢失。先 `staticCall` 能把 revert 原样抛出来，`revert.name` 稳定可取，翻译成功率接近 100%。

**为什么要重试**：同一账户连续提交多笔交易时，nonce 可能因前一笔尚未确认而冲突（实测 seed 首轮出现 1/25 失败）。因此对 `nonce / replacement / timeout / already known / underpriced / coalesce` 这类瞬时错误重试 3 次。加入后连续两轮 seed 均 25/25 成功。

```js
for (let attempt = 0; attempt < 3; attempt += 1) {
  try { return await this.contract[fn](...args, opts); }
  catch (error) {
    if (!TRANSIENT.test(String(error?.shortMessage ?? error?.message))) throw error;
    await sleep(120 * (attempt + 1));
  }
}
```

### 6.5 启动编排（`backend/start.js`）

单条 `npm start` 完成六件事：

1. 清理残留端口（Windows 下 `taskkill`）。
2. `--reset` 时先调 `hardhat_reset` 并删除 `chain/deployments/local.json`（回到干净创世）。
3. 探测 8545：未监听则 `spawn` 拉起 `hardhat node`（直接调 `chain/node_modules/…/cli.js`，不依赖全局命令）。
4. 轮询 `eth_chainId` 直到节点就绪（避免"节点还没起来就部署"的竞态）。
5. 用 `eth_getCode` 判断合约是否已部署；未部署则 `hardhat run scripts/deploy.js --network localhost`。
6. fork 5 个成员节点 + 网关；退出时按进程树 `taskkill /T /F` 关掉 Hardhat。

这解决了原来"必须手动先起链再起节点"的操作负担，也让 `--reset` 的语义从"删本地账本文件"变成了"重置整条 EVM 链"。

---

## 7 演示篡改机制（关键设计）

### 7.1 问题：EVM 下"改历史区块"不成立

旧版篡改演示是直接改磁盘 JSON。在 EVM 里这条路走不通，也不该走通——改一个历史区块的交易，会让区块哈希变化，其后所有区块立即断链，`eth_getBlockByNumber` 立刻报不一致。演示会变成"我一改就报错"，而不是"改完一切正常，只有审计能发现"。

### 7.2 方案：内部人绕过业务函数直接写存储

真实世界中最危险的攻击不是"外部黑客改区块链"，而是**持有合法权限的内部人绕过业务流程改数据**。合约里 `demoCorrupt` 正是模拟这一行为：

```solidity
function demoCorrupt(string calldata assetId, string calldata field, string calldata forgedValue)
    external onlyAdmin
{
    if (!demoMode) revert DemoDisabled();
    // 只写存储，不发业务事件 —— 于是"账本流水"与"当前状态"出现分叉
    writeField(assets[assetId], field, forgedValue);
    emit StorageCorrupted(assetId, field, forgedValue);
}
```

它满足三个条件：
1. **写入成功**：`getAsset` 立刻返回伪造值，页面正常显示，看不出异常。
2. **事件日志不变**：没有任何 `AssetAmended` 事件，流水账上这笔伪造"从未发生过"。
3. **仅演示模式可用**：`demoMode` 由 admin 在部署时打开，生产语义下关闭（`DemoDisabled`）。

### 7.3 审计如何发现

`compareStateWithProjection()` 把每个资产的可更正字段逐一比对：

```js
for (const [assetId, projected] of this.projection.assets) {
  const raw = await this.read.getAsset(assetId);          // 合约存储
  for (const field of fields) {
    const chainValue = String(raw[field] ?? '');          // 存储里的值
    const logValue   = String(projected[field] ?? '');    // 事件重放出的值
    if (chainValue !== logValue) mismatches.push({ assetId, field, chainValue, logValue });
  }
}
```

审计前先 `replayFrom(lastBlock + 1)` 追平投影，否则刚上链、投影还没放完的交易会被误判（这个 bug 实测在 5 节点上表现为 4 个节点"存储 5 / 事件 4"误报，已修）。

### 7.4 完整闭环（实测数据）

```
① 审计    5/5 通过，stateMatches = true
     ↓
② POST /api/tamper {height, mode:'payload'}
   → 选中含业务交易的区块（无业务交易则自动向前回溯，返回 usedHeight）
   → demoCorrupt(assetId, 'origin', '【伪造】来源不明仓库')
     ↓
③ 页面   商品详情 origin 立刻显示伪造值，无任何"被改"提示
   POST /api/verify → valid:false，errors 含
     "商品 FTZ-FR-2026-0003 的「origin」与事件日志不一致
      （存储：【伪造】来源不明仓库 / 事件：法国 · 波尔多梅多克）"
   GET  /api/audit → summary.valid = 0（5 个成员全部报红）
     ↓
④ POST /api/restore（demoRestore 按事件日志回填真实值）
   → { ok:true, restored:true, fields:1, from:'event-log' }
     ↓
⑤ 审计    5/5 通过，stateMatches = true —— 闭环闭合
```

这个闭环的演示价值在于：**它能同时讲清"区块链防不住什么"和"审计怎么补上"**。区块链防的是"事后悄悄改历史"，防不住"有权限的人直接改当前状态"；后者靠"状态必须能由流水账重算出来"来发现。这是很多演示项目讲不清的一层。

---

## 8 部署与运行流程

### 8.1 一次性准备

```bash
npm install                 # 根工程依赖（含 ethers）
npm --prefix chain install  # Hardhat 工程依赖
npm run chain:compile       # 编译合约，产出 artifacts/
```

### 8.2 四步部署（推荐用一条命令）

```bash
npm start -- --reset        # 重置链 + 起链 + 部署 + 起 5 节点 + 起网关
npm run seed                # 灌入 3 件商品 25 笔业务交易
```

后台实际执行的四步：

| 步骤 | 命令 | 产物 |
| --- | --- | --- |
| ① 起链 | `hardhat node --hostname 127.0.0.1 --port 8545` | `chainId 31337` 的 JSON-RPC 端点 |
| ② 编译 | `hardhat compile` | `chain/artifacts/contracts/TraceRegistry.sol/*.json` |
| ③ 部署 | `hardhat run scripts/deploy.js --network localhost` | `chain/deployments/local.json`（含地址、ABI、5 成员私钥） |
| ④ 起节点 | `node backend/node/run-peer.js --node peer0 …` | 7001–7005 + 网关 8080 |

### 8.3 手动分步（便于答辩时逐步讲解）

```bash
# 终端 1：只起链
npm run chain

# 终端 2：编译并部署（另开一个终端）
npm run chain:compile
npm run chain:deploy

# 终端 3：起成员节点与网关（不再自动拉链）
npm start
```

### 8.4 常用命令

| 命令 | 作用 |
| --- | --- |
| `npm start` | 起全栈（复用已部署合约） |
| `npm start -- --reset` | 重置整条链后重起全栈 |
| `npm start -- --no-db` | 不起 MySQL 索引旁路 |
| `npm run chain` | 仅起 Hardhat 节点 |
| `npm run chain:compile` | 仅编译合约 |
| `npm run chain:deploy` | 仅部署并注册成员 |
| `npm run chain:test` | 合约测试（10 项） |
| `npm run seed` | 灌演示数据 |
| `npm run test` | 单元 + 端到端（18 项） |
| `npm run build:front` | 构建前端到 `frontend/dist`，由网关 8080 托管 |

### 8.5 部署产物结构（`chain/deployments/local.json`）

```jsonc
{
  "provider": "hardhat",
  "network": "localhost",
  "chainId": 31337,
  "rpcUrl": "http://127.0.0.1:8545",
  "contract": {
    "name": "TraceRegistry",
    "address": "0x700b6A60ce7EaaEA56F065753d8dcB9653dbAD35",
    "deployTx": "0x454dfe5b…",
    "admin": "0xa0Ee7A14…",
    "abi": [ … ]
  },
  "demoMode": true,
  "members": [
    { "nodeId": "peer0", "org": "海口海关监管中心", "role": "customs",
      "address": "0xf39Fd6…", "privateKey": "0xac0974…" }, …
  ]
}
```

一个容易踩的坑：`chain/` 是 **CJS 子工程**（Hardhat 2 的配置加载器按 CJS 解析 `hardhat.config.js`），而根工程是 **ESM**（`"type": "module"`）。两者不能混用同一个 `package.json` 上下文，所以 `chain/` 有独立的 `package.json` 与 `node_modules`。

---

## 9 测试方案与结果

三层测试，覆盖点各不相同：合约测规则本身，单元测接入层纯函数，端到端测真实链路。

### 9.1 合约测试（`chain/test/TraceRegistry.test.js`，10 项，全通过）

| # | 用例 | 验证点 |
| --- | --- | --- |
| 1 | 成员注册与身份查询 | `registerMember` + `memberOf` 字段正确 |
| 2 | 非成员被拒绝 | `NotMember` |
| 3 | 重复注册被拒绝 | `MemberExists` |
| 4 | 角色越权被拒绝（R1） | 物流账户登记原产地 → `RoleMismatch` |
| 5 | 跳步被拒绝（R2） | 未做运输直接报关 → `StageOrder` |
| 6 | 正常六环节流转 | `currentStage` 逐级推进到 6 |
| 7 | 重复记录被拒绝（R2） | `StageDuplicate` |
| 8 | 关键环节缺单证被拒绝（R3） | `EvidenceRequired` |
| 9 | 更正留痕（R4） | `changeCount` 与 `amendment.reason` 正确 |
| 10 | 单证锚点反查 | `getAnchors(hash)` 返回多机构记录 |

### 9.2 单元测试（`test/unit.test.js`，9 项，全通过）

针对接入层的纯函数与投影逻辑，不需要起链即可跑：

| # | 用例 | 验证点 |
| --- | --- | --- |
| 1 | SHA-256 | 与标准向量一致 |
| 2 | canonical / hashObject | 键序无关的稳定哈希 |
| 3 | secp256k1 签名 | 签验一致、改一个字即失败 |
| 4 | `toBytes32` / `fromBytes32` | 64 hex ↔ `0x…`，零值 → `null` |
| 5 | 投影：登记视图 | 字段与旧链码一致 |
| 6 | 投影：环节/单证/更正累加 | 三类事件各自归位 |
| 7 | 演示事件不计业务笔数 | `StorageCorrupted` 被跳过 |
| 8 | 投影幂等 | 同一事件重复 apply 结果不变 |
| 9 | 错误映射 | `RoleMismatch` → `E_FORBIDDEN` + 中文 |

### 9.3 端到端测试（`test/e2e.test.js`，9 项，全通过）

跑在真实链上，覆盖从 HTTP 到 EVM 的整条链：

| # | 用例 | 结果 |
| --- | --- | --- |
| 1 | 5 成员接入同一条 EVM 链，`chainType='evm'`、`contract` 为 0x 地址 | ✅ |
| 2 | 3 件商品在链上，环节数与单证数正确 | ✅ |
| 3 | 海关账户提交原产地登记 → `E_FORBIDDEN` | ✅ |
| 4 | 跳步提交 → `E_STAGE_ORDER` | ✅ |
| 5 | 保税仓储缺单证 → `E_EVIDENCE_REQUIRED` | ✅ |
| 6 | 用 `samples/` 文件真实哈希查单证锚点 | ✅ |
| 7 | 区块头含真实 EVM `stateRoot` 与交易 | ✅ |
| 8 | 全节点审计 5/5 通过且状态根一致 | ✅ |
| 9 | 篡改 → 审计变红（0/5）→ 恢复 → 审计变绿（5/5） | ✅ |

### 9.4 测试工程化细节

- **用例自带前置清理**：第 9 项开头先 `POST /api/restore`。因为该用例会改合约存储，若上一轮中断（Ctrl+C）会留下篡改状态，导致下一轮第 9 项的"篡改前应通过"断言失败。这是实测踩过的坑。
- **链未启动时优雅跳过**：测试开头探测 `/api/network`，2 秒超时即 `skip` 并提示"请先 npm start 与 npm run seed"，不会报一堆红色错误淹没有效信息。
- **支持直连节点**：`postTo(url, body)` 允许绕过网关直连 7001，用于验证"每个成员节点都能独立提供完整接口"。

### 9.5 总览

| 层级 | 文件 | 用例数 | 结果 | 耗时 |
| --- | --- | --- | --- | --- |
| 合约 | `chain/test/TraceRegistry.test.js` | 10 | 10 passing | ~0.7s |
| 单元 | `test/unit.test.js` | 9 | 9 pass | ~0.1s |
| 端到端 | `test/e2e.test.js` | 9 | 9 pass | ~6.4s |

---

## 10 与自研 PBFT 链的对比

这不是"新技术一定更好"的问题，两者服务的目标不同。

| 维度 | 自研 PBFT 链（旧） | Hardhat EVM 链（新） |
| --- | --- | --- |
| 共识算法 | 自实现 PBFT 三阶段（pre-prepare / prepare / commit） | Hardhat 内置 PoA，自动出块 |
| 拜占庭容错 | 支持 f 个恶意节点（3f+1），**可讲原理** | 单出块者，**无真实 BFT**（本地演示定位） |
| 交易执行 | JS 函数，进程内 | EVM 字节码，隔离执行 + gas 计量 |
| 合约语言 | JS 链码（自定义风格） | Solidity 0.8.24（行业标准） |
| 工具生态 | 无 | MetaMask / ethers / web3 / Remix / Hardhat 全套 |
| 密钥与地址 | 自定义格式 | secp256k1 + EIP-55 地址，标准可互操作 |
| 账本存储 | 区块 JSON 文件 + 内存状态 | LevelDB（Hardhat 内部）+ EVM 状态树 |
| 状态证明 | 自实现 Merkle 根 | 真实 EVM `stateRoot` / `transactionsRoot` |
| 篡改演示 | 改磁盘文件（哈希会断链，逻辑上不成立） | 内部人写存储（存储与事件分叉，语义成立） |
| 审计方式 | 自实现校验器（"校验器可信吗"） | 区块连续性 + 存储/事件对账（密码学依据） |
| 代码量 | 节点 966 行 + core 4 文件 + 链码 | 合约 621 行 + 接入层 1490 行 |
| 依赖 | 零第三方（纯 Node） | ethers + hardhat（仅这两个） |
| 起链成本 | 一条命令 | 一条命令（自动拉链 + 部署） |
| 答辩讲解价值 | **高**：每个字节都能解释 | 中：依赖"标准实现是可信的"这一前提 |
| 工程可信度 | 低：需要自证 | **高**：同行评审认标准工具 |

**结论**：旧实现更适合"讲原理"，新实现更适合"讲工程"。本项目最终选新实现，理由是"溯源存证系统"的核心说服力在于**规则由谁执行、账本由谁维护**——交给 EVM 后，"业务规则写死在合约里、记账节点也无权绕过"这句话才站得住。旧实现保留在 `backend/_legacy/`，答辩时可以对照讲"为什么自研 PBFT 在这类系统里不如成熟 EVM 合适"，反而是加分项。

---

## 11 已知限制与演进路线

### 11.1 当前限制（需在答辩时主动说明）

| 限制 | 影响 | 为什么接受 |
| --- | --- | --- |
| 单出块节点，无真实 BFT | 记账节点宕机则链不可用；无法演示"作恶节点被投票踢出" | 演示环境要求一条命令起全套；BFT 的可信度在生产中应由 Hyperledger Fabric / FISCO BCOS 提供 |
| 私钥明文存于 deployments | 仅本地演示可用 | 生产应使用 KMS / HSM / 钱包托管 |
| 数据全在本地 LevelDB | 无跨机冗余 | 单机演示，跨机部署属运维范畴 |
| 无 gas 经济模型 | 不模拟手续费 | 许可链通常免 gas 或由联盟统一结算 |
| 未做合约升级代理 | 改合约需重新部署、迁移数据 | 教学项目改合约频率低；生产应上 UUPS/Transparent Proxy |

### 11.2 演进路线（按优先级）

1. **多记账节点**：换成 `hardhat` + 多个 `geth --dev` 或直接用 **Hyperledger Besu** 的 IBFT 2.0 四节点集群，保留现有合约与接入层不动 —— 因为 `peer.js` 只依赖 JSON-RPC，换链不改代码。
2. **合约可升级**：引入 OpenZeppelin UUPS 代理，把 `TraceRegistry` 的逻辑与存储分离，支持规则迭代而保留历史数据。
3. **密钥托管**：私钥移入 KMS，节点只持有签名委托，消除"节点被拖库即失去全部成员身份"的风险。
4. **零知识存证**：单证目前存哈希，未来可对"原产地证内容"做 ZK 证明，实现"证明合规但不泄露商业信息"。
5. **跨链锚定**：把每日状态根锚定到公链（如长安链/以太坊），实现"联盟链内部可信 + 外部可验证"。

---

## 12 附录

### 12.1 文件清单

```
chain/                                 Hardhat 工程（CJS）
├─ hardhat.config.js                   编译/网络/路径配置
├─ contracts/TraceRegistry.sol         业务合约（621 行）
├─ scripts/deploy.js                   部署 + 成员注册 + 写部署产物
├─ test/TraceRegistry.test.js          合约测试 10 项
├─ deployments/local.json              【生成】合约地址、ABI、成员私钥
└─ artifacts/                          【生成】编译产物

backend/evm/                           EVM 接入层（ESM）
├─ config.js                           部署产物加载 + bytes32 编解码
├─ errors.js                           合约错误 → 业务码
├─ projection.js                       事件投影
└─ peer.js                             成员节点（~1115 行）

backend/node/peer.js                   兼容垫片（10 行转发）
backend/start.js                       启动编排（~307 行）
backend/_legacy/                       旧 PBFT 实现归档（含 README 对照表）
```

### 12.2 排错速查

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| `ECONNREFUSED 127.0.0.1:8545` | Hardhat 未启动 | `npm run chain` 或 `npm start` |
| `合约未部署` / `contractAlive=false` | deployments 缺失或链已重置 | `npm start -- --reset` |
| 所有写交易 `E_FORBIDDEN` | 节点地址不在白名单（换了链但没重部署） | 删 `chain/deployments/local.json` 后重新部署 |
| `Stack too deep` | 关闭了 `viaIR` | `hardhat.config.js` 里 `viaIR: true` |
| `Invalid character in string` | 中文字符串未加 `unicode` 前缀 | 写 `unicode"中文"` |
| `ER_DATA_TOO_LONG: block_hash` | 索引列 `CHAR(64)` 装不下 `0x` + 64 | 已改 `VARCHAR(72)`；执行 `db:drop` + `db:init` |
| `asset_id cannot be null` | 部署/准入交易被当业务交易索引 | 索引器已过滤 `item?.assetId` |
| 审计误报"存储 5 / 事件 4" | 投影未追平就比对 | 已修：`verifyIntegrity` 先 `replayFrom` |
| 演示一次篡改后业务笔数 +1 | `StorageCorrupted` 被计入 | 已修：投影对该事件 `return` |
| seed 偶发少 1 笔 | 同账户 nonce 竞争 | 已修：`submitTx` 3 次瞬时重试 |
| 页面显示"合约地址 —" | 网关未透传 | 已修：`networkOverview()` 透传 `contract` |

### 12.3 最小验证命令（交付自检）

```bash
npm run chain:test      # 期望 10 passing
npm run test            # 期望 18 pass（9 单元 + 9 端到端）
curl -s localhost:8080/api/network | head -c 400   # 期望 chainType:evm
curl -s localhost:7004/api/verify | head -c 400    # 期望 valid:true
```
