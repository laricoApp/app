import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { CheckCircle2, Info, AlertTriangle, XCircle, ShieldAlert } from 'lucide-react';
import SwipeToast from '@/components/react-bits/SwipeToast';
import styles from './ToastProvider.module.css';

export type ToastVariant = 'success' | 'info' | 'warning' | 'error' | 'confirm';

export interface ToastOptions {
  variant?: ToastVariant;
  title: string;
  description?: string;
  actionLabel?: string;
  onAction?: () => void;
  duration?: number;
}

interface ToastItem extends ToastOptions {
  id: string;
  variant: ToastVariant;
  open: boolean;
}

interface ToastContextValue {
  showToast: (options: ToastOptions) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

const VARIANT_CONFIG: Record<
  ToastVariant,
  { fuseColor: string; iconColor: string; Icon: typeof Info }
> = {
  success: { fuseColor: '#16A37A', iconColor: '#16A37A', Icon: CheckCircle2 },
  info: { fuseColor: '#16B8D4', iconColor: '#16B8D4', Icon: Info },
  warning: { fuseColor: '#E5A12A', iconColor: '#E5A12A', Icon: AlertTriangle },
  error: { fuseColor: '#E05262', iconColor: '#E05262', Icon: XCircle },
  confirm: { fuseColor: '#5B50D6', iconColor: '#8178F2', Icon: ShieldAlert }
};

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const showToast = useCallback((options: ToastOptions) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const variant = options.variant ?? 'info';
    setToasts((prev) => [...prev.slice(-3), { ...options, id, variant, open: true }]);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  return (
    <ToastContext.Provider value={{ showToast }}>
      {children}
      <div className={styles.viewport} aria-live="polite" aria-relevant="additions removals">
        {toasts.map((toast) => {
          const { fuseColor, iconColor, Icon } = VARIANT_CONFIG[toast.variant];
          return (
            <div key={toast.id} className={styles.slot}>
              <SwipeToast
                open={toast.open}
                title={toast.title}
                description={toast.description}
                icon={
                  <span className={styles.iconWrap} style={{ color: iconColor }}>
                    <Icon size={18} />
                  </span>
                }
                actionLabel={toast.actionLabel}
                onAction={toast.onAction}
                onClose={() => dismissToast(toast.id)}
                background="var(--color-surface)"
                color="var(--color-text)"
                fuseColor={fuseColor}
                duration={toast.duration ?? (toast.variant === 'confirm' ? 6000 : 3500)}
                fuse="bottom"
                closeButton
                className={styles.toastCard}
              />
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error('useToast must be used within a ToastProvider');
  }
  return ctx;
}
