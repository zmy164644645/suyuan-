<template>
  <div class="sy-yemian">
    <!-- 页面标题区 -->
    <div class="sy-yemiantoubu sy-jianju-xia">
      <div>
        <h1 class="sy-yemianbiaoti">跨境流转与存证</h1>
        <p class="sy-fubiaoti">登记、环节与单证均以当前业务主体私钥签名后写入联盟链</p>
      </div>
      <div class="sy-toubu-biaoqian">
        <el-tag effect="plain" size="small" type="info">商品登记</el-tag>
        <el-tag effect="plain" size="small" type="info">七环节流转</el-tag>
        <el-tag effect="plain" size="small" type="info">单证存证</el-tag>
      </div>
    </div>

    <el-alert
      v-if="!dangqianPeizhi"
      class="sy-jianju-xia"
      type="warning"
      show-icon
      :closable="false"
      title="未识别当前业务角色，请在上方切换业务主体"
    />

    <el-card class="sy-kapian sy-kapian-man" shadow="never">
      <!-- 当前业务主体：决定交易由哪个联盟节点签名 -->
      <div class="sy-luru-toubu">
        <div>
          <div class="sy-luru-biaoti">
            当前业务主体
            <el-tag effect="light" size="small">{{ dangqianPeizhi?.mingcheng || '未识别' }}</el-tag>
          </div>
          <div class="sy-luru-fu">
            {{ dangqianPeizhi?.jiedianShuoming }}　·　可登记环节
            {{ (dangqianPeizhi?.yunxuHuanjie || []).length }} 个
          </div>
        </div>
        <el-select
          :model-value="dangqianJuese"
          class="sy-luru-juese"
          @change="qiehuanJuese"
        >
          <el-option
            v-for="xiang in jueseXuanxiangLieBiao"
            :key="xiang.juese"
            :value="xiang.juese"
            :label="xiang.mingcheng"
          >
            <span>{{ xiang.mingcheng }}</span>
            <span class="sy-xuanxiang-fu">{{ xiang.jiedianShuoming }}</span>
          </el-option>
        </el-select>
      </div>

      <el-tabs v-model="dangqianYe">
        <!-- ============ 商品登记 ============ -->
        <el-tab-pane label="商品登记" name="shangpin">
          <el-form :model="shangpinBiaodan" label-position="top" @keydown.enter="huicheXiaYiGe">
            <el-row :gutter="16">
              <el-col :xs="24" :sm="12" :md="8">
                <el-form-item label="商品编号" required>
                  <el-input v-model="shangpinBiaodan.id" placeholder="4-32 位字母 / 数字，如 SP20260001" />
                </el-form-item>
              </el-col>
              <el-col :xs="24" :sm="12" :md="8">
                <el-form-item label="商品名称" required>
                  <el-input v-model="shangpinBiaodan.name" placeholder="如：澳洲进口全脂奶粉" />
                </el-form-item>
              </el-col>
              <el-col :xs="24" :sm="12" :md="8">
                <el-form-item label="HS 编码" required>
                  <el-input v-model="shangpinBiaodan.hsCode" placeholder="如 0402100000" />
                </el-form-item>
              </el-col>
              <el-col :xs="24" :sm="12" :md="8">
                <el-form-item label="原产国" required>
                  <el-input v-model="shangpinBiaodan.originCountry" placeholder="如 澳大利亚" />
                </el-form-item>
              </el-col>
              <el-col :xs="24" :sm="12" :md="8">
                <el-form-item label="批次号" required>
                  <el-input v-model="shangpinBiaodan.batchNo" placeholder="如 AU2026-B0316" />
                </el-form-item>
              </el-col>
              <el-col :xs="24" :sm="12" :md="8">
                <el-form-item label="生产厂商" required>
                  <el-input v-model="shangpinBiaodan.manufacturer" placeholder="如 墨尔本乳业集团" />
                </el-form-item>
              </el-col>
              <el-col :xs="24" :sm="12" :md="8">
                <el-form-item label="规格">
                  <el-input v-model="shangpinBiaodan.spec" placeholder="如 900g/罐" />
                </el-form-item>
              </el-col>
              <el-col :xs="24" :sm="12" :md="8">
                <el-form-item label="数量">
                  <el-input v-model="shangpinBiaodan.quantity" placeholder="如 12000" />
                </el-form-item>
              </el-col>
              <el-col :xs="24" :sm="12" :md="8">
                <el-form-item label="单位">
                  <el-input v-model="shangpinBiaodan.unit" placeholder="如 罐" />
                </el-form-item>
              </el-col>
            </el-row>

            <div class="sy-luru-caozuo">
              <span class="sy-luru-tishi">登记信息由当前业务主体私钥签名后上链</span>
              <el-button type="primary" :loading="tijiaoZhong" @click="tijiaoShangpinBiaodan">签名并上链</el-button>
            </div>
          </el-form>
        </el-tab-pane>

        <!-- ============ 溯源环节 ============ -->
        <el-tab-pane label="溯源环节" name="suyuan">
          <el-form :model="suyuanBiaodan" label-position="top" @keydown.enter="huicheXiaYiGe">
            <el-row :gutter="16">
              <el-col :xs="24" :sm="12">
                <el-form-item label="选择商品" required>
                  <el-select
                    v-model="suyuanBiaodan.productId"
                    placeholder="请选择已登记的商品"
                    filterable
                    style="width: 100%"
                    @change="jiazaiShangpinXiangqing"
                  >
                    <el-option
                      v-for="shangpin in shangpinLieBiao"
                      :key="shangpin.id"
                      :value="shangpin.id"
                      :label="`${shangpin.id} · ${shangpin.name}`"
                    />
                  </el-select>
                </el-form-item>
              </el-col>
              <el-col :xs="24" :sm="12">
                <el-form-item label="溯源环节" required>
                  <el-select v-model="suyuanBiaodan.eventType" placeholder="请选择当前主体有权登记的环节" style="width: 100%">
                    <el-option
                      v-for="huanjie in huanjieLieBiao"
                      :key="huanjie.key"
                      :value="huanjie.key"
                      :label="`${huanjie.xuhao}. ${huanjie.mingcheng}`"
                      :disabled="!huanjie.keyong"
                    >
                      <span>{{ huanjie.xuhao }}. {{ huanjie.mingcheng }}</span>
                      <span v-if="huanjie.yiwancheng" class="sy-xuanxiang-fu">已完成</span>
                      <span v-else-if="!huanjie.youquan" class="sy-xuanxiang-fu">无权限</span>
                    </el-option>
                  </el-select>
                </el-form-item>
              </el-col>
              <el-col :xs="24" :sm="12">
                <el-form-item label="发生地点" required>
                  <el-input v-model="suyuanBiaodan.location" placeholder="请填写环节发生地点" />
                </el-form-item>
              </el-col>
              <el-col :xs="24" :sm="12">
                <el-form-item label="数据摘要（可选）">
                  <el-input v-model="suyuanBiaodan.dataHash" placeholder="关联单据的 SHA-256 摘要" />
                </el-form-item>
              </el-col>
              <el-col :span="24">
                <el-form-item label="环节说明">
                  <el-input v-model="suyuanBiaodan.description" type="textarea" :rows="3" placeholder="记录该环节的关键信息，便于监管核查" />
                </el-form-item>
              </el-col>
            </el-row>

            <div class="sy-liucheng">
              <div
                v-for="huanjie in huanjieLieBiao"
                :key="huanjie.key"
                class="sy-liucheng-xiang"
                :class="{ 'is-wancheng': huanjie.yiwancheng, 'is-keji': !huanjie.yiwancheng && huanjie.keyong }"
              >
                <span class="sy-liucheng-xuhao">{{ huanjie.xuhao }}</span>
                <span>{{ huanjie.mingcheng }}</span>
              </div>
            </div>

            <div class="sy-luru-caozuo">
              <span class="sy-luru-tishi">
                已完成 {{ yiwanchengHuanjie.length }} / {{ huanjieLieBiao.length }} 个环节
                <template v-if="suyuanShangpin">　·　当前商品状态：{{ suyuanShangpin.product?.status }}</template>
              </span>
              <el-button type="primary" :loading="tijiaoZhong" @click="tijiaoSuyuanBiaodan">签名并上链</el-button>
            </div>
          </el-form>
        </el-tab-pane>

        <!-- ============ 单证存证 ============ -->
        <el-tab-pane label="单证存证" name="cunzheng">
          <el-form :model="cunzhengBiaodan" label-position="top" @keydown.enter="huicheXiaYiGe">
            <el-row :gutter="16">
              <el-col :xs="24" :sm="14">
                <el-form-item label="选择单证文件">
                  <el-upload
                    ref="shangchuanRef"
                    drag
                    :auto-upload="false"
                    :show-file-list="false"
                    :on-change="xuanzeWenjian"
                    class="sy-shangchuan"
                  >
                    <el-icon class="sy-shangchuan-tubiao"><UploadFilled /></el-icon>
                    <div class="sy-shangchuan-wenben">将文件拖到此处，或<em>点击选择</em></div>
                    <div class="sy-shangchuan-fu">原文件留在本地，仅文件摘要与元数据上链</div>
                  </el-upload>
                </el-form-item>
              </el-col>
              <el-col :xs="24" :sm="10">
                <el-form-item label="单证分类">
                  <el-select v-model="cunzhengBiaodan.category" style="width: 100%">
                    <el-option v-for="fenlei in DANZHENG_FENLEI" :key="fenlei" :value="fenlei" :label="fenlei" />
                  </el-select>
                </el-form-item>
                <el-form-item label="关联商品（可选）">
                  <el-select
                    v-model="cunzhengBiaodan.productId"
                    placeholder="不关联则作为通用存证"
                    clearable
                    filterable
                    style="width: 100%"
                  >
                    <el-option
                      v-for="shangpin in shangpinLieBiao"
                      :key="shangpin.id"
                      :value="shangpin.id"
                      :label="`${shangpin.id} · ${shangpin.name}`"
                    />
                  </el-select>
                </el-form-item>
              </el-col>
              <el-col :span="24">
                <el-form-item label="备注">
                  <el-input v-model="cunzhengBiaodan.note" type="textarea" :rows="2" placeholder="如：2026 年 3 月批次原产地证书" />
                </el-form-item>
              </el-col>
            </el-row>

            <div v-if="cunzhengBiaodan.fileName" class="sy-zhaiyao-kuang">
              <div class="sy-zhaiyao-tou">
                <span>已选择单证文件</span>
                <el-button text type="danger" size="small" :icon="Delete" @click="qingchuWenjian">删除</el-button>
              </div>
              <div class="sy-zhaiyao-hang">
                <span>文件名</span>
                <b>{{ cunzhengBiaodan.fileName }}</b>
              </div>
              <div class="sy-zhaiyao-hang">
                <span>文件大小</span>
                <b class="sy-shuzidenkuan">{{ syGeshihuaWenjianDaxiao(cunzhengBiaodan.fileSize) }}</b>
              </div>
              <div class="sy-zhaiyao-hang">
                <span>SHA-256</span>
                <b class="sy-dengkuan sy-zhaiyao-zhi">{{ cunzhengBiaodan.fileHash || '计算中…' }}</b>
              </div>
            </div>

            <div class="sy-luru-caozuo">
              <span class="sy-luru-tishi">存证哈希将写入区块，任何人可用该摘要核验原件是否被篡改</span>
              <el-button type="primary" :loading="tijiaoZhong" :disabled="!cunzhengBiaodan.fileHash" @click="tijiaoCunzhengBiaodan">
                签名并上链
              </el-button>
            </div>
          </el-form>
        </el-tab-pane>
      </el-tabs>
    </el-card>
  </div>
