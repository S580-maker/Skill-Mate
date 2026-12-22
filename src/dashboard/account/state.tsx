// The student's private account details, and the dialogs any section can open:
// Edit profile, campus verification, safety, report and blocked students.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useActions } from "../actions";
import { useDashboard } from "../Dashboard";
import { useMarketplace } from "../marketplace/state";
import { loadAccountDetails, type AccountClient, type AccountDetails } from "./data";
import { BlockedDialog, ProfileDialog, ReportDialog, SafetyDialog, VerificationDialog } from "./dialogs";

export type ReportTarget = { id: string; name: string } | null;
type AccountValue = {
  client: AccountClient | null;
  // Null until loaded (or when loading failed).
  details: AccountDetails | null;
  reloadDetails(): Promise<AccountDetails | null>;
  setDetails(details: AccountDetails): void;
  editProfile(): void;
  openVerification(): void;
  openSafety(): void;
  openReport(target?: ReportTarget): void;
  openBlocked(): void;
  // Shows My listings with an empty service editor. serviceRequests counts the asks.
  createService(): void;
  serviceRequests: number;
};
const AccountContext = createContext<AccountValue | null>(null);
export function useAccount(): AccountValue {
  const value = useContext(AccountContext);
  if (!value) throw new Error("useAccount must be used inside <AccountProvider>.");
  return value;
}

export function AccountProvider({ children }: { children: ReactNode }) {
  const { profile, env, navigate, setVerification } = useDashboard();
  const { showToast } = useActions();
  const { load } = useMarketplace();
  const client = (env.skillflexSupabase ?? null) as unknown as AccountClient | null;
  const [details, setDetails] = useState<AccountDetails | null>(null);
  const [dialog, setDialog] = useState<"profile" | "verification" | null>(null);
  const [safety, setSafety] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [report, setReport] = useState<{ target: ReportTarget } | null>(null);
  const [serviceRequests, setServiceRequests] = useState(0);

  const reloadDetails = useCallback(async () => {
    if (!client) return null;
    try {
      const next = await loadAccountDetails(client, profile.id);
      setDetails(next);
      return next;
    } catch (error) {
      console.error("Private account details could not be loaded.", error);
      return null;
    }
  }, [client, profile.id]);
  useEffect(() => { void reloadDetails(); }, [reloadDetails]);

  // Saving writes every field, so the editor never opens on unknown values.
  const editProfile = useCallback(async () => {
    if (details || await reloadDetails()) setDialog("profile");
    else showToast("Your profile details could not load. Check your connection and try again.", "error");
  }, [details, reloadDetails, showToast]);

  // An index.html#profile link opens the editor, as it always has.
  const [linked] = useState(() => window.location.hash === "#profile");
  const opened = useRef(false);
  useEffect(() => {
    if (!linked || opened.current) return;
    opened.current = true;
    void editProfile();
  }, [linked, editProfile]);

  const waiting = Boolean(details?.verificationOpen);
  const openVerification = useCallback(() => {
    if (waiting) { showToast("Your campus verification request is waiting for review."); return; }
    if (profile.verified) { showToast("Your campus status is verified."); return; }
    setDialog("verification");
  }, [waiting, profile.verified, showToast]);
  const openLatest = useRef(openVerification);
  openLatest.current = openVerification;
  useEffect(() => setVerification({ waiting, open: () => openLatest.current() }), [waiting, setVerification]);

  const value = useMemo<AccountValue>(() => ({
    client, details, reloadDetails, setDetails, openVerification, serviceRequests,
    editProfile: () => void editProfile(),
    openSafety: () => setSafety(true),
    openReport: (target = null) => setReport({ target }),
    openBlocked: () => setBlocked(true),
    createService: () => { navigate("provider", { focusHeading: true }); setServiceRequests(count => count + 1); },
  }), [client, details, reloadDetails, openVerification, serviceRequests, editProfile, navigate]);

  return (
    <AccountContext.Provider value={value}>
      {children}
      <ProfileDialog open={dialog === "profile"} onClose={() => setDialog(null)} />
      <VerificationDialog open={dialog === "verification"} onClose={() => setDialog(null)} />
      <SafetyDialog open={safety} onClose={() => setSafety(false)} />
      <BlockedDialog open={blocked} onClose={() => setBlocked(false)} />
      <ReportDialog open={Boolean(report)} target={report?.target ?? null} providers={load.state === "ready" ? load.data.providers : []} onClose={() => setReport(null)} />
    </AccountContext.Provider>
  );
}
