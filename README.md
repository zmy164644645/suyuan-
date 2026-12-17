# 自贸港跨境商品溯源与存证系统（联盟链）

> 区块链技术原理及应用 · 课程考核项目
> 一套**可运行、可演示、可答辩**的联盟链系统，账本与合约执行基于 **Hardhat Network（EVM）**，业务规则写在 **Solidity 0.8.24** 合约里，五个联盟成员各持一个链上账户签名提交。
> 后端仍是 **纯 JavaScript**（Node ESM），除 `ethers` 与 `hardhat` 外无其他框架。
> 另附 **MySQL 索引层**（可选）：链是唯一事实来源，数据库只做可 SQL 查询的读模型，删库可用一条命令从链重建。
>
> 📄 区块链端技术方案见 [`docs/技术方案-Hardhat联盟链.md`](docs/技术方案-Hardhat联盟链.md)（架构、合约接口、部署流程、测试用例、与自研 PBFT 链对比）。

---

## 一、这是什么

面向海南自贸港跨境商品场景，由 5 个业务方各运行一个节点组成联盟链，把「海外产地 → 跨境运输 → 口岸查验 → 保税仓储 → 分销流通 → 零售签收」六个环节逐级上链，实现两件事：

| 能力 | 解决的问题 | 技术手段 |
| --- | --- | --- |
| **溯源** | 消费者扫码看到的"进口奶粉"，怎么证明它真是从新西兰来的、真过了海关？ | 六环节状态机 + 参与方角色权限 + 全链签名校验 |
| **存证** | 报关单、提单、检验检疫证明被 PS 了怎么办？ | 单证哈希上链 + Merkle 根 + 浏览器本地重算哈希比对 |

关键点：**链上不存文件，只存 32 字节哈希**。原文留在各自业务系统，既保护商业隐私，又能随时验证"这份文件有没有被动过"。

---

## 二、为什么用 Hardhat（以及为什么曾经不用 Fabric）

这是答辩必问题，先给结论：**这条链的可信度不该建立在"我写的校验器自己说没问题"上，而应建立在"规则由 EVM 执行、账本由标准节点维护"上。**

| 维度 | 直接部署 Hyperledger Fabric | 本项目的 Hardhat EVM 方案 |
| --- | --- | --- |
| 起链成本 | Docker Compose + 镜像 + 证书体系（MSP/TLS），约 30 分钟起一次 | 一条 `npm start`：自动拉链 → 部署合约 → 起 5 成员 → 起网关 |
| 演示环境可控性 | 多容器，演示机上容易起不来 | 单机单进程，断网也能跑 |
| 合约语言 | Go / Java 链码，改一次要重新打包部署 | Solidity，改完 `npm run chain:deploy` 即生效 |
| 规则强制性 | 链码在背书节点执行，同样强制 | 合约在 EVM 执行，**业务函数 + 准入白名单双强制** |
| 工具生态 | 需要 Fabric SDK 才能接入 | ethers / MetaMask / Remix 随便接 |
| 讲得清什么 | "我起了 3 个 peer" | 状态机为什么不可跳步、事件日志为什么不可改、存储和流水账怎么会分叉 |

> 早期版本曾用自研 PBFT 把"共识原理"完整实现了一遍（代码归档在 `backend/_legacy/`，含新旧职责对照表），适合讲原理；本次改造换成 Hardhat，是为了让"**规则写死在合约里、记账节点也无权绕过**"这句话站得住。两者的取舍对比见技术方案文档第 10 章。

关于"为什么不用 Fabric"：不是不会用，是这门课的场景不需要它。Fabric 的价值在多组织跨机部署、通道隔离、私有数据集合；本项目是单机演示，用 Fabric 会把"看得见的密码学"退化成"看不见的黑盒"，同时让答辩现场多一层 Docker 依赖风险。若真要多机部署，现有的 `peer.js` 只依赖 JSON-RPC，换 Besu / geth 集群无需改业务代码。

---

## 三、快速开始

环境要求：Node.js ≥ 18（推荐 22）。首次使用需装两次依赖：

