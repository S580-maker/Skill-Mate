// What every admin panel needs: the client, the signed-in administrator, the
// shared data with its reloads, and the toast.
import { createContext, useContext, useEffect, useRef, type ReactNode } from "react";
import type { AdminClient, AdminProfile, ModerationAction, Overview, Ticket } from "./data";

export type LoadingUi = {
  mountAdmin?(root: Element | null): void;
  showError?(target: Element, options: { message: string; onRetry(): unknown }): void;
};
export type AdminWindow = Pick<Window, "location"> & {
  skillflexSupabase?: AdminClient | null;
  skillflexSupabaseError?: string;
  skillflexLoading?: LoadingUi;
  syncSkillflexServerSession(session: { access_token: string }): Promise<unknown>;
  clearSkillflexServerSession(): Promise<unknown>;
  clearExpiredSkillflexSession(): Promise<unknown>;
  skillflexSignOut(): Promise<unknown>;
};
export type Tickets = { rows: Ticket[]; count: number | null; status: string; failed: boolean };
export type History = { rows: ModerationAction[]; status: string };
export type ModerationTarget = { reportId?: string; userId: string; userName: string; restore?: boolean };

export type AdminValue = {
  env: AdminWindow; client: AdminClient; admin: AdminProfile;
  overview: Overview; tickets: Tickets; history: History;
  // Reloads the overview, history and tickets; rejects when the overview fails.
  reload(): Promise<void>;
  loadTickets(): Promise<void>;
  toast(message: string): void;
};
export const AdminContext = createContext<AdminValue | null>(null);
export function useAdmin(): AdminValue {
  const value = useContext(AdminContext);
  if (!value) throw new Error("useAdmin must be used inside the admin dashboard.");
  return value;
}

// A native dialog controlled by React. Escape and every close button call onClose.
export function AdminDialog({ id, className, labelledBy, open, onClose, children }: { id: string; className: string; labelledBy: string; open: boolean; onClose(): void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (open && !dialog.current?.open) dialog.current?.showModal();
    if (!open && dialog.current?.open) dialog.current.close();
  }, [open]);
  return <dialog ref={dialog} className={className} id={id} aria-labelledby={labelledBy} onClose={onClose}>{open && children}</dialog>;
}
