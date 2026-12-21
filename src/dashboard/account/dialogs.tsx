// Edit profile, campus verification, safety tips, report and blocked students.
// Markup from index.html; behaviour from the matching handlers in user.js.
import { useEffect, useState, type FormEvent } from "react";
import { useActions } from "../actions";
import { useDashboard } from "../Dashboard";
import type { Listing } from "../marketplace/data";
import { useMarketplace } from "../marketplace/state";
import { useMessages } from "../messages/state";
import { ID_PHOTO_TYPES, requestVerification, saveStudentDetails } from "./data";
import { FeedbackLine, Modal, type Feedback } from "./Modal";
import { useAccount, type ReportTarget } from "./state";

type DialogProps = { open: boolean; onClose(): void };
type Field = HTMLInputElement & HTMLSelectElement & HTMLTextAreaElement;
const field = (event: FormEvent<HTMLFormElement>, id: string) => event.currentTarget.elements.namedItem(id) as Field;

export function identityComplete(name: string, university: string, studentIdNumber: string): boolean {
  return name.trim().length >= 2 && university.trim().length >= 2 && studentIdNumber.trim().length >= 3;
}

export function ProfileDialog({ open, onClose }: DialogProps) {
  const { profile, updateProfile } = useDashboard();
  const { run, showToast } = useActions();
  const { refresh } = useMarketplace();
  const { client, details, setDetails } = useAccount();
  const [saving, setSaving] = useState(false);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    if (!client || !details || saving) return;
    const text = (id: string) => field(event, id).value.trim();
    const next = { name: text("profile-name"), university: text("profile-university"), bio: text("profile-bio"), location: text("profile-location"), studentIdNumber: text("profile-student-id") };
    const email = text("profile-email");
    if (next.name.length < 2 || next.university.length < 2 || (next.studentIdNumber && next.studentIdNumber.length < 3)) {
      showToast("Enter your name and campus. A student ID is optional, with at least 3 characters if provided.", "error");
      return;
    }
    setSaving(true);
    void run(async () => {
      const campusChanged = next.university !== profile.university;
      const result = await saveStudentDetails(client, profile, details, next, email);
      const saved = updateProfile({ name: next.name, university: next.university, bio: next.bio, ...(campusChanged ? { verified: false } : {}) });
      setDetails({ studentIdNumber: next.studentIdNumber || details.studentIdNumber, location: next.location, verificationOpen: details.verificationOpen && !campusChanged });
      onClose();
      const refreshed = await refresh(saved);
      if (result.photoCleanupFailed) {
        showToast(result.emailFailed ? "Profile saved. The email change and ID photo cleanup need attention; contact support."
          : "Profile saved, but the ID photo from your canceled verification could not be deleted. Contact support.", "error");
      } else if (result.emailFailed) showToast("Your profile was saved, but the email change could not be requested. Try changing the email again.", "error");
      else if (!refreshed) showToast("Your profile was saved. Reload to refresh the latest account details.", "error");
      else showToast(result.emailChanged ? "Profile updated. Confirm the email change using the link sent to your new address." : "Your student profile has been updated.", "success");
    }, "Could not update your profile.", { loadingMessage: "Updating your profile…" }).finally(() => setSaving(false));
  };

  const complete = Boolean(details) && identityComplete(profile.name, profile.university, details!.studentIdNumber);
  return (
    <Modal id="profile-modal" open={open} onClose={onClose} onSubmit={submit}>
      <p className="eyebrow">Your campus profile</p><h2>Edit your profile</h2><p className="modal-description">Help students understand who you are and what you’re good at.</p>
      <label>Your name<input id="profile-name" required minLength={2} maxLength={80} defaultValue={profile.name} /></label>
      <label id="profile-university-field">University or campus<input id="profile-university" required maxLength={120} placeholder="Enter your university or campus" defaultValue={profile.university} /></label>
      <label id="profile-student-id-field" hidden={complete}><span>Student ID number <span className="label-hint">(optional)</span></span><input id="profile-student-id" minLength={3} maxLength={80} placeholder="Enter your student ID number" defaultValue={details?.studentIdNumber} /><small>This is stored privately and does not automatically verify student status.</small></label>
      <label>Short bio<textarea id="profile-bio" rows={3} maxLength={500} defaultValue={profile.bio}></textarea></label>
      <label>University email<input id="profile-email" type="email" required defaultValue={profile.email} /></label>
      <label><span>Hostel or campus location <span className="label-hint">(optional)</span></span><input id="profile-location" maxLength={120} placeholder="e.g. Mensah Sarbah Hall" defaultValue={details?.location} /><small className="location-privacy-note">Only shared with the other person after a booking is confirmed. Use a hostel or campus name, not your room number.</small></label>
      <button className="button button-primary modal-submit" type="submit" disabled={saving} aria-busy={saving || undefined}>Save profile</button>
    </Modal>
  );
}