</template>

<script setup>
import { computed, onUnmounted, reactive, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import { Delete, UploadFilled } from '@element-plus/icons-vue';
import { quShangpinLieBiao, quShangpinXiangqing, tijiaoShangpin } from '../api/shangpinApi.js';
import { tijiaoSuyuanHuanjie } from '../api/suyuanApi.js';
import { tijiaoCunzheng } from '../api/danzhengApi.js';
import { dangqianJuese, shezhiDangqianJuese } from '../gongju/syJiedianLujing.js';
import { huanjieMingchengZidian, jueseXuanxiangLieBiao, syHuoquJuesePeizhi } from '../peizhi/jueseZidian.js';
import { syGeshihuaWenjianDaxiao } from '../gongju/syGeshiHua.js';
import {
  syChufaQuanwangShuaxin,
  syQuanwangShuaxinXinhao,
} from '../gongju/syShuaxinTongzhi.js';

const DANZHENG_FENLEI = ['原产地证书', '检验检疫证书', '装箱单', '贸易合同', '检测报告', '其他材料'];

const dangqianYe = ref('shangpin');
const tijiaoZhong = ref(false);
const shangchuanRef = ref(null);
const shangpinLieBiao = ref([]);
const suyuanShangpin = ref(null);

const shangpinBiaodan = reactive({
  id: '',
  name: '',
  hsCode: '',
  originCountry: '',
  batchNo: '',
  manufacturer: '',
  spec: '',
  quantity: '',
  unit: '',
});

const suyuanBiaodan = reactive({
  productId: '',
  eventType: '',
  location: '',
  description: '',
  dataHash: '',
});

const cunzhengBiaodan = reactive({
  fileName: '',
  fileSize: 0,
  fileHash: '',
  category: '原产地证书',
  productId: '',
  note: '',
});

const dangqianPeizhi = computed(() => syHuoquJuesePeizhi(dangqianJuese.value));

// 回车跳到下一个可输入控件：单行输入框回车进入下一空，下一项是下拉框则直接展开
function huicheXiaYiGe(shijian) {
  const biaodan = shijian.currentTarget;
  const dangqian = shijian.target;
  if (!biaodan || !dangqian.classList || !dangqian.classList.contains('el-input__inner')) {
    return;
  }

  const keyong = Array.from(
    biaodan.querySelectorAll('.el-input__inner, .el-textarea__inner, .el-select__wrapper')
  ).filter(
    (yuansu) =>
      yuansu.offsetParent !== null &&
      !yuansu.disabled &&
      !yuansu.classList.contains('is-disabled') &&
      !(yuansu.classList.contains('el-input__inner') && yuansu.readOnly)
  );

  const suoyin = keyong.indexOf(dangqian);
  const xiayige = suoyin >= 0 ? keyong[suoyin + 1] : null;
  if (!xiayige) return;

  shijian.preventDefault();
  if (xiayige.classList.contains('el-select__wrapper')) {
    xiayige.click();
  } else {
    xiayige.focus();
  }
}

function qiehuanJuese(juese) {
  shezhiDangqianJuese(juese);
  syChufaQuanwangShuaxin();
}

const yiwanchengHuanjie = computed(() => (suyuanShangpin.value?.events || []).map((xiang) => xiang.eventType));

const huanjieLieBiao = computed(() =>
  Object.entries(huanjieMingchengZidian).map(([key, mingcheng], xiabiao) => {
    const yiwancheng = yiwanchengHuanjie.value.includes(key);
    const youquan = (dangqianPeizhi.value?.yunxuHuanjie || []).includes(key);
    return {
      key,
      mingcheng,
      xuhao: xiabiao + 1,
      yiwancheng,
      youquan,
      keyong: youquan && !yiwancheng,
    };
  })
);

async function jiazaiShangpinLieBiao() {
  try {
    const shuju = await quShangpinLieBiao();
    shangpinLieBiao.value = shuju?.items || [];
  } catch (cuowu) {
    shangpinLieBiao.value = [];
  }
}

async function jiazaiShangpinXiangqing(id) {
  if (!id) {
    suyuanShangpin.value = null;
    return;
  }
  try {
    suyuanShangpin.value = await quShangpinXiangqing(id);
  } catch (cuowu) {
    suyuanShangpin.value = null;
    ElMessage.error(cuowu.message);
  }
}

async function tijiaoShangpinBiaodan() {
  const bikan = {
    商品编号: shangpinBiaodan.id,
    商品名称: shangpinBiaodan.name,
    'HS 编码': shangpinBiaodan.hsCode,
    原产国: shangpinBiaodan.originCountry,
    批次号: shangpinBiaodan.batchNo,
    生产厂商: shangpinBiaodan.manufacturer,
  };
  const que = Object.entries(bikan)
    .filter(([, zhi]) => !String(zhi ?? '').trim())
    .map(([jian]) => jian);
  if (que.length) {
    ElMessage.warning(`请填写：${que.join('、')}`);
    return;
  }

  tijiaoZhong.value = true;
  try {
    const jieguo = await tijiaoShangpin({ ...shangpinBiaodan });
    ElMessage.success(`商品已上链，区块高度 #${jieguo.blockHeight}`);
    Object.assign(shangpinBiaodan, {
      id: '',
      name: '',
      hsCode: '',
      originCountry: '',
      batchNo: '',
      manufacturer: '',
      spec: '',
      quantity: '',
      unit: '',
    });
    await jiazaiShangpinLieBiao();
    syChufaQuanwangShuaxin();
  } catch (cuowu) {
    ElMessage.error(cuowu.message);
  } finally {
    tijiaoZhong.value = false;
  }
}

async function tijiaoSuyuanBiaodan() {
  if (!suyuanBiaodan.productId) return ElMessage.warning('请先选择商品');
  if (!suyuanBiaodan.eventType) return ElMessage.warning('请选择溯源环节');
  if (!String(suyuanBiaodan.location || '').trim()) return ElMessage.warning('请填写发生地点');

  tijiaoZhong.value = true;
  try {
    const jieguo = await tijiaoSuyuanHuanjie(suyuanBiaodan.productId, {
      eventType: suyuanBiaodan.eventType,
      location: suyuanBiaodan.location,
      description: suyuanBiaodan.description,
      dataHash: suyuanBiaodan.dataHash,
    });
    ElMessage.success(`环节已上链，区块高度 #${jieguo.blockHeight}`);
    Object.assign(suyuanBiaodan, { eventType: '', location: '', description: '', dataHash: '' });
    await jiazaiShangpinXiangqing(suyuanBiaodan.productId);
    syChufaQuanwangShuaxin();
  } catch (cuowu) {
    ElMessage.error(cuowu.message);
  } finally {
    tijiaoZhong.value = false;
  }
}

// 浏览器端计算文件 SHA-256
async function jisuanZhaiyao(wenjian) {
  const huancun = await wenjian.arrayBuffer();
  const zhaiyao = await crypto.subtle.digest('SHA-256', huancun);
  return Array.from(new Uint8Array(zhaiyao))
    .map((zijie) => zijie.toString(16).padStart(2, '0'))
    .join('');
}

// 摘要计算序号：删除或重新选文件后，丢弃过期结果
let zhaiyaoXuhao = 0;

async function xuanzeWenjian(shangchuanWenjian) {
  const wenjian = shangchuanWenjian.raw;
  if (!wenjian) return;
  const dangqianXuhao = (zhaiyaoXuhao += 1);
  cunzhengBiaodan.fileName = wenjian.name;
  cunzhengBiaodan.fileSize = wenjian.size;
  cunzhengBiaodan.fileHash = '';
  try {
    const zhaiyao = await jisuanZhaiyao(wenjian);
    if (dangqianXuhao === zhaiyaoXuhao) {
      cunzhengBiaodan.fileHash = zhaiyao;
    }
  } catch (cuowu) {
    if (dangqianXuhao === zhaiyaoXuhao) {
      ElMessage.error('文件摘要计算失败，请重试');
    }
  }
}

// 删除已选文件，恢复为未选择状态
function qingchuWenjian() {
  zhaiyaoXuhao += 1;
  shangchuanRef.value?.clearFiles();
  Object.assign(cunzhengBiaodan, { fileName: '', fileSize: 0, fileHash: '' });
}

async function tijiaoCunzhengBiaodan() {
  if (!cunzhengBiaodan.fileHash) return ElMessage.warning('请先选择单证文件');

  tijiaoZhong.value = true;
  try {
    const jieguo = await tijiaoCunzheng({ ...cunzhengBiaodan });
    ElMessage.success(`存证已上链，区块高度 #${jieguo.blockHeight}`);
    Object.assign(cunzhengBiaodan, {
      fileName: '',
      fileSize: 0,
      fileHash: '',
      category: '原产地证书',
      productId: '',
      note: '',
    });
    syChufaQuanwangShuaxin();
  } catch (cuowu) {
    ElMessage.error(cuowu.message);
  } finally {
    tijiaoZhong.value = false;
  }
}

// 切换业务主体后：刷新商品列表，并把默认地点替换为该主体所在地
watch(dangqianJuese, () => {
  suyuanBiaodan.location = dangqianPeizhi.value?.morenDidian || '';
  suyuanBiaodan.eventType = '';
  jiazaiShangpinLieBiao();
});

watch(syQuanwangShuaxinXinhao, () => {
  jiazaiShangpinLieBiao();
});

const dingshiqi = setInterval(jiazaiShangpinLieBiao, 15000);
onUnmounted(() => clearInterval(dingshiqi));

suyuanBiaodan.location = dangqianPeizhi.value?.morenDidian || '';
jiazaiShangpinLieBiao();
</script>

<style scoped>
.sy-luru-toubu {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
  padding: 0 0 14px;
  margin-bottom: 6px;
  border-bottom: 1px solid rgba(60, 60, 67, 0.08);
}

.sy-luru-biaoti {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13.5px;
  font-weight: 600;
  color: var(--sy-zhuzi);
}

.sy-luru-fu {
  margin-top: 4px;
  font-size: 12px;
  color: var(--sy-cizi);
}

.sy-luru-juese {
  width: 190px;
}

.sy-luru-caozuo {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  margin-top: 6px;
  padding-top: 16px;
  border-top: 1px solid rgba(60, 60, 67, 0.08);
}

.sy-luru-tishi {
  font-size: 12.5px;
  color: var(--sy-cizi);
}

.sy-xuanxiang-fu {
  float: right;
  color: var(--sy-cizi);
  font-size: 11.5px;
  margin-left: 12px;
}

.sy-liucheng {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(132px, 1fr));
  gap: 8px;
  margin: 4px 0 16px;
}

