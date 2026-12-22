// Review a student ID, act on a report, and the administrator's notifications.
// Ported from the dialog handlers in admin-auth.js.
import { useEffect, useRef, useState, type FormEvent } from "react";
import { AdminDialog, useAdmin, type ModerationTarget } from "./context";
import { errorMessage, type Verification } from "./data";

const ID_BUCKET = "student-verification-ids";

export function VerificationDialog({ request, onClose }: { request: Verification | null; onClose(): void }) {
  return (
    <AdminDialog id="verification-review-dialog" className="admin-dialog verification-dialog" labelledBy="verification-review-title" open={Boolean(request)} onClose={onClose}>
      {request && <VerificationReview key={request.id} request={request} onClose={onClose} />}
    </AdminDialog>
  );
}

function VerificationReview({ request, onClose }: { request: Verification; onClose(): void }) {
  const { client, reload, toast } = useAdmin();
  const [url, setUrl] = useState("");
  const [shown, setShown] = useState(false);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState(request.photoPath ? "Loading the private ID photo…" : "This request has no ID photo. It cannot be approved.");
  const failed = (error: unknown) => {
    console.error("Could not load the private student ID photo.", error);
    setStatus("The ID photo could not be loaded. Close this review and try again.");
    toast(errorMessage(error, "Could not load the ID photo."));
  };
  useEffect(() => {
    if (!request.photoPath) return;
    let current = true;
    (async () => {
      try {
        const { data, error } = await client.storage.from(ID_BUCKET).createSignedUrl(request.photoPath, 300);
        if (error) throw error;
        if (current) setUrl(data!.signedUrl);
      } catch (error) { if (current) failed(error); }
    })();
    return () => { current = false; };
  }, [client, request.photoPath]); // eslint-disable-line react-hooks/exhaustive-deps

  const decide = async (approve: boolean) => {
    if (saving) return;
    setSaving(true);
    try {
      const { error } = await client.rpc("review_verification_request", { p_request_id: request.id, p_approve: approve });
      if (error) throw error;
    } catch (error) {
      console.error("Could not review the verification request.", error);
      toast(errorMessage(error, "Could not update the verification request."));
      setSaving(false);
      return;
    }
    let cleanupFailed = false;
    if (request.photoPath) {
      try {
        const { error } = await client.storage.from(ID_BUCKET).remove([request.photoPath]);
        if (error) throw error;
      } catch (error) {
        console.error("The verification request was reviewed, but its ID photo could not be deleted.", error);
        cleanupFailed = true;
      }
    }
    onClose();
    const outcome = cleanupFailed ? "Request reviewed, but the ID photo could not be deleted. Remove it from the private verification bucket."
      : !request.photoPath ? "Request rejected." : approve ? "Student verified. The ID photo was deleted." : "Request rejected. The ID photo was deleted.";
    try { await reload(); toast(outcome); }
    catch (error) {
      console.error("Could not refresh the administrator dashboard.", error);
      // A photo left behind matters more than a stale screen.
      toast(cleanupFailed ? outcome : "The request was saved, but the dashboard could not refresh.");
    }
  };

  return (
    <form method="dialog">
      <button className="modal-close" type="button" aria-label="Close" onClick={onClose}>×</button>
      <p className="eyebrow">Private student ID</p>
      <h2 id="verification-review-title">Review campus verification</h2>
      <p className="verification-review-student" id="verification-review-student">{request.student}</p>
      <p className="verification-review-status" id="verification-review-status" role="status" aria-live="polite">{status}</p>
      {url && <img className="verification-review-image" id="verification-review-image" alt="Student ID submitted for campus verification" src={url} hidden={!shown}
        onLoad={() => { setShown(true); setStatus("Review the student ID, then approve or reject the request."); }}
        onError={() => { setShown(false); failed(new Error("Could not load the ID photo.")); }} />}
      <div className="verification-review-actions">
        <button className="review-button" id="verification-reject" type="button" disabled={saving} onClick={() => void decide(false)}>Reject</button>
        <button className="review-button" id="verification-approve" type="button" disabled={saving || !shown} onClick={() => void decide(true)}>Approve</button>
      </div>
    </form>
  );
}

export function ModerationDialog({ target, onClose }: { target: ModerationTarget | null; onClose(): void }) {
  return (
    <AdminDialog id="moderation-dialog" className="admin-dialog moderation-dialog" labelledBy="moderation-title" open={Boolean(target)} onClose={onClose}>
      {target && <ModerationForm target={target} onClose={onClose} />}
    </AdminDialog>
  );
}

