import { useEffect, useRef, useState, type FormEvent } from "react";
import { SubmitButton } from "../../components/SubmitButton";
import { fallback as universities } from "../../lib/ghana-universities";
import { compressImageFile } from "../../lib/service-form-utils";

type Session = { user: OnboardingUser } | null;
type OnboardingUser = { id: string; email?: string; user_metadata?: Record<string, unknown> };
type Profile = { full_name?: string | null; university?: string | null; skills?: string[] | null; avatar_url?: string | null; onboarding_completed?: boolean };
type QueryResult<T> = Promise<{ data: T; error: unknown }>;
type Query = {
  select(columns: string): Query;
  eq(column: string, value: string): Query;
  update(values: Record<string, unknown>): Query;
  single(): QueryResult<Profile>;
} & PromiseLike<{ data: { id: string }[] | null; error: unknown }>;

// The parts of the Supabase browser client this page uses. The client comes
// from the classic scripts the page still loads (vendored SDK + supabase-client.js).
export type OnboardingClient = {
  auth: { getSession(): QueryResult<{ session: Session }> };
  from(table: "profiles"): Query;
  storage: {
    from(bucket: string): {
      upload(path: string, file: Blob, options: Record<string, unknown>): Promise<{ error: unknown }>;
      getPublicUrl(path: string): { data: { publicUrl: string } };
    };
  };
};

export type OnboardingEnvironment = Pick<Window, "location" | "setTimeout" | "clearTimeout"> & {
  skillflexSupabase?: OnboardingClient | null;
  skillflexSupabaseError?: string;
  syncSkillflexServerSession?: (session: unknown) => Promise<void>;
};

const SESSION_TIMEOUT = "Checking your session timed out. Sign in again.";
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];
const suggestions = ["Graphic design", "Tech help", "Tutoring", "Braiding", "Photography"];

export function getOAuthFullName(metadata: Record<string, unknown> = {}): string {
  if (typeof metadata.full_name === "string" && metadata.full_name.trim()) return metadata.full_name.trim();
  if (typeof metadata.name === "string" && metadata.name.trim()) return metadata.name.trim();
  const structured = (metadata.name && typeof metadata.name === "object" ? metadata.name : {}) as Record<string, unknown>;
  const text = (...values: unknown[]) => values.find(value => typeof value === "string" && value) as string | undefined || "";
  const firstName = text(structured.firstName, structured.first_name, metadata.given_name, metadata.first_name);
  const lastName = text(structured.lastName, structured.last_name, metadata.family_name, metadata.last_name);
  return `${firstName} ${lastName}`.trim();
}

