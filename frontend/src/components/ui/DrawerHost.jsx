import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { closeDrawer, subscribeDrawer, unmountDrawer } from '../../lib/drawer.js';

const CloseIcon = () => (
  <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
    <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
  </svg>
);

/** 右侧详情抽屉的宿主：React 世界里的 portal + 动画收尾 */
export function DrawerHost() {
  const [state, setState] = useState({ drawer: null, closing: false });

  useEffect(() => subscribeDrawer(setState), []);

  useEffect(() => {
    const has = Boolean(state.drawer);
    document.body.classList.toggle('has-drawer', has);
    return () => document.body.classList.remove('has-drawer');
  }, [state.drawer]);

  useEffect(() => {
    if (!state.closing) return undefined;
    const timer = window.setTimeout(() => unmountDrawer(), 160);
    return () => window.clearTimeout(timer);
  }, [state.closing]);

  useEffect(() => {
    if (!state.drawer) return undefined;
    const onKeydown = (event) => {
      if (event.key === 'Escape') closeDrawer();
    };
    document.addEventListener('keydown', onKeydown);
    return () => document.removeEventListener('keydown', onKeydown);
  }, [state.drawer]);

  if (!state.drawer) return null;

  const { drawer, closing } = state;
  const footer = typeof drawer.footer === 'function' ? drawer.footer(closeDrawer) : drawer.footer;

  return createPortal(
    <div
      className={['drawer-layer', closing ? 'is-closing' : null].filter(Boolean).join(' ')}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) closeDrawer();
      }}
    >
      <aside
        className="drawer"
        role="dialog"
        aria-modal="true"
        aria-label={drawer.title}
        style={{ '--drawer-w': `${Number(drawer.width) || 520}px` }}
      >
        <header className="drawer-hd">
          <div className="drawer-heading">
            <h3>{drawer.title}</h3>
            {drawer.subtitle ? <p>{drawer.subtitle}</p> : null}
          </div>
          <button type="button" className="icon-btn" aria-label="关闭" onClick={closeDrawer}>
            <CloseIcon />
          </button>
        </header>
        <div className={['drawer-bd', drawer.plain ? 'is-plain' : null].filter(Boolean).join(' ')}>{drawer.body}</div>
        {footer ? <footer className="drawer-ft">{footer}</footer> : null}
      </aside>
    </div>,
    document.body,
  );
}
