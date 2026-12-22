// A native dialog controlled by React. Escape, the close button, a backdrop
// click and a section change (which closes every dialog) all call onClose.
import { useEffect, useRef, type FormEventHandler, type ReactNode } from "react";

export type Feedback = { message: string; state: "loading" | "success" | "error" } | null;

export function FeedbackLine({ id, value, className = "settings-feedback" }: { id: string; value: Feedback; className?: string }) {
  return <p className={className} id={id} role="status" aria-live="polite" data-state={value?.state} hidden={!value}>{value?.message}</p>;
}

export function Modal({ id, open, onClose, onSubmit, labelledBy, className, children }: { id: string; className?: string; labelledBy?: string; open: boolean; onClose(): void; onSubmit?: FormEventHandler<HTMLFormElement>; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) element.showModal();
    if (!open && element.open) element.close();
  }, [open]);
  const content = <><button className="modal-close" type="button" aria-label="Close" onClick={onClose}>×</button>{open && children}</>;
  return (
    <dialog ref={dialog} className={className ? `app-modal ${className}` : "app-modal"} id={id} aria-labelledby={labelledBy} onClose={event => { if (event.target === dialog.current) onClose(); }}
      onClick={event => { if (event.target === dialog.current) onClose(); }}>
      {onSubmit
        ? <form className="modal-frame" onSubmit={event => { event.preventDefault(); onSubmit(event); }}>{content}</form>
        : <div className="modal-frame">{content}</div>}
    </dialog>
  );
}