```bash
npm install --prefix .          # 根工程：react/react-dom/vite + ethers
npm install --prefix chain      # Hardhat 工程：hardhat + ethers 适配器（独立 package.json）
```

> `chain/` 是独立的 **CJS** 子工程（Hardhat 2 的配置加载器按 CJS 解析），根工程是 **ESM**，两者不能共用一套依赖，所以必须分别装。
> MySQL 索引层另需 `mysql2`（MySQL 建议 8.0.19+）。`frontend/dist` 已随仓库提供，不装前端依赖也能直接看构建产物。

### 方式一：双击运行（Windows，推荐）

进 `scripts/` 目录，按需双击：

| 脚本 | 作用 |
|---|---|
| `demo.bat` | **一键演示**：启动网络 → 灌注数据 → 自动打开浏览器 |
| `start.bat` | 只启动网络（加 `--reset` 参数可清空账本重来） |
| `dev-front.bat` | 只启动**前端联调服务**（Vite · :5173，热更新，`/api/*` 代理给网关） |
| `seed.bat` | 只灌注演示数据（前提：网络已启动） |
| `test.bat` | 运行测试套件（28 项：10 合约 + 9 单元 + 9 端到端） |
| `stop.bat` | 停止全部节点与 Hardhat（按端口精确结束，不影响其他 node 程序；已含 8545） |
| `db.bat` | 数据库索引层：`db.bat --sync` / `--rebuild` / `--stats` |

> 前端改动后按 `npm run build:front` 重新构建，`npm start` 打开的 :8080 才会更新；`scripts/ui-check.mjs` 可用无头 Chrome 逐页自检。

### 方式二：命令行

```bash
# 0. 首次使用：编译合约（产出 chain/artifacts）
npm run chain:compile

# 1. 一键启动：重置链 → 拉起 Hardhat → 部署合约 → 起 5 个成员 → 起网关
npm start -- --reset

# 2. 另开一个终端，灌注演示数据（3 批跨境商品、25 笔交易）
npm run seed

# 3. 浏览器打开
http://127.0.0.1:8080
```

停止：在启动终端按 `Ctrl + C`，或运行 `scripts/stop.bat`（会一并关掉 Hardhat 节点）。

> `npm start` 自己会检测 8545 有没有在跑：没跑就 `spawn` 拉起 Hardhat；合约没部署就自动执行部署脚本。所以你**不需要**先手动起链。
> `--reset` 现在做两件事：`hardhat_reset` 重置整条 EVM 链 + 删除 `chain/deployments/local.json`，然后重新部署合约。不带该参数启动会复用已有合约地址与历史账本。

想手动分步（答辩时逐步讲解更清楚）：

```bash
npm run chain            # 终端 1：只起 Hardhat 节点（:8545）
npm run chain:compile    # 终端 2：编译合约
npm run chain:deploy     #        部署合约 + 注册 5 个成员
npm start                # 终端 3：起成员节点 + 网关（复用已部署合约）
```

### 前端与后端怎么互通（三种跑法，任选一种）

后端（网关 `:8080`）只做两件事：托管前端、把请求转发给对应节点。前端 `api.js` 启动时会自动探测后端地址，所以下面三种跑法**都不用改代码**：

| 跑法 | 怎么起 | 浏览器打开 | 请求路径 |
|---|---|---|---|
| **① 一体运行**（答辩用这个） | `npm start` | <http://127.0.0.1:8080> | 网关直接托管 `frontend/dist`，同源相对路径 |
| **② 分开联调**（改前端时用） | 终端 A `npm start`；终端 B `npm run dev:front` | <http://127.0.0.1:5173> | Vite 开发服务器热更新，`/api/*`、`/samples/*` 反向代理到 8080 |
| **③ 纯静态托管** | 用 VS Code Live Server 等打开 `frontend/dist` | 静态服务器的地址 | 同源探测失败后自动跨域直连 `127.0.0.1:8080`（网关已开放 CORS） |

判断"到底连的是谁"：页面右下角状态栏的**网关**会显示当前实际使用的地址，失败时也显示它，排错不用猜。

