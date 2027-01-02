import * as Toast from '@radix-ui/react-toast';
import { createPortal } from 'react-dom';
import { CheckCircledIcon, CrossCircledIcon, InfoCircledIcon } from '@radix-ui/react-icons';
import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, type ReactNode } from 'react';
import './toast.css';
import { toChineseErrorMessage } from '../utils/userFacingError';

export type ToastType = 'success' | 'error' | 'info';

export interface ToastAction {
  label: string;
  onClick?: () => void | Promise<void>;
  close?: boolean;
  variant?: 'primary' | 'secondary';
}

export interface ToastOptions {
  title?: string;
  duration?: number;
  persistent?: boolean;
  actions?: ToastAction[];
}

interface ToastItem {
  id: number;
  title?: string;
  message: string;
  type: ToastType;
  duration: number;
  brief: boolean;
  persistent: boolean;
  actions?: ToastAction[];
}

interface ToastContextValue {
  showToast: (message: string, type?: ToastType, options?: ToastOptions) => number;
  dismissToast: (id: number) => void;
}

interface ToastState {
  items: ToastItem[];
  sessionId: number;
}

type ToastActionEvent =
  | { type: 'add'; item: ToastItem }
  | { type: 'dismiss'; id: number };

const ToastContext = createContext<ToastContextValue | null>(null);

let toastId = 0;

const toastTitleMap: Record<ToastType, string> = {
  success: '完成',
  error: '操作失败',
  info: '提示',
};

const defaultToastDuration = 8000;
const briefSuccessDuration = 3000;
const persistentToastDuration = 2147483647;

const initialToastState: ToastState = { items: [], sessionId: 0 };

// 启象的通知区可滚动，新增提示时仅滚动通知区，避免带动页面或弹窗。
function revealModernToast(node: HTMLLIElement | null) {
  const viewport = node?.parentElement;
  if (viewport?.closest('[data-ui-appearance="modern"]')) {
    viewport.scrollTop = viewport.scrollHeight;
  }
}

function toastReducer(state: ToastState, action: ToastActionEvent): ToastState {
  if (action.type === 'add') {
    return {
      items: [...state.items, action.item],
      sessionId: state.items.length === 0 ? state.sessionId + 1 : state.sessionId,
    };
  }

  const items = state.items.filter((item) => item.id !== action.id);
  return items.length === state.items.length ? state : { ...state, items };
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [{ items: toasts, sessionId }, dispatch] = useReducer(toastReducer, initialToastState);
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());

  const dismissToast = useCallback((id: number) => {
    dispatch({ type: 'dismiss', id });
  }, []);

  const showToast = useCallback((message: string, type: ToastType = 'info', options: ToastOptions = {}) => {
    const id = ++toastId;
    const brief = type === 'success' && !options.persistent && !options.title && !options.actions?.length
      && message.length <= 20 && !message.includes('\n');
    dispatch({
      type: 'add',
      item: {
        id,
        title: options.title,
        message: type === 'error' ? toChineseErrorMessage(message) : message,
        type,
        brief,
        duration: options.persistent ? persistentToastDuration : options.duration ?? (brief ? briefSuccessDuration : defaultToastDuration),
        persistent: options.persistent === true,
        actions: options.actions,
      },
    });
    return id;
  }, []);

  useEffect(() => {
    const activeIds = new Set(toasts.map((item) => item.id));
    for (const [id, timer] of timers.current) {
      if (activeIds.has(id)) continue;
      clearTimeout(timer);
      timers.current.delete(id);
    }
    for (const item of toasts) {
      if (item.persistent || timers.current.has(item.id)) continue;
      timers.current.set(item.id, setTimeout(() => dismissToast(item.id), item.duration));
    }
  }, [toasts, dismissToast]);

  useEffect(() => () => {
    for (const timer of timers.current.values()) clearTimeout(timer);
    timers.current.clear();
  }, []);

  const handleActionClick = useCallback((item: ToastItem, action: ToastAction) => {
    const shouldClose = action.close !== false;
    try {
      const result = action.onClick?.();
      if (result && typeof (result as Promise<void>).then === 'function') {
        void (result as Promise<void>)
          .catch((error) => console.warn('Toast 操作执行失败', error))
          .finally(() => {
            if (shouldClose) {
              dismissToast(item.id);
            }
          });
        return;
      }
    } catch (error) {
      console.warn('Toast 操作执行失败', error);
    }

    if (shouldClose) {
      dismissToast(item.id);
    }
  }, [dismissToast]);

  const value = useMemo(() => ({ showToast, dismissToast }), [showToast, dismissToast]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <Toast.Provider key={sessionId} swipeDirection="right">
        {toasts.map((item) => (
          <Toast.Root
            ref={revealModernToast}
            className={`app-toast is-${item.type}${item.actions?.length ? ' has-actions' : ''}${item.brief ? ' is-brief' : ''}`}
            duration={item.duration}
            type={item.type === 'error' ? 'foreground' : 'background'}
            key={item.id}
            onOpenChange={(open) => {
              if (!open) {
                dismissToast(item.id);
              }
            }}
          >
            <span className="app-toast-status-icon" aria-hidden="true">{item.type === 'success' ? <CheckCircledIcon /> : item.type === 'error' ? <CrossCircledIcon /> : <InfoCircledIcon />}</span>
            <Toast.Title className="app-toast-title">{item.title || toastTitleMap[item.type]}</Toast.Title>
            <Toast.Description className="app-toast-description">{item.message}</Toast.Description>
            {item.actions?.length ? (
              <div className="app-toast-actions">
                {item.actions.map((action) => (
                  <button
                    type="button"
                    className={`app-toast-action is-${action.variant || 'secondary'}`}
                    key={action.label}
                    onClick={() => handleActionClick(item, action)}
                  >
                    {action.label}
                  </button>
                ))}
              </div>
            ) : null}
            <Toast.Close className="app-toast-close" aria-label="关闭提示">×</Toast.Close>
          </Toast.Root>
        ))}
        {createPortal(<Toast.Viewport className="app-toast-viewport" />, document.getElementById('notification-root') || document.body)}
      </Toast.Provider>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const context = useContext(ToastContext);

  if (!context) {
    throw new Error('useToast 必须在 ToastProvider 内使用');
  }

  return context;
}
