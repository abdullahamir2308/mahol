"use client";

import {
  createContext,
  lazy,
  Suspense,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { ToastItem } from "./toast-viewport";

// The viewport (and its next-intl usage) is a separate chunk, fetched on the first toast.
const ToastViewport = lazy(() => import("./toast-viewport"));

export type ToastInput = Omit<ToastItem, "id">;

export interface ToastApi {
  /** Shows a toast and returns its id. At most 3 are visible; the oldest is dropped. */
  toast: (input: ToastInput) => number;
  dismiss: (id: number) => void;
}

const ToastContext = createContext<ToastApi | null>(null);

const MAX_VISIBLE = 3;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const nextId = useRef(0);

  const dismiss = useCallback(
    (id: number) => setToasts((all) => all.filter((t) => t.id !== id)),
    [],
  );
  const toast = useCallback((input: ToastInput) => {
    const id = ++nextId.current;
    setToasts((all) => [...all, { ...input, id }].slice(-MAX_VISIBLE));
    return id;
  }, []);

  const api = useMemo<ToastApi>(() => ({ toast, dismiss }), [toast, dismiss]);

  return (
    <ToastContext value={api}>
      {children}
      {toasts.length > 0 ? (
        <Suspense fallback={null}>
          <ToastViewport toasts={toasts} onDismiss={dismiss} />
        </Suspense>
      ) : null}
    </ToastContext>
  );
}

/** `const { toast } = useToast(); toast({ title: "Request sent", tone: "success" })`. Needs <UiProvider>. */
export function useToast(): ToastApi {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast must be used inside <UiProvider> (or <ToastProvider>).");
  return ctx;
}