- **端口变了**：改 `config/network.json` 的 `gateway.port`，`dev:front` 会自动跟随；第 ③ 种跑法在 URL 上加 `?api=http://127.0.0.1:新端口`，或在页面里提前声明 `window.__API_BASE__`。
- **前后端不在同一台机器**：把 URL 换成 `?api=http://<后端IP>:8080`，并把 `network.json` 里 `gateway.host` 改成 `0.0.0.0`。
- **双击 index.html 打不开是正常的**：浏览器在 `file://` 下禁用模块脚本，页面会直接给出可照着敲的启动命令。
- **跨域只放开通信，不放开权限**：网关仍不持私钥、不代签，越权写入照样在链上被合约拒绝。

### 前端是 React + Vite 组件化工程

```
frontend/src/
├── main.jsx                    挂载入口
├── App.jsx                     hash 路由、顶栏/状态栏轮询、页面装配
├── api/client.js               网关接口封装（自动探测后端地址）
├── lib/                        格式化、剪贴板、toast 与抽屉的发布订阅
├── components/
│   ├── layout/Chrome.jsx       双层头部、页签、状态栏、页面标题行、错误兜底
│   └── ui/                     Button/Panel/Metric/DataTable/Tag/Hash/Hash/
│                               FieldList/ResultBox/Toolbar/DrawerHost/ToastHost
└── views/                      Overview / Trace / Evidence / Explorer / Tamper / Console / Warehouse
```

```bash
npm run dev:front     # 5173 热更新，配合 npm start 使用
npm run build:front   # 生成 frontend/dist，网关（:8080）自动改为托管它
npm install           # 首次拉取 react/react-dom/vite
```

> 改完前端要跑一次 `npm run build:front`，`http://127.0.0.1:8080` 才会更新；只跑 `npm run dev:front` 的话用的是 5173 上的实时版本。网关的判断逻辑：`frontend/dist/index.html` 存在就托管 dist，否则退回源码目录。

改完想确认没写坏，可以跑一次交互自检（无头 Chrome 逐页打开并点击关键控件，输出控制台报错）：

```bash
node scripts/ui-check.mjs                 # 检查 5173
node scripts/ui-check.mjs http://127.0.0.1:8080   # 检查生产构建
```

### 可选：启用 MySQL 索引层（约 2 分钟）

不启用也能跑完整演示——数据库是加分项，不是前置条件。

```bash
# 1. 装唯一的外部依赖
npm install mysql2

# 2. 填连接信息（口令建议用环境变量，别写进仓库）
copy config\database.example.json config\database.json    # 然后改 user / password

# 3. 建库建表（会自动 CREATE DATABASE）
npm run db:init

# 4. 正常启动网络，网关会自动开始增量索引
npm start

# 5. 灌数据后可用 SQL 视角检查
npm run db:stats
```

打开 <http://127.0.0.1:8080/#/warehouse> 就是「数据仓库」页：连接状态、同步滞后、六环节到达率、成员活跃度、可现场执行的 SQL 演示查询。

- 想完全跳过数据库：`npm run start:no-db`（所有 `/api/db/*` 返回 503，其余功能不受影响）
- 想从链上重建索引：`npm run db:rebuild`（实测 31 块约 0.3 秒）
- 设计思路与表结构：见 [`docs/数据库设计.md`](docs/数据库设计.md)

---

## 四、网络拓扑

