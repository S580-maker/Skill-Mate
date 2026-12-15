import { PolicyPage } from "../policy/PolicyPage";

export function PrivacyPage() {
  return (
    <PolicyPage title="Privacy Policy" footerLink={<a href="terms.html">Terms of Service</a>}>
      <section><h2>Data we collect</h2><p>[Placeholder: describe the collection and use of name, university email, optional hostel/campus location, messages, and bookings.] For campus verification, students may submit a JPG, PNG, or WebP photo of their student ID. The image is stored in a private file bucket, not in a database row, and is accessible only to administrators for review. The image is deleted after the request is approved or rejected; while review is pending, it uses file-storage quota. The request status and image path remain as database metadata.</p></section>
      <section><h2>Accounts and safety</h2><p>[Placeholder: describe relevant account and safety data handling.]</p></section>
      <section><h2>Reporting and blocking</h2><p>[Placeholder: describe relevant data used to handle reports and blocks.]</p></section>
      <section><h2>Contact details</h2><p>[Placeholder: add the approved privacy contact details.]</p></section>
    </PolicyPage>
  );
}