.sy-liucheng-xiang {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 8px 10px;
  border-radius: 10px;
  background: rgba(242, 244, 248, 0.8);
  color: var(--sy-cizi);
  font-size: 12px;
  border: 1px solid transparent;
  white-space: nowrap;
}

.sy-liucheng-xuhao {
  width: 18px;
  height: 18px;
  flex: 0 0 18px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  font-size: 10.5px;
  font-weight: 700;
  background: rgba(60, 60, 67, 0.12);
  color: var(--sy-cizi);
}

.sy-liucheng-xiang.is-wancheng {
  background: rgba(40, 205, 65, 0.1);
  border-color: rgba(40, 205, 65, 0.25);
  color: #1c7c2b;
}

.sy-liucheng-xiang.is-wancheng .sy-liucheng-xuhao {
  background: #28cd41;
  color: #fff;
}

.sy-liucheng-xiang.is-keji {
  background: rgba(0, 122, 255, 0.09);
  border-color: rgba(0, 122, 255, 0.28);
  color: #0068d9;
}

.sy-liucheng-xiang.is-keji .sy-liucheng-xuhao {
  background: #007aff;
  color: #fff;
}

.sy-shangchuan :deep(.el-upload-dragger) {
  padding: 22px 16px;
  border-radius: 12px;
  background: rgba(242, 244, 248, 0.6);
}

