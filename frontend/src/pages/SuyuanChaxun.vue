﻿<template>
  <div class="sy-yemian">
    <!-- 页面标题区 -->
    <div class="sy-yemiantoubu sy-jianju-xia">
      <div>
        <h1 class="sy-yemianbiaoti">扫描溯源与验真</h1>
        <p class="sy-fubiaoti">按商品编号检索全链路流转记录，并用文件摘要核验链上存证</p>
      </div>
      <div class="sy-toubu-biaoqian">
        <el-tag effect="plain" size="small" type="info">全流程可追溯</el-tag>
        <el-tag effect="plain" size="small" type="info">哈希验真</el-tag>
      </div>
    </div>

    <div class="sy-chaxun">
      <!-- 左：商品列表 -->
      <el-card class="sy-kapian sy-chaxun-zuo" shadow="never">
        <template #header>
          <div class="sy-mokuaitoubu">
            <span class="sy-mokuaibiaoti">在册商品</span>
            <el-tag type="info" effect="plain" size="small">共 {{ guolvShangpin.length }} 个</el-tag>
          </div>
        </template>

        <el-input v-model="guanjianci" placeholder="输入商品编号或名称检索" clearable class="sy-jianju-xia">
          <template #prefix>
            <el-icon><Search /></el-icon>
          </template>
        </el-input>

        <el-table
          :data="guolvShangpin"
          v-loading="jiazai"
          highlight-current-row
          size="default"
          class="sy-chaxun-biaoge"
          @row-click="xuanzeShangpin"
        >
          <el-table-column label="商品" min-width="150">
            <template #default="{ row }">
              <div class="sy-shangpin-ming">{{ row.name }}</div>
              <div class="sy-dengkuan sy-shangpin-bianhao">{{ row.id }}</div>
            </template>
          </el-table-column>
          <el-table-column label="环节" width="56" align="center">
            <template #default="{ row }">
              <span class="sy-shuzidenkuan">{{ row.eventCount }}/7</span>
            </template>
          </el-table-column>
          <el-table-column label="状态" width="104">
            <template #default="{ row }">
              <el-tag :type="ZHUANGTAI_YANSE[row.status] || 'info'" effect="light" size="small">{{ row.status }}</el-tag>
            </template>
          </el-table-column>
          <el-table-column label="操作" width="62" align="center">
            <template #default="{ row }">
              <el-button
                v-if="row.eventCount === 0"
                text
                type="danger"
                size="small"
                class="sy-shanchu-anniu"
                @click.stop="shanchuShangpin(row)"
              >
                删除
              </el-button>
              <span v-else class="sy-shanchu-jinyong">—</span>
            </template>
          </el-table-column>
        </el-table>

        <el-empty v-if="!jiazai && !guolvShangpin.length" description="暂无商品，请先在「流转录入」登记" :image-size="72" />
      </el-card>

      <!-- 右：溯源详情 -->
      <div class="sy-chaxun-you">
        <el-card class="sy-kapian" shadow="never">
          <template #header>
            <div class="sy-mokuaitoubu">
              <span class="sy-mokuaibiaoti">商品档案</span>
              <el-tag v-if="xiangqing" :type="ZHUANGTAI_YANSE[xiangqing.product.status] || 'info'" effect="light" size="small">
                {{ xiangqing.product.status }}
              </el-tag>
            </div>
          </template>

          <el-empty v-if="!xiangqing" description="选择左侧商品查看全程溯源" :image-size="80" />

          <template v-else>
            <el-descriptions :column="2" border size="default" class="sy-jianju-xia">
              <el-descriptions-item label="商品名称">{{ xiangqing.product.name }}</el-descriptions-item>
              <el-descriptions-item label="商品编号">
                <span class="sy-dengkuan">{{ xiangqing.product.id }}</span>
              </el-descriptions-item>
              <el-descriptions-item label="HS 编码">{{ xiangqing.product.hsCode || '-' }}</el-descriptions-item>
              <el-descriptions-item label="原产国">{{ xiangqing.product.originCountry || '-' }}</el-descriptions-item>
              <el-descriptions-item label="批次号">{{ xiangqing.product.batchNo || '-' }}</el-descriptions-item>
              <el-descriptions-item label="生产厂商">{{ xiangqing.product.manufacturer || '-' }}</el-descriptions-item>
              <el-descriptions-item label="规格">{{ xiangqing.product.spec || '-' }}</el-descriptions-item>
              <el-descriptions-item label="数量">
                {{ xiangqing.product.quantity || '-' }} {{ xiangqing.product.unit || '' }}
              </el-descriptions-item>
              <el-descriptions-item label="进口商">{{ xiangqing.product.importer || '-' }}</el-descriptions-item>
              <el-descriptions-item label="登记时间">
                <span class="sy-shuzidenkuan">{{ syGeshihuaShijian(xiangqing.product.registeredAt) }}</span>
              </el-descriptions-item>
              <el-descriptions-item label="登记交易">
                <span class="sy-dengkuan">{{ syDuanHaxi(xiangqing.product.registerTxId, 10, 6) }}</span>
              </el-descriptions-item>
              <el-descriptions-item label="存证数量">
                <span class="sy-shuzidenkuan">{{ xiangqing.product.evidenceCount }}</span> 份
              </el-descriptions-item>
            </el-descriptions>

            <div class="sy-mokuaitoubu sy-jianju-xia">
              <span class="sy-mokuaibiaoti">溯源链路</span>
              <span class="sy-cizi sy-xiaozishu">已完成 {{ xiangqing.events.length }} / 7 环节</span>
            </div>

            <el-timeline v-if="xiangqing.events.length" class="sy-shijian-xian">
              <el-timeline-item
                v-for="shijian in xiangqing.events"
                :key="shijian.txId"
                :timestamp="syGeshihuaShijian(shijian.timestamp)"
                placement="top"
                color="#28cd41"
              >
                <div class="sy-shijian-ka">
                  <div class="sy-shijian-tou">
                    <b>{{ shijian.label }}</b>
                    <el-tag type="success" effect="light" size="small">{{ shijian.status }}</el-tag>
                    <span class="sy-shijian-ren">{{ shijian.operatorName }}</span>
                  </div>
                  <div class="sy-shijian-didian">
                    <el-icon><Location /></el-icon>
                    {{ shijian.location }}
                  </div>
                  <p v-if="shijian.description" class="sy-shijian-shuoming">{{ shijian.description }}</p>
                  <div class="sy-shijian-jiao">
                    <span>区块高度 #{{ shijian.blockHeight ?? '-' }}</span>
                    <span class="sy-dengkuan">{{ syDuanHaxi(shijian.txHash, 12, 8) }}</span>
                  </div>
                </div>
              </el-timeline-item>
            </el-timeline>
            <el-empty v-else description="该商品尚未录入溯源环节" :image-size="64" />

            <template v-if="xiangqing.evidences.length">
              <div class="sy-mokuaitoubu sy-jianju-shang sy-jianju-xia">
                <span class="sy-mokuaibiaoti">关联单证存证</span>
                <el-tag type="info" effect="plain" size="small">{{ xiangqing.evidences.length }} 份</el-tag>
              </div>
              <el-table :data="xiangqing.evidences" size="small">
                <el-table-column prop="fileName" label="文件" min-width="160" show-overflow-tooltip />
                <el-table-column prop="category" label="分类" width="130" />
                <el-table-column label="大小" width="92">
                  <template #default="{ row }">
                    <span class="sy-shuzidenkuan">{{ syGeshihuaWenjianDaxiao(row.fileSize) }}</span>
                  </template>
                </el-table-column>
                <el-table-column label="SHA-256" min-width="200">
                  <template #default="{ row }">
                    <span class="sy-dengkuan sy-cizi">{{ syDuanHaxi(row.fileHash, 14, 8) }}</span>
                  </template>
                </el-table-column>
                <el-table-column label="区块" width="88">
                  <template #default="{ row }">
                    <span class="sy-dengkuan">#{{ row.blockHeight ?? '-' }}</span>
                  </template>
                </el-table-column>
              </el-table>
            </template>
          </template>
        </el-card>

        <!-- 存证验真 -->
        <el-card class="sy-kapian sy-jianju-shang" shadow="never">
          <template #header>
            <div class="sy-mokuaitoubu">
              <span class="sy-mokuaibiaoti">存证验真</span>
              <span class="sy-cizi sy-xiaozishu">粘贴或输入文件 SHA-256 摘要核验</span>
            </div>
          </template>
          <div class="sy-yanzhen">
            <el-input v-model="yanzhenZhaiyao" placeholder="64 位十六进制 SHA-256 摘要" clearable class="sy-yanzhen-shuru" />
            <el-button type="primary" :loading="yanzhenZhong" @click="zhixingYanzhen">核验</el-button>
          </div>

          <el-alert
            v-if="yanzhenJieguo"
            class="sy-jianju-shang"
            :type="yanzhenJieguo.found ? 'success' : 'error'"
            :closable="false"
            show-icon
            :title="yanzhenJieguo.found ? `命中 ${yanzhenJieguo.records.length} 条链上存证` : '链上未找到该摘要'"
            :description="yanzhenJieguo.found ? '该文件摘要已写入区块，内容未被篡改' : '请确认文件是否已存证，或摘要是否输入正确'"
          />

          <div v-if="yanzhenJieguo?.found" class="sy-yanzhen-jilu">
            <div v-for="jilu in yanzhenJieguo.records" :key="jilu.txId" class="sy-yanzhen-xiang">
              <div class="sy-yanzhen-hang">
                <b>{{ jilu.fileName }}</b>
                <el-tag type="success" effect="light" size="small">已验证</el-tag>
              </div>
              <div class="sy-yanzhen-fu">
                {{ jilu.category }} · {{ syGeshihuaWenjianDaxiao(jilu.fileSize) }} · {{ jilu.uploaderName }} · 区块 #{{ jilu.blockHeight ?? '-' }}
              </div>
              <div class="sy-yanzhen-fu sy-shuzidenkuan">{{ syGeshihuaShijian(jilu.timestamp) }}</div>
            </div>
          </div>
        </el-card>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, onUnmounted, ref, watch } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Location } from '@element-plus/icons-vue';
