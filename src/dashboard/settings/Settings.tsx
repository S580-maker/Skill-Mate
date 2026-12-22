// "Profile & settings": profile details, appearance, password, notification
// preferences, browser push, the seller entry and account closure. Markup from
// #view-profile-settings in index.html; behaviour from user.js.
import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent, type MouseEvent } from "react";
import { studentError } from "../account/data";
import { FeedbackLine, Modal, type Feedback } from "../account/Modal";
import { useAccount } from "../account/state";
import { useActions } from "../actions";
import { useDashboard } from "../Dashboard";
import { initialsFor } from "../initials";
import { useMarketplace } from "../marketplace/state";
import { loadAccountProfile } from "../session";
import { ProfileCompleteness } from "./ProfileCompleteness";
import { readPushStatus, togglePush, type PushStatus } from "./push";
import { MAX_UPLOAD_BYTES, PHOTO_TYPES, profileFormError, saveAccountProfile, type ProfileForm } from "./save";

type SiteConfig = { url?: string; accountDeletionAvailable?: boolean };
function useSiteConfig(): SiteConfig {
  return (useDashboard().env as { SKILLFLEX_SUPABASE_CONFIG?: SiteConfig }).SKILLFLEX_SUPABASE_CONFIG || {};
}

// Runs a save whose progress and result show next to its button.
function useInlineSave() {
  const { run } = useActions();
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [saving, setSaving] = useState(false);
  const save = useCallback(async (action: () => Promise<Feedback>, failure: string, loading: string) => {
    setSaving(true);
    setFeedback({ message: loading, state: "loading" });
    const saved = await run(async () => setFeedback(await action()), failure, {
      loadingMessage: loading,
      formatFailureMessage: error => { const message = error?.userMessage || failure; setFeedback({ message, state: "error" }); return message; },
    });
    setSaving(false);
    return saved;
  }, [run]);
  return { feedback, setFeedback, saving, save };
}

export function Settings() {
  const { navigate } = useDashboard();
  const go = (page: string) => (event: MouseEvent) => { event.preventDefault(); navigate(page, { focusHeading: true }); };
  return (
    <>
      <div className="view-heading"><div><h1>Profile &amp; settings</h1><p>Manage your public profile and account preferences.</p></div></div>
      <nav className="profile-shortcuts" aria-label="Your shortcuts"><button type="button" data-page-link="saved" onClick={go("saved")}><span aria-hidden="true">♡</span> Saved providers</button><button type="button" data-page-link="help-support" onClick={go("help-support")}><span aria-hidden="true">?</span> Help &amp; support</button></nav>
      <div id="profile-completeness-root"><ProfileCompleteness /></div>
      <ProfileDetailsForm />
      <Appearance />
      <PasswordForm />
      <Notifications />
      <SellerEntry />
      <DeleteAccount />
    </>
  );
}

