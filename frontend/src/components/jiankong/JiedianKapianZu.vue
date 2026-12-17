<template>
  <el-row :gutter="16" class="jiediankapianzu">
    <el-col
      v-for="jiedian in jiedianLiebiao"
      :key="jiedian.nodeId"
      :xs="24"
      :md="8"
      class="kapianlie"
    >
      <el-card
        shadow="hover"
        :class="[
          'jiediankapian',
          'sy-kapian',
          { 'kapian-yichang': jiedian.zaixian && !jiedian.hefa, 'kapian-lixian': !jiedian.zaixian },
        ]"
      >
        <template #header>
          <div class="kapian-toubu">
            <div>
              <div class="jiedianming">{{ jiedian.mingcheng }}</div>
              <div class="jiedianduankou sy-shuzidenkuan">
                {{ jiedian.nodeId }} · API {{ jiedian.apiDuankou || '-' }} · P2P {{ jiedian.p2pDuankou || '-' }}
              </div>
            </div>
            <span
              :class="[
                'zhuangtaijiaonang',
                !jiedian.zaixian ? 'jiaonang-lixian' : jiedian.hefa ? 'jiaonang-zaixian' : 'jiaonang-yichang',
              ]"
            >
              <span
                :class="[
                  'jiaonangdian',
                  !jiedian.zaixian ? '' : jiedian.hefa ? 'sy-maichong-lu' : 'sy-maichong-hong',
                ]"
                aria-hidden="true"
              ></span>
              <span>{{ huoquZhuangtaiWenben(jiedian) }}</span>
            </span>
          </div>
        </template>

        <!-- 核心数字指标双格 -->
        <div class="zhibiaowangge">
          <div class="zhibiaoxiang">
            <span class="zhibiao-biaoqian">当前块高</span>
            <span class="zhibiao-shuzi kuaigaoshu sy-shuzidenkuan">
              {{ jiedian.zaixian ? jiedian.gaodu : '-' }}
            </span>
          </div>
          <div class="zhibiaoxiang">
            <span class="zhibiao-biaoqian">P2P 邻居</span>
            <span class="zhibiao-shuzi sy-shuzidenkuan">
              {{ jiedian.zaixian ? jiedian.linjuShu : '-' }}
            </span>
          </div>
        </div>

        <div class="haxihang">
          <span class="biaoqian">最新哈希</span>
          <span class="neirong sy-dengkuan" :title="jiedian.haxi || ''">
            {{ jiedian.zaixian ? syDuanHaxi(jiedian.haxi, 10, 8) : '-' }}
          </span>
        </div>

        <!-- 异常或离线时展示必需错误原因 -->
        <div v-if="!jiedian.zaixian || !jiedian.hefa" class="yichangtishi" role="alert">
          {{ jiedian.zaixian ? '账本校验未通过，与其他节点数据不一致，请触发同步恢复' : '无法连接该节点，请检查链节点进程与端口' }}
        </div>

        <div class="kapian-dibu">
          <span
            class="jiaoyanwenzi"
            :class="{ 'wenzi-zhengchang': jiedian.zaixian && jiedian.hefa, 'wenzi-yichang': jiedian.zaixian && !jiedian.hefa }"
          >
            {{ jiedian.zaixian ? (jiedian.hefa ? '账本完整性已校验' : '账本校验异常') : '无法校验' }}
          </span>
          <el-button
            :type="jiedian.zaixian && !jiedian.hefa ? 'warning' : 'primary'"
            :plain="jiedian.hefa"
            size="small"
            :disabled="!jiedian.zaixian"
            :loading="tongbuZhongJuese === jiedian.juese"
            @click="dianjiTongbu(jiedian.juese)"
          >
            {{ jiedian.zaixian && !jiedian.hefa ? '一键同步恢复' : '手动同步' }}
          </el-button>
        </div>
      </el-card>
    </el-col>
  </el-row>
</template>

<script setup>
import { syDuanHaxi } from '../../gongju/syGeshiHua.js';

defineProps({
  jiedianLiebiao: {
    type: Array,
    default: () => [],
  },
  tongbuZhongJuese: {
    type: String,
    default: '',
  },
});

const emit = defineEmits(['tongbu']);

function huoquZhuangtaiWenben(jiedian) {
  if (!jiedian.zaixian) {
    return '离线';
  }
  return jiedian.hefa ? '在线' : '异常';
}

// 通知父页面触发指定角色节点同步
function dianjiTongbu(juese) {
  emit('tongbu', juese);
}
</script>

<style scoped>
.kapianlie {
  margin-bottom: 16px;
}

.jiediankapian {
  height: 100%;
}

.kapian-yichang {
  border-color: rgba(255, 59, 48, 0.45);
  background-color: rgba(255, 245, 245, 0.92);
}

.kapian-lixian {
  opacity: 0.78;
}

.kapian-toubu {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
}

.jiedianming {
  font-size: 16px;
  font-weight: 600;
  color: var(--sy-zhuzi);
}

.jiedianduankou {
  margin-top: 3px;
  font-size: 12px;
  color: var(--sy-cizi);
}

.zhuangtaijiaonang {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 10px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 600;
}

.jiaonangdian {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  display: inline-block;
}

.jiaonang-zaixian {
  background-color: rgba(40, 205, 65, 0.14);
  color: #1f8f34;
}

.jiaonang-zaixian .jiaonangdian {
  background-color: #28cd41;
}

.jiaonang-yichang {
  background-color: rgba(255, 59, 48, 0.14);
  color: #d92d20;
}

.jiaonang-yichang .jiaonangdian {
  background-color: #ff3b30;
}

.jiaonang-lixian {
  background-color: rgba(142, 142, 147, 0.16);
  color: #636366;
}

.jiaonang-lixian .jiaonangdian {
  background-color: #8e8e93;
}

.zhibiaowangge {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 10px;
  margin-bottom: 12px;
}

.zhibiaoxiang {
  display: flex;
  flex-direction: column;
  padding: 10px 12px;
  border-radius: 10px;
  background-color: rgba(242, 244, 248, 0.78);
  border: 1px solid rgba(60, 60, 67, 0.05);
}

.zhibiao-biaoqian {
  font-size: 12px;
  color: var(--sy-cizi);
}

.zhibiao-shuzi {
  margin-top: 3px;
  font-size: 21px;
  font-weight: 700;
  color: var(--sy-zhuzi);
}

.kuaigaoshu {
  color: #007aff;
}

.haxihang {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  font-size: 13px;
}

.biaoqian {
  color: var(--sy-cizi);
  flex-shrink: 0;
}

.neirong {
  color: var(--sy-zhuzi);
  text-align: right;
  font-size: 12px;
}

.yichangtishi {
  margin-top: 10px;
  padding: 8px 10px;
  border-radius: 8px;
  background-color: rgba(255, 59, 48, 0.08);
  color: #d92d20;
  font-size: 12px;
  line-height: 1.5;
}

.kapian-dibu {
  margin-top: 14px;
  padding-top: 12px;
  border-top: 1px solid rgba(60, 60, 67, 0.08);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.jiaoyanwenzi {
  font-size: 12px;
  color: var(--sy-cizi);
}

.wenzi-zhengchang {
  color: #1f8f34;
}

.wenzi-yichang {
  color: #d92d20;
  font-weight: 600;
}
</style>