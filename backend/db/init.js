#!/usr/bin/env node
/**
 * 数据库索引命令行
 * ------------------------------------------------------------------
 *   node backend/db/init.js            建库建表（幂等）
 *   node backend/db/init.js --sync     建表后立即同步一次
 *   node backend/db/init.js --rebuild  清空索引表，从创世块完整重建
 *   node backend/db/init.js --stats    打印统计（走 SQL 视图）
 *   node backend/db/init.js --drop     删除索引表（账本不受影响）
 *
 * 前提：联盟链节点已启动（同步需要从节点读取区块）。
 */
import { initDb, dbStatus, pingDb, closeDb, dbExecute } from './pool.js';
import { syncOnce, indexerRuntime } from './indexer.js';
import { overview, namedQueries, runNamedQuery } from './repository.js';
import { loadDbConfig } from './config.js';

const args = new Set(process.argv.slice(2));
const wantSync = args.has('--sync');
const wantRebuild = args.has('--rebuild');
const wantStats = args.has('--stats');
const wantDrop = args.has('--drop');

const config = loadDbConfig();

const line = (label, value) => console.log(`  ${label.padEnd(14, ' ')} ${value}`);

function printStatus() {
  const status = dbStatus();
  console.log('\n  数据库状态');
  console.log('  ─────────────────────────────────────────────────────────');
  line('连接', status.ready ? '就绪' : status.status);
  if (status.config) {
    line('地址', `${status.config.host}:${status.config.port}`);
    line('库名', status.config.database);
    line('用户', status.config.user);
    line('配置文件', status.config.configFile ?? '（使用默认值）');
  }
  if (status.serverVersion) line('MySQL', status.serverVersion);
  if (status.error) line('错误', status.error);
  console.log('');
}

async function main() {
  console.log('\n  自贸港溯源系统 · MySQL 索引层');
  console.log('  ═════════════════════════════════════════════════════════');

  const result = await initDb();
  printStatus();

  if (!result.ok) {
    console.error(`  ✗ 初始化失败：${result.reason ?? '未知原因'}`);
    if (result.hint) console.error(`    ${result.hint}`);
    console.error('    确认 MySQL 已启动后重试；也可以只用联盟链（数据库为可选组件）。\n');
    await closeDb();
    process.exitCode = 1;
    return;
  }

  console.log(`  ✓ 库与表已就绪：${config.database}\n`);

  if (wantDrop) {
    await dbExecute('SET FOREIGN_KEY_CHECKS = 0');
    for (const table of ['asset_amendments', 'evidence_anchors', 'asset_stages', 'assets', 'chain_txs', 'chain_blocks', 'sync_cursor']) {
      await dbExecute(`DROP TABLE IF EXISTS \`${table}\``);
    }
    await dbExecute('SET FOREIGN_KEY_CHECKS = 1');
    console.log('  ✓ 索引表已删除（账本 chain.json 未受影响）\n');
  }

  if (wantSync || wantRebuild) {
    console.log(`  ${wantRebuild ? '全量重建' : '增量同步'}中…`);
    const report = await syncOnce({ full: wantRebuild });
    if (report.ok) {
      line('源节点', report.sourceNode);
      line('链高度', report.chainHeight);
      line('已索引高度', report.indexedHeight);
      line('本轮区块', report.newBlocks);
      line('资产快照', report.assets);
      line('耗时', `${report.costMs} ms`);
    } else {
      console.error(`  ✗ 同步失败：${report.error ?? report.reason ?? '未知'}`);
      console.error('    常见原因：联盟链没启动（先 npm start），或源节点 peer0 离线。');
    }
    console.log('');
  }

  if (wantStats) {
    const data = await overview();
    console.log('  链上数据（来自 SQL 聚合）');
    console.log('  ─────────────────────────────────────────────────────────');
    line('区块', data.summary.blocks);
    line('交易', data.summary.txs);
    line('商品', data.summary.assets);
    line('单证存证', data.summary.evidences);
    line('更正记录', data.summary.amendments);
    line('参与组织', data.summary.activeOrgs);
    console.log('\n  六环节到达率');
    data.funnel.forEach((stage) => line(stage.name, `${stage.count} 件`));
    console.log('\n  原产国分布');
    data.countries.forEach((item) => line(item.country || '未标注', `${item.assets} 件`));
    console.log('\n  可用的演示查询');
    namedQueries().forEach((query) => line(query.name, query.title));
    console.log('');
  }

  const ping = await pingDb();
  line('连接延迟', ping.latencyMs === null ? '—' : `${ping.latencyMs} ms`);
  if (indexerRuntime().lastError) line('索引器', indexerRuntime().lastError);
  console.log('');

  await closeDb();
}

main().catch(async (error) => {
  console.error(`\n  ✗ 执行失败：${error.message}\n`);
  await closeDb();
  process.exitCode = 1;
});
