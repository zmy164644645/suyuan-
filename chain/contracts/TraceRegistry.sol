// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * 自贸港跨境商品溯源与存证合约
 * ==================================================================
 * 这条合约是整条联盟链的**唯一事实来源**：商品档案、六环节流转记录、
 * 单证哈希、更正留痕全部存在合约存储里，节点只负责签名发起交易。
 *
 * 合约层强制四条业务规则（与链下校验互为兜底）：
 *   R1 角色权限：每个环节只能由对应联盟成员写入（海关环节只能海关写）
 *   R2 时序防跳步：六环节必须逐级完成，不能从"原产地"直接跳到"零售"
 *   R3 单证齐备：报关、保税环节必须附单证哈希（SHA-256 或 keccak 摘要）
 *   R4 更正留痕：登记信息可修改，但只能由登记方发起，旧值/新值/原因全部上链
 *
 * 另有两个"教学演示"入口（默认关闭）：
 *   demoMode + demoCorrupt/demoRestore
 *   用于演示"内部人员绕过业务逻辑直接改存储"会被审计立刻发现——
 *   因为链上事件日志是只追加的，改写存储无法改写历史事件。
 */
contract TraceRegistry {
    /* ---------------------------------------------------------------- */
    /* 类型                                                              */
    /* ---------------------------------------------------------------- */

    struct Member {
        string nodeId;
        string org;
        string role;
        bool active;
    }

    struct StageRecord {
        uint8 code;
        string name;
        string org;
        string nodeId;
        string role;
        uint64 timestamp;
        bytes32 txHash;
        bytes32 evidenceHash;
        string payloadJson;
    }

    struct Evidence {
        string docType;
        string docNo;
        string issuer;
        string submitter;
        string nodeId;
        uint64 timestamp;
        bytes32 txHash;
        bytes32 evidenceHash;
        string note;
    }

    struct Amendment {
        uint64 at;
        bytes32 txHash;
        string byOrg;
        string nodeId;
        string reason;
        string field;
        string fromValue;
        string toValue;
    }

    struct Asset {
        string assetId;
        string name;
        string category;
        string origin;
        string originCountry;
        string supplier;
        string spec;
        string batchNo;
        string hsCode;
        string price;
        string note;
        uint64 createdAt;
        string createdBy;
        string createdByNodeId;
        string currentNode;
        uint8 currentStage; // 已完成的最高环节下标
        bool exists;
        StageRecord[] stages;
        Evidence[] evidences;
        Amendment[] amendments;
    }

    struct Anchor {
        string assetId;
        string docType;
        string docNo;
        string issuer;
        string submitter;
        string nodeId;
        uint64 timestamp;
        bytes32 txHash;
    }

    /* ---------------------------------------------------------------- */
    /* 存储                                                              */
    /* ---------------------------------------------------------------- */

    address public admin;
    bool public demoMode;

    mapping(address => Member) public members;
    uint256 public memberCount;

    mapping(string => Asset) private assets;
    string[] private assetIds;
    mapping(bytes32 => Anchor[]) private anchors;

    // 注册登记走的是固定交易类型，用于链下投影对账
    uint256 public businessTxCount;

    /* ---------------------------------------------------------------- */
    /* 事件（只追加，不可改写 —— 审计的唯一基准）                         */
    /* ---------------------------------------------------------------- */

    event MemberRegistered(address indexed account, string nodeId, string org, string role);
    event AssetRegistered(
        string assetId,
        string name,
        string category,
        string origin,
        string originCountry,
        string supplier,
        string spec,
        string batchNo,
        string hsCode,
        string price,
        string note,
        string createdBy,
        string createdByNodeId,
        uint64 timestamp,
        bytes32 txHash
    );
    event StageRecorded(
        string assetId,
        uint8 code,
        string org,
        string nodeId,
        string role,
        uint64 timestamp,
        bytes32 evidenceHash,
        string location,
        string payloadJson,
        bytes32 txHash
    );
    event EvidenceAnchored(
        string assetId,
        bytes32 evidenceHash,
        string docType,
        string docNo,
        string issuer,
        string submitter,
        string nodeId,
        uint64 timestamp,
        string note,
        bytes32 txHash
    );
    event AssetAmended(
        string assetId,
        string field,
        string fromValue,
        string toValue,
        string reason,
        string byOrg,
        string nodeId,
        uint64 timestamp,
        bytes32 txHash
    );
    event StorageCorrupted(string assetId, string field, string forgedValue);

    /* ---------------------------------------------------------------- */
    /* 错误                                                              */
    /* ---------------------------------------------------------------- */

    error NotAdmin();
    error NotMember();
    error MemberExists();
    error RoleMismatch();
    error AssetExists();
    error AssetNotFound();
    error StageInvalid();
    error StageDuplicate();
    error StageOrder();
    error EvidenceRequired();
    error TimeOrder();
    error NoChange();
    error DemoDisabled();
    error FieldNotAmendable();
    error LengthMismatch();
    error EmptyField();

    modifier onlyMember() {
        if (!members[msg.sender].active) revert NotMember();
        _;
    }

    modifier onlyAdmin() {
        if (msg.sender != admin) revert NotAdmin();
        _;
    }

    constructor() {
        admin = msg.sender;
        demoMode = false;
    }

    /* ---------------------------------------------------------------- */
    /* 环节元数据（与后端 STAGES 一表对齐）                              */
    /* ---------------------------------------------------------------- */

    function stageCount() external pure returns (uint8) {
        return 6;
    }

    function stageMeta(uint8 code)
        public
        pure
        returns (string memory name, string memory role, string memory node, bool requireEvidence)
    {
        if (code == 0) return (unicode"原产地登记", "merchant", unicode"海外产地", false);
        if (code == 1) return (unicode"跨境运输", "logistics", unicode"洋浦港", false);
        if (code == 2) return (unicode"口岸申报查验", "customs", unicode"海口海关", true);
        if (code == 3) return (unicode"保税仓储", "warehouse", unicode"保税仓", true);
        if (code == 4) return (unicode"分销流通", "merchant", unicode"分销网络", false);
        if (code == 5) return (unicode"零售签收", "merchant", unicode"终端门店", false);
        revert StageInvalid();
    }

    function stageRole(uint8 code) public pure returns (string memory) {
        ( , string memory role, , ) = stageMeta(code);
        return role;
    }

    /* ---------------------------------------------------------------- */
    /* 联盟成员准入                                                      */
    /* ---------------------------------------------------------------- */

    function registerMember(address account, string calldata nodeId, string calldata org, string calldata role)
        external
        onlyAdmin
    {
        if (members[account].active) revert MemberExists();
        members[account] = Member({nodeId: nodeId, org: org, role: role, active: true});
        memberCount += 1;
        emit MemberRegistered(account, nodeId, org, role);
    }

    function memberOf(address account) external view returns (Member memory) {
        return members[account];
    }

    function setDemoMode(bool on) external onlyAdmin {
        demoMode = on;
    }

    /* ---------------------------------------------------------------- */
    /* 1. 原产地登记：创建商品资产                                        */
    /* ---------------------------------------------------------------- */

    function registerAsset(
        string calldata assetId,
        string calldata name,
        string calldata category,
        string calldata origin,
        string calldata originCountry,
        string calldata supplier,
        string calldata spec,
        string calldata batchNo,
        string calldata hsCode,
        string calldata price,
        string calldata note,
        uint64 timestamp,
        bytes32 txHash
    ) external onlyMember returns (bool) {
        Member memory actor = members[msg.sender];
        if (keccak256(bytes(actor.role)) != keccak256(bytes('merchant'))) revert RoleMismatch();
        if (assets[assetId].exists) revert AssetExists();
        if (bytes(name).length == 0 || bytes(origin).length == 0) revert EmptyField();

        Asset storage asset = assets[assetId];
        asset.assetId = assetId;
        asset.name = name;
        asset.category = bytes(category).length == 0 ? unicode"未分类" : category;
        asset.origin = origin;
        asset.originCountry = originCountry;
        asset.supplier = supplier;
        asset.spec = spec;
        asset.batchNo = batchNo;
        asset.hsCode = hsCode;
        asset.price = price;
        asset.note = note;
        asset.createdAt = timestamp;
        asset.createdBy = actor.org;
        asset.createdByNodeId = actor.nodeId;
        asset.currentNode = unicode"海外产地";
        asset.currentStage = 0;
        asset.exists = true;

        asset.stages.push(
            StageRecord({
                code: 0,
                name: unicode"原产地登记",
                org: actor.org,
                nodeId: actor.nodeId,
                role: actor.role,
                timestamp: timestamp,
                txHash: txHash,
                evidenceHash: bytes32(0),
                payloadJson: ''
            })
        );
        assetIds.push(assetId);
        businessTxCount += 1;

        emit AssetRegistered(
            assetId,
            name,
            asset.category,
            origin,
            originCountry,
            supplier,
            spec,
            batchNo,
            hsCode,
            price,
            note,
            actor.org,
            actor.nodeId,
            timestamp,
            txHash
        );
        return true;
    }

    /* ---------------------------------------------------------------- */
    /* 2. 环节上链：推进状态机                                            */
    /* ---------------------------------------------------------------- */

    function recordStage(
        string calldata assetId,
        uint8 code,
        bytes32 evidenceHash,
        string calldata location,
        string calldata payloadJson,
        uint64 timestamp,
        bytes32 txHash
    ) external onlyMember returns (bool) {
        Asset storage asset = assets[assetId];
        if (!asset.exists) revert AssetNotFound();
        if (code == 0 || code > 5) revert StageInvalid();

        Member memory actor = members[msg.sender];
        (string memory name, string memory role, , bool requireEvidence) = stageMeta(code);
        if (keccak256(bytes(actor.role)) != keccak256(bytes(role))) revert RoleMismatch();
        if (requireEvidence && evidenceHash == bytes32(0)) revert EvidenceRequired();

        // 幂等 + 防跳步：前序环节必须已完成，且本环节未记录过
        for (uint256 i = 0; i < asset.stages.length; i += 1) {
            if (asset.stages[i].code == code) revert StageDuplicate();
        }
        if (asset.currentStage + 1 != code) revert StageOrder();

        // 时间单调：不允许补录早于上一环节的记录
        if (timestamp < asset.stages[asset.stages.length - 1].timestamp) revert TimeOrder();

        asset.stages.push(
            StageRecord({
                code: code,
                name: name,
                org: actor.org,
                nodeId: actor.nodeId,
                role: actor.role,
                timestamp: timestamp,
                txHash: txHash,
                evidenceHash: evidenceHash,
                payloadJson: payloadJson
            })
        );
        asset.currentStage = code;
        asset.currentNode = bytes(location).length == 0 ? nodeOf(code) : location;
        businessTxCount += 1;

        emit StageRecorded(
            assetId,
            code,
            actor.org,
            actor.nodeId,
            actor.role,
            timestamp,
            evidenceHash,
            asset.currentNode,
            payloadJson,
            txHash
        );
        return true;
    }

    function nodeOf(uint8 code) internal pure returns (string memory) {
        ( , , string memory node, ) = stageMeta(code);
        return node;
    }

    /* ---------------------------------------------------------------- */
    /* 3. 单证存证：只上链哈希，不上链原文                                */
    /* ---------------------------------------------------------------- */

    function anchorEvidence(
        string calldata assetId,
        bytes32 evidenceHash,
        string calldata docType,
        string calldata docNo,
        string calldata issuer,
        string calldata note,
        uint64 timestamp,
        bytes32 txHash
    ) external onlyMember returns (bool) {
        Asset storage asset = assets[assetId];
        if (!asset.exists) revert AssetNotFound();
        if (evidenceHash == bytes32(0)) revert EvidenceRequired();
        if (bytes(docType).length == 0) revert EmptyField();

        Member memory actor = members[msg.sender];
        asset.evidences.push(
            Evidence({
                docType: docType,
                docNo: docNo,
                issuer: issuer,
                submitter: actor.org,
                nodeId: actor.nodeId,
                timestamp: timestamp,
                txHash: txHash,
                evidenceHash: evidenceHash,
                note: note
            })
        );
        anchors[evidenceHash].push(
            Anchor({
                assetId: assetId,
                docType: docType,
                docNo: docNo,
                issuer: issuer,
                submitter: actor.org,
                nodeId: actor.nodeId,
                timestamp: timestamp,
                txHash: txHash
            })
        );
        businessTxCount += 1;

        emit EvidenceAnchored(
            assetId,
            evidenceHash,
            docType,
            docNo,
            issuer,
            actor.org,
            actor.nodeId,
            timestamp,
            note,
            txHash
        );
        return true;
    }

    /* ---------------------------------------------------------------- */
    /* 4. 登记更正：可修改，但必须留痕                                    */
    /* ---------------------------------------------------------------- */

    /**
     * 一次更正可以改多个字段，合约只允许改"描述性信息"。
     * assetId / 时间戳 / 已上链的环节记录一律不可改——那些一旦可变，溯源就失去意义。
     * 每个字段变更单独发一条事件，链下投影按事件逐条重放即可还原旧值与新值。
     */
    function amendAsset(
        string calldata assetId,
        string[] calldata fields,
        string[] calldata values,
        string calldata reason,
        uint64 timestamp,
        bytes32 txHash
    ) external onlyMember returns (uint256 changed) {
        Asset storage asset = assets[assetId];
        if (!asset.exists) revert AssetNotFound();
        if (fields.length != values.length) revert LengthMismatch();

        Member memory actor = members[msg.sender];
        if (keccak256(bytes(actor.role)) != keccak256(bytes('merchant'))) revert RoleMismatch();
        if (keccak256(bytes(asset.createdBy)) != keccak256(bytes(actor.org))) revert RoleMismatch();

        for (uint256 i = 0; i < fields.length; i += 1) {
            string memory field = fields[i];
            string memory next = values[i];
            (string memory prev, bool ok) = readField(asset, field);
            if (!ok) revert FieldNotAmendable();
            if (keccak256(bytes(prev)) == keccak256(bytes(next))) continue;
            if (!isAmendable(field)) revert FieldNotAmendable();
            if (bytes(next).length == 0 && isRequired(field)) revert EmptyField();

            writeField(asset, field, next);
            asset.amendments.push(
                Amendment({
                    at: timestamp,
                    txHash: txHash,
                    byOrg: actor.org,
                    nodeId: actor.nodeId,
                    reason: reason,
                    field: field,
                    fromValue: prev,
                    toValue: next
                })
            );
            changed += 1;
            emit AssetAmended(assetId, field, prev, next, reason, actor.org, actor.nodeId, timestamp, txHash);
        }
        if (changed == 0) revert NoChange();
        businessTxCount += 1;
        return changed;
    }

    function isAmendable(string memory field) internal pure returns (bool) {
        bytes32 h = keccak256(bytes(field));
        return h == keccak256('name') || h == keccak256('category') || h == keccak256('origin')
            || h == keccak256('originCountry') || h == keccak256('supplier') || h == keccak256('spec')
            || h == keccak256('batchNo') || h == keccak256('hsCode') || h == keccak256('price')
            || h == keccak256('note');
    }

    function isRequired(string memory field) internal pure returns (bool) {
        bytes32 h = keccak256(bytes(field));
        return h == keccak256('name') || h == keccak256('origin');
    }

    function readField(Asset storage asset, string memory field) internal view returns (string memory, bool) {
        bytes32 h = keccak256(bytes(field));
        if (h == keccak256('name')) return (asset.name, true);
        if (h == keccak256('category')) return (asset.category, true);
        if (h == keccak256('origin')) return (asset.origin, true);
        if (h == keccak256('originCountry')) return (asset.originCountry, true);
        if (h == keccak256('supplier')) return (asset.supplier, true);
        if (h == keccak256('spec')) return (asset.spec, true);
        if (h == keccak256('batchNo')) return (asset.batchNo, true);
        if (h == keccak256('hsCode')) return (asset.hsCode, true);
        if (h == keccak256('price')) return (asset.price, true);
        if (h == keccak256('note')) return (asset.note, true);
        return ('', false);
    }

    function writeField(Asset storage asset, string memory field, string memory value) internal {
        bytes32 h = keccak256(bytes(field));
        if (h == keccak256('name')) asset.name = value;
        else if (h == keccak256('category')) asset.category = value;
        else if (h == keccak256('origin')) asset.origin = value;
        else if (h == keccak256('originCountry')) asset.originCountry = value;
        else if (h == keccak256('supplier')) asset.supplier = value;
        else if (h == keccak256('spec')) asset.spec = value;
        else if (h == keccak256('batchNo')) asset.batchNo = value;
        else if (h == keccak256('hsCode')) asset.hsCode = value;
        else if (h == keccak256('price')) asset.price = value;
        else if (h == keccak256('note')) asset.note = value;
    }

    /* ---------------------------------------------------------------- */
    /* 查询                                                              */
    /* ---------------------------------------------------------------- */

    function getAsset(string calldata assetId) external view returns (Asset memory) {
        Asset storage asset = assets[assetId];
        if (!asset.exists) revert AssetNotFound();
        return asset;
    }

    function assetExists(string calldata assetId) external view returns (bool) {
        return assets[assetId].exists;
    }

    function getAssetIds() external view returns (string[] memory) {
        return assetIds;
    }

    function getAnchors(bytes32 evidenceHash) external view returns (Anchor[] memory) {
        return anchors[evidenceHash];
    }

    /* ---------------------------------------------------------------- */
    /* 教学演示：绕过业务逻辑直接改存储                                    */
    /* ---------------------------------------------------------------- */

    function demoCorrupt(string calldata assetId, string calldata field, string calldata forgedValue)
        external
        onlyMember
        returns (bool)
    {
        if (!demoMode) revert DemoDisabled();
        Asset storage asset = assets[assetId];
        if (!asset.exists) revert AssetNotFound();
        if (!isAmendable(field)) revert FieldNotAmendable();
        writeField(asset, field, forgedValue);
        emit StorageCorrupted(assetId, field, forgedValue);
        return true;
    }

    function demoRestore(string calldata assetId, string calldata field, string calldata realValue)
        external
        onlyMember
        returns (bool)
    {
        if (!demoMode) revert DemoDisabled();
        Asset storage asset = assets[assetId];
        if (!asset.exists) revert AssetNotFound();
        if (!isAmendable(field)) revert FieldNotAmendable();
        writeField(asset, field, realValue);
        return true;
    }
}