import { quShangpinLieBiao, quShangpinXiangqing, zuofeiShangpin } from '../api/shangpinApi.js';
import { yanzhenCunzheng } from '../api/danzhengApi.js';
import { syDuanHaxi, syGeshihuaShijian, syGeshihuaWenjianDaxiao } from '../gongju/syGeshiHua.js';
import { syChufaQuanwangShuaxin, syQuanwangShuaxinXinhao } from '../gongju/syShuaxinTongzhi.js';

const ZHUANGTAI_YANSE = {
  已登记: 'info',
  已备案: 'info',
  已离港: 'primary',
  海运中: 'primary',
  保税仓在库: 'primary',
  温控正常: 'success',
  单证已核验: 'warning',
  已放行: 'success',
};

const guanjianci = ref('');
const jiazai = ref(false);
const shangpinLieBiao = ref([]);
const xiangqing = ref(null);
const dangqianId = ref('');

const yanzhenZhaiyao = ref('');
const yanzhenZhong = ref(false);
const yanzhenJieguo = ref(null);

const guolvShangpin = computed(() => {
  const ci = guanjianci.value.trim().toLowerCase();
  if (!ci) return shangpinLieBiao.value;
  return shangpinLieBiao.value.filter(
    (shangpin) =>
      String(shangpin.id).toLowerCase().includes(ci) || String(shangpin.name).toLowerCase().includes(ci)
  );
});