.sy-shangchuan-tubiao {
  font-size: 34px;
  color: #79b8ff;
}

.sy-shangchuan-wenben {
  margin-top: 6px;
  font-size: 13px;
  color: var(--sy-cizi);
}

.sy-shangchuan-wenben em {
  font-style: normal;
  color: #007aff;
  font-weight: 600;
}

.sy-shangchuan-fu {
  margin-top: 4px;
  font-size: 11.5px;
  color: #a1a1a6;
}

.sy-zhaiyao-kuang {
  margin-top: 4px;
  padding: 12px 14px;
  border-radius: 12px;
  border: 1px dashed rgba(60, 60, 67, 0.18);
  background: rgba(242, 244, 248, 0.6);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.sy-zhaiyao-tou {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;
  color: var(--sy-cizi);
}

.sy-zhaiyao-tou .el-button {
  height: auto;
  padding: 0;
  font-size: 12px;
}

.sy-zhaiyao-hang {
  display: flex;
  gap: 12px;
  align-items: baseline;
  font-size: 12.5px;
}

.sy-zhaiyao-hang span {
  flex: 0 0 66px;
  color: var(--sy-cizi);
  font-size: 12px;
}

.sy-zhaiyao-zhi {
  font-size: 12px;
  color: #0068d9;
}
</style>