-- =====================================================================
-- 自贸港跨境商品溯源与存证系统 · MySQL 读模型（索引层）
-- ---------------------------------------------------------------------
-- 设计原则：
--   账本（chain.json）是唯一事实来源，MySQL 只做「可查的副本」。
--   所有表都可以用 npm run db:rebuild 从链上重新生成，删库不丢数据。
--   因此这里不存任何"只在数据库里有"的业务数据。
-- =====================================================================

-- 1. 区块：与链上区块头一一对应 -------------------------------------
CREATE TABLE IF NOT EXISTS chain_blocks (
  height        BIGINT UNSIGNED NOT NULL COMMENT '区块高度，与链上严格一致',
  block_hash    VARCHAR(72)        NOT NULL COMMENT '区块哈希（区块头的 SHA-256）',
  prev_hash     VARCHAR(72)        NOT NULL COMMENT '父块哈希',
  chain_id      VARCHAR(64)     NOT NULL COMMENT '链标识',
  block_time    DATETIME(3)     NOT NULL COMMENT '出块时间（UTC）',
  proposer      VARCHAR(32)     NOT NULL COMMENT '出块节点',
  tx_count      INT UNSIGNED    NOT NULL DEFAULT 0,
  tx_root       VARCHAR(72)        NOT NULL COMMENT 'Merkle 根',
  state_root    VARCHAR(72)        NOT NULL COMMENT '世界状态根',
  network_hash  VARCHAR(72)        NULL COMMENT '联盟成员集合指纹',
  header_round  INT UNSIGNED    NOT NULL DEFAULT 0,
  vote_count    SMALLINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '共识证书票数',
  indexed_at    DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (height),
  UNIQUE KEY uk_block_hash (block_hash),
  KEY idx_block_time (block_time)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='区块索引';

-- 2. 交易：区块内的每一笔签名交易 -----------------------------------
CREATE TABLE IF NOT EXISTS chain_txs (
  tx_id         VARCHAR(72)        NOT NULL COMMENT '交易哈希',
  height        BIGINT UNSIGNED NOT NULL,
  seq_in_block  SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  tx_type       VARCHAR(32)     NOT NULL COMMENT 'ASSET_REGISTER / STAGE_RECORD / EVIDENCE_ANCHOR / ASSET_AMEND',
  asset_id      VARCHAR(64)     NOT NULL,
  stage_code    VARCHAR(32)     NULL,
  evidence_hash VARCHAR(72)        NULL,
  actor_node    VARCHAR(32)     NOT NULL,
  actor_org     VARCHAR(64)     NOT NULL,
  actor_role    VARCHAR(32)     NOT NULL,
  actor_address VARCHAR(96)     NULL,
  tx_time       DATETIME(3)     NOT NULL,
  payload       JSON            NULL COMMENT '业务载荷（原文照存，便于 SQL 检索）',
  signature     TEXT            NULL,
  PRIMARY KEY (tx_id),
  KEY idx_tx_height (height),
  KEY idx_tx_asset (asset_id),
  KEY idx_tx_type (tx_type),
  KEY idx_tx_time (tx_time),
  CONSTRAINT fk_tx_block FOREIGN KEY (height) REFERENCES chain_blocks (height) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='交易索引';

-- 3. 商品资产：世界状态里的 assets 表 --------------------------------
CREATE TABLE IF NOT EXISTS assets (
  asset_id        VARCHAR(64)   NOT NULL,
  name            VARCHAR(128)  NOT NULL,
  category        VARCHAR(64)   NULL,
  origin          VARCHAR(255)  NULL,
  origin_country  VARCHAR(64)   NULL,
  supplier        VARCHAR(128)  NULL,
  spec            VARCHAR(128)  NULL,
  batch_no        VARCHAR(64)   NULL,
  hs_code         VARCHAR(32)   NULL,
  price           DECIMAL(12,2) NULL,
  created_at      DATETIME(3)   NOT NULL,
  created_by      VARCHAR(64)   NOT NULL COMMENT '登记方（联盟组织）',
  current_stage   VARCHAR(32)   NOT NULL COMMENT '当前环节代码',
  current_node    VARCHAR(64)   NULL,
  stage_count     TINYINT UNSIGNED NOT NULL DEFAULT 0,
  evidence_count  TINYINT UNSIGNED NOT NULL DEFAULT 0,
  amend_count     TINYINT UNSIGNED NOT NULL DEFAULT 0,
  progress_percent TINYINT UNSIGNED NOT NULL DEFAULT 0,
  updated_at      DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (asset_id),
  KEY idx_asset_stage (current_stage),
  KEY idx_asset_country (origin_country)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='商品资产快照';

-- 4. 环节轨迹：六环节状态机的每一步 --------------------------------
CREATE TABLE IF NOT EXISTS asset_stages (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  asset_id      VARCHAR(64)     NOT NULL,
  stage_code    VARCHAR(32)     NOT NULL,
  stage_name    VARCHAR(64)     NOT NULL,
  org           VARCHAR(64)     NOT NULL COMMENT '提交方组织',
  node_id       VARCHAR(32)     NOT NULL,
  actor_role    VARCHAR(32)     NULL,
  stage_time    DATETIME(3)     NOT NULL,
  tx_id         VARCHAR(72)        NOT NULL,
  evidence_hash VARCHAR(72)        NULL,
  location      VARCHAR(128)    NULL,
  block_height  BIGINT UNSIGNED NULL COMMENT '由 chain_txs 回填',
  payload       JSON            NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uk_stage (asset_id, stage_code),
  UNIQUE KEY uk_stage_tx (tx_id),
  KEY idx_stage_code (stage_code),
  KEY idx_stage_org (org)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='环节轨迹';

-- 5. 单证存证：哈希与商品的锚定关系 --------------------------------
CREATE TABLE IF NOT EXISTS evidence_anchors (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  evidence_hash VARCHAR(72)        NOT NULL COMMENT '单证 SHA-256，链上只存这个值',
  asset_id      VARCHAR(64)     NOT NULL,
  doc_type      VARCHAR(64)     NOT NULL,
  doc_no        VARCHAR(64)     NULL,
  issuer        VARCHAR(64)     NULL COMMENT '单证签发机构',
  submitter     VARCHAR(64)     NULL COMMENT '实际提交上链的联盟成员',
  node_id       VARCHAR(32)     NULL,
  anchored_at   DATETIME(3)     NOT NULL,
  tx_id         VARCHAR(72)        NOT NULL,
  note          VARCHAR(255)    NULL,
  block_height  BIGINT UNSIGNED NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uk_evidence_tx (tx_id),
  KEY idx_evidence_hash (evidence_hash),
  KEY idx_evidence_asset (asset_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='单证存证索引';

-- 6. 登记更正：只追加不删除的修订留痕 ------------------------------
CREATE TABLE IF NOT EXISTS asset_amendments (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  asset_id    VARCHAR(64)     NOT NULL,
  tx_id       VARCHAR(72)        NOT NULL,
  field_name  VARCHAR(32)     NOT NULL,
  old_value   VARCHAR(255)    NULL,
  new_value   VARCHAR(255)    NULL,
  reason      VARCHAR(255)    NULL,
  amended_by  VARCHAR(64)     NULL,
  node_id     VARCHAR(32)     NULL,
  amended_at  DATETIME(3)     NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uk_amend (tx_id, field_name),
  KEY idx_amend_asset (asset_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='更正留痕';

-- 7. 同步游标：记录索引器读到哪个高度 ------------------------------
CREATE TABLE IF NOT EXISTS sync_cursor (
  id             TINYINT UNSIGNED NOT NULL DEFAULT 1,
  source_node    VARCHAR(32)     NOT NULL DEFAULT 'peer0',
  chain_id       VARCHAR(64)     NULL,
  indexed_height BIGINT UNSIGNED NOT NULL DEFAULT 0,
  chain_height   BIGINT UNSIGNED NOT NULL DEFAULT 0,
  status         VARCHAR(16)     NOT NULL DEFAULT 'idle' COMMENT 'idle / syncing / error',
  last_error     VARCHAR(255)    NULL,
  last_sync_at   DATETIME(3)     NULL,
  total_syncs    INT UNSIGNED    NOT NULL DEFAULT 0,
  PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='索引同步游标';

-- =====================================================================
-- 视图：把常见统计固化成 SQL，答辩时可以直接 SELECT
-- =====================================================================

CREATE OR REPLACE VIEW v_chain_summary AS
SELECT
  (SELECT COUNT(*) FROM chain_blocks)    AS block_count,
  (SELECT COUNT(*) FROM chain_txs)       AS tx_count,
  (SELECT COUNT(*) FROM assets)          AS asset_count,
  (SELECT COUNT(*) FROM evidence_anchors) AS evidence_count,
  (SELECT MAX(height) FROM chain_blocks) AS max_height;

CREATE OR REPLACE VIEW v_stage_funnel AS
SELECT s.stage_code,
       MIN(s.stage_name) AS stage_name,
       COUNT(DISTINCT s.asset_id) AS asset_count
FROM asset_stages s
GROUP BY s.stage_code;

CREATE OR REPLACE VIEW v_org_activity AS
SELECT actor_org,
       actor_role,
       COUNT(*)      AS tx_count,
       MIN(tx_time)  AS first_tx_at,
       MAX(tx_time)  AS last_tx_at
FROM chain_txs
GROUP BY actor_org, actor_role;

CREATE OR REPLACE VIEW v_asset_trace AS
SELECT a.asset_id,
       a.name,
       a.origin_country,
       a.current_stage,
       a.progress_percent,
       s.stage_code,
       s.stage_name,
       s.org,
       s.stage_time,
       s.block_height
FROM assets a
LEFT JOIN asset_stages s ON s.asset_id = a.asset_id;
