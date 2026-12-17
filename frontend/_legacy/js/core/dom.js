/**
 * 极简组件渲染内核
 * ---------------------------------------------------------------
 * 只用 DOM API 构造节点，模板字符串一律不进视图层。
 *   el('div', { class: 'row' }, el('span', null, '文本'), '尾随文本')
 * props 约定：
 *   class / className   字符串或数组，数组会过滤空值
 *   style               对象，直接写进 node.style
 *   dataset             对象，展开成 data-*
 *   on*                 事件监听（onClick / onKeydown …）
 *   ref                 回调，拿到真实节点
 *   其它                布尔属性写成 property，其余走 setAttribute
 */

const SVG_NS = 'http://www.w3.org/2000/svg';

const BOOLEAN_PROPS = new Set(['disabled', 'checked', 'selected', 'readOnly', 'multiple', 'required', 'hidden']);

function toClass(value) {
  if (!value) return '';
  return Array.isArray(value) ? value.filter(Boolean).join(' ') : String(value);
}

function isChildLike(value) {
  return (
    value instanceof Node ||
    Array.isArray(value) ||
    typeof value === 'string' ||
    typeof value === 'number'
  );
}

function appendChild(node, child) {
  if (child === null || child === undefined || child === false || child === '') return;
  if (Array.isArray(child)) {
    child.forEach((item) => appendChild(node, item));
    return;
  }
  if (child instanceof Node) {
    node.appendChild(child);
    return;
  }
  node.appendChild(document.createTextNode(String(child)));
}

function applyProps(node, props) {
  Object.entries(props).forEach(([key, value]) => {
    if (value === null || value === undefined || value === false) return;

    if (key === 'class' || key === 'className') {
      const cls = toClass(value);
      if (cls) node.setAttribute('class', cls);
      return;
    }
    if (key === 'style' && typeof value === 'object') {
      Object.entries(value).forEach(([prop, val]) => {
        if (val === null || val === undefined) return;
        if (prop.startsWith('--')) node.style.setProperty(prop, String(val));
        else node.style[prop] = String(val);
      });
      return;
    }
    if (key === 'dataset' && typeof value === 'object') {
      Object.entries(value).forEach(([prop, val]) => {
        if (val !== null && val !== undefined) node.dataset[prop] = String(val);
      });
      return;
    }
    if (key === 'ref') {
      if (typeof value === 'function') value(node);
      return;
    }
    if (key === 'html') {
      node.innerHTML = String(value);
      return;
    }
    if (key === 'text') {
      node.textContent = String(value);
      return;
    }
    if (key.startsWith('on') && typeof value === 'function') {
      node.addEventListener(key.slice(2).toLowerCase(), value);
      return;
    }
    if (BOOLEAN_PROPS.has(key)) {
      node[key] = Boolean(value);
      return;
    }
    if (key === 'value') {
      node.value = value;
      return;
    }
    node.setAttribute(key, value === true ? '' : String(value));
  });
}

function create(tag, props, children, namespace) {
  const node = namespace ? document.createElementNS(namespace, tag) : document.createElement(tag);

  let rest = children;
  if (props !== null && props !== undefined) {
    if (props instanceof Node || Array.isArray(props) || typeof props !== 'object') {
      rest = [props, ...children];
    } else {
      applyProps(node, props);
    }
  }
  rest.forEach((child) => appendChild(node, child));
  return node;
}

/** 创建 HTML 元素 */
export const el = (tag, props, ...children) => create(tag, props, children, null);

/** 创建 SVG 元素（命名空间不同，属性同样走 setAttribute） */
export const svgEl = (tag, props, ...children) => create(tag, props, children, SVG_NS);

/** 文档片段，用来把多个顶层节点合成一个返回值 */
export function frag(...children) {
  const node = document.createDocumentFragment();
  children.forEach((child) => appendChild(node, child));
  return node;
}

/** 用新节点替换容器内容 */
export function mount(container, node) {
  container.replaceChildren();
  if (node) container.appendChild(node);
  return container;
}

/** 清空容器 */
export function clear(node) {
  node.replaceChildren();
  return node;
}

/** 绑定事件并返回解绑函数，便于视图卸载时收尾 */
export function on(node, type, handler, options) {
  node.addEventListener(type, handler, options);
  return () => node.removeEventListener(type, handler, options);
}

/** 便捷：给节点设置文本（保留子节点结构时用） */
export function setText(node, value) {
  if (node && node.textContent !== String(value)) node.textContent = String(value);
}

/** 便捷：按选择器找节点，找不到返回 null */
export const q = (root, selector) => root.querySelector(selector);
export const qa = (root, selector) => [...root.querySelectorAll(selector)];
