import { useEffect, useState } from 'react';
import { subscribeToast } from '../../lib/toast.js';

const LINGER_MS = 2600;
const EXIT_MS = 200;

/** 轻提示宿主：把 toast() 的事件收集成一条条自消失的小条 */
export function ToastHost() {
  const [items, setItems] = useState([]);

  useEffect(() => {
    const timers = new Set();

    const unsubscribe = subscribeToast((item) => {
      setItems((list) => [...list, item]);

      const fade = window.setTimeout(() => {
        setItems((list) => list.map((entry) => (entry.id === item.id ? { ...entry, out: true } : entry)));
        timers.delete(fade);
      }, LINGER_MS);

      const remove = window.setTimeout(() => {
        setItems((list) => list.filter((entry) => entry.id !== item.id));
        timers.delete(remove);
      }, LINGER_MS + EXIT_MS);

      timers.add(fade);
      timers.add(remove);
    });

    return () => {
      unsubscribe();
      timers.forEach((timer) => window.clearTimeout(timer));
    };
  }, []);

  if (!items.length) return null;

  return (
    <div className="toast-layer" role="status" aria-live="polite">
      {items.map((item) => (
        <div
          className={['toast', `toast-${item.tone}`, item.out ? 'is-out' : null].filter(Boolean).join(' ')}
          key={item.id}
        >
          <span className="toast-mark" />
          {item.message}
        </div>
      ))}
    </div>
  );
}
