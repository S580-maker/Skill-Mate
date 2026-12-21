// Saves the Profile details form: photo, CV and profile fields. A failure
// part-way removes the files it uploaded and restores the CV fields. Ported
// from the #account-profile-form handler in user.js.
import { compressImageFile } from "../../lib/service-form-utils";
import { removeFile, studentError, type AccountClient } from "../account/data";
import type { StudentProfile } from "../session";

type DbError = { code?: string; message?: string; statusCode?: string; userMessage?: string };
export type ProfileForm = { name: string; university: string; bio: string; phoneNumber: string; photo?: File; cvFile?: File; removeCv: boolean };
export const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];
export const MAX_UPLOAD_BYTES = 5_000_000;
const AVATARS = "profile-avatars";
const CVS = "provider-cvs";
const PHOTO_LEFT = "The unused profile photo could not be removed from storage; please contact support.";

export function profileFormError(form: ProfileForm): string {
  if (form.name.length < 2 || form.university.length < 2) return "Enter your name and university (at least 2 characters each).";
  if (form.photo && (!PHOTO_TYPES.includes(form.photo.type) || form.photo.size > MAX_UPLOAD_BYTES)) return "Choose a JPG, PNG or WebP image smaller than 5 MB.";
  if (form.cvFile && (form.cvFile.type !== "application/pdf" || form.cvFile.size > MAX_UPLOAD_BYTES || form.removeCv)) return "Choose one PDF CV smaller than 5 MB, or select the remove option.";
  return "";
}

async function uploadPhoto(client: AccountClient, userId: string, photo: File): Promise<string> {
  let compressed: File;
  try {
    compressed = await compressImageFile(photo, { maxDimension: 512, quality: 0.75, maxOutputBytes: 1_000_000 });
  } catch (error) {
    throw studentError((error as Error).message || "This photo could not be prepared. Try a different JPG, PNG or WebP image.");
  }
  const path = `${userId}/${crypto.randomUUID()}.webp`;
  const { error } = await client.storage.from(AVATARS).upload(path, compressed, { contentType: compressed.type, cacheControl: "3600" });
  if (!error) return path;
  const { statusCode, message = "" } = error as DbError;
  throw studentError(statusCode === "404" || /bucket not found/i.test(message)
    ? "Profile photo storage is not set up yet. Please contact support so the profile-avatars bucket can be enabled."
    : statusCode === "403" || /row-level security|permission denied/i.test(message)
      ? "Supabase blocked this photo upload. Check that profile-avatars allows signed-in users to upload to their own user folder."
      : message || "Supabase could not upload this profile photo. Please try again.");
}

async function saveFields(client: AccountClient, profile: StudentProfile, form: ProfileForm, avatarUrl: string | null) {
  // The RPC also keeps private student identity and verification in step.
  const { error } = await client.rpc("save_account_profile", {
    p_full_name: form.name, p_university: form.university, p_bio: form.bio, p_phone_number: form.phoneNumber, p_avatar_url: avatarUrl,
  });
  if (!error) return;
  if (error.code !== "PGRST202") throw error;
  if (form.university !== profile.university) throw studentError("Campus changes are unavailable until the site setup is completed. Your changes have not been saved.");
  const result = await client.from("profiles").update({
    full_name: form.name, bio: form.bio, avatar_url: avatarUrl, ...(profile.settingsAvailable ? { phone_number: form.phoneNumber } : {}),
  }).eq("id", profile.id).select("id");
  if (result.error) throw result.error;
  if (!result.data?.length) throw studentError("Your profile could not be saved. Please try again.");
}

// Resolves the saved profile fields and what could not be cleaned up.
export async function saveAccountProfile(client: AccountClient, profile: StudentProfile, form: ProfileForm, supabaseUrl: string) {
  let avatarPath = "";
  let cvUpload = "";
  let cvSaved = false;
  const previousCv = { cv_path: profile.cvPath || null, cv_name: profile.cvName || null };
  let cv = previousCv;
  let avatarUrl = profile.avatarUrl || null;
  try {
    if (form.photo) {
      avatarPath = await uploadPhoto(client, profile.id, form.photo);
      avatarUrl = client.storage.from(AVATARS).getPublicUrl(avatarPath).data.publicUrl;
    }
    if (form.cvFile) {
      const path = `${profile.id}/${crypto.randomUUID()}.pdf`;
      const { error } = await client.storage.from(CVS).upload(path, form.cvFile, { contentType: "application/pdf", cacheControl: "3600" });
      if (error) throw error;
      cvUpload = path;
      cv = { cv_path: path, cv_name: form.cvFile.name.slice(0, 120) };
    } else if (form.removeCv) cv = { cv_path: null, cv_name: null };
    if (cv.cv_path !== previousCv.cv_path) {
      const { data, error } = await client.from("profiles").update(cv).eq("id", profile.id).select("id");
      if (error || !data?.length) {
        console.error("The CV settings could not be saved.", error);
        throw studentError("Your CV settings could not be saved. Please try again.");
      }
      cvSaved = true;
    }
    await saveFields(client, profile, form, avatarUrl);
  } catch (caught) {
    const error = caught as DbError;
    if (cvSaved) {
      const { error: rollbackError } = await client.from("profiles").update(previousCv).eq("id", profile.id);
      if (rollbackError) {
        // The profile still points at the new CV, so keep that file.
        console.error("Could not restore the previous CV after a failed profile save.", rollbackError);
        cvUpload = "";
      }
    }
    if (cvUpload) await removeFile(client, CVS, cvUpload);
    if (avatarPath && !await removeFile(client, AVATARS, avatarPath)) {
      throw studentError(`${error.userMessage || error.message || "Could not save your profile."} ${PHOTO_LEFT}`);
    }
    throw error;
  }

  const warnings: string[] = [];
  const prefix = `${supabaseUrl}/storage/v1/object/public/${AVATARS}/`;
  if (avatarPath && supabaseUrl && profile.avatarUrl.startsWith(prefix)) {
    const oldPath = profile.avatarUrl.slice(prefix.length).split("?")[0];
    if (oldPath.startsWith(`${profile.id}/`) && !oldPath.includes("..") && !await removeFile(client, AVATARS, oldPath)) warnings.push("the old profile photo may still use storage");
  }
  if (cvSaved && previousCv.cv_path && !await removeFile(client, CVS, previousCv.cv_path)) warnings.push("the older CV file could not be deleted");
  return {
    saved: { name: form.name, university: form.university, bio: form.bio, phoneNumber: form.phoneNumber, avatarUrl: avatarUrl || "", cvPath: cv.cv_path || "", cvName: cv.cv_name || "" },
    warnings,
  };
}
