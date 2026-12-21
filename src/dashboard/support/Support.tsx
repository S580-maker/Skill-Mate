// "Help & support": common questions, the support ticket form and the contact
// links from the site config. Markup from #view-help-support in index.html;
// behaviour from the #support-ticket-form handler in user.js.
import { useState, type FormEvent } from "react";
import { compressImageFile } from "../../lib/service-form-utils";
import { removeFile } from "../account/data";
import { FeedbackLine, type Feedback } from "../account/Modal";
import { useAccount } from "../account/state";
import { useDashboard } from "../Dashboard";

const QUESTIONS: [string, string][] = [
  ["How do I request a booking?", "Open a provider’s listing, choose Request booking, then select a service, date and time. You can coordinate final details in Messages."],
  ["How do payments work?", "Skill Flex does not collect payment for bookings. Agree on the price and a safe payment method directly with the provider before the appointment."],
  ["How do I become a provider?", "Open Profile, choose Offer a service, and add a clear description, price and examples of your work."],
  ["Can I cancel or change a booking?", "Open My bookings and message the other student as soon as possible to agree on a change or cancellation."],
  ["How does campus verification work?", "Submit your university email and a clear photo of your current student ID. A campus badge appears only after review and approval. Your ID photo is private and deleted after review."],
  ["What should I do if someone behaves inappropriately?", "Use Report on their profile or booking, block them if needed, and contact support. Do not share passwords or banking details."],
  ["How do I update my profile or password?", "Open Profile & settings from the sidebar to update your profile details, change your password and choose notification preferences."],
];
const CATEGORIES = ["Booking", "Payment", "User behaviour", "Bug", "Other"];
const SCREENSHOTS = "support-screenshots";

type ContactConfig = { supportEmail?: string; supportWhatsApp?: string };
export function supportContacts(config: ContactConfig): { emails: string[]; whatsApp: string } {
  const phone = (config.supportWhatsApp || "").replace(/^\+/, "");
  return {
    emails: (config.supportEmail || "").split(",").map(value => value.trim())
      .filter(email => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && !email.endsWith(".example")),
    whatsApp: /^[1-9]\d{6,14}$/.test(phone) ? phone : "",
  };
}

function TicketForm() {
  const { profile } = useDashboard();
  const { client } = useAccount();
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [sending, setSending] = useState(false);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (sending) return;
    const form = event.currentTarget;
    const field = (id: string) => form.elements.namedItem(id) as HTMLInputElement;
    const category = field("support-category").value;
    const message = field("support-message").value.trim();
    const screenshot = field("support-screenshot").files?.[0];
    const fail = (text: string) => setFeedback({ message: text, state: "error" });
    if (!CATEGORIES.includes(category) || message.length < 10) { fail("Choose a category and describe the issue in at least 10 characters."); return; }
    if (screenshot && (!["image/jpeg", "image/png", "image/webp"].includes(screenshot.type) || screenshot.size > 5_000_000)) { fail("Choose a JPG, PNG or WebP screenshot smaller than 5 MB."); return; }
    if (!client) { fail("Sign in to send a support request."); return; }
    setSending(true);
    setFeedback({ message: "Sending your report…", state: "loading" });
    let path: string | null = null;
    try {
      // Checks that support is set up before uploading a file.
      const { error: setupError } = await client.from("support_tickets").select("id").limit(0);
      if (setupError) throw setupError;
      if (screenshot) {
        const image = await compressImageFile(screenshot, { maxDimension: 1600, quality: 0.82 });
        const target = `${profile.id}/${crypto.randomUUID()}.webp`;
        const { error: uploadError } = await client.storage.from(SCREENSHOTS).upload(target, image, { contentType: image.type, cacheControl: "3600" });
        if (uploadError) throw uploadError;
        path = target;
      }
      const { error } = await client.from("support_tickets").insert({ user_id: profile.id, category, message, screenshot_url: path });
      if (error) throw error;
      form.reset();
      setFeedback({ message: "Your report was sent. Support will review it shortly.", state: "success" });
    } catch (error) {
      console.error("Could not submit the Skill Flex support ticket.", error);
      if (path) await removeFile(client, SCREENSHOTS, path);
      fail(["PGRST205", "42P01"].includes((error as { code?: string }).code || "")
        ? "Support reports are unavailable until the site setup is completed. Your report has not been sent."
        : "We could not send your report. Please try again.");
    } finally { setSending(false); }
  };

  return (
    <form className="settings-form" id="support-ticket-form" onSubmit={event => void submit(event)}>
      <label>Category<select id="support-category" required><option value="">Choose a category</option>{CATEGORIES.map(category => <option key={category}>{category}</option>)}</select></label>
      <label>Message<textarea id="support-message" rows={5} minLength={10} maxLength={3000} required placeholder="Describe the issue and what you need help with."></textarea></label>
      <label><span>Screenshot <span className="label-hint">(optional, up to 5 MB)</span></span><input id="support-screenshot" type="file" accept="image/jpeg,image/png,image/webp" /></label>
      <FeedbackLine id="support-ticket-feedback" className="support-feedback" value={feedback} />
      <button className="button button-primary" id="support-ticket-submit" type="submit" disabled={sending} aria-busy={sending || undefined}>{sending ? "Sending report…" : "Send report"}</button>
    </form>
  );
}

export function Support() {
  const { env } = useDashboard();
  const { emails, whatsApp } = supportContacts((env as { SKILLFLEX_SUPABASE_CONFIG?: ContactConfig }).SKILLFLEX_SUPABASE_CONFIG || {});
  return (
    <>
      <div className="view-heading"><div><p className="eyebrow">We’re here to help</p><h1>Help &amp; support</h1><p>Answers to common questions and a direct line to our team.</p></div></div>
      <section className="panel support-section">
        <div className="panel-heading"><div><h2>Frequently asked questions</h2><p>Quick answers about using Skill Flex.</p></div></div>
        <div className="support-faq">{QUESTIONS.map(([question, answer]) => <details key={question}><summary>{question}</summary><p>{answer}</p></details>)}</div>
      </section>
      <section className="panel support-section">
        <div className="panel-heading"><div><h2>Report a problem</h2><p>Tell us what happened. Our support team will review your ticket.</p></div></div>
        <TicketForm />
      </section>
      <section className="panel support-section">
        <div className="panel-heading"><div><h2>Contact us</h2><p>Prefer to get in touch directly?</p></div></div>
        <div className="support-contact" id="support-contact">
          {emails.map(email => <a key={email} href={`mailto:${email}`}>Email {email}</a>)}
          {whatsApp && <a href={`https://wa.me/${whatsApp}`} target="_blank" rel="noopener noreferrer">Message us on WhatsApp</a>}
        </div>
        <p id="support-contact-unavailable" hidden={emails.length > 0 || Boolean(whatsApp)}>Direct contact details have not been provided yet. Use the report form above when available.</p>
      </section>
    </>
  );
}
