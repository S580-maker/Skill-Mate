// The "Add your student details" reminder. Ported from profile-completeness.js.
import { useState } from "react";
import { identityComplete } from "../account/dialogs";
import { useAccount } from "../account/state";
import { useDashboard } from "../Dashboard";

export function ProfileCompleteness() {
  const { profile } = useDashboard();
  const { details, editProfile } = useAccount();
  const key = `skillflex-profile-reminder:${profile.email || profile.name || "student"}`;
  const [dismissed, setDismissed] = useState(() => { try { return sessionStorage.getItem(key) === "dismissed"; } catch { return false; } });
  if (!details || dismissed || identityComplete(profile.name, profile.university, details.studentIdNumber)) return null;
  const fields = [profile.name, profile.university, details.studentIdNumber].map(value => Boolean(value.trim()));
  if (fields.every(Boolean)) return null;
  const completed = fields.filter(Boolean).length;
  const percentage = Math.round(completed / fields.length * 100);
  const missing = ["your name", "your university", "your student ID number"].filter((_, index) => !fields[index]);
  const dismiss = () => {
    setDismissed(true);
    try { sessionStorage.setItem(key, "dismissed"); } catch { /* It stays dismissed until the page reloads. */ }
  };
  return (
    <section className="profile-completeness panel" aria-labelledby="profile-completeness-title">
      <div className="profile-completeness-copy"><h2 id="profile-completeness-title">Add your student details</h2><p className="profile-completeness-detail">Add {missing.join(" and ")} when you’re ready. These details do not automatically verify your account.</p></div>
      <div className="profile-completeness-progress"><div className="profile-completeness-value"><strong>{percentage}%</strong><span>{completed} of 3 details added</span></div>
        <div className="profile-completeness-track" role="progressbar" aria-label="Profile completeness" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percentage}><span style={{ width: `${percentage}%` }}></span></div></div>
      <button className="button button-outline profile-completeness-action" type="button" onClick={editProfile}>Add details <span aria-hidden="true">→</span></button>
      <button className="reminder-dismiss icon-button" type="button" aria-label="Dismiss student details reminder" onClick={dismiss}>×</button>
    </section>
  );
}