function ModerationForm({ target, onClose }: { target: ModerationTarget; onClose(): void }) {
  const { reload, toast } = useAdmin();
  const [status, setStatus] = useState("");
  const [saving, setSaving] = useState(false);
  const restore = Boolean(target.restore);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving) return;
    const field = (id: string) => (event.currentTarget.elements.namedItem(id) as HTMLInputElement).value.trim();
    const action = restore ? "restore" : field("moderation-action");
    const body = JSON.stringify({ reportId: target.reportId || null, action, reportedUserId: target.userId, reason: field("moderation-reason"), message: field("moderation-message") });
    if (action === "ban" && !window.confirm("Ban this account? The person will be notified, and only an administrator can restore access.")) return;
    setSaving(true);
    setStatus("Recording the official Skillmate Trust & Safety action…");
    try {
      const response = await fetch("/api/admin-moderation", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body });
      const result = await response.json() as { error?: string; actionApplied?: boolean };
      if (!response.ok && !result.actionApplied) {
        setStatus(result.error || "Could not apply this action. Review the report and try again.");
        setSaving(false);
        return;
      }
      toast(!response.ok ? result.error || "The in-app restriction is active, but the sign-in restriction needs administrator attention."
        : restore ? "Account restored and the person has been notified." : "Action recorded and the person has been notified by Skillmate.");
    } catch (error) {
      console.error("Could not submit the moderation action.", error);
      setStatus("Could not reach Skillmate. The action was not confirmed; check the report before retrying.");
      setSaving(false);
      return;
    }
    onClose();
    await reload().catch(error => {
      console.error("Could not refresh the administrator dashboard.", error);
      toast("The action was recorded, but the dashboard could not refresh.");
    });
  };

  return (
    <form id="moderation-form" onSubmit={event => void submit(event)}>
      <button className="modal-close" type="button" aria-label="Close" onClick={onClose}>×</button>
      <p className="eyebrow">TRUST &amp; SAFETY</p>
      <h2 id="moderation-title">{restore ? "Restore account" : "Review community report"}</h2>
      <p className="moderation-subtitle" id="moderation-subtitle">{restore ? `Restore Skillmate access for ${target.userName}?` : `Report against ${target.userName}. Review the details before taking action.`}</p>
      {!restore && <><label htmlFor="moderation-action">Action</label>
        <select id="moderation-action" required><option value="warning">Send official warning</option><option value="suspension">Suspend account for 7 days</option><option value="ban">Ban account</option></select></>}
      <label htmlFor="moderation-reason">Reason for the action</label>
      <textarea id="moderation-reason" required minLength={5} maxLength={1000} rows={3} defaultValue={restore ? "Account access restored after administrator review." : ""}></textarea>
      <label htmlFor="moderation-message">Message to the person</label>
      <textarea id="moderation-message" required minLength={5} maxLength={500} rows={4} defaultValue={restore
        ? "Your Skillmate account access has been restored. Thank you for your patience."
        : "Please review Skillmate's community guidelines. If you believe this action was a mistake, contact support."}></textarea>
      <p className="moderation-notice">This is an official Skillmate Trust &amp; Safety message. The action and reason will be recorded for administrators.</p>
      <p id="moderation-status" role="status" aria-live="polite">{status}</p>
      <div className="verification-review-actions">
        <button className="review-button" type="button" onClick={onClose}>Cancel</button>
        <button className="button button-primary" type="submit" id="moderation-submit" disabled={saving}>Send notice and apply action</button>
      </div>
    </form>
  );
}

type Notice = { id: string; title: string; body: string | null; read_at: string | null; created_at: string };
export function NotificationsDialog({ open, onClose, onUnread }: { open: boolean; onClose(): void; onUnread(update: (count: number) => number): void }) {
  const { client, admin, toast } = useAdmin();
  const [items, setItems] = useState<Notice[]>([]);
  const [status, setStatus] = useState("");
  const [saving, setSaving] = useState("");
  const request = useRef(0);
  useEffect(() => {
    if (!open) return;
    const id = ++request.current;
    setItems([]);
    setStatus("Loading notifications…");
    (async () => {
      const { data, error } = await client.from("notifications").select("id, title, body, read_at, created_at")
        .eq("user_id", admin.id).order("created_at", { ascending: false }).limit(10);
      if (id !== request.current) return;
      if (error) {
        console.error("Could not load administrator notifications.", error);
        setStatus("Could not load notifications. Please try again.");
        return;
      }
      setItems(data || []);
      setStatus(data?.length ? "Your 10 most recent notifications." : "No notifications yet.");
    })();
  }, [open, client, admin.id]);

  const read = async (item: Notice) => {
    setSaving(item.id);
    const at = new Date().toISOString();
    const { data, error } = await client.from("notifications").update({ read_at: at }).eq("id", item.id).eq("user_id", admin.id).select("id");
    setSaving("");
    if (error || !data?.length) {
      console.error("Could not mark the administrator notification as read.", error || new Error("No notification row was updated."));
      toast("Could not mark notification as read. Refresh and try again.");
      return;
    }
    setItems(list => list.map(other => other.id === item.id ? { ...other, read_at: at } : other));
    onUnread(count => Math.max(0, count - 1));
  };

  return (
    <AdminDialog id="admin-notifications-dialog" className="moderation-dialog admin-notifications-dialog" labelledBy="admin-notifications-title" open={open} onClose={onClose}>
      <button className="modal-close" type="button" aria-label="Close notifications" onClick={onClose}>×</button>
      <p className="eyebrow">ADMINISTRATION</p>
      <h2 id="admin-notifications-title">Notifications</h2>
      <p id="admin-notifications-status" role="status" aria-live="polite">{status}</p>
      <ul className="admin-notifications-list" id="admin-notifications-list">{items.map(item => (
        <li className="admin-notification-item" key={item.id}><strong>{item.title}</strong><p>{item.body}</p><time dateTime={item.created_at}>{new Date(item.created_at).toLocaleString()}</time>
          {!item.read_at && <button className="button button-outline button-small" type="button" disabled={saving === item.id} onClick={() => void read(item)}>Mark as read</button>}</li>))}</ul>
    </AdminDialog>
  );
}
