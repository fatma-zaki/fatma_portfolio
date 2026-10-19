"use client";

/**
 * In-house replacements for `confirm()` and status messages in the dashboard:
 *
 *   const { confirm, notify } = useDialogs();
 *   if (await confirm({ title: "Delete?", tone: "danger" })) …
 *   notify({ kind: "error", text: "Couldn't save" });
 */

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { AlertTriangle, CheckCircle2, Info, Trash2, X, XCircle } from "lucide-react";
import { cn } from "@/lib/utils";

export interface ConfirmOptions {
  title: string;
  message?: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  /** danger: destructive action, red button. warning: proceed with care. */
  tone?: "danger" | "warning" | "default";
}

export interface Toast {
  kind: "success" | "error" | "warning" | "info";
  text: string;
  /** Optional link shown after the text, e.g. the commit a save created. */
  href?: string;
  hrefLabel?: string;
}

const DialogContext = createContext<{
  confirm: (options: ConfirmOptions) => Promise<boolean>;
  notify: (toast: Toast) => void;
} | null>(null);

export function useDialogs() {
  const ctx = useContext(DialogContext);
  if (!ctx) throw new Error("useDialogs must be used inside <DialogProvider>");
  return ctx;
}

export function DialogProvider({ children }: { children: React.ReactNode }) {
  const [request, setRequest] = useState<(ConfirmOptions & { resolve: (ok: boolean) => void }) | null>(null);
  const [toasts, setToasts] = useState<(Toast & { id: number })[]>([]);
  const nextId = useRef(0);

  const confirm = useCallback(
    (options: ConfirmOptions) => new Promise<boolean>((resolve) => setRequest({ ...options, resolve })),
    [],
  );

  const dismiss = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);

  const notify = useCallback(
    (toast: Toast) => {
      const id = nextId.current++;
      setToasts((t) => [...t.slice(-3), { ...toast, id }]);
      // Errors stay until closed; links get time to be clicked.
      if (toast.kind !== "error") setTimeout(() => dismiss(id), toast.href ? 9000 : 3500);
    },
    [dismiss],
  );

  // Stable, so the dialog's focus/keyboard effect runs once per opening.
  const close = useCallback(
    (ok: boolean) =>
      setRequest((r) => {
        r?.resolve(ok);
        return null;
      }),
    [],
  );

  return (
    <DialogContext.Provider value={{ confirm, notify }}>
      {children}
      <AnimatePresence>{request && <ConfirmDialog key="confirm" {...request} onClose={close} />}</AnimatePresence>
      <Toasts toasts={toasts} onDismiss={dismiss} />
    </DialogContext.Provider>
  );
}

/* -------------------------------------------------------------------------- */

const TONES = {
  danger: { icon: Trash2, badge: "bg-danger/15 text-danger", button: "bg-danger text-white hover:bg-danger/90" },
  warning: { icon: AlertTriangle, badge: "bg-gold/15 text-gold-ink", button: "bg-gold text-abyss hover:bg-gold/90" },
  default: { icon: Info, badge: "bg-gold/15 text-gold-ink", button: "bg-gold text-abyss hover:bg-gold/90" },
};

