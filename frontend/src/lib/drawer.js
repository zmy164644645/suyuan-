/**
 * 右侧详情抽屉的状态仓：视图里 openDrawer({...}) 即可，由 <DrawerHost/> 渲染。
 * footer 支持传 ReactNode，也支持传 (close) => ReactNode，便于按钮里直接关闭。
 */

let seq = 0;
let state = { drawer: null, closing: false };
const listeners = new Set();

const emit = () => listeners.forEach((fn) => fn(state));

export function subscribeDrawer(fn) {
  listeners.add(fn);
  fn(state);
  return () => listeners.delete(fn);
}

export function closeDrawer() {
  if (!state.drawer || state.closing) return;
  state = { ...state, closing: true };
  emit();
}

function finalize() {
  state = { drawer: null, closing: false };
  emit();
}

/** 供宿主在关闭动画结束后调用 */
export function unmountDrawer() {
  finalize();
}

export function openDrawer(config) {
  state = { drawer: { id: (seq += 1), width: 520, ...config }, closing: false };
  emit();
  return { close: closeDrawer, get id() { return state.drawer?.id; } };
}

export function getDrawerState() {
  return state;
}