```
                    ┌─────────────────────────────┐
                    │   应用网关 :8080（非成员）    │
                    │   只转发、不持私钥、不代签     │
                    └──────────────┬──────────────┘
                                   │
        ┌──────────────┬───────────┼───────────┬──────────────┐
        │              │           │           │              │
   ┌────▼────┐   ┌─────▼─────┐ ┌───▼────┐ ┌────▼─────┐  ┌─────▼─────┐
   │ peer0   │   │  peer1    │ │ peer2  │ │  peer3   │  │  peer4    │
   │ 海口海关 │   │ 洋浦港物流 │ │保税仓储│ │ 跨境商户  │  │ 市场监管   │
   │ :7001   │   │  :7002    │ │ :7003  │ │  :7004   │  │  :7005    │
   └────┬────┘   └─────┬─────┘ └───┬────┘ └────┬─────┘  └─────┬─────┘
        │  ethers v6 · JSON-RPC（各持一个成员账户私钥签名）      │
        └──────────────┬───────────┼───────────┬──────────────┘
                       ▼           ▼           ▼
              ┌──────────────────────────────────────────┐
              │  Hardhat Network :8545  (chainId 31337)   │
              │  PoA 出块 · 自动打包 · EVM 执行            │
              │  ┌────────────────────────────────────┐  │
              │  │ 合约 TraceRegistry (Solidity 0.8.24)│  │
              │  │ 准入白名单 · 六环节状态机 · 单证锚点  │  │
              │  │ 更正留痕 · 事件日志（审计基准）       │  │
              │  └────────────────────────────────────┘  │
              └──────────────────────────────────────────┘
```

**三个业务方，五个链上账户**：考核要求「一般情况下有三个业务方」，本系统按真实业务链拆成监管方 / 物流与仓储方 / 贸易与分销方；一个业务方可以有多个节点，但业务权限按角色区分。前端「网络总览」首屏即按这三个业务方分组展示（配置见 `frontend/src/peizhi/sanyefang.js`）。

| 业务方 | 成员节点 | 在链条上负责什么 |
| --- | --- | --- |
| 监管方 | 海口海关、省市场监管局 | 单证核验、查验放行、抽检存证、全链只读审计 |
| 物流与仓储方 | 洋浦港物流、保税仓储 | 海运在途轨迹、保税入库核销、温控巡检 |
| 贸易与分销方 | 跨境商户 | 产地备案、分销流通登记、零售签收 |

**五个联盟成员 = 五个链上账户**（BIP-44 确定性派生，每次 `--reset` 后地址固定不变）：

| 节点 | 业务方 | 角色 | 链上地址（本地固定） | 可写环节 |
| --- | --- | --- | --- | --- |
| peer0 | 海口海关监管中心 | `customs` 口岸监管 | `0xf39F…2266` | 口岸申报查验 |
| peer1 | 洋浦港国际物流 | `logistics` 跨境物流 | `0x7099…79C8` | 跨境运输 |
| peer2 | 海南保税仓储服务中心 | `warehouse` 保税仓储 | `0x3C44…93BC` | 保税仓储 |
| peer3 | 海南优选跨境商品有限公司 | `merchant` 品牌经销 | `0x90F7…b906` | 原产地登记、分销流通、零售签收 |
| peer4 | 海南省市场监督管理局 | `regulator` 监督抽检 | `0x15d3…6A65` | 仅存证（抽检报告）、全链只读审计 |
| — | 合约管理员 | `admin` | `0xa0Ee…9720` | 成员注册、演示开关 |

**共识与准入**：出块由 Hardhat 内置验证者完成（PoA、交易即出块），链上准入由合约 `registerMember` 建立的地址白名单强制——不在名单内的地址发任何业务交易都会被 `NotMember` 拒绝。

> 与自研 PBFT 的差别要如实说明：本方案是**单出块节点的 EVM 链**，具备真实的合约执行与不可改写的事件日志，但没有"多节点投票容错"。这是"单机演示可一条命令起全套"这一约束下的取舍，技术方案文档第 11 章列了演进路线（换 Besu IBFT 多节点集群时业务代码不用改）。

---

## 五、目录结构

