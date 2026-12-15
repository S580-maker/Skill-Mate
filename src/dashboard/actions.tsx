// Toasts and the shared "working on it" indicator for dashboard actions.
// Ported from showToast and runAction in user.js. The legacy runAction also
// disabled the focused button and wrote inline feedback by hand; React
// features keep their own busy and feedback state instead, from the promise
// that run() returns.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

export const ACTION_LOAD_ESTIMATE_MS = 15000;

type ToastKind = "info" | "error" | "success";
type Toast = { message: string; kind?: ToastKind; visible: boolean };
export type ActionError = Error & { userMessage?: string };
export type RunOptions = {
  loadingMessage?: string;
  friendlyFailureMessage?: string;
  formatFailureMessage?: (error: ActionError) => string | undefined;
  optimistic?: () => void;
  rollback?: () => void;
};
type Actions = {
  showToast(message: string, kind?: ToastKind): void;
  // Resolves true when the action succeeded, false when it failed (already reported).
  run(action: () => Promise<unknown>, failureMessage: string, options?: RunOptions): Promise<boolean>;
  busy: boolean;
};

const ActionsContext = createContext<Actions | null>(null);

export function useActions(): Actions {
  const actions = useContext(ActionsContext);
  if (!actions) throw new Error("useActions must be used inside <ActionsProvider>.");
  return actions;
}

type Indicator = { visible: boolean; long: boolean; label: string; progress: number; elapsed: number; remaining: number };
const idle: Indicator = { visible: false, long: false, label: "Working on it…", progress: 10, elapsed: 10, remaining: -1 };

export function ActionsProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<Toast>({ message: "", visible: false });
  const toastTimers = useRef<number[]>([]);
  const [indicator, setIndicator] = useState(idle);
  const pending = useRef(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => () => toastTimers.current.forEach(window.clearTimeout), []);

  const showToast = useCallback((message: string, kind: ToastKind = "info") => {
    toastTimers.current.forEach(window.clearTimeout);
    setToast({ message, kind, visible: true });
    toastTimers.current = [window.setTimeout(() => {
      setToast(current => ({ ...current, visible: false }));
      toastTimers.current = [window.setTimeout(() => setToast(current => ({ ...current, kind: undefined })), 250)];
    }, 4000)];
  }, []);

  const run = useCallback(async (action: () => Promise<unknown>, failureMessage: string, options: RunOptions = {}) => {
    const loadingMessage = options.loadingMessage || "Saving your changes…";
    const startedAt = performance.now();
    const progress = () => {
      const elapsed = performance.now() - startedAt;
      return {
        progress: Math.min(95, Math.round(10 + (elapsed / ACTION_LOAD_ESTIMATE_MS) * 85)),
        elapsed: Math.floor(elapsed / 1000),
        remaining: Math.max(0, Math.ceil((ACTION_LOAD_ESTIMATE_MS - elapsed) / 1000)),
      };
    };
    let progressInterval: number | undefined;
    const loadingTimer = window.setTimeout(() => setIndicator(current => ({ ...current, visible: true, label: loadingMessage })), 1000);
    const longTimer = window.setTimeout(() => {
      setIndicator(current => ({ ...current, visible: true, long: true, label: loadingMessage, ...progress() }));
      progressInterval = window.setInterval(() => setIndicator(current => ({ ...current, ...progress() })), 1000);
    }, 10000);
    pending.current += 1;
    setBusy(true);
    let optimisticApplied = false;
    try {
      if (options.optimistic) { optimisticApplied = true; options.optimistic(); }
      await action();
      return true;
    } catch (caught) {
      const error = caught as ActionError;
      if (optimisticApplied && options.rollback) {
        try { options.rollback(); } catch (rollbackError) {
          console.error("Could not roll back an optimistic Skill Flex update.", rollbackError);
          showToast("This change could not be saved or restored. Refresh the page to reload your account.", "error");
        }
      }
      console.error(failureMessage, error);
      showToast(options.formatFailureMessage?.(error) || error?.userMessage || options.friendlyFailureMessage || failureMessage, "error");
      return false;
    } finally {
      window.clearTimeout(loadingTimer);
      window.clearTimeout(longTimer);
      window.clearInterval(progressInterval);
      pending.current = Math.max(0, pending.current - 1);
      if (!pending.current) { setIndicator(idle); setBusy(false); }
    }
  }, [showToast]);

  const value = useMemo(() => ({ showToast, run, busy }), [showToast, run, busy]);
  return (
    <ActionsContext.Provider value={value}>
      {children}
      <div className={indicator.long ? "loading-indicator is-long-running" : "loading-indicator"} id="loading-indicator" role="status" aria-live="polite" hidden={!indicator.visible}>
        <span className="loading-spinner" aria-hidden="true"></span>
        <span id="loading-label">{indicator.label}</span>
        <span className="loading-long-status" id="loading-long-status" hidden={!indicator.long}>
          <progress id="loading-progress" max={100} value={indicator.progress} aria-label="Action progress"></progress>
          <span><span id="loading-elapsed">{indicator.elapsed} seconds elapsed</span><span id="loading-remaining">{remainingText(indicator.remaining)}</span></span>
        </span>
      </div>
      <div className={toast.visible ? "toast visible" : "toast"} id="toast" role="status" aria-live="polite" data-kind={toast.kind}>{toast.message}</div>
    </ActionsContext.Provider>
  );
}

export function remainingText(seconds: number): string {
  if (seconds < 0) return "Estimated time remaining: calculating…";
  return seconds
    ? `Estimated time remaining: about ${seconds} ${seconds === 1 ? "second" : "seconds"}`
    : "Estimated time remaining: taking longer than usual";
}
