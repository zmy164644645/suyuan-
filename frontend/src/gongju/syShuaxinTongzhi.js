import { ref } from 'vue';

// 侧边栏左下角触发的全网状态刷新信号与加载状态
export const syQuanwangShuaxinXinhao = ref(0);
export const syQuanwangShuaxinZhong = ref(false);

export function syChufaQuanwangShuaxin() {
  syQuanwangShuaxinXinhao.value += 1;
  console.log('+-+-+-+-+-+-+', '触发刷新全网状态，序号：', syQuanwangShuaxinXinhao.value);
}