```
qklsuyuan/
├── README.md                    项目说明（本文件）
├── package.json                 脚本入口（npm run start / seed / test）
├── .gitignore                   忽略账本数据与依赖
├── config/network.json          联盟成员配置（端口、组织、角色、配色）
├── config/database.example.json MySQL 连接模板（复制成 database.json 后填口令，已 gitignore）
├── scripts/                     一键运行脚本（Windows 双击即可）
│   ├── demo.bat                 一键演示：启动 + 灌数据 + 开浏览器
│   ├── start.bat                启动网络
│   ├── seed.bat                 灌注演示数据
│   ├── test.bat                 运行测试
│   └── stop.bat                 停止全部节点
├── chain/                       Hardhat 工程（独立的 CJS 子工程，需单独 npm install）
│   ├── hardhat.config.js        编译参数（0.8.24 + viaIR + paris）、网络、路径
│   ├── contracts/
│   │   └── TraceRegistry.sol    业务合约（621 行）：准入 + 六环节状态机 + 单证锚点 + 更正留痕
│   ├── scripts/deploy.js        部署 + 注册 5 个成员 + 写部署产物
│   ├── test/
│   │   └── TraceRegistry.test.js 合约测试（10 项）
│   ├── deployments/local.json   【生成】合约地址、ABI、5 成员地址与私钥（仅本地演示）
│   └── artifacts/               【生成】编译产物（后端从这里读 ABI）
├── backend/
│   ├── evm/                     EVM 接入层（ESM，账本交互都在这里）
│   │   ├── config.js            加载部署产物 + bytes32 ↔ 0x 编解码
│   │   ├── errors.js            合约自定义错误 → E_* 业务码 + 中文提示
│   │   ├── projection.js        事件投影：按事件增量重放出业务视图
│   │   └── peer.js              成员节点（1115 行）：HTTP 路由 + 合约读写 + 审计 + 篡改演示
│   ├── node/
│   │   ├── peer.js              兼容垫片（10 行，转发到 evm/peer.js）
│   │   └── run-peer.js          节点启动入口（加载本节点私钥后启动）
│   ├── gateway/gateway.js       聚合网关 + 静态资源 + 跨节点一致性比对
│   ├── core/                    密码学工具（crypto.js）——仍被前后端共用的哈希与签名实现
│   ├── db/                      MySQL 索引层（可选，不装驱动自动降级）
│   │   ├── pool.js              连接池、建库建表、健康检查、优雅降级
│   │   ├── schema.sql           7 张表 + 4 个视图的建表语句
│   │   ├── indexer.js           增量同步 / 全量重建 / 高度回填（只索引业务交易）
│   │   ├── repository.js        读模型查询 + 7 条白名单演示 SQL
│   │   ├── config.js            配置加载（环境变量 > 文件 > 默认值）
│   │   └── init.js              命令行：建表 / 同步 / 重建 / 统计
│   ├── seed/seed.js             演示数据灌注
│   ├── start.js                 启动编排（重置链 → 拉 Hardhat → 部署 → 起节点 → 起网关）
│   ├── _legacy/                 旧自研 PBFT 实现归档（pbft-peer.js / core / JS 链码 + 对照表）
│   └── data/                    运行时数据（节点密钥），可安全删除后 --reset 重建
├── vite.config.js               Vite 配置：root=frontend，/api 反代到网关，产物输出 dist
├── frontend/
│   ├── index.html               Vite 入口（只留挂载点与 file:// 提示）
│   ├── styles.css               视觉系统：白/浅灰三层底色 + 发丝线 + 大圆角 + 单一强调色
│   ├── src/
│   │   ├── main.jsx             React 挂载入口
│   │   ├── App.jsx              hash 路由、状态轮询、页签与页面装配
│   │   ├── api/client.js        网关接口封装 + SHA-256
│   │   ├── peizhi/sanyefang.js  三个业务方的定义（名称、职责、所属节点）
│   │   ├── lib/                 format / clipboard / toast / drawer
│   │   ├── components/
│   │   │   ├── layout/Chrome.jsx  单行毛玻璃导航、状态栏、页面大标题、错误兜底
│   │   │   └── ui/              Button / Panel / Metric / DataTable / Tag / Hash
│   │   │                        FieldList / ResultBox / Toolbar / DrawerHost / ToastHost
│   │   └── views/               七个页面组件，每个页面内部再拆子组件
│   ├── dist/                    Vite 构建产物（网关优先托管这一层）
│   └── _legacy/js/              旧的原生 JS 实现，仅作对照，不参与构建
├── samples/                     真实单证样本（可拖入"存证核验"页验证）
├── test/
│   ├── unit.test.js             单元测试：哈希/签名、bytes32 编解码、事件投影、错误映射（9 项）
│   └── e2e.test.js              端到端测试：EVM 链、溯源、准入、时序、单证、篡改恢复（9 项）
├── wendang/                     期末报告（模板下发后按模板导出）
│   └── README.md                报告要覆盖的内容与三个业务方对照表
└── docs/
    ├── 技术方案-Hardhat联盟链.md 区块链端方案：架构、合约接口、部署、测试、与 PBFT 对比
    ├── 设计文档.md              架构、数据结构、共识、合约、安全分析
    ├── 数据库设计.md            MySQL 读模型：为什么加、表结构、同步机制、答辩问答
    └── 答辩演示脚本.md          5 分钟演示流程 + 常见提问应答
```

