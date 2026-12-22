import React from 'react';
import { CheckCircle2, Info, AlertTriangle, XCircle, X } from 'lucide-react';
import { useApp, type Toast } from '@/context/AppContext';

const ICONS: Record<Toast['kind'], React.ReactNode> = {
  info: <Info className="h-4 w-4 shrink-0 text-blue-400" />,
  success: <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />,
  warning: <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />,
  error: <XCircle className="h-4 w-4 shrink-0 text-red-400" />,
};

const BORDERS: Record<Toast['kind'], string> = {
  info: 'border-blue-500/40',
  success: 'border-emerald-500/40',
  warning: 'border-amber-500/40',
  error: 'border-red-500/40',
};

export const ToastContainer: React.FC = () => {
  const { toasts, dismissToast } = useApp();
  if (!toasts.length) return null;

  return (
    <div className="pointer-events-none fixed right-4 bottom-4 z-50 flex w-96 max-w-[calc(100vw-2rem)] flex-col gap-2">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`pointer-events-auto flex items-start gap-2.5 rounded-md border bg-surface px-3.5 py-3 shadow-xl ${BORDERS[t.kind]}`}
        >
          {ICONS[t.kind]}
          <p className="flex-1 text-xs leading-relaxed text-primary">{t.message}</p>
          <button
            type="button"
            onClick={() => dismissToast(t.id)}
            className="rounded p-0.5 text-muted hover:text-primary"
            aria-label="Dismiss notification"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
};