function ProfileDetailsForm() {
  const { profile, env, updateProfile } = useDashboard();
  const { showToast } = useActions();
  const { refresh } = useMarketplace();
  const { client, reloadDetails } = useAccount();
  const { url = "" } = useSiteConfig();
  const { feedback, setFeedback, saving, save } = useInlineSave();
  const form = useRef<HTMLFormElement>(null);
  const [preview, setPreview] = useState("");
  const [savedCount, setSavedCount] = useState(0);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);
  // Show saved values again after a save here or in the Edit profile dialog.
  useEffect(() => { form.current?.reset(); setPreview(""); },
    [profile.name, profile.university, profile.bio, profile.phoneNumber, profile.cvPath, profile.avatarUrl, savedCount]);

  const choosePhoto = (event: ChangeEvent<HTMLInputElement>) => {
    const photo = event.target.files?.[0];
    if (!photo) { setPreview(""); return; }
    if (!PHOTO_TYPES.includes(photo.type) || photo.size > MAX_UPLOAD_BYTES) {
      event.target.value = "";
      setPreview("");
      setFeedback({ message: "Choose a JPG, PNG or WebP image smaller than 5 MB.", state: "error" });
      return;
    }
    setPreview(URL.createObjectURL(photo));
    setFeedback({ message: "Photo selected. Select Save profile to upload it.", state: "loading" });
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving) return;
    const field = (id: string) => event.currentTarget.elements.namedItem(id) as HTMLInputElement;
    const values: ProfileForm = {
      name: field("settings-full-name").value.trim(), university: field("settings-university").value.trim(),
      bio: field("settings-bio").value.trim(), phoneNumber: field("settings-phone").value.trim(),
      photo: field("settings-avatar-file").files?.[0], cvFile: field("settings-cv-file").files?.[0], removeCv: field("settings-cv-remove").checked,
    };
    const problem = profileFormError(values) || (client ? "" : "Sign in to update your profile.");
    if (problem) { setFeedback({ message: problem, state: "error" }); return; }
    void save(async () => {
      const campusChanged = values.university !== profile.university;
      const { saved, warnings } = await saveAccountProfile(client!, profile, values, url);
      let next = updateProfile({ ...saved, ...(campusChanged ? { verified: false } : {}) });
      setSavedCount(count => count + 1);
      if (campusChanged) {
        // The server decides verification after a campus change.
        const [fresh] = await Promise.all([loadAccountProfile(env.skillflexSupabase!, profile.id), reloadDetails()]);
        if (!fresh.error && fresh.data) next = updateProfile({ verified: Boolean(fresh.data.campus_verified) });
        showToast("Campus updated. Submit a new campus verification request if needed.");
      }
      await refresh(next);
      return warnings.length
        ? { message: `Your profile was saved, but ${warnings.join(" and ")}. Contact support.`, state: "error" }
        : { message: "Your profile has been saved.", state: "success" };
    }, "Could not save your profile.", "Saving your profile…");
  };

  return (
    <form className="settings-form" id="account-profile-form" ref={form} onSubmit={submit}>
      <section className="panel settings-section">
        <div className="panel-heading"><div><h2>Profile details</h2><p>These details help students recognize you on campus.</p></div></div>
        <div className="settings-avatar-row">{preview || profile.avatarUrl ? <img id="settings-avatar-preview" className="settings-avatar" alt="" src={preview || profile.avatarUrl} /> : <span className="settings-avatar" aria-hidden="true">{initialsFor(profile.name)}</span>}<label className="button button-outline settings-upload-label" htmlFor="settings-avatar-file">Choose profile photo</label><input id="settings-avatar-file" type="file" accept="image/jpeg,image/png,image/webp" onChange={choosePhoto} /><small>Choose a JPG, PNG or WebP up to 5 MB, then select Save profile to upload it.</small></div>
        <label>Full name<input id="settings-full-name" required minLength={2} maxLength={80} autoComplete="name" defaultValue={profile.name} /></label>
        <label>Email address<input id="settings-email" type="email" readOnly aria-readonly="true" value={profile.email} /></label>
        <label>Campus or university<input id="settings-university" required minLength={2} maxLength={120} defaultValue={profile.university} /></label>
        <label>Bio<textarea id="settings-bio" rows={4} maxLength={500} defaultValue={profile.bio}></textarea></label>
        <div className="cv-editor"><div><strong>Professional CV <span className="label-hint">(optional)</span></strong><small id="settings-cv-current">{profile.cvName ? `Current CV: ${profile.cvName}. Only signed-in Skill Flex students can open it.` : "Add a PDF CV to your provider profile. Only signed-in Skill Flex students can open it."}</small></div><label className="button button-outline settings-upload-label" htmlFor="settings-cv-file">Choose CV (PDF)</label><input id="settings-cv-file" type="file" accept="application/pdf,.pdf" /><label className="check-label cv-remove-option" id="settings-cv-remove-row" hidden={!profile.cvPath}><input id="settings-cv-remove" type="checkbox" /> Remove current CV</label></div>
        <label>Phone number<input id="settings-phone" type="tel" maxLength={32} autoComplete="tel" disabled={!profile.settingsAvailable} defaultValue={profile.phoneNumber} /></label>
        <FeedbackLine id="account-profile-feedback" value={feedback} />
        <button className="button button-primary settings-save-button" type="submit" disabled={saving} aria-busy={saving || undefined}>Save profile</button>
      </section>
    </form>
  );
}

// theme.js handles the click and keeps the label and icon current.
function Appearance() {
  const [dark] = useState(() => document.documentElement.dataset.theme === "dark");
  return (
    <section className="panel appearance-settings"><div><h2>Appearance</h2><p>Choose the theme that feels right for you.</p></div>
      <button className="theme-toggle" type="button" data-theme-toggle="" aria-pressed={dark} aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}><span data-theme-icon="" aria-hidden="true">{dark ? "☀" : "☾"}</span> Change theme</button></section>
  );
}