function ConfirmDialog(props: ConfirmOptions & { onClose: (ok: boolean) => void }) {
  const { title, message, confirmLabel = "Confirm", cancelLabel = "Cancel", tone = "default", onClose } = props;
  const style = TONES[tone];
  const Icon = style.icon;
  const cancelRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    // Destructive actions start on Cancel, so a stray Enter can't delete anything.
    (tone === "danger" ? cancelRef : confirmRef).current?.focus();

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose(false);
      // Keep Tab inside the dialog.
      if (e.key === "Tab") {
        const first = cancelRef.current;
        const last = confirmRef.current;
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last?.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first?.focus();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      previous?.focus();
    };
  }, [tone, onClose]);

  return (
    <motion.div
      className="fixed inset-0 z-[100] grid place-items-center p-4"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.15 }}
    >
      <div className="absolute inset-0 bg-abyss/70 backdrop-blur-sm" onClick={() => onClose(false)} />
      <motion.div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        aria-describedby={message ? "confirm-message" : undefined}
        className="relative w-full max-w-md rounded-card border border-line bg-surface p-5 shadow-card sm:p-6"
        initial={{ opacity: 0, scale: 0.96, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 8 }}
        transition={{ duration: 0.18, ease: [0.25, 0.46, 0.45, 0.94] }}
      >
        <div className="flex gap-4">
          <span className={cn("grid h-10 w-10 shrink-0 place-items-center rounded-full", style.badge)}>
            <Icon size={18} />
          </span>
          <div className="min-w-0 flex-1 space-y-2 pt-1">
            <h2 id="confirm-title" className="font-display text-lg text-primary">
              {title}
            </h2>
            {message && (
              <div id="confirm-message" className="text-sm leading-relaxed text-secondary">
                {message}
              </div>
            )}
          </div>
        </div>
        <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            ref={cancelRef}
            onClick={() => onClose(false)}
            className="rounded-brand border border-line px-4 py-2 text-sm text-secondary transition hover:text-primary
                       focus-visible:shadow-focus-gold focus-visible:outline-none"
          >
            {cancelLabel}
          </button>
          <button
            ref={confirmRef}
            onClick={() => onClose(true)}
            className={cn(
              "rounded-brand px-4 py-2 text-sm font-semibold transition focus-visible:shadow-focus-gold focus-visible:outline-none",
              style.button,
            )}
          >
            {confirmLabel}
          </button>
        </div>
      </motion.div>
    </motion.div>
  );
}

/* -------------------------------------------------------------------------- */

const TOAST_STYLE = {
  success: { icon: CheckCircle2, color: "text-success", bar: "bg-success" },
  error: { icon: XCircle, color: "text-danger", bar: "bg-danger" },
  warning: { icon: AlertTriangle, color: "text-gold-ink", bar: "bg-gold" },
  info: { icon: Info, color: "text-secondary", bar: "bg-line-strong" },
};

function Toasts({ toasts, onDismiss }: { toasts: (Toast & { id: number })[]; onDismiss: (id: number) => void }) {
  return (
    <div className="pointer-events-none fixed inset-x-4 bottom-4 z-[110] flex flex-col items-end gap-2 sm:left-auto sm:w-96">
      <AnimatePresence initial={false}>
        {toasts.map((t) => {
          const style = TOAST_STYLE[t.kind];
          const Icon = style.icon;
          return (
            <motion.div
              key={t.id}
              layout
              role={t.kind === "error" ? "alert" : "status"}
              className="pointer-events-auto relative flex w-full items-start gap-3 overflow-hidden rounded-card border
                         border-line bg-surface py-3 pl-4 pr-2 shadow-card"
              initial={{ opacity: 0, y: 16, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, x: 40 }}
              transition={{ duration: 0.2 }}
            >
              <span className={cn("absolute inset-y-0 left-0 w-1", style.bar)} />
              <Icon size={18} className={cn("mt-0.5 shrink-0", style.color)} />
              <p className="min-w-0 flex-1 text-sm leading-relaxed text-primary">
                {t.text}
                {t.href && (
                  <>
                    {" "}
                    <a
                      href={t.href}
                      target="_blank"
                      rel="noreferrer"
                      className="whitespace-nowrap text-gold-ink underline underline-offset-2"
                    >
                      {t.hrefLabel ?? "Open"}
                    </a>
                  </>
                )}
              </p>
              <button
                onClick={() => onDismiss(t.id)}
                aria-label="Dismiss"
                className="grid h-6 w-6 shrink-0 place-items-center rounded text-muted hover:bg-elevated hover:text-primary"
              >
                <X size={14} />
              </button>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}
