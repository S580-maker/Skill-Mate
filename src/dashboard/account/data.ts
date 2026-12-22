// Private account details and the writes behind Edit profile, campus
// verification, reports and blocking. Ported from loadSupabaseState and the
// #profile-form, #verification-form and #report-form handlers in user.js.
import type { EditorClient } from "../provider/ServiceEditor";
import type { StudentProfile } from "../session";

type DbError = { code?: string; message?: string };
export type AccountClient = EditorClient & {
  auth: {
    getSession(): Promise<{ data: { session: { access_token?: string } | null }; error: DbError | null }>;
    updateUser(values: { email?: string; password?: string }): Promise<{ error: DbError | null }>;
    signOut(options: { scope: "local" }): Promise<unknown>;
  };
};
export type AccountDetails = { studentIdNumber: string; location: string; verificationOpen: boolean };

// An error whose message is written for the student.
export function studentError(message: string): Error {
  return Object.assign(new Error(message), { userMessage: message });
}

export async function loadAccountDetails(client: AccountClient, userId: string): Promise<AccountDetails> {
  const [identifier, location, verification] = await Promise.all([
    client.from("student_identifiers").select("student_id_number").eq("student_id", userId).maybeSingle(),
    client.from("user_locations").select("location_name").eq("user_id", userId).maybeSingle(),
    client.from("verification_requests").select("id, status").eq("student_id", userId).eq("status", "open").maybeSingle(),
  ]);
  for (const result of [identifier, location, verification]) if (result.error) throw result.error;
  return {
    studentIdNumber: String(identifier.data?.student_id_number ?? ""),
    location: String(location.data?.location_name ?? ""),
    verificationOpen: verification.data?.status === "open",
  };
}

export type ProfileDetails = { name: string; university: string; bio: string; location: string; studentIdNumber: string };

async function persistDetails(client: AccountClient, profile: StudentProfile, previous: AccountDetails, details: ProfileDetails) {
  const result = await client.rpc("save_student_profile", {
    p_full_name: details.name, p_university: details.university, p_bio: details.bio,
    p_location: details.location, p_student_id_number: details.studentIdNumber,
  });
  if (result.error?.code !== "PGRST202") return result;
  // An older database may save a bio or name edit without touching private
  // identity. Refuse the rest until the atomic profile function exists.
  if (details.university !== profile.university || details.location !== previous.location
    || (details.studentIdNumber && details.studentIdNumber !== previous.studentIdNumber)) {
    throw studentError("Student details are temporarily unavailable. Your changes have not been saved.");
  }
  return client.from("profiles").update({ full_name: details.name, bio: details.bio }).eq("id", profile.id);
}

// Saves the profile. A campus change cancels an open verification request on
// the server, so its private ID photo is deleted here.
export async function saveStudentDetails(client: AccountClient, profile: StudentProfile, previous: AccountDetails, details: ProfileDetails, email: string) {
  let canceledPhoto = "";
  if (details.university !== profile.university) {
    const { data, error } = await client.from("verification_requests")
      .select("id_photo_path").eq("student_id", profile.id).eq("status", "open").maybeSingle();
    if (error && !["42703", "PGRST204"].includes(error.code || "")) throw error;
    canceledPhoto = String(data?.id_photo_path ?? "");
  }
  const { error } = await persistDetails(client, profile, previous, details);
  if (error) throw error;
  const photoCleanupFailed = Boolean(canceledPhoto) && !await removeFile(client, "student-verification-ids", canceledPhoto);
  let emailFailed = false;
  const emailChanged = Boolean(email) && email !== profile.email;
  if (emailChanged) {
    try {
      const { error: emailError } = await client.auth.updateUser({ email });
      if (emailError) throw emailError;
    } catch (emailError) {
      console.error("Profile saved, but the email change could not be requested.", emailError);
      emailFailed = true;
    }
  }
  return { photoCleanupFailed, emailChanged, emailFailed };
}

// Deletes a stored file; reports failure instead of throwing.
export async function removeFile(client: AccountClient, bucket: string, path: string): Promise<boolean> {
  try {
    const { error } = await client.storage.from(bucket).remove([path]);
    if (!error) return true;
    console.error("Could not remove a stored file.", { bucket, error });
  } catch (error) {
    console.error("Could not remove a stored file.", { bucket, error });
  }
  return false;
}

export const ID_PHOTO_TYPES = new Map([["image/jpeg", "jpg"], ["image/png", "png"], ["image/webp", "webp"]]);

export async function requestVerification(client: AccountClient, userId: string, email: string, photo: File) {
  const bucket = "student-verification-ids";
  const path = `${userId}/${crypto.randomUUID()}.${ID_PHOTO_TYPES.get(photo.type)}`;
  const { error: uploadError } = await client.storage.from(bucket).upload(path, photo, { contentType: photo.type, upsert: false });
  if (uploadError) throw uploadError;
  const { error } = await client.from("verification_requests").insert({ student_id: userId, university_email: email, id_photo_path: path });
  if (!error) return;
  if (!await removeFile(client, bucket, path)) {
    throw studentError("The request could not be submitted, and the private ID photo may still be stored. Contact support.");
  }
  throw error;
}
