import { ref } from 'vue';

/**
 * 当前业务主体（角色）状态
 * 角色标识随请求头 x-sy-juese 传给后端，由后端选择对应联盟节点签名。
 */
const CUNCHU_JIAN = 'sy-dangqian-juese';

const JUESE_DAO_JIEDIAN = {
  gongyingshang: 'N2',
  wuliu: 'N3',
  haiguan: 'N1',
};

export const dangqianJuese = ref(localStorage.getItem(CUNCHU_JIAN) || 'gongyingshang');

export function shezhiDangqianJuese(juese) {
  if (!JUESE_DAO_JIEDIAN[juese]) {
    return;
  }
  dangqianJuese.value = juese;
  localStorage.setItem(CUNCHU_JIAN, juese);
}