---

## 六、七个功能页

| 页面 | 看什么 | 对应原理 |
| --- | --- | --- |
| **网络总览** | 5 成员拓扑与链上地址、链高度、状态一致性、出块节奏；点节点看该节点视图、拒单与合约地址 | EVM 链（chainId 31337）、链上准入白名单、事件投影一致性 |
| **商品溯源** | 六环节时间轴、每环节的提交方/区块/交易号/单证哈希；可展开原始载荷、可直接更正登记信息 | 状态机流转、角色权限、可追溯性、更正留痕 |
| **存证核验** | 拖文件进去（或点样本行）→ 本地算 SHA-256 → 与链上比对 | 哈希单向性、雪崩效应、抗碰撞 |
| **区块浏览器** | 区块头全部字段（含真实 EVM `stateRoot` / `transactionsRoot`）、交易集合、交易签名与状态根；支持上一块/下一块/按高度跳转 | 哈希链（`parentHash`）、Merkle 交易根、EVM 状态树 |
| **篡改演示** | 绕过业务函数直接改合约存储 → 全网审计标红（0/5）→ 按事件日志回填 → 审计变绿（5/5） | 存储可写 vs 事件日志不可改、状态可由流水账重算 |
| **业务操作台** | 以各成员账户身份发交易（登记 / 环节 / 存证 / **更正**），看越权/跳步/缺单证被合约 revert | Solidity 合约执行、自定义错误、准入控制 |
| **数据仓库** | MySQL 连接与同步状态、索引行数、六环节到达率、成员活跃度、7 条可现场执行的 SQL | 读写分离（CQRS）、SQL 聚合、索引与视图 |

### 交互说明：数据不是死的

- **能点**：KPI 卡片、拓扑节点、出块柱、区块行、交易行、单证行、环节卡片，点了都有下钻（抽屉或跳转）。
- **能改**：商品登记信息可在「商品溯源 → 编辑登记信息」或「操作台 → 登记更正」里修改，
  提交的是一笔 `ASSET_AMEND` 交易——**不删除历史，只追加修订**，旧值、新值、原因、提交方全部上链。
- **能改流程**：溯源页每件商品都有「补录下一环节」，点它自动跳到操作台，并按该环节的角色选好签署节点、填好商品编号。
- **能改状态**：篡改演示里选任意一个含业务交易的区块，点击「篡改」把某个字段写成伪造值，观察 5/5 → 0/5 → 恢复后 5/5 的全过程。

---

## 七、常用接口

节点接口（以 peer0 为例，`http://127.0.0.1:7001`）：

```
GET  /api/status           节点状态：高度、状态根、主节点、共识轮次
GET  /api/blocks?limit=20  区块列表
GET  /api/block/:height    区块详情（含 Merkle 层）
GET  /api/asset/:assetId   商品溯源
GET  /api/evidence/:hash   单证存证查询
GET  /api/verify           全链完整性审计
POST /api/tx               提交交易（节点自身签名）
POST /api/tamper           篡改演示
POST /api/restore          从联盟同步恢复
```

网关接口（`http://127.0.0.1:8080`）：在节点接口基础上增加 `/api/network`（全网聚合）、`/api/audit`（全节点审计）。

联通自检接口（前端用它自动选地址，也适合部署后探活）：

