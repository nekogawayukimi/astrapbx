import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { cx } from './ui';

type T = { id: number; text: string; tone: 'ok' | 'error' };
const Ctx = createContext<(text: string, tone?: 'ok' | 'error') => void>(() => {});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<T[]>([]);
  const push = useCallback((text: string, tone: 'ok' | 'error' = 'ok') => {
    const id = Date.now() + Math.random();
    setItems((x) => [...x, { id, text, tone }]);
    setTimeout(() => setItems((x) => x.filter((i) => i.id !== id)), tone === 'error' ? 8000 : 3500);
  }, []);
  return (
    <Ctx.Provider value={push}>
      {children}
      <div className="fixed bottom-4 right-4 z-50 flex w-96 flex-col gap-2" aria-live="polite">
        {items.map((t) => <div key={t.id} className={cx('rounded-lg px-4 py-3 text-[15px] shadow-lg', t.tone === 'ok' ? 'bg-slate-900 text-white' : 'bg-red-600 text-white')}>{t.text}</div>)}
      </div>
    </Ctx.Provider>
  );
}
export const useToast = () => useContext(Ctx);
