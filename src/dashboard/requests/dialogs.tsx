// Post a request, Offer to help and Report this request. Markup from
// index.html; a failed save keeps the dialog and its text.
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Modal } from "../account/Modal";
import { localDateInputValue } from "../bookings/data";
import { useDashboard } from "../Dashboard";
import { serviceCategories } from "../marketplace/catalog";
import { callRequest, type RequestsClient } from "./data";
import { useRequests } from "./state";

const DAY_MS = 86400000;
type Values = (id: string) => string;

function RequestForm({ id, open, onClose, onSaved, submitLabel, submitClass = "button-primary", save, children }: {
  id: string; open: boolean; onClose(): void; onSaved(): Promise<void>; submitLabel: string; submitClass?: string;
  save(client: RequestsClient, value: Values): Promise<unknown>; children: ReactNode;
}) {
  const { client } = useRequests();
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ message: string; error?: boolean } | null>(null);
  useEffect(() => { if (open) setFeedback(null); }, [open]);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    if (!client || saving) return;
    const elements = event.currentTarget.elements;
    setSaving(true);
    setFeedback({ message: "Saving…" });
    try { await save(client, name => (elements.namedItem(name) as HTMLInputElement).value.trim()); }
    catch (error) {
      setFeedback({ message: (error as Error).message || "Could not save. Your details are still here; please try again.", error: true });
      setSaving(false);
      return;
    }
    setSaving(false);
    await onSaved();
  };
  return (
    <Modal id={`${id}-modal`} open={open} onClose={onClose} onSubmit={event => void submit(event)}>
      {children}
      <p id={`${id}-feedback`} className="growth-feedback" role="status" aria-live="polite" data-state={feedback?.error ? "error" : "info"}>{feedback?.message}</p>
      <button className={`button ${submitClass}`} type="submit" disabled={saving}>{submitLabel}</button>
    </Modal>
  );
}

export function PostDialog({ open, onClose, onSaved }: { open: boolean; onClose(): void; onSaved(): Promise<void> }) {
  const { profile } = useDashboard();
  const inDays = (days: number) => localDateInputValue(new Date(Date.now() + days * DAY_MS));
  return (
    <RequestForm id="request-post" open={open} onClose={onClose} onSaved={onSaved} submitLabel="Publish request" save={async (client, value) => {
      if (!profile.university) throw new Error("Add your campus to your profile first.");
      const title = value("request-title"), description = value("request-description"), budget = value("request-budget");
      if (title.length < 5 || description.length < 20) throw new Error("Add a title of at least 5 characters and details of at least 20 characters.");
      await callRequest(client, "post_campus_request", {
        p_title: title, p_category: value("request-category"), p_description: description, p_budget: budget ? Number(budget) : null,
        p_delivery: value("request-delivery"), p_deadline: value("request-deadline"),
      });
    }}>
      <p className="eyebrow">Ask your campus</p><h2>What do you need?</h2>
      <label>Request title<input id="request-title" required minLength={5} maxLength={100} placeholder="A poster for our club event" /></label>
      <label>Category<select id="request-category" required>{serviceCategories.map(category => <option key={category}>{category}</option>)}</select></label>
      <label>Describe the task<textarea id="request-description" required minLength={20} maxLength={2000} rows={4} placeholder="Include the work you need and what a good result looks like. Keep personal contact and payment details out of your post."></textarea></label>
      <div className="form-row"><label>Budget (GH₵)<input id="request-budget" type="number" min="1" max="999999" step="0.01" placeholder="Optional" /></label><label>Needed by<input id="request-deadline" type="date" required min={inDays(0)} max={inDays(30)} defaultValue={inDays(7)} /></label></div>
      <label>Delivery<select id="request-delivery"><option value="in_person">In person</option><option value="online">Online</option><option value="both">Either</option></select></label>
      <small className="growth-feedback">Requests are shared on your campus and expire on your chosen date (up to 30 days). Agree on the scope and price before booking.</small>
    </RequestForm>
  );
}

type RequestDialogProps = { requestId: string; onClose(): void; onSaved(): Promise<void> };

export function ReplyDialog({ requestId, onClose, onSaved }: RequestDialogProps) {
  return (
    <RequestForm id="request-reply" open={Boolean(requestId)} onClose={onClose} onSaved={onSaved} submitLabel="Send response" save={async (client, value) => {
      const message = value("request-reply-message"), price = value("request-reply-price");
      if (message.length < 10) throw new Error("Explain how you can help in at least 10 characters.");
      await callRequest(client, "respond_campus_request", { p_request_id: requestId, p_message: message, p_price: price ? Number(price) : null });
    }}>
      <h2>Offer to help</h2>
      <label>Your offer<textarea id="request-reply-message" required minLength={10} maxLength={1000} rows={4} placeholder="Explain how you can help, what is included and when you are available."></textarea></label>
      <label>Suggested price (GH₵)<input id="request-reply-price" type="number" min="1" max="999999" step="0.01" placeholder="Optional" /></label>
    </RequestForm>
  );
}

export function ReportRequestDialog({ requestId, onClose, onSaved }: RequestDialogProps) {
  return (
    <RequestForm id="request-report" open={Boolean(requestId)} onClose={onClose} onSaved={onSaved} submitLabel="Send report" submitClass="button-danger"
      save={(client, value) => callRequest(client, "report_campus_request", { p_request_id: requestId, p_details: value("request-report-message") })}>
      <h2>Report this request</h2>
      <label>What happened?<textarea id="request-report-message" required minLength={10} maxLength={1000} rows={4} placeholder="Explain why this request needs review."></textarea></label>
    </RequestForm>
  );
}
