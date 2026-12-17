<template>
  <div class="jiedianjiankong sy-yemian">
    <div class="sy-yemiantoubu sy-jianju-xia">
      <div>
        <h2 class="sy-yemianbiaoti">联盟链与港口节点监控</h2>
        <p class="sy-fubiaoti">三节点 P2P 互联互备，实时巡检账本高度、邻居数与最新区块哈希</p>
      </div>
    </div>

    <el-alert
      v-if="cuowuTishi"
      :title="cuowuTishi"
      type="error"
      show-icon
      :closable="false"
      class="sy-jianju-xia"
    />
    <el-alert
      v-else
      :title="zhuangtaiHengfuWenben"
      :type="quanwangYizhi ? 'success' : 'warning'"
      show-icon
      :closable="false"
      class="sy-jianju-xia"
    />

    <JiedianKapianZu
      :jiedian-liebiao="jiedianLiebiao"
      :tongbu-zhong-juese="tongbuZhongJuese"
      @tongbu="chuliJiedianTongbu"
    />

    <QukuaiLiulanqi
      :qukuai-liebiao="qukuaiLiebiao"
      :laiyuan-mingcheng="laiyuanMingcheng"
      :lian-youxiao="lianYouxiao"
      :jiazai-zhong="jiazaiZhong"
    />
  </div>
</template>

<script setup>
import { computed, onUnmounted, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import JiedianKapianZu from '../components/jiankong/JiedianKapianZu.vue';
import QukuaiLiulanqi from '../components/jiankong/QukuaiLiulanqi.vue';
import {
  huoquJiedianZhuangtai,
  huoquQukuaiLieBiao,
  chufaJiedianTongbu,
} from '../api/jiedianApi.js';
import {
  syQuanwangShuaxinXinhao,
  syQuanwangShuaxinZhong,
} from '../gongju/syShuaxinTongzhi.js';

const jiazaiZhong = ref(false);
const tongbuZhongJuese = ref('');
const cuowuTishi = ref('');

const quanwangYizhi = ref(false);
const jiedianLiebiao = ref([]);
const qukuaiLiebiao = ref([]);
const laiyuanMingcheng = ref('');
const lianYouxiao = ref(true);

const zhuangtaiHengfuWenben = computed(() => {
  if (jiedianLiebiao.value.length === 0) {
    return '正在巡检节点状态...';
  }
  const zaixianShu = jiedianLiebiao.value.filter((xiang) => xiang.zaixian).length;
  if (quanwangYizhi.value && zaixianShu === 3) {
    return '全网 3 节点在线 · 最新区块哈希一致 · 整链校验通过';
  }
  if (quanwangYizhi.value) {
    return `${zaixianShu}/3 节点在线 · 在线节点账本一致（存在离线节点）`;
  }
  return '检测到节点离线或账本校验异常，请核查异常卡片并触发同步恢复';
});

// 并发加载节点巡检状态与健康区块链账本
async function jiazaiQuanwangShuju() {
  jiazaiZhong.value = true;
  syQuanwangShuaxinZhong.value = true;
  cuowuTishi.value = '';

  try {
    const [zhuangtaiJieguo, qukuaiJieguo] = await Promise.allSettled([
      huoquJiedianZhuangtai(),
      huoquQukuaiLieBiao(),
    ]);

    if (zhuangtaiJieguo.status === 'fulfilled') {
      quanwangYizhi.value = Boolean(zhuangtaiJieguo.value.quanwangYizhi);
      jiedianLiebiao.value = zhuangtaiJieguo.value.jiedianLiebiao || [];
      lianYouxiao.value =
        jiedianLiebiao.value.length > 0 && jiedianLiebiao.value.every((xiang) => xiang.hefa);
    } else {
      cuowuTishi.value = `巡检节点失败：${zhuangtaiJieguo.reason?.message || '请确认业务后端 8090 端口已启动'}`;
    }

    if (qukuaiJieguo.status === 'fulfilled') {
      qukuaiLiebiao.value = qukuaiJieguo.value.qukuaiLieBiao || [];
      laiyuanMingcheng.value = qukuaiJieguo.value.laiyuanJiedian || '';
    } else if (!cuowuTishi.value) {
      cuowuTishi.value = `读取区块账本失败：${qukuaiJieguo.reason?.message || '所有链节点均离线'}`;
    }
  } finally {
    jiazaiZhong.value = false;
    syQuanwangShuaxinZhong.value = false;
  }
}

// 点击节点卡片上的同步按钮
async function chuliJiedianTongbu(juese) {
  tongbuZhongJuese.value = juese;
  try {
    const jieguo = await chufaJiedianTongbu(juese);
    ElMessage.success(jieguo.xiaoxi || '已触发同步请求');

    // 等待底层 P2P TCP 同步完成后刷新页面状态
    await new Promise((resolve) => setTimeout(resolve, 450));
    await jiazaiQuanwangShuju();
  } catch (err) {
    ElMessage.error(err.message || '触发同步失败');
  } finally {
    tongbuZhongJuese.value = '';
  }
}

watch(syQuanwangShuaxinXinhao, () => {
  jiazaiQuanwangShuju();
});

// 页面停留期间定时巡检，离开时停止
const dingshiqi = setInterval(() => {
  jiazaiQuanwangShuju();
}, 8000);

onUnmounted(() => clearInterval(dingshiqi));

jiazaiQuanwangShuju();
</script>