// First-run profile: name, campus, and an optional photo and skills.
// Name and campus inputs are uncontrolled and read on submit. `window` is read
// only in effects and handlers, so the page also renders at build time.
export function OnboardingPage({ window: environment }: { window?: OnboardingEnvironment }) {
  const browser = () => environment ?? (window as unknown as OnboardingEnvironment);
  const name = useRef<HTMLInputElement>(null);
  const campus = useRef<HTMLInputElement>(null);
  const photo = useRef<HTMLInputElement>(null);
  const skillInput = useRef<HTMLInputElement>(null);
  const user = useRef<OnboardingUser | null>(null);
  const existingAvatar = useRef("");
  const previewUrl = useRef("");

  const [skills, setSkills] = useState<string[]>([]);
  const [avatar, setAvatar] = useState("");
  const [photoError, setPhotoError] = useState("");
  const [message, setMessage] = useState("");
  const [campusRequired, setCampusRequired] = useState(false);
  const [busy, setBusy] = useState<"" | "save" | "skip">("");
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => () => { if (previewUrl.current) URL.revokeObjectURL(previewUrl.current); }, []);

  useEffect(() => {
    const page = browser();
    async function load() {
      const client = page.skillflexSupabase;
      if (!client) throw new Error(page.skillflexSupabaseError || "Supabase is not connected.");
      let timeoutId: number | undefined;
      const sessionResult = await Promise.race([
        client.auth.getSession(),
        new Promise<never>((_, reject) => { timeoutId = page.setTimeout(() => reject(new Error(SESSION_TIMEOUT)), 3000); }),
      ]).finally(() => page.clearTimeout(timeoutId));
      if (sessionResult.error) throw sessionResult.error;
      if (!sessionResult.data.session) {
        page.location.replace("login.html");
        return;
      }
      const currentUser = sessionResult.data.session.user;
      user.current = currentUser;
      const { data: profile, error } = await client.from("profiles")
        .select("full_name, university, skills, avatar_url, onboarding_completed")
        .eq("id", currentUser.id)
        .single();
      if (error) throw error;
      if (profile.onboarding_completed) {
        page.location.replace("index.html");
        return;
      }
      const metadata = currentUser.user_metadata || {};
      if (!profile.university) setCampusRequired(true);
      name.current!.value = profile.full_name || getOAuthFullName(metadata) || currentUser.email?.split("@")[0] || "";
      campus.current!.value = profile.university || "";
      existingAvatar.current = profile.avatar_url || (metadata.avatar_url as string) || (metadata.picture as string) || "";
      if (existingAvatar.current) setAvatar(existingAvatar.current);
      const loaded = new Map<string, string>();
      (profile.skills || []).forEach(skill => loaded.set(skill.toLocaleLowerCase(), skill));
      setSkills([...loaded.values()]);
    }
    load().catch((error: unknown) => {
      console.error("Could not load the Skill Flex onboarding profile.", error);
      if ((error as Error | null)?.message === SESSION_TIMEOUT) {
        page.location.replace("login.html");
        return;
      }
      setLoadFailed(true);
      setMessage("We couldn’t load your profile right now. Please check your connection and try again.");
    });
    // Runs once; the environment does not change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function addSkill(value: string) {
    const skill = value.trim().replace(/\s+/g, " ");
    if (!skill) return;
    const key = skill.toLocaleLowerCase();
    if (skills.some(existing => existing.toLocaleLowerCase() === key)) {
      skillInput.current!.value = "";
      return;
    }
    if (skills.length >= 10) {
      setMessage("You can add up to 10 skills.");
      return;
    }
    setSkills([...skills, skill]);
    skillInput.current!.value = "";
    setMessage("");
  }

  function choosePhoto() {
    const input = photo.current!;
    const file = input.files?.[0];
    setPhotoError("");
    if (!file) return;
    if (!IMAGE_TYPES.includes(file.type)) {
      input.value = "";
      setPhotoError("Choose a PNG, JPG, WEBP, or GIF image.");
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      input.value = "";
      setPhotoError("Choose an image smaller than 5 MB.");
      return;
    }
    if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
    previewUrl.current = URL.createObjectURL(file);
    setAvatar(previewUrl.current);
  }

  async function save(skip = false) {
    const page = browser();
    const client = page.skillflexSupabase;
    const currentUser = user.current;
    if (!currentUser || !client) {
      setMessage("Your session is unavailable. Sign in again before saving your profile.");
      return;
    }
    const nameValue = name.current!.value.trim();
    const campusValue = campus.current!.value.trim();
    if (skip && campusValue.length < 2) {
      setMessage("Choose your campus so we can show relevant services.");
      campus.current!.focus();
      return;
    }
    if (nameValue.length < 2 || campusValue.length < 2) {
      setMessage("Enter your name and university or campus to continue.");
      return;
    }
    setBusy(skip ? "skip" : "save");
    setMessage("");
    try {
      let avatarUrl = existingAvatar.current;
      const file = skip ? null : photo.current!.files?.[0];
      if (file) {
        const compressed = await compressImageFile(file, { maxDimension: 1200, quality: 0.82 });
        const imagePath = `${currentUser.id}/avatars/${crypto.randomUUID()}.webp`;
        const { error: uploadError } = await client.storage.from("portfolio-images").upload(imagePath, compressed, {
          cacheControl: "3600",
          contentType: compressed.type,
          upsert: false,
        });
        if (uploadError) throw uploadError;
        avatarUrl = client.storage.from("portfolio-images").getPublicUrl(imagePath).data.publicUrl;
      }
      const { data: updatedRows, error } = await client.from("profiles").update({
        full_name: nameValue,
        university: campusValue,
        skills,
        avatar_url: avatarUrl || null,
        onboarding_completed: true,
      }).eq("id", currentUser.id).select("id");
      if (error) throw error;
      if (!updatedRows?.length) throw new Error("Your profile could not be saved. Please refresh and try again.");
      const { data: sessionData, error: sessionError } = await client.auth.getSession();
      if (sessionError) throw sessionError;
      await page.syncSkillflexServerSession!(sessionData.session);
      page.location.replace("index.html");
    } catch (error) {
      console.error("Could not save the Skill Flex onboarding profile.", error);
      setMessage("We couldn’t save your details right now. Please check your connection and try again.");
    } finally {
      setBusy("");
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void save();
  }

  const locked = Boolean(busy) || loadFailed;
  return (
    <>
      <header className="onboarding-header">
        <a className="brand auth-brand" href="index.html"><span className="brand-name">Skill Flex</span></a>
        <button className="onboarding-skip" id="onboarding-skip" type="button" hidden={campusRequired} disabled={locked} onClick={() => save(true)}>Skip for now</button>
      </header>
      <section className="onboarding-card" aria-labelledby="onboarding-title">
        <h1 id="onboarding-title">Find your campus.</h1>
        <p className="auth-intro">{campusRequired
          ? "Choose your campus to find services nearby. Your name is filled in; photos and skills can wait."
          : "Choose your university to find people nearby. A photo and skills are optional."}</p>
        <skillflex-illustration name="onboarding"></skillflex-illustration>
        <form id="onboarding-form" onSubmit={submit}>
          <label htmlFor="onboarding-name">Your name<input id="onboarding-name" ref={name} autoComplete="name" maxLength={80} required /></label>
          <label htmlFor="onboarding-campus">University or campus<input id="onboarding-campus" ref={campus} autoComplete="organization" list="onboarding-university-options" maxLength={120} placeholder="Enter your university or campus" required /><datalist id="onboarding-university-options">{universities.map(university => <option key={university} value={university} />)}</datalist></label>
          <details className="onboarding-extras"><summary>Add a photo or skills (optional)</summary>
            <fieldset className="onboarding-photo-field">
              <legend>Profile photo <span className="label-hint">(optional)</span></legend>
              <div className="onboarding-photo-row">
                <img id="onboarding-avatar-preview" className="onboarding-avatar" alt="" hidden={!avatar} src={avatar || undefined} />
                <span id="onboarding-avatar-fallback" className="onboarding-avatar-fallback" aria-hidden="true" hidden={Boolean(avatar)}>S</span>
                <label className="onboarding-file-label" htmlFor="onboarding-photo">Choose a photo<input id="onboarding-photo" ref={photo} type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={choosePhoto} /><small>PNG, JPG, WEBP, or GIF up to 5 MB.</small></label>
              </div>
              <p className="onboarding-error" id="onboarding-photo-error" aria-live="polite">{photoError}</p>
            </fieldset>
            <fieldset className="onboarding-skills">
              <legend>Skills you offer <span className="label-hint">(optional)</span></legend>
              <p className="onboarding-help">Add a suggestion or type your own skill.</p>
              <div className="skill-suggestions" aria-label="Suggested skills">
                {suggestions.map(skill => <button key={skill} type="button" data-skill-suggestion={skill} onClick={() => addSkill(skill)}>{skill}</button>)}
              </div>
              <div className="skill-entry"><label className="visually-hidden" htmlFor="custom-skill">Add a custom skill</label><input id="custom-skill" ref={skillInput} maxLength={40} placeholder="e.g. Video editing"
                onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); addSkill(event.currentTarget.value); } }} /><button id="add-skill" type="button" onClick={() => addSkill(skillInput.current!.value)}>Add skill</button></div>
              <ul className="skill-chips" id="skill-chips" aria-label="Selected skills">
                {skills.map(skill => (
                  <li key={skill.toLocaleLowerCase()} className="skill-chip"><span>{skill}</span><button type="button" aria-label={`Remove ${skill}`} onClick={() => setSkills(skills.filter(item => item !== skill))}>×</button></li>
                ))}
              </ul>
            </fieldset>
          </details>
          <p className="auth-message" id="onboarding-message" role="status" aria-live="polite">{message}</p>
          <div className="onboarding-actions">
            <SubmitButton id="onboarding-submit" labelId="onboarding-submit-label" label={busy === "skip" ? "Skipping…" : busy === "save" ? "Saving your profile…" : "Save and continue"} busy={Boolean(busy)} disabled={locked} />
            <button className="auth-text-button" id="onboarding-skip-mobile" type="button" hidden={campusRequired} disabled={locked} onClick={() => save(true)}>Skip for now</button>
          </div>
        </form>
        <footer className="auth-footer"><a href="terms.html">Terms</a><span aria-hidden="true"> · </span><a href="privacy.html">Privacy</a> <a className="storyset-credit" href="https://storyset.com">Artwork: Storyset</a></footer>
      </section>
    </>
  );
}
