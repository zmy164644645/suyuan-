/** 轻提示的发布订阅：视图里调用 toast('已复制','ok')，由 <ToastHost/> 统一渲染 */

let seq = 0;
const listeners = new Set();

export function toast(message, tone = 'info') {
  const item = { id: (seq += 1), message, tone };
  listeners.forEach((fn) => fn(item));
}

export function subscribeToast(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
