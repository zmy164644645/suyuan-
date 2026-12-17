import { toast } from '../components/Toast.js';

/** 复制到剪贴板，失败时退化为手动选择提示 */
export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast('已复制到剪贴板', 'ok');
  } catch {
    toast('浏览器拒绝了剪贴板权限，请手动选中复制', 'danger');
  }
}