async function jiazaiShangpin() {
  try {
    jiazai.value = true;
    const shuju = await quShangpinLieBiao();
    shangpinLieBiao.value = shuju?.items || [];
    const baoliu = shangpinLieBiao.value.some((xiang) => xiang.id === dangqianId.value);
    if (baoliu) {
      await jiazaiXiangqing(dangqianId.value);
    } else if (shangpinLieBiao.value.length) {
      await jiazaiXiangqing(shangpinLieBiao.value[0].id);
    } else {
      xiangqing.value = null;
      dangqianId.value = '';
    }
  } catch (cuowu) {
    ElMessage.error(cuowu.message);
  } finally {
    jiazai.value = false;
  }
}

async function jiazaiXiangqing(id) {
  try {
    xiangqing.value = await quShangpinXiangqing(id);
    dangqianId.value = id;
  } catch (cuowu) {
    xiangqing.value = null;
    ElMessage.error(cuowu.message);
  }
}

function xuanzeShangpin(hang) {
  jiazaiXiangqing(hang.id);
}

// 作废尚未产生溯源环节的商品
async function shanchuShangpin(hang) {
  try {
    await ElMessageBox.confirm(
      `确认作废商品「${hang.name}」？作废后将从在册商品中移除，链上仍保留一笔作废交易用于审计。`,
      '作废商品',
      { confirmButtonText: '确认作废', cancelButtonText: '取消', type: 'warning' }
    );
  } catch (cuowu) {
    return;
  }

  try {
    const jieguo = await zuofeiShangpin(hang.id);
    ElMessage.success(`商品已作废，区块高度 #${jieguo.blockHeight}`);
    if (dangqianId.value === hang.id) {
      xiangqing.value = null;
      dangqianId.value = '';
    }
    syChufaQuanwangShuaxin();
    await jiazaiShangpin();
  } catch (cuowu) {
    ElMessage.error(cuowu.message);
  }
}