function PasswordForm() {
  const { client } = useAccount();
  const { feedback, setFeedback, saving, save } = useInlineSave();
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!client || saving) return;
    const form = event.currentTarget;
    const value = (id: string) => (form.elements.namedItem(id) as HTMLInputElement).value;
    const password = value("settings-new-password");
    if ([...password].length < 8 || new TextEncoder().encode(password).length > 72) {
      setFeedback({ message: "Choose a password with at least 8 characters and no more than 72 bytes.", state: "error" });
      return;
    }
    if (password !== value("settings-confirm-password")) { setFeedback({ message: "The new passwords do not match.", state: "error" }); return; }
    void save(async () => {
      const { error } = await client.auth.updateUser({ password });
      if (error) throw error;
      form.reset();
      return { message: "Your password has been updated.", state: "success" };
    }, "Could not update your password.", "Updating your password…");
  };
  return (
    <form className="settings-form" id="password-change-form" onSubmit={submit}>
      <section className="panel settings-section">
        <div className="panel-heading"><div><h2>Change password</h2><p>Use at least 8 characters; password input is limited to 72 bytes.</p></div></div>
        <label>New password<input id="settings-new-password" type="password" minLength={8} maxLength={72} autoComplete="new-password" required /></label>
        <label>Confirm new password<input id="settings-confirm-password" type="password" minLength={8} maxLength={72} autoComplete="new-password" required /></label>
        <FeedbackLine id="password-change-feedback" value={feedback} />
        <button className="button button-primary settings-save-button" type="submit" disabled={saving} aria-busy={saving || undefined}>Update password</button>
      </section>
    </form>
  );
}

function Notifications() {
  const { profile, page, updateProfile } = useDashboard();
  const { client } = useAccount();
  const [bookings, setBookings] = useState(profile.notifyBookingUpdates);
  const [messages, setMessages] = useState(profile.notifyMessages);
  const preferences = useInlineSave();
  const push = useInlineSave();
  const [status, setStatus] = useState<PushStatus>({ label: "Enable on this device", enabled: false });
  const available = profile.settingsAvailable;
  // Permission can change in browser settings, so check on each visit.
  useEffect(() => {
    if (page !== "profile-settings") return;
    let current = true;
    void readPushStatus().then(next => { if (current) setStatus(next); });
    return () => { current = false; };
  }, [page]);

  const savePreferences = () => {
    if (!client || !available || preferences.saving) return;
    void preferences.save(async () => {
      const { data, error } = await client.from("profiles").update({ notify_booking_updates: bookings, notify_messages: messages }).eq("id", profile.id).select("id");
      if (error) throw error;
      if (!data?.length) throw studentError("Notification settings could not be saved. Refresh and try again.");
      updateProfile({ notifyBookingUpdates: bookings, notifyMessages: messages });
      return { message: "Notification settings have been saved.", state: "success" };
    }, "Could not save notification settings.", "Saving notification settings…");
  };
  const changePush = () => {
    if (!client || push.saving) return;
    void push.save(async () => ({ message: await togglePush(client), state: "success" }), "Could not update browser notifications.", "Updating browser notifications…")
      .then(async () => setStatus(await readPushStatus()));
  };

  return (
    <section className="panel settings-section">
      <div className="panel-heading"><div><h2>Notifications</h2><p>Choose which updates you receive in Skill Flex and on this device.</p></div></div>
      <label className="settings-toggle"><span><strong>Booking updates</strong><small>Requests, confirmations and cancellations.</small></span><input id="settings-notify-bookings" type="checkbox" disabled={!available} checked={bookings} onChange={event => setBookings(event.target.checked)} /></label>
      <label className="settings-toggle"><span><strong>Messages</strong><small>New messages from other students.</small></span><input id="settings-notify-messages" type="checkbox" disabled={!available} checked={messages} onChange={event => setMessages(event.target.checked)} /></label>
      <FeedbackLine id="notification-settings-feedback" value={available ? preferences.feedback : { message: "Phone and notification preferences are unavailable until the site setup is completed.", state: "error" }} />
      <button className="button button-primary settings-save-button" id="settings-notifications-save" type="button" disabled={!available || preferences.saving} aria-busy={preferences.saving || undefined} onClick={savePreferences}>Save notification settings</button>
      <div className="settings-push-control">
        <p><strong>Browser notifications</strong><br /><small>Get booking and message alerts when Skill Flex is closed. Message previews are kept private.</small></p>
        <button className="button button-outline" id="settings-push-toggle" type="button" disabled={!status.enabled || push.saving} aria-busy={push.saving || undefined} onClick={changePush}>{status.label}</button>
        <small className="settings-push-help" id="settings-push-help" hidden={!status.needsInstall}>On iPhone/iPad: Use Share, then Add to Home Screen. Then open Skill Flex from its new icon and tap Enable.</small>
        <FeedbackLine id="settings-push-feedback" value={push.feedback} />
      </div>
    </section>
  );
}