```
GET /api/health            { ok, service, chainId, members, gatewayPort, dbReady }
```

所有 `/api/*` 都带 CORS 响应头并处理 `OPTIONS` 预检，因此前端可以独立部署在不同端口/不同主机上联调；接口本身仍是只读或转发，没有因为跨域而放宽任何写权限。

数据仓库接口（网关，读 MySQL，未启用数据库时统一返回 503）：

```
GET  /api/db/status            连接状态、索引行数、同步游标与滞后
GET  /api/db/overview          总量、六环节漏斗、成员活跃度、原产国/单证分布
GET  /api/db/assets?q=&stage=  按名称/编号/环节筛选商品（SQL 查询）
GET  /api/db/asset/:assetId    商品轨迹 + 存证 + 更正 + 交易（JOIN 结果）
GET  /api/db/blocks?limit=&offset=
GET  /api/db/block/:height     区块与交易（读模型版）
GET  /api/db/evidence/:hash    单证哈希锚定记录
GET  /api/db/queries           可用的演示查询清单
GET  /api/db/query?name=xxx    执行白名单查询（只允许 SELECT）
POST /api/db/sync              立即增量同步一次
POST /api/db/rebuild           清空索引并从创世块重建
```

节点之间不再是 P2P 广播，而是各自通过 JSON-RPC 连同一个 Hardhat 节点：交易由成员账户签名后直接发送给 EVM，出块由 Hardhat 完成，事件对五个成员同时可见。

---

## 八、测试

```bash
# 1. 合约测试（Hardhat 内置 EVM，不需要先起链）
npm run chain:test

# 2. 单元测试（纯函数与事件投影，不需要网络）
node --test test/unit.test.js

# 3. 端到端测试（需先 npm start 并 npm run seed）
npm start -- --reset
npm run seed
node --test test/e2e.test.js
```

一次跑完前两项与第三项：`npm run test`（18 项）；加上合约测试共 28 项。

| 层级 | 覆盖内容 | 数量 |
| --- | --- | --- |
| 合约 | 成员注册、非成员拒绝、重复注册、R1 角色越权、R2 跳步、R2 正常流转、R2 重复记录、R3 缺单证、R4 更正留痕、单证锚点反查 | 10 |
| 单元 | SHA-256 向量、确定性序列化、secp256k1 签名、bytes32 编解码、投影登记/环节/单证/更正、演示事件不计业务数、投影幂等、错误映射 | 9 |
| 端到端 | EVM 链总览、商品溯源、链上准入拒绝、时序拒绝、单证拒绝、文件哈希查锚点、区块头真实状态根、5 节点审计、篡改→变红→恢复→变绿 | 9 |

实测结果：**28/28 通过**（合约 10、单元 9、端到端 9）。

---

## 九、常见问题

**Q：页面一直转圈、或者提示"网关未连接"？**
先看右下角状态栏的**网关**地址是不是你期望的那个：
- 用 `npm start` 起的，应该是 `127.0.0.1:8080`；
- 用 `npm run dev:front` 起的，应该是 `127.0.0.1:5173`，且另开终端跑着 `npm start`；
- 双击 `index.html` 打开的，页面会直接告诉你该怎么起，因为 `file://` 下浏览器不允许加载 ES 模块。

**Q：前端能不能单独部署到别的机器 / 别的端口？**
能。网关的 `/api/*` 已开放 CORS，前端有三种连法（见"前端与后端怎么互通"）：同源代理、跨域直连、用 `?api=` 或 `window.__API_BASE__` 指定地址。部署到 Nginx 时，`npm run build:front` 后把 `frontend/dist` 整个目录发布出去、`/api` 与 `/samples` 反代到网关即可，前端代码一行都不用改。

**Q：端口被占用怎么办？**
改 `config/network.json` 里的 `port`、`gateway.port`，以及 `chain.port`（Hardhat 默认 8545，改了要同步 `chain.rpcUrl` 与 `chain/hardhat.config.js` 的 `localhost.url`），然后 `--reset` 重启。