async function zhixingYanzhen() {
  const zhaiyao = yanzhenZhaiyao.value.trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(zhaiyao)) {
    ElMessage.warning('请输入 64 位十六进制 SHA-256 摘要');
    return;
  }
  yanzhenZhong.value = true;
  try {
    yanzhenJieguo.value = await yanzhenCunzheng(zhaiyao);
  } catch (cuowu) {
    ElMessage.error(cuowu.message);
  } finally {
    yanzhenZhong.value = false;
  }
}

watch(syQuanwangShuaxinXinhao, () => {
  jiazaiShangpin();
});

const dingshiqi = setInterval(jiazaiShangpin, 10000);
onUnmounted(() => clearInterval(dingshiqi));

jiazaiShangpin();
</script>

<style scoped>
.sy-chaxun {
  flex: 1 0 auto;
  display: flex;
  flex-wrap: wrap;
  gap: 16px;
  align-items: flex-start;
}

.sy-chaxun-zuo {
  flex: 0 0 420px;
  width: 420px;
}

.sy-chaxun-you {
  flex: 1 1 420px;
  min-width: 0;
}

.sy-shangpin-ming {
  font-size: 13.5px;
  font-weight: 600;
  color: var(--sy-zhuzi);
}

.sy-shangpin-bianhao {
  font-size: 11.5px;
  color: var(--sy-cizi);
  margin-top: 2px;
}

.sy-shanchu-anniu {
  padding: 0 !important;
  font-size: 12px;
}

.sy-shanchu-jinyong {
  color: #c7c7cc;
  font-size: 12px;
}

.sy-chaxun-biaoge :deep(.el-table__row) {
  cursor: pointer;
}

.sy-xiaozishu {
  font-size: 12px;
}

.sy-shijian-ka {
  background: rgba(242, 244, 248, 0.66);
  border: 1px solid rgba(60, 60, 67, 0.08);
  border-radius: 12px;
  padding: 12px 14px;
}

.sy-shijian-tou {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  font-size: 13.5px;
}

.sy-shijian-ren {
  font-size: 12px;
  color: var(--sy-cizi);
}

.sy-shijian-didian {
  display: flex;
  align-items: center;
  gap: 5px;
  margin-top: 7px;
  font-size: 12.5px;
  color: #3a3a3c;
}

.sy-shijian-shuoming {
  margin: 6px 0 0;
  font-size: 12.5px;
  color: var(--sy-cizi);
  line-height: 1.65;
}

.sy-shijian-jiao {
  display: flex;
  gap: 16px;
  flex-wrap: wrap;
  margin-top: 9px;
  padding-top: 8px;
  border-top: 1px dashed rgba(60, 60, 67, 0.1);
  font-size: 11.5px;
  color: var(--sy-cizi);
}

.sy-yanzhen {
  display: flex;
  gap: 10px;
}

.sy-yanzhen-shuru {
  flex: 1;
}

.sy-yanzhen-jilu {
  margin-top: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.sy-yanzhen-xiang {
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid rgba(40, 205, 65, 0.28);
  background: rgba(40, 205, 65, 0.07);
}

.sy-yanzhen-hang {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  font-size: 13px;
}

.sy-yanzhen-fu {
  margin-top: 4px;
  font-size: 11.5px;
  color: var(--sy-cizi);
}
</style>