function SellerEntry() {
  const { navigate } = useDashboard();
  const { ownServices } = useMarketplace();
  const { createService } = useAccount();
  const seller = ownServices.length > 0;
  return (
    <section className="seller-entry panel"><div><h2 id="seller-entry-title">{seller ? "Your skills, your business." : "Good at something?"}</h2><p id="seller-entry-description">{seller ? "Manage your listings, requests and completed jobs." : "Create a listing and help someone on campus."}</p></div>
      <button className="button button-primary" id="mode-switch" type="button" onClick={() => seller ? navigate("provider", { focusHeading: true }) : createService()}><span id="mode-switch-label">{seller ? "Manage my services" : "Offer a service"}</span></button>
      <button className="subtle-button" type="button" data-page-link="earnings" hidden={!seller} onClick={() => navigate("earnings", { focusHeading: true })}>Estimated earnings</button></section>
  );
}

function DeleteAccount() {
  const { env } = useDashboard();
  const { client } = useAccount();
  const available = Boolean(useSiteConfig().accountDeletionAvailable);
  const [open, setOpen] = useState(false);
  const { feedback, setFeedback, saving, save } = useInlineSave();
  const submit = (event: FormEvent<HTMLFormElement>) => {
    if (!client || saving) return;
    const confirmation = (event.currentTarget.elements.namedItem("delete-account-confirmation") as HTMLInputElement).value;
    if (confirmation !== "DELETE") { setFeedback({ message: "Type DELETE exactly to confirm.", state: "error" }); return; }
    void save(async () => {
      const response = await fetch("/api/account/delete", {
        method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin", body: JSON.stringify({ confirmation }),
      });
      if (!response.ok) throw studentError((await response.json().catch(() => ({}))).error || "Account closure could not be completed.");
      // The account is closed; leave even when a local session cannot be cleared.
      try { await client.auth.signOut({ scope: "local" }); }
      catch (error) { console.error("The closed account's local Supabase session could not be cleared.", error); }
      try { await env.clearSkillflexServerSession?.(); }
      catch (error) { console.error("The closed account's server session could not be cleared.", error); }
      env.location.replace("login.html?account=closed");
      return null;
    }, "Could not close your account.", "Closing your account…");
  };
  return (
    <section className="panel settings-section danger-zone">
      <div className="panel-heading"><div><h2>Delete account</h2><p>Your profile will be anonymized, listings deactivated, and sign-in disabled. Booking and safety history is retained without your profile details.</p></div></div>
      <button className="button button-danger" id="delete-account-open" type="button" disabled={!available} onClick={() => { setFeedback(null); setOpen(true); }}>Delete my account</button>
      <p id="account-delete-availability" role="status" hidden={available}>Account closure is temporarily unavailable. Contact the site administrator for assistance.</p>
      <Modal id="delete-account-modal" open={open} onClose={() => setOpen(false)} onSubmit={submit}>
        <h2>Delete your account?</h2><p className="modal-description">Your profile will be anonymized, listings deactivated, and your sign-in disabled. Your booking and safety history will be kept without your profile details. This cannot be undone.</p>
        <label>Type DELETE to confirm<input id="delete-account-confirmation" required autoComplete="off" /></label>
        <FeedbackLine id="delete-account-feedback" className="modal-feedback" value={feedback} />
        <button className="button button-danger modal-submit" id="delete-account-submit" type="submit" disabled={saving} aria-busy={saving || undefined}>{saving ? "Closing account…" : "Permanently delete account"}</button>
      </Modal>
    </section>
  );
}