**Q：为什么链高度不涨？**
Hardhat 配的是 `mining.auto`——**有交易才出块，不产空块**。发一笔业务交易、或 `/api/tamper` 演示一次，高度就会涨。想确认链活着，看 `curl localhost:8545` 的 `eth_blockNumber` 或页面上的"高度"。

**Q：`--reset` 现在到底重置了什么？**
三件事：① 调 `hardhat_reset` 把 EVM 回到创世（高度归零）；② 删除 `chain/deployments/local.json`；③ 重新部署合约并按配置注册 5 个成员。不带 `--reset` 启动会复用已有合约地址与全部历史，可用来演示"账本持久化"。

**Q：篡改演示为什么改的是"存储"而不是"区块"？**
因为 EVM 下改历史区块不成立——改一个交易会让区块哈希变化、其后所有区块立即断链，演示会变成"一改就报错"。真实的威胁是**有权限的内部人绕过业务函数直接写状态**，所以演示走 `demoCorrupt`：写存储成功、事件日志不变，页面看不出异常，只有审计对账能发现。这也是"区块链防不住什么、审计怎么补上"的讲解点。

**Q：审计（`/api/verify`）到底在比什么？**
两件事：① 区块连续性——逐个区块核对 `parentHash` 是否等于上一块的 `hash`，断链立刻报错；② **合约存储 vs 事件日志逐字段对账**——把每个资产的 `name/category/origin/…` 与"按事件重放出的值"比对，不一致就报红。事件日志存在交易回执里、与交易哈希绑定，改不了；存储可写。两者的差值就是作恶留下的痕迹。

**Q：演示完「篡改」忘了点恢复就关掉程序，下次还能启动吗？**
能，但要先回填。因为篡改写在**链上存储**里，重启不会自动消失（Hardhat 不带 `--reset` 时会从本地状态恢复）。启动后如果审计报红，调一次 `POST /api/restore`（或点「按事件日志恢复」按钮）即可回填，不需要重建整条链。想彻底重来再 `npm start -- --reset`。

**Q：能不能增加到 7 个成员？**
可以，改两处：① `config/network.json` 的 `members` 加两条（nodeId/org/role/port）；② 部署脚本里多派生两个账户并 `registerMember`（或直接用 `admin` 账户调一次 `registerMember`）。注意 EVM 方案下**没有"共识阈值 ⌊2n/3⌋+1"这回事**——出块由 Hardhat 负责，成员数量只影响准入白名单与角色分工。合约里的环节角色若需扩展，改 `stageMeta` 即可。

**Q：没有 MySQL，项目还能跑吗？**
能，而且这是默认行为。数据库只是索引层：不装 `mysql2`、MySQL 没启动、或启动时加 `--no-db`，网关都会自动降级——`/api/db/*` 返回 503，「数据仓库」页给出排查提示，其余六个页面完全不受影响。想彻底关掉：把 `config/database.json` 里的 `enabled` 改成 `false`。

**Q：数据库里的数据和链上不一致怎么办？**
以链为准，重建即可：`npm run db:rebuild`（清空索引表，从创世块重放）。因为索引器只用 `INSERT ... ON DUPLICATE KEY UPDATE` 幂等写入，重建后行数、环节高度、存证归属都会与链上事件日志重放出的视图一致。若重建后仍不一致，说明链本身有问题，去跑「篡改演示」页的全网审计。

**Q：`--reset` 清了账本，数据库会不会停在旧数据上？**
不会。索引器每轮都会比对 `sync_cursor.indexed_height` 与链高度，一旦发现游标高于链高度（账本被重建），自动转为全量重建，日志会打印「游标高度高于链高度，自动全量重建索引」。

**Q：为什么不用 ORM（Sequelize / Prisma）？**
表结构就 7 张，查询也集中在 `repository.js` 一个文件里；直接用参数化 SQL 更透明，答辩时能逐条讲清楚每条查询用到哪个索引。而且 ORM 会再引入一堆依赖，与"只装必要依赖（ethers / hardhat / mysql2）"的取舍冲突。真正需要防的是 SQL 注入——本项目全部使用 `?` 占位符，没有字符串拼接用户输入。