export function VerificationDialog({ open, onClose }: DialogProps) {
  const { profile } = useDashboard();
  const { run, showToast } = useActions();
  const { client, details, setDetails, reloadDetails } = useAccount();
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (open) setFeedback(null); }, [open]);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    if (!client || saving) return;
    const email = field(event, "verification-email").value.trim();
    const photo = field(event, "verification-photo").files?.[0];
    if (!email.includes("@")) { showToast("Enter a valid university email address."); return; }
    if (!photo || !ID_PHOTO_TYPES.has(photo.type)) { showToast("Choose a JPG, PNG, or WebP photo of your student ID.", "error"); return; }
    if (photo.size > 5 * 1024 * 1024) { showToast("Choose a student ID photo smaller than 5 MB.", "error"); return; }
    setSaving(true);
    setFeedback({ message: "Uploading your ID for review…", state: "loading" });
    const friendly = "Your ID photo could not be submitted. Check your connection and try again.";
    void run(async () => {
      await requestVerification(client, profile.id, email, photo);
      if (details) setDetails({ ...details, verificationOpen: true });
      onClose();
      showToast("Verification request submitted. Your badge will appear after an administrator reviews it.");
      if (!await reloadDetails()) showToast("Your request was submitted, but its status could not be refreshed. Reload to check it.", "error");
    }, "Could not submit your verification request.", {
      loadingMessage: "Uploading your ID for review…",
      formatFailureMessage: error => { const message = error?.userMessage || friendly; setFeedback({ message, state: "error" }); return message; },
    }).finally(() => setSaving(false));
  };

  return (
    <Modal id="verification-modal" open={open} onClose={onClose} onSubmit={submit}>
      <p className="eyebrow">Campus community</p><h2>Earn your campus badge</h2><p className="modal-description">Upload a clear photo of your current student ID. An administrator will review it privately, and the photo will be deleted after the review.</p>
      <label>University email<input id="verification-email" type="email" required placeholder="you@university.edu" defaultValue={profile.email} /></label>
      <label>Photo of your student ID<input id="verification-photo" type="file" accept="image/jpeg,image/png,image/webp" required /><small>JPG, PNG, or WebP · Max 5 MB. Your ID photo is stored privately, not in the database.</small></label>
      <FeedbackLine id="verification-feedback" className="modal-feedback" value={feedback} />
      <button className="button button-primary modal-submit" id="verification-submit" type="submit" disabled={saving} aria-busy={saving || undefined}>Submit for review</button>
      <small className="modal-footnote">A green campus badge appears on your profile only after approval.</small>
    </Modal>
  );
}

export function SafetyDialog({ open, onClose }: DialogProps) {
  const { openReport, openBlocked } = useAccount();
  return (
    <Modal id="safety-modal" open={open} onClose={onClose}>
      <p className="eyebrow">TRUST &amp; SAFETY</p><h2>Your campus, your community.</h2>
      <p className="modal-description">Only meet in appropriate public or campus-approved locations. Keep your messages on-platform, agree on prices before work starts, and use booking records if something goes wrong.</p>
      <div className="safety-actions"><button className="safety-action" type="button" onClick={() => openReport()}>Report a concern</button><button className="safety-action" type="button" onClick={openBlocked}>Manage blocked students</button></div>
      <small className="modal-footnote">Reports are visible to the Skill Flex safety team. Blocking also hides the student from your marketplace and messages.</small>
    </Modal>
  );
}

const REPORT_REASONS = ["Suspicious profile or fraud", "Harassment or inappropriate messages", "Booking or payment disagreement", "Unsafe or poor conduct", "Other safety concern"];

