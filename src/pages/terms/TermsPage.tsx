import { PolicyPage } from "../policy/PolicyPage";

export function TermsPage() {
  return (
    <PolicyPage title="Terms of Service" footerLink={<a href="privacy.html">Privacy Policy</a>}>
      <section><h2>Who can use Skill Flex</h2><p>[Placeholder: describe eligibility for verified students and how verification works.]</p></section>
      <section><h2>Accounts and safety</h2><p>[Placeholder: describe account responsibilities and safety expectations.]</p></section>
      <section><h2>Bookings and payments between students</h2><p>[Placeholder: describe how students arrange bookings and payments between themselves.]</p></section>
      <section><h2>Reporting and blocking</h2><p>[Placeholder: describe reporting and blocking tools and their review process.]</p></section>
      <section><h2>Contact details</h2><p>[Placeholder: add the approved Skill Flex contact details.]</p></section>
    </PolicyPage>
  );
}