export function ReportDialog({ open, target, providers, onClose }: DialogProps & { target: ReportTarget; providers: Listing[] }) {
  const { profile } = useDashboard();
  const { run, showToast } = useActions();
  const { blocked, setBlocked, refresh } = useMarketplace();
  const { client } = useAccount();
  const [reported, setReported] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (open) setReported(target?.id ?? ""); }, [open, target]);

  const students = providers.filter(provider => provider.id !== profile.id).map(({ id, name }) => ({ id, name }));
  if (target && !students.some(student => student.id === target.id)) students.push(target);
  const name = students.find(student => student.id === reported)?.name;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    if (!client || saving) return;
    if (!reported) { showToast("Choose the student you’re reporting."); return; }
    const reason = field(event, "report-reason").value;
    const details = field(event, "report-details").value.trim();
    const block = field(event, "report-block").checked;
    setSaving(true);
    void run(async () => {
      const { error } = await client.from("reports").insert({ reporter_id: profile.id, reported_user_id: reported, reason, details });
      if (error) throw error;
      onClose();
      if (block && !blocked.includes(reported)) {
        const { error: blockError } = await client.from("user_blocks").insert({ blocker_id: profile.id, blocked_id: reported });
        // The report is saved; asking for it again would send a duplicate.
        if (blockError) {
          console.error("The report was saved, but the student could not be blocked.", blockError);
          showToast("Your report was submitted, but this student could not be blocked. Try blocking them again later.", "error");
          return;
        }
        setBlocked(ids => [...ids, reported]);
      }
      showToast(block ? "Report submitted and student blocked." : "Report submitted to the safety team.", "success");
      await refresh();
    }, "Could not submit your report.").finally(() => setSaving(false));
  };

  return (
    <Modal id="report-modal" open={open} onClose={onClose} onSubmit={submit}>
      <p className="eyebrow">Help keep Skill Flex safe</p><h2>Report a concern</h2>
      <p className="modal-description" id="report-description">{name ? `Share a concern about ${name}. Only the safety team can review your report.` : "Tell us who the report is about and what happened. The safety team will review your report."}</p>
      <label>Student you’re reporting<select id="report-target" value={reported} onChange={event => setReported(event.target.value)}><option value="">Choose a student</option>{students.map(student => <option key={student.id} value={student.id}>{student.name}</option>)}</select></label>
      <label>What’s the issue?<select id="report-reason">{REPORT_REASONS.map(reason => <option key={reason}>{reason}</option>)}</select></label>
      <label>Details<textarea id="report-details" rows={3} required maxLength={400} placeholder="Share only the details needed to understand the concern."></textarea></label>
      <label className="check-label"><input id="report-block" type="checkbox" /> Block this student too</label>
      <button className="button button-danger modal-submit" type="submit" disabled={saving} aria-busy={saving || undefined}><span aria-hidden="true">⚠</span> Submit report</button>
    </Modal>
  );
}

export function BlockedDialog({ open, onClose }: DialogProps) {
  const { profile } = useDashboard();
  const { run, showToast } = useActions();
  const { load, blocked, setBlocked, refresh } = useMarketplace();
  const { chats } = useMessages();
  const { client } = useAccount();
  const nameOf = (id: string) => (load.state === "ready" && load.data.providers.find(provider => provider.id === id)?.name)
    || chats.find(chat => chat.otherId === id)?.name || "Student";

  const unblock = (id: string) => {
    if (!client) return;
    void run(async () => {
      const { error } = await client.from("user_blocks").delete().eq("blocker_id", profile.id).eq("blocked_id", id);
      if (error) throw error;
      showToast("Student unblocked.");
      await refresh();
    }, "Could not unblock this student.", {
      loadingMessage: "Unblocking student…",
      optimistic: () => setBlocked(ids => ids.filter(item => item !== id)),
      rollback: () => setBlocked(ids => ids.includes(id) ? ids : [...ids, id]),
    });
  };

  return (
    <Modal id="blocked-modal" open={open} onClose={onClose}>
      <p className="eyebrow">Your safety controls</p><h2>Blocked students</h2><p className="modal-description">Blocked students are hidden from your marketplace and messages. For connected accounts, blocking applies across your devices.</p>
      <div className="blocked-list" id="blocked-list">{blocked.length
        ? blocked.map(id => <div className="blocked-person" key={id}><span>{nameOf(id)}</span><button type="button" className="button button-small button-outline" data-unblock={id} onClick={() => unblock(id)}>Unblock</button></div>)
        : <div className="empty-card"><strong>No blocked students</strong><small>Students you block will be listed here.</small></div>}</div>
    </Modal>
  );